// The pods and nodes tables, shaped like helmsman's own: the same columns, the
// same numbers. kubectl's text table has none of the metrics columns, so these
// come from the API objects plus metrics-server, the way helmsman computes them.
// A missing metrics-server leaves the usage cells as "-" instead of failing the page.

import { resourceContainers } from "./podres"

export type RawKubectl = (args: string[], context?: string) => Promise<string>
export type KubeRow = { key: string; cells: string[] }
export type KubeTable = { columns: string[]; rows: KubeRow[] }

const DASH = "-"
const NA = "n/a"

// ---- quantities ---------------------------------------------------------

export function cpuMilli(q: string | number | undefined): number {
  if (q === undefined || q === "") return 0
  const s = String(q)
  if (s.endsWith("n")) return parseFloat(s) / 1e6
  if (s.endsWith("u")) return parseFloat(s) / 1e3
  if (s.endsWith("m")) return parseFloat(s)
  return parseFloat(s) * 1000
}

const MEM_UNITS: Record<string, number> = { Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, k: 1e3, M: 1e6, G: 1e9, T: 1e12 }

export function memBytes(q: string | number | undefined): number {
  if (q === undefined || q === "") return 0
  const m = String(q).match(/^([\d.]+)([A-Za-z]*)$/)
  if (!m) return 0
  return parseFloat(m[1]!) * (MEM_UNITS[m[2]!] ?? 1)
}

const mib = (bytes: number) => String(Math.round(bytes / 1024 ** 2))
const percent = (used: number, of: number) => (of > 0 ? String(Math.round((used / of) * 100)) : DASH)

// kubectl's own HumanDuration: seconds under 2m, minutes under 3h, then hours and days.
export function age(created: string | undefined, now = Date.now()): string {
  if (!created) return ""
  const sec = Math.max(0, Math.floor((now - Date.parse(created)) / 1000))
  if (sec < 120) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 10) return `${min}m${sec % 60 ? `${sec % 60}s` : ""}`
  if (min < 180) return `${min}m`
  const hours = Math.floor(min / 60)
  if (hours < 8) return `${hours}h${min % 60 ? `${min % 60}m` : ""}`
  if (hours < 48) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 8) return `${days}d${hours % 24 ? `${hours % 24}h` : ""}`
  return `${days}d`
}

// ---- CPU trend ----------------------------------------------------------
// The metrics API keeps no history, so the last readings of every pod are kept
// here, per cluster. Same rule as helmsman: an arrow, and how far the latest
// reading is from the average of the earlier ones; wobble under 5m or 10% is "→".

const WINDOW = 10
const samples = new Map<string, number[]>()

export function trendLabel(values: number[]): string {
  if (values.length < 2) return ""
  const last = values[values.length - 1]!
  const earlier = values.slice(0, -1)
  const avg = Math.trunc(earlier.reduce((a, b) => a + b, 0) / earlier.length)
  const delta = Math.trunc(last - avg)
  if (Math.abs(delta) < Math.max(5, Math.trunc(avg / 10))) return "→"
  return delta > 0 ? `↑ +${delta}m` : `↓ ${delta}m`
}

export function recordTrend(id: string, milli: number): string {
  const list = [...(samples.get(id) ?? []), Math.round(milli)].slice(-WINDOW)
  samples.set(id, list)
  if (samples.size > 2048) for (const key of [...samples.keys()].slice(0, 512)) samples.delete(key)
  return trendLabel(list)
}

// ---- pods ---------------------------------------------------------------

function podStatus(pod: any): string {
  if (pod.metadata?.deletionTimestamp) return "Terminating"
  let reason: string = pod.status?.reason || pod.status?.phase || "Unknown"
  const statuses = [...(pod.status?.initContainerStatuses ?? []), ...(pod.status?.containerStatuses ?? [])]
  for (const c of statuses) {
    if (c.state?.waiting?.reason) reason = c.state.waiting.reason
    else if (c.state?.terminated && c.state.terminated.exitCode !== 0) reason = c.state.terminated.reason || `ExitCode:${c.state.terminated.exitCode}`
  }
  return reason
}

const sum = (containers: any[], kind: "requests" | "limits", resource: "cpu" | "memory") =>
  containers.reduce((acc, c) => acc + (resource === "cpu" ? cpuMilli(c.resources?.[kind]?.cpu) : memBytes(c.resources?.[kind]?.memory)), 0)

