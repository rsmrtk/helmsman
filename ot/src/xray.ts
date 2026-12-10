// xray: one resource kind drawn as a tree of what it owns and uses. Namespace > workload > replica set > pod >
// containers, with the config maps, secrets, claims and service account a pod refers to hanging off it. Built from the
// JSON kubectl already gives, so it needs nothing the other screens do not.

import { containerProblem, containersOf, kindLabel } from "./containers"

export type XStatus = "ok" | "warn" | "toast" | "completed" | "none"
export type XNode = { id: string; kind: string; name: string; ns?: string; status: XStatus; info: string; ref?: boolean; owner?: string; children: XNode[] }
export type XItems = Record<string, any[]> // by plural kind: pods, deployments, ...

// the words `:xray <word>` accepts
export const XRAY_KINDS: Record<string, string> = {
  po: "pods", pod: "pods", pods: "pods",
  dp: "deployments", deploy: "deployments", deployment: "deployments", deployments: "deployments",
  sts: "statefulsets", statefulset: "statefulsets", statefulsets: "statefulsets",
  ds: "daemonsets", daemonset: "daemonsets", daemonsets: "daemonsets",
  rs: "replicasets", replicaset: "replicasets", replicasets: "replicasets",
  job: "jobs", jobs: "jobs",
  cj: "cronjobs", cronjob: "cronjobs", cronjobs: "cronjobs",
  svc: "services", service: "services", services: "services",
  ns: "namespaces", namespace: "namespaces", namespaces: "namespaces",
}
export const XRAY_FETCH = ["pods", "deployments", "statefulsets", "daemonsets", "replicasets", "jobs", "cronjobs", "services"]

const node = (kind: string, name: string, ns: string | undefined, status: XStatus, info = "", ref = false): XNode => ({ id: `${kind}/${ns ?? ""}/${name}`, kind, name, ns, status, info, ref, children: [] })

function podStatus(pod: any): { status: XStatus; info: string } {
  const statuses: any[] = pod.status?.containerStatuses ?? []
  const ready = statuses.filter((s) => s.ready).length
  const phase = pod.status?.phase
  const info = `${ready}/${Math.max(statuses.length, pod.spec?.containers?.length ?? 0)}`
  if (phase === "Succeeded") return { status: "completed", info }
  if (phase === "Failed") return { status: "toast", info }
  if (phase === "Pending") return { status: "warn", info }
  return { status: ready === statuses.length && statuses.length > 0 ? "ok" : "toast", info }
}

function shortImage(image: string) {
  const last = image.split("/").at(-1) ?? image
  return last.length > 40 ? last.slice(0, 39) + "…" : last
}

function podNode(pod: any): XNode {
  const ns = pod.metadata.namespace
  const { status, info } = podStatus(pod)
  const n = node("pods", pod.metadata.name, ns, status, info)
  // every container the pod has (init, sidecar, ordinary, ephemeral), each with what it is doing; logs open from any of them
  for (const c of containersOf(pod)) {
    const problem = containerProblem(c)
    const cs: XStatus = problem === "error" ? "toast" : problem === "warn" ? "warn" : c.state === "terminated" && c.reason === "Completed" ? "completed" : c.ready || c.state === "running" ? "ok" : "toast"
    const info = [kindLabel(c.kind), shortImage(c.image), c.reason, c.restarts ? `restarts ${c.restarts}` : ""].filter(Boolean).join("  ")
    n.children.push({ ...node("container", c.name, ns, cs, info), owner: pod.metadata.name })
  }
  const refs = new Map<string, XNode>()
  const ref = (kind: string, name?: string) => name && !refs.has(`${kind}/${name}`) && refs.set(`${kind}/${name}`, node(kind, name, ns, "none", "", true))
  if (pod.spec?.serviceAccountName) ref("serviceaccounts", pod.spec.serviceAccountName)
  for (const v of pod.spec?.volumes ?? []) {
    ref("configmaps", v.configMap?.name)
    ref("secrets", v.secret?.secretName)
    ref("persistentvolumeclaims", v.persistentVolumeClaim?.claimName)
  }
  for (const c of pod.spec?.containers ?? []) {
    for (const e of c.envFrom ?? []) {
      ref("configmaps", e.configMapRef?.name)
      ref("secrets", e.secretRef?.name)
    }
    for (const e of c.env ?? []) {
      ref("configmaps", e.valueFrom?.configMapKeyRef?.name)
      ref("secrets", e.valueFrom?.secretKeyRef?.name)
    }
  }
  n.children.push(...refs.values())
  return n
}

const ownedBy = (item: any, uid: string) => (item.metadata?.ownerReferences ?? []).some((o: any) => o.uid === uid)
const byName = (a: XNode, b: XNode) => a.name.localeCompare(b.name)

// The worst status in a node's subtree, so a collapsed parent still shows that something below it is wrong.
export function rollup(n: XNode): XStatus {
  let worst: XStatus = n.ref ? "none" : n.status
  const order: XStatus[] = ["none", "completed", "ok", "warn", "toast"]
  for (const child of n.children) {
    const s = rollup(child)
    if (order.indexOf(s) > order.indexOf(worst)) worst = s
  }
  return worst
}

