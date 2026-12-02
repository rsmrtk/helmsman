import { createHash } from "node:crypto"
import { kubectl } from "./kube"

// The multi-cluster and whole-cluster reports of helmsman 1.x, on kubectl: `:overview` (every cluster in the
// kubeconfig), `:diff a b` (two clusters side by side), `:gpu`, `:warnings`, `:drift <argo app>`. Each builder is a pure
// function of the JSON kubectl gives, so it can be tested; each returns text lines that start with a tone marker.

export const MARK = { ok: "● ", warn: "▲ ", error: "✖ ", muted: "· ", head: "# " } as const
export type ToneName = "ok" | "warn" | "error" | "muted" | "head" | "plain"

// A line's tone and the text to show: the marker is only for the colour and is not drawn.
export function toneOf(line: string): { tone: ToneName; text: string } {
  for (const tone of ["ok", "warn", "error", "muted", "head"] as const) if (line.startsWith(MARK[tone])) return { tone, text: line.slice(MARK[tone].length) }
  return { tone: "plain", text: line }
}

const pad = (text: string, width: number) => (text.length >= width ? text.slice(0, Math.max(0, width - 1)) + " " : text.padEnd(width))
const oneLine = (s: string) => s.split(/\s+/).filter(Boolean).join(" ")
const first = (...s: (string | undefined)[]) => s.find((x) => x && x.trim()) ?? ""

export function ageShort(iso: string | undefined, now = Date.now()): string {
  if (!iso) return "?"
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 48 * 3600) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

// ---- pod state, the way a table shows it ------------------------------------------------------------------------------

export function podState(pod: any): string {
  if (pod.metadata?.deletionTimestamp) return "Terminating"
  let state: string = pod.status?.reason || pod.status?.phase || "Unknown"
  for (const c of pod.status?.initContainerStatuses ?? []) {
    const w = c.state?.waiting?.reason
    if (w && w !== "PodInitializing") return `Init:${w}`
    if (c.state?.terminated && c.state.terminated.exitCode !== 0) return `Init:${c.state.terminated.reason || "Error"}`
  }
  for (const c of pod.status?.containerStatuses ?? []) {
    if (c.state?.waiting?.reason) state = c.state.waiting.reason
    else if (c.state?.terminated?.reason && c.state.terminated.exitCode !== 0) state = c.state.terminated.reason
  }
  return state
}

// something a person should look at: not running, not finished, or running with a container that is not ready
export function podProblem(pod: any): string | undefined {
  const state = podState(pod)
  if (state === "Running") return (pod.status?.containerStatuses ?? []).some((c: any) => !c.ready) ? "NotReady" : undefined
  if (state === "Succeeded" || state === "Completed") return undefined
  return state
}

// ---- overview -----------------------------------------------------------------------------------------------------

export type ClusterSummary = { name: string; err?: string; version?: string; nodes: number; nodesReady: number; pods: number; problems: number; kinds: Record<string, number> }

export function summarizeCluster(name: string, version: string, nodes: any[], pods: any[]): ClusterSummary {
  const ready = nodes.filter((n) => (n.status?.conditions ?? []).some((c: any) => c.type === "Ready" && c.status === "True")).length
  const kinds: Record<string, number> = {}
  let problems = 0
  for (const p of pods) {
    const bad = podProblem(p)
    if (bad) {
      problems++
      kinds[bad] = (kinds[bad] ?? 0) + 1
    }
  }
  return { name, version, nodes: nodes.length, nodesReady: ready, pods: pods.length, problems, kinds }
}

export function overviewReport(rows: ClusterSummary[], current: string): string[] {
  const out = [MARK.head + pad("CLUSTER", 28) + pad("VERSION", 16) + pad("NODES", 8) + pad("PODS", 7) + pad("PROBLEMS", 10) + "DETAIL"]
  for (const r of rows) {
    const mark = r.name === current ? "*" : " "
    if (r.err) {
      out.push(MARK.error + mark + pad(r.name, 27) + `unreachable: ${r.err}`)
      continue
    }
    const tone = r.nodesReady < r.nodes ? MARK.error : r.problems > 0 ? MARK.warn : MARK.ok
    const detail = Object.entries(r.kinds)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([k, n]) => `${k} ${n}`)
      .join("   ")
    out.push(tone + mark + pad(r.name, 27) + pad(r.version ?? "", 16) + pad(`${r.nodesReady}/${r.nodes}`, 8) + pad(String(r.pods), 7) + pad(String(r.problems), 10) + detail)
  }
  out.push("", MARK.muted + "* is the active context. Enter a cluster with :ctx <name>.")
  return out
}

