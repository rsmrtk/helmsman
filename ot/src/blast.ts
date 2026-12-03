// "What will this touch?" before a change, from what kubectl already reports: what comes back by itself, what does not, who
// loses their endpoint, what data goes with it. Pure functions over pre-fetched JSON, so every case is testable; `assess`
// fetches only what the object in question needs.

import { MARK } from "./fleet"

export type Level = "low" | "medium" | "high"
export type Assessment = { level: Level; lines: string[] }
export type Get = (args: string[]) => Promise<any>

const rank = (l: Level) => ({ low: 0, medium: 1, high: 2 })[l]
const worst = (a: Level, b: Level): Level => (rank(a) >= rank(b) ? a : b)

const owner = (o: any) => (o.metadata?.ownerReferences ?? []).find((r: any) => r.controller) ?? (o.metadata?.ownerReferences ?? [])[0]
const selects = (sel: Record<string, string> | undefined, labels: Record<string, string> | undefined) => {
  const keys = Object.keys(sel ?? {})
  return keys.length > 0 && keys.every((k) => labels?.[k] === sel![k])
}
const ready = (p: any) => p.status?.phase === "Running" && (p.status?.containerStatuses ?? []).every((c: any) => c.ready)
const pvcsOf = (pod: any): string[] => (pod.spec?.volumes ?? []).map((v: any) => v.persistentVolumeClaim?.claimName).filter(Boolean)
const emptyDirs = (pod: any): string[] => (pod.spec?.volumes ?? []).filter((v: any) => v.emptyDir && !v.emptyDir.medium).map((v: any) => v.name)

// ---- one pod --------------------------------------------------------------------------------------------------------

export function assessPod(pod: any, pods: any[], services: any[], pdbs: any[]): Assessment {
  const lines: string[] = []
  let level: Level = "low"
  const name = pod.metadata.name
  const o = owner(pod)
  if (!o) {
    level = "high"
    lines.push(MARK.error + `${name} has no controller: it will NOT come back`)
  } else if (o.kind === "Job" || o.kind === "CronJob") {
    lines.push(MARK.warn + `${name} belongs to ${o.kind} ${o.name}: a finished run is lost, a running one may be retried`)
    level = "medium"
  } else {
    lines.push(MARK.ok + `${o.kind} ${o.name} will start a replacement`)
  }
  const mates = pods.filter((p) => p.metadata.name !== name && o && owner(p)?.uid === o.uid && ready(p))
  if (o && !ready(pod)) lines.push(MARK.muted + "it is not ready itself, so taking it away removes no working capacity")
  else if (o && !mates.length) {
    level = worst(level, "medium")
    lines.push(MARK.warn + "it is the only ready replica: there is a gap until the replacement is ready")
  }
  for (const svc of services.filter((s) => selects(s.spec?.selector, pod.metadata.labels))) {
    const others = pods.filter((p) => p.metadata.name !== name && selects(svc.spec.selector, p.metadata.labels) && ready(p))
    lines.push(others.length ? MARK.muted + `service ${svc.metadata.name}: ${others.length} other ready pod(s) keep serving` : MARK.error + `service ${svc.metadata.name}: this is its only ready pod, so it has no endpoint until the replacement is ready`)
    if (!others.length) level = worst(level, "high")
  }
  const claims = pvcsOf(pod)
  if (claims.length) lines.push(MARK.muted + `volume claims stay: ${claims.join(", ")}`)
  const scratch = emptyDirs(pod)
  if (scratch.length) {
    level = worst(level, "medium")
    lines.push(MARK.warn + `temporary volumes are lost: ${scratch.join(", ")}`)
  }
  for (const pdb of pdbs.filter((b) => selects(b.spec?.selector?.matchLabels, pod.metadata.labels)))
    if ((pdb.status?.disruptionsAllowed ?? 1) < 1) {
      level = worst(level, "high")
      lines.push(MARK.error + `budget ${pdb.metadata.name} allows no disruption right now`)
    }
  return { level, lines }
}