export function buildXray(kind: string, data: XItems, namespace?: string): XNode[] {
  const get = (k: string) => (data[k] ?? []).filter((o) => !namespace || namespace === "all" || o.metadata.namespace === namespace)
  const pods = get("pods")
  const podsOf = (owner: any) => pods.filter((p) => ownedBy(p, owner.metadata.uid)).map(podNode).sort(byName)
  const rsOf = (dep: any) => {
    const all = get("replicasets").filter((r) => ownedBy(r, dep.metadata.uid))
    const live = all.filter((r) => (r.spec?.replicas ?? 0) > 0)
    return (live.length ? live : all).map((r) => {
      const n = node("replicasets", r.metadata.name, r.metadata.namespace, (r.status?.readyReplicas ?? 0) >= (r.spec?.replicas ?? 0) ? "ok" : "toast", `${r.status?.readyReplicas ?? 0}/${r.spec?.replicas ?? 0}`)
      n.children = podsOf(r)
      return n
    })
  }
  const workload = (k: string, o: any): XNode => {
    const ns = o.metadata.namespace
    if (k === "deployments") {
      const n = node(k, o.metadata.name, ns, (o.status?.readyReplicas ?? 0) >= (o.spec?.replicas ?? 1) ? "ok" : "toast", `${o.status?.readyReplicas ?? 0}/${o.spec?.replicas ?? 1}`)
      n.children = rsOf(o).sort(byName)
      return n
    }
    if (k === "statefulsets") {
      const n = node(k, o.metadata.name, ns, (o.status?.readyReplicas ?? 0) >= (o.spec?.replicas ?? 1) ? "ok" : "toast", `${o.status?.readyReplicas ?? 0}/${o.spec?.replicas ?? 1}`)
      n.children = podsOf(o)
      return n
    }
    if (k === "daemonsets") {
      const n = node(k, o.metadata.name, ns, (o.status?.numberReady ?? 0) >= (o.status?.desiredNumberScheduled ?? 0) ? "ok" : "toast", `${o.status?.numberReady ?? 0}/${o.status?.desiredNumberScheduled ?? 0}`)
      n.children = podsOf(o)
      return n
    }
    if (k === "replicasets") {
      const n = node(k, o.metadata.name, ns, (o.status?.readyReplicas ?? 0) >= (o.spec?.replicas ?? 0) ? "ok" : "toast", `${o.status?.readyReplicas ?? 0}/${o.spec?.replicas ?? 0}`)
      n.children = podsOf(o)
      return n
    }
    if (k === "jobs") {
      const n = node(k, o.metadata.name, ns, o.status?.failed ? "toast" : o.status?.succeeded ? "completed" : "ok", `${o.status?.succeeded ?? 0}/${o.spec?.completions ?? 1}`)
      n.children = podsOf(o)
      return n
    }
    if (k === "cronjobs") {
      const n = node(k, o.metadata.name, ns, o.spec?.suspend ? "completed" : "ok", o.spec?.schedule ?? "")
      n.children = get("jobs").filter((j) => ownedBy(j, o.metadata.uid)).map((j) => workload("jobs", j)).sort(byName)
      return n
    }
    if (k === "services") {
      const n = node(k, o.metadata.name, ns, "ok", o.spec?.type ?? "")
      const sel: Record<string, string> = o.spec?.selector ?? {}
      const keys = Object.keys(sel)
      if (keys.length) n.children = pods.filter((p) => p.metadata.namespace === ns && keys.every((key) => p.metadata.labels?.[key] === sel[key])).map(podNode).sort(byName)
      else n.status = "none"
      if (keys.length && !n.children.length) n.status = "toast"
      return n
    }
    return podNode(o)
  }

  const target = XRAY_KINDS[kind] ?? "pods"
  const roots = new Map<string, XNode>()
  const nsNode = (ns: string) => roots.get(ns) ?? (roots.set(ns, node("namespaces", ns, undefined, "ok")), roots.get(ns)!)
  const kinds = target === "namespaces" ? ["deployments", "statefulsets", "daemonsets", "jobs", "cronjobs", "services"] : [target]
  for (const k of kinds) {
    let list = get(k)
    // under `ns`, a pod owned by a workload is shown through the workload, not twice
    if (k === "jobs") list = list.filter((j) => !(j.metadata.ownerReferences ?? []).some((o: any) => o.kind === "CronJob"))
    for (const o of list) {
      nsNode(o.metadata.namespace).children.push(workload(k, o))
    }
  }
  const out = [...roots.values()].sort(byName)
  for (const root of out) {
    root.children.sort(byName)
    const worst = rollup(root)
    root.status = worst === "toast" ? "toast" : worst === "warn" ? "warn" : "ok"
    root.info = String(root.children.length)
  }
  return out
}

export type XLine = { node: XNode; depth: number; guide: string; open: boolean; hasChildren: boolean }

// The visible lines of the tree. `collapsed` holds the ids that are folded; every other node is open.
export function flatten(roots: XNode[], collapsed: Set<string>): XLine[] {
  const out: XLine[] = []
  const walk = (n: XNode, depth: number, ancestors: boolean[]) => {
    const open = !collapsed.has(n.id)
    let guide = ""
    for (let i = 0; i < ancestors.length - 1; i++) guide += ancestors[i] ? "  " : "│ "
    if (ancestors.length) guide += ancestors.at(-1) ? "└─" : "├─"
    out.push({ node: n, depth, guide, open, hasChildren: n.children.length > 0 })
    if (!open) return
    n.children.forEach((child, i) => walk(child, depth + 1, [...ancestors, i === n.children.length - 1]))
  }
  roots.forEach((r) => walk(r, 0, []))
  return out
}

export const countNodes = (roots: XNode[]): number => roots.reduce((sum, r) => sum + 1 + countNodes(r.children), 0)

// A big tree starts folded below the pods so the first screen is readable; a small one starts fully open.
export function initialCollapsed(roots: XNode[]): Set<string> {
  const folded = new Set<string>()
  if (countNodes(roots) <= 250) return folded
  const walk = (n: XNode) => {
    if (n.kind === "pods") folded.add(n.id)
    n.children.forEach(walk)
  }
  roots.forEach(walk)
  return folded
}