const short = (e: unknown) => {
  const s = e instanceof Error ? e.message : String(e)
  return s.length > 60 ? s.slice(0, 59) + "…" : s
}

export async function fetchSummary(name: string): Promise<ClusterSummary> {
  const empty = { name, nodes: 0, nodesReady: 0, pods: 0, problems: 0, kinds: {} }
  let version = ""
  try {
    version = JSON.parse(await kubectl(["get", "--raw", "/version", "--request-timeout=8s"], name)).gitVersion ?? ""
  } catch (error) {
    return { ...empty, err: short(error) }
  }
  const list = async (kind: string, extra: string[] = []) => {
    try {
      return (JSON.parse(await kubectl(["get", kind, ...extra, "-o", "json", "--request-timeout=15s"], name)).items ?? []) as any[]
    } catch {
      return []
    }
  }
  const [nodes, pods] = await Promise.all([list("nodes"), list("pods", ["-A"])])
  return summarizeCluster(name, version, nodes, pods)
}

// every context, four at a time, so a kubeconfig with forty clusters neither hangs nor opens forty connections at once
export async function fetchOverview(names: string[]): Promise<ClusterSummary[]> {
  const out: ClusterSummary[] = new Array(names.length)
  let next = 0
  const worker = async () => {
    while (next < names.length) {
      const at = next++
      out[at] = await fetchSummary(names[at]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, names.length) }, worker))
  return out
}

// ---- gpu ----------------------------------------------------------------------------------------------------------------

const GPU_RESOURCES = ["nvidia.com/gpu", "amd.com/gpu", "intel.com/gpu"]
const gpuCount = (rl: Record<string, string> | undefined): [string, number] => {
  for (const r of GPU_RESOURCES) {
    const n = parseInt(rl?.[r] ?? "0", 10)
    if (n > 0) return [r, n]
  }
  return ["", 0]
}