export function podsTable(pods: any, metrics: any, context = "", now = Date.now()): KubeTable {
  const usage = new Map<string, { cpu: number; mem: number }>()
  for (const item of metrics?.items ?? []) {
    const cs = item.containers ?? []
    usage.set(`${item.metadata.namespace}/${item.metadata.name}`, {
      cpu: cs.reduce((a: number, c: any) => a + cpuMilli(c.usage?.cpu), 0),
      mem: cs.reduce((a: number, c: any) => a + memBytes(c.usage?.memory), 0),
    })
  }
  const rows = (pods?.items ?? []).map((pod: any): KubeRow => {
    const ns = pod.metadata.namespace, name = pod.metadata.name
    const containers = pod.spec?.containers ?? []
    const statuses = pod.status?.containerStatuses ?? []
    const ready = statuses.filter((c: any) => c.ready).length
    const restarts = statuses.reduce((a: number, c: any) => a + (c.restartCount ?? 0), 0)
    const u = usage.get(`${ns}/${name}`)
    const counted = resourceContainers(pod)
    const reqCpu = sum(counted, "requests", "cpu"), limCpu = sum(counted, "limits", "cpu")
    const reqMem = sum(counted, "requests", "memory"), limMem = sum(counted, "limits", "memory")
    const hasPorts = containers.some((c: any) => (c.ports ?? []).length > 0)
    return {
      key: name,
      cells: [
        ns, name, hasPorts ? "*" : "", `${ready}/${containers.length}`, podStatus(pod), String(restarts),
        u ? String(Math.round(u.cpu)) : DASH,
        u ? percent(u.cpu, reqCpu) : DASH, u ? percent(u.cpu, limCpu) : DASH,
        u ? mib(u.mem) : DASH,
        u ? percent(u.mem, reqMem) : DASH, u ? percent(u.mem, limMem) : DASH,
        u ? recordTrend(`${context}/${ns}/${name}`, u.cpu) : "",
        pod.status?.podIP ?? "", pod.spec?.nodeName ?? "", age(pod.metadata.creationTimestamp, now),
      ],
    }
  })
  return { columns: ["NAMESPACE", "NAME", "PF", "READY", "STATUS", "RESTARTS", "CPU", "%CPU/R", "%CPU/L", "MEM", "%MEM/R", "%MEM/L", "CPU TREND", "IP", "NODE", "AGE"], rows }
}

// ---- nodes --------------------------------------------------------------

function nodeStatus(node: any): string {
  const ready = (node.status?.conditions ?? []).find((c: any) => c.type === "Ready")
  const parts = [ready?.status === "True" ? "Ready" : "NotReady"]
  if (node.spec?.unschedulable) parts.push("SchedulingDisabled")
  return parts.join(",")
}

function nodeRoles(node: any): string {
  const roles = Object.keys(node.metadata?.labels ?? {}).filter((l) => l.startsWith("node-role.kubernetes.io/")).map((l) => l.slice("node-role.kubernetes.io/".length))
  return roles.length ? roles.sort().join(",") : "<none>"
}

export function nodesTable(nodes: any, pods: any, metrics: any, now = Date.now()): KubeTable {
  const perNode = new Map<string, number>()
  for (const pod of pods?.items ?? []) {
    const n = pod.spec?.nodeName
    if (n) perNode.set(n, (perNode.get(n) ?? 0) + 1)
  }
  const usage = new Map<string, { cpu: number; mem: number }>()
  for (const item of metrics?.items ?? []) usage.set(item.metadata.name, { cpu: cpuMilli(item.usage?.cpu), mem: memBytes(item.usage?.memory) })
  const gpu = (rl: any) => (rl?.["nvidia.com/gpu"] !== undefined ? String(rl["nvidia.com/gpu"]) : NA)

  const rows = (nodes?.items ?? []).map((node: any): KubeRow => {
    const name = node.metadata.name
    const u = usage.get(name)
    const aCpu = cpuMilli(node.status?.allocatable?.cpu), aMem = memBytes(node.status?.allocatable?.memory)
    return {
      key: name,
      cells: [
        name, nodeStatus(node), nodeRoles(node), String((node.spec?.taints ?? []).length), node.status?.nodeInfo?.kubeletVersion ?? "",
        String(perNode.get(name) ?? 0),
        u ? String(Math.round(u.cpu)) : DASH, String(Math.round(aCpu)), u ? percent(u.cpu, aCpu) : DASH,
        u ? mib(u.mem) : DASH, mib(aMem), u ? percent(u.mem, aMem) : DASH,
        gpu(node.status?.allocatable), gpu(node.status?.capacity), NA, NA,
        age(node.metadata.creationTimestamp, now),
      ],
    }
  })
  // helmsman puts an `all` row first: every node's pods, one step.
  const all: KubeRow = { key: "all", cells: ["[all]", "", "", "", "", String([...perNode.values()].reduce((a, b) => a + b, 0)), "", "", "", "", "", "", "", "", "", "", ""] }
  return { columns: ["NAME", "STATUS", "ROLE", "TAINTS", "VERSION", "PODS", "CPU", "CPU/A", "%CPU", "MEM", "MEM/A", "%MEM", "GPU/A", "GPU/C", "SH-GPU/A", "SH-GPU/C", "AGE"], rows: [all, ...rows] }
}

// metrics-server being absent is normal on a fresh cluster; everything else about the page still works.
export async function metricsOrEmpty(kubectl: RawKubectl, path: string, context?: string): Promise<any> {
  try {
    return JSON.parse(await kubectl(["get", "--raw", path], context))
  } catch {
    return undefined
  }
}

export async function kubePodsTable(kubectl: RawKubectl, query: { node?: string; context?: string }): Promise<KubeTable> {
  const field = query.node ? ["--field-selector", `spec.nodeName=${query.node}`] : []
  const [pods, metrics] = await Promise.all([
    kubectl(["get", "pods", "-A", "-o", "json", ...field], query.context).then((t) => JSON.parse(t)),
    metricsOrEmpty(kubectl, "/apis/metrics.k8s.io/v1beta1/pods", query.context),
  ])
  return podsTable(pods, metrics, query.context ?? "")
}

export async function kubeNodesTable(kubectl: RawKubectl, query: { context?: string }): Promise<KubeTable> {
  const [nodes, pods, metrics] = await Promise.all([
    kubectl(["get", "nodes", "-o", "json"], query.context).then((t) => JSON.parse(t)),
    kubectl(["get", "pods", "-A", "-o", "json"], query.context).then((t) => JSON.parse(t)),
    metricsOrEmpty(kubectl, "/apis/metrics.k8s.io/v1beta1/nodes", query.context),
  ])
  return nodesTable(nodes, pods, metrics)
}