// ---- a workload -----------------------------------------------------------------------------------------------------

export function assessWorkload(kind: string, obj: any, pods: any[], services: any[]): Assessment {
  const lines: string[] = []
  const labels = obj.spec?.template?.metadata?.labels ?? obj.spec?.selector?.matchLabels ?? {}
  const mine = pods.filter((p) => selects(obj.spec?.selector?.matchLabels, p.metadata.labels))
  const expressionsOnly = Object.keys(obj.spec?.selector?.matchLabels ?? {}).length === 0 && (obj.spec?.selector?.matchExpressions ?? []).length > 0
  if (expressionsOnly) return { level: "medium", lines: [MARK.warn + `${kind} ${obj.metadata.name} selects its pods with expressions, which this check cannot count: assume all of them go`] }
  const parent = owner(obj)
  let level: Level = mine.length > 1 ? "high" : "medium"
  // a ReplicaSet that a Deployment owns is made again by that Deployment: "nothing recreates them" would be wrong
  if (parent) {
    level = "medium"
    lines.push(MARK.warn + `all ${mine.length} pod(s) of ${kind} ${obj.metadata.name} will be removed; its ${parent.kind} ${parent.name} will create them again`)
  } else lines.push(MARK.error + `all ${mine.length} pod(s) of ${kind} ${obj.metadata.name} will be removed, and nothing recreates them`)
  for (const svc of services.filter((s) => selects(s.spec?.selector, labels))) lines.push(MARK.warn + `service ${svc.metadata.name} loses all its endpoints`)
  const claims = new Set(mine.flatMap(pvcsOf))
  if (kind === "statefulset" && claims.size) lines.push(MARK.warn + `volume claims stay and keep the data: ${[...claims].join(", ")}`)
  else if (claims.size) lines.push(MARK.muted + `volume claims it used: ${[...claims].join(", ")}`)
  if (!mine.length) level = "low"
  return { level, lines }
}

// ---- a node being drained ---------------------------------------------------------------------------------------------

export function assessDrain(node: any, nodes: any[], pods: any[], pdbs: any[]): Assessment {
  const name = node.metadata.name
  const there = pods.filter((p) => p.spec?.nodeName === name && !(owner(p)?.kind === "DaemonSet") && p.status?.phase !== "Succeeded" && p.status?.phase !== "Failed")
  const lines: string[] = []
  let level: Level = there.length ? "medium" : "low"
  lines.push((there.length ? MARK.warn : MARK.ok) + `${there.length} pod(s) will be evicted from ${name}`)
  const orphans = there.filter((p) => !owner(p))
  if (orphans.length) {
    level = "high"
    lines.push(MARK.error + `${orphans.length} have no controller and will NOT come back: ${orphans.slice(0, 4).map((p) => p.metadata.name).join(", ")}${orphans.length > 4 ? "…" : ""}`)
  }
  const scratch = there.filter((p) => emptyDirs(p).length)
  if (scratch.length) lines.push(MARK.warn + `${scratch.length} use temporary volumes whose data is lost (drain is run with --delete-emptydir-data)`)
  const ok = (n: any) => (n.status?.conditions ?? []).some((c: any) => c.type === "Ready" && c.status === "True") && !n.spec?.unschedulable && n.metadata.name !== name
  const left = nodes.filter(ok).length
  if (left === 0) {
    level = "high"
    lines.push(MARK.error + "no other node is ready and schedulable: the evicted pods will have nowhere to go")
  } else lines.push(MARK.muted + `${left} other node(s) can take them`)
  const blocked = pdbs.filter((b) => (b.status?.disruptionsAllowed ?? 1) < 1 && there.some((p) => selects(b.spec?.selector?.matchLabels, p.metadata.labels)))
  if (blocked.length) {
    level = worst(level, "high")
    lines.push(MARK.error + `budget ${blocked.map((b) => b.metadata.name).join(", ")} allows no disruption: the drain will wait or time out`)
  }
  return { level, lines }
}