export function gpuReport(nodes: any[], pods: any[]): string[] {
  const byName = new Map<string, { name: string; kind: string; allocatable: number; requested: number }>()
  for (const n of nodes) {
    const [kind, count] = gpuCount(n.status?.allocatable)
    if (count > 0) byName.set(n.metadata.name, { name: n.metadata.name, kind, allocatable: count, requested: 0 })
  }
  const holders: { path: string; node: string; status: string; count: number }[] = []
  for (const p of pods) {
    if (p.status?.phase === "Succeeded" || p.status?.phase === "Failed") continue
    let total = 0
    for (const c of p.spec?.containers ?? []) {
      let [, n] = gpuCount(c.resources?.requests)
      if (n === 0) [, n] = gpuCount(c.resources?.limits)
      total += n
    }
    if (!total) continue
    const node = byName.get(p.spec?.nodeName)
    if (node) node.requested += total
    holders.push({ path: `${p.metadata.namespace}/${p.metadata.name}`, node: p.spec?.nodeName ?? "", status: podState(p), count: total })
  }
  if (!byName.size && !holders.length) return [MARK.muted + "no GPU nodes and no pods asking for GPUs in this cluster"]
  const out = [MARK.head + pad("NODE", 34) + pad("RESOURCE", 18) + pad("USED", 8) + "BAR"]
  for (const n of [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const tone = n.requested >= n.allocatable ? MARK.error : n.requested * 2 >= n.allocatable ? MARK.warn : MARK.ok
    const bar = "█".repeat(Math.min(n.requested, 16)) + "░".repeat(Math.min(Math.max(n.allocatable - n.requested, 0), 16))
    out.push(tone + pad(n.name, 34) + pad(n.kind, 18) + pad(`${n.requested}/${n.allocatable}`, 8) + bar)
  }
  out.push("", MARK.head + pad("POD", 50) + pad("NODE", 26) + pad("GPUS", 6) + "STATUS")
  for (const h of holders.sort((a, b) => a.path.localeCompare(b.path))) {
    const tone = h.status === "Running" ? MARK.ok : h.status === "Pending" ? MARK.warn : MARK.error
    out.push(tone + pad(h.path, 50) + pad(first(h.node, "-"), 26) + pad(String(h.count), 6) + h.status)
  }
  return out
}

// ---- warnings -----------------------------------------------------------------------------------------------------------

const REASON_TONE: Record<string, "error" | "warn"> = {
  BackOff: "error", Failed: "error", FailedMount: "error", FailedCreate: "error", OOMKilling: "error", Evicted: "error", ErrImagePull: "error", ImagePullBackOff: "error",
  InvalidImageName: "error", FailedAttachVolume: "error", NodeNotReady: "error", FailedScheduling: "warn", Unhealthy: "warn", Preempted: "warn",
}

const eventTime = (e: any) => Date.parse(e.lastTimestamp ?? e.eventTime ?? e.metadata?.creationTimestamp ?? "") || 0

// the same warning repeated on one object is one line with a count, most repeated first
export function collectWarnings(events: any[]) {
  const byKey = new Map<string, { object: string; reason: string; count: number; last: number; message: string }>()
  for (const e of events) {
    if (e.type !== "Warning") continue
    const o = e.involvedObject ?? {}
    const object = `${o.namespace ? o.namespace + "/" : ""}${String(o.kind ?? "").toLowerCase()}/${o.name ?? ""}`
    const key = `${object}|${e.reason}`
    const w = byKey.get(key) ?? { object, reason: e.reason ?? "", count: 0, last: 0, message: "" }
    w.count += Math.max(e.count ?? 1, 1)
    if (eventTime(e) >= w.last) {
      w.last = eventTime(e)
      w.message = String(e.message ?? "").trim()
    }
    byKey.set(key, w)
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || b.last - a.last)
}

export function warningsReport(events: any[], now = Date.now()): string[] {
  const list = collectWarnings(events)
  if (!list.length) return [MARK.ok + "no warnings: nothing is complaining"]
  const out = [MARK.head + pad("COUNT", 7) + pad("LAST", 7) + pad("REASON", 24) + "OBJECT"]
  for (const w of list) {
    const tone = REASON_TONE[w.reason] === "error" ? MARK.error : MARK.warn
    out.push(tone + pad(String(w.count), 7) + pad(ageShort(new Date(w.last).toISOString(), now), 7) + pad(w.reason, 24) + w.object)
    out.push(MARK.muted + " ".repeat(36) + oneLine(w.message))
  }
  out.push("", MARK.muted + `${list.length} distinct warnings`)
  return out
}

// ---- diff -----------------------------------------------------------------------------------------------------------------

export type Workload = { key: string; images: string[]; replicas: string } // replicas "-" for things without any

export const fingerprint = (...parts: string[]) => {
  const h = createHash("sha256")
  for (const p of parts) h.update(p).update("\0")
  return h.digest("hex").slice(0, 8)
}

// what makes two copies of an object "the same": images and ready/desired for workloads, a content hash for config maps
// and secrets (the values themselves are never kept), type and ports for services, hosts for ingresses
export function workloadsOf(items: any[]): Record<string, Workload> {
  const out: Record<string, Workload> = {}
  const put = (key: string, images: string[], replicas = "-") => (out[key] = { key, images, replicas })
  for (const o of items) {
    const ns = o.metadata?.namespace ?? ""
    const name = o.metadata?.name
    const at = (kind: string) => `${kind}/${ns}/${name}`
    const imgs = () => (o.spec?.template?.spec?.containers ?? []).map((c: any) => c.image).sort()
    switch (o.kind) {
      case "Deployment":
      case "StatefulSet":
        put(at(o.kind === "Deployment" ? "deploy" : "sts"), imgs(), `${o.status?.readyReplicas ?? 0}/${o.spec?.replicas ?? 1}`)
        break
      case "DaemonSet":
        put(at("ds"), imgs(), `${o.status?.numberReady ?? 0}/${o.status?.desiredNumberScheduled ?? 0}`)
        break
      case "ConfigMap": {
        if (name === "kube-root-ca.crt") break
        const data = o.data ?? {}
        const keys = Object.keys(data).sort()
        put(at("cm"), [`keys=${keys.join(",")}`, `content=${fingerprint(...keys.flatMap((k) => [k, String(data[k])]))}`])
        break
      }
      case "Secret": {
        if (o.type === "kubernetes.io/service-account-token") break
        const data = o.data ?? {}
        const keys = Object.keys(data).sort()
        put(at("secret"), [`keys=${keys.join(",")}`, `content=${fingerprint(...keys.flatMap((k) => [k, String(data[k])]))}`])
        break
      }
      case "Service":
        put(at("svc"), [`type=${o.spec?.type ?? "ClusterIP"}`, `ports=${(o.spec?.ports ?? []).map((p: any) => `${p.port}/${p.protocol ?? "TCP"}`).sort().join(",")}`])
        break
      case "Ingress":
        put(at("ing"), [`hosts=${(o.spec?.rules ?? []).map((r: any) => r.host ?? "").sort().join(",")}`])
        break
    }
  }
  return out
}

export type DiffRow = { key: string; a: string; b: string; kind: "only-a" | "only-b" | "differs" | "same" }
const describeWorkload = (w: Workload) => (w.replicas === "-" ? w.images.join(" ") : `${w.images.join(",")} (${w.replicas})`)

export function diffWorkloads(a: Record<string, Workload>, b: Record<string, Workload>): DiffRow[] {
  const rows: DiffRow[] = []
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const wa = a[key]
    const wb = b[key]
    if (wa && !wb) rows.push({ key, a: describeWorkload(wa), b: "", kind: "only-a" })
    else if (!wa && wb) rows.push({ key, a: "", b: describeWorkload(wb), kind: "only-b" })
    else if (wa!.images.join(",") !== wb!.images.join(",") || wa!.replicas !== wb!.replicas) rows.push({ key, a: describeWorkload(wa!), b: describeWorkload(wb!), kind: "differs" })
    else rows.push({ key, a: describeWorkload(wa!), b: describeWorkload(wb!), kind: "same" })
  }
  const order = { differs: 0, "only-a": 1, "only-b": 2, same: 3 }
  return rows.sort((x, y) => order[x.kind] - order[y.kind] || x.key.localeCompare(y.key))
}

export function diffReport(ca: string, cb: string, ns: string, rows: DiffRow[]): string[] {
  const out = [MARK.head + `${ca}  vs  ${cb}      namespace ${ns}`, ""]
  let same = 0
  for (const r of rows) {
    if (r.kind === "same") same++
    else if (r.kind === "differs") out.push(MARK.warn + `≠ ${r.key}`, MARK.muted + `    ${ca}: ${r.a}`, MARK.muted + `    ${cb}: ${r.b}`)
    else if (r.kind === "only-a") out.push(MARK.ok + `◀ ${r.key}   only in ${ca}   ${r.a}`)
    else out.push(MARK.head + `▶ ${r.key}   only in ${cb}   ${r.b}`)
  }
  if (rows.length === same) out.push(MARK.ok + "no differences")
  out.push("", MARK.muted + `${same} identical, ${rows.length - same} to look at`)
  return out
}

export async function fetchWorkloads(context: string, ns: string): Promise<Record<string, Workload>> {
  const scope = ns ? ["-n", ns] : ["-A"]
  const raw = await kubectl(["get", "deployments,statefulsets,daemonsets,configmaps,secrets,services,ingresses", ...scope, "-o", "json"], context)
  return workloadsOf(JSON.parse(raw).items ?? [])
}

// ---- argo cd drift ------------------------------------------------------------------------------------------------------

export type DriftItem = { ref: string; sync: string; health: string; message: string }
const driftRank = (i: DriftItem) => (i.health === "Degraded" || i.health === "Missing" ? 3 : i.sync === "OutOfSync" ? 2 : i.health === "Progressing" ? 1 : 0)

export function driftReport(app: any): string[] {
  const st = app.status ?? {}
  const items: DriftItem[] = (st.resources ?? []).map((r: any) => ({
    ref: `${r.namespace ? r.namespace + "/" : ""}${r.kind}/${r.name}`,
    sync: r.status ?? "",
    health: r.health?.status ?? "",
    message: r.health?.message ?? "",
  }))
  items.sort((a, b) => driftRank(b) - driftRank(a))
  const sync = st.sync?.status ?? ""
  const health = st.health?.status ?? ""
  const out = [MARK.head + `${app.metadata?.name}    sync ${sync}   health ${health}   revision ${String(st.sync?.revision ?? "").slice(0, 8)}   last operation ${first(st.operationState?.phase)}`, ""]
  const bad = items.filter((i) => driftRank(i) > 1).length
  out.push(bad === 0 ? MARK.ok + "no drift: every managed resource matches git and is healthy" : MARK.head + `${bad} of ${items.length} resources need attention`, "")
  out.push(MARK.head + pad("SYNC", 12) + pad("HEALTH", 13) + "RESOURCE")
  for (const i of items) {
    const rank = driftRank(i)
    out.push((rank === 3 ? MARK.error : rank === 2 ? MARK.warn : rank === 1 ? MARK.warn : MARK.ok) + pad(first(i.sync, "-"), 12) + pad(first(i.health, "-"), 13) + i.ref)
    if (i.message && rank > 0) out.push(MARK.muted + " ".repeat(25) + oneLine(i.message))
  }
  for (const c of st.conditions ?? []) out.push("", MARK.warn + oneLine(`${c.type}: ${String(c.message ?? "").trim()}`))
  return out
}