export function assessClaim(pvc: any, pv: any | undefined, pods: any[]): Assessment {
  const lines: string[] = []
  const users = pods.filter((p) => pvcsOf(p).includes(pvc.metadata.name))
  let level: Level = "medium"
  if (users.length) {
    level = "high"
    lines.push(MARK.error + `in use by ${users.map((p) => p.metadata.name).join(", ")}`)
  }
  const policy = pv?.spec?.persistentVolumeReclaimPolicy
  if (policy === "Delete") {
    level = "high"
    lines.push(MARK.error + "the volume's reclaim policy is Delete: the data is destroyed with the claim")
  } else if (policy === "Retain") lines.push(MARK.muted + "the volume is retained: the data stays on it")
  return { level, lines }
}

// ---- fetching what an object needs ---------------------------------------------------------------------------------

// A list that could not be read (forbidden, timeout) must not look like an empty cluster: "0 pods will be evicted" would pass a
// drain as harmless. Every failure is remembered, and the result says what is missing and is never below "medium".
const gaps = (get: Get) => {
  const missing: string[] = []
  const items = async (args: string[]) => ((await get(args).catch(() => (missing.push(args[1] ?? "objects"), { items: [] }))).items ?? []) as any[]
  const withGaps = (a: Assessment): Assessment => (missing.length ? { level: worst(a.level, "medium"), lines: [MARK.warn + `could not read ${[...new Set(missing)].join(", ")}: what this touches may be understated`, ...a.lines] } : a)
  return { items, withGaps }
}

export async function assess(kind: string, name: string, ns: string | undefined, get: Get): Promise<Assessment> {
  const scope = ns ? ["-n", ns] : ["-A"]
  const { items: list, withGaps } = gaps(get)
  try {
    if (kind === "pods") {
      const [pod, pods, services, pdbs] = await Promise.all([get(["get", "pod", name, ...scope, "-o", "json"]), list(["get", "pods", ...scope, "-o", "json"]), list(["get", "services", ...scope, "-o", "json"]), list(["get", "pdb", ...scope, "-o", "json"])])
      return withGaps(assessPod(pod, pods, services, pdbs))
    }
    if (kind === "nodes") {
      const [node, nodes, pods, pdbs] = await Promise.all([get(["get", "node", name, "-o", "json"]), list(["get", "nodes", "-o", "json"]), list(["get", "pods", "-A", "-o", "json"]), list(["get", "pdb", "-A", "-o", "json"])])
      return withGaps(assessDrain(node, nodes, pods, pdbs))
    }
    if (["deployments", "statefulsets", "daemonsets", "replicasets"].includes(kind)) {
      const [obj, pods, services] = await Promise.all([get(["get", kind, name, ...scope, "-o", "json"]), list(["get", "pods", ...scope, "-o", "json"]), list(["get", "services", ...scope, "-o", "json"])])
      return withGaps(assessWorkload(kind.replace(/s$/, ""), obj, pods, services))
    }
    if (kind === "persistentvolumeclaims") {
      const [pvc, pods] = await Promise.all([get(["get", "pvc", name, ...scope, "-o", "json"]), list(["get", "pods", ...scope, "-o", "json"])])
      const pv = pvc.spec?.volumeName ? await get(["get", "pv", pvc.spec.volumeName, "-o", "json"]).catch(() => undefined) : undefined
      return withGaps(assessClaim(pvc, pv, pods))
    }
  } catch (error) {
    return { level: "medium", lines: [MARK.warn + `could not work out what this touches (${error instanceof Error ? error.message.split("\n")[0] : String(error)}): decide with care`] }
  }
  return { level: "medium", lines: [MARK.muted + `no impact check exists for ${kind}: delete is permanent`] }
}
