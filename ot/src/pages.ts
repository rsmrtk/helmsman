// The pages above the object lists: what is in a cluster, what is in a namespace, what is in a category. They are
// built from the same index as the relations, so every count and every warning sign agrees with what the next page shows.

import { originOfRef, podRefs, problems, serviceBackends, type Items } from "./graph"
import { originLabel } from "./provenance"
import { withIcon } from "./icons"
import type { Row, Table } from "./model"

export type Category = { id: string; title: string; kinds: string[] }

export const GATEWAY_KINDS = new Set(["gateways", "httproutes", "grpcroutes", "referencegrants", "gatewayclasses"])

export const CATEGORIES: Category[] = [
  { id: "workloads", title: "Workloads", kinds: ["deployments", "statefulsets", "daemonsets", "cronjobs", "jobs", "pods"] },
  { id: "network", title: "Network", kinds: ["ingresses", "services", "endpointslices", "networkpolicies", "gateways", "httproutes", "grpcroutes", "referencegrants"] },
  { id: "config", title: "Config", kinds: ["configmaps", "secrets"] },
  { id: "storage", title: "Storage", kinds: ["persistentvolumeclaims"] },
  { id: "access", title: "Access", kinds: ["serviceaccounts", "roles", "rolebindings"] },
  { id: "scaling", title: "Scaling and limits", kinds: ["horizontalpodautoscalers", "poddisruptionbudgets", "resourcequotas", "limitranges"] },
  { id: "events", title: "Events", kinds: ["events"] },
]

export const CLUSTER_WIDE = ["persistentvolumes", "storageclasses", "ingressclasses", "gatewayclasses", "clusterroles", "clusterrolebindings", "priorityclasses", "runtimeclasses", "validatingwebhookconfigurations", "mutatingwebhookconfigurations", "customresourcedefinitions"]

export const KIND_TITLE: Record<string, string> = {
  deployments: "Deployments", statefulsets: "StatefulSets", daemonsets: "DaemonSets", cronjobs: "CronJobs", jobs: "Jobs", pods: "Pods (all)", replicasets: "ReplicaSets",
  ingresses: "Ingresses", services: "Services", endpointslices: "EndpointSlices", networkpolicies: "NetworkPolicies", gateways: "Gateways", httproutes: "HTTPRoutes", grpcroutes: "GRPCRoutes", referencegrants: "ReferenceGrants",
  configmaps: "ConfigMaps", secrets: "Secrets", persistentvolumeclaims: "PersistentVolumeClaims", serviceaccounts: "ServiceAccounts", roles: "Roles", rolebindings: "RoleBindings",
  horizontalpodautoscalers: "HorizontalPodAutoscalers", poddisruptionbudgets: "PodDisruptionBudgets", resourcequotas: "ResourceQuotas", limitranges: "LimitRanges", events: "Events",
  persistentvolumes: "PersistentVolumes", storageclasses: "StorageClasses", ingressclasses: "IngressClasses", gatewayclasses: "GatewayClasses", clusterroles: "ClusterRoles", clusterrolebindings: "ClusterRoleBindings",
  priorityclasses: "PriorityClasses", runtimeclasses: "RuntimeClasses", validatingwebhookconfigurations: "ValidatingWebhooks", mutatingwebhookconfigurations: "MutatingWebhooks", customresourcedefinitions: "CRDs", nodes: "Nodes",
}

export const SYNTHETIC = new Set(["home", "nshome", "category", "clusterwide"])
export const titleOfKind = (kind: string) => KIND_TITLE[kind] ?? kind

const count = (it: Items, kind: string) => (it[kind] ?? []).length
// The mark that opens a PROBLEMS cell. The row takes its colour from it (the theme's error and warning colours), so a
// problem lights up the row instead of sitting in a cell on the side.
export const RANK_MARK = { 1: "✖", 2: "▲", 3: "·", 4: "·" } as const

// Events, said honestly: how many there are, how many are warnings, and how many of those are recent. Only a recent warning (the same
// thirty minutes the problems page looks at) is a problem; an old one is history and must not turn a page amber.
export const RECENT_MS = 30 * 60_000
const when = (e: any) => new Date(e.lastTimestamp ?? e.eventTime ?? e.metadata?.creationTimestamp ?? 0).getTime()
export function eventSummary(it: Items, now = new Date()): { total: number; warnings: number; recent: number; lastAgo: number | undefined } {
  const warnings = (it.events ?? []).filter((e) => e.type === "Warning")
  const times = warnings.map(when).filter((t) => t > 0)
  return {
    total: Math.max((it.events_total ?? []).length, warnings.length),
    warnings: warnings.length,
    recent: warnings.filter((e) => now.getTime() - when(e) < RECENT_MS).length,
    lastAgo: times.length ? now.getTime() - Math.max(...times) : undefined,
  }
}
const agoText = (ms: number) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`)
export const eventsSentence = (s: ReturnType<typeof eventSummary>) =>
  `${s.total} events` + (s.warnings ? ` · ${s.warnings} warning${s.warnings > 1 ? "s" : ""}, the last ${agoText(s.lastAgo ?? 0)} ago${s.recent ? "" : " (history, nothing is wrong now)"}` : " · no warnings")

// objects with something wrong (rank 1 or 2); what is only worth knowing shows in the list but does not make a page red
export const problemsOf = (it: Items, kind: string) => (it[kind] ?? []).filter((o) => problems(it, kind, o).some((p) => p.rank <= 2)).length

// "✖ 3" when someone feels it, "▲ 2" when it is only degraded, "" when nothing is wrong. Across several kinds, the worst wins.
export function problemCell(it: Items, kinds: string[], warnings = 0): string {
  let count = 0
  let worst = 0
  for (const k of kinds) {
    for (const o of it[k] ?? []) {
      const ps = problems(it, k, o).filter((p) => p.rank <= 2)
      if (!ps.length) continue
      count++
      worst = Math.min(worst || 9, ...ps.map((p) => p.rank))
    }
  }
  if (warnings) {
    count += warnings
    worst = Math.min(worst || 9, 2)
  }
  return count ? `${RANK_MARK[(worst || 2) as 1 | 2]} ${count}` : ""
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const visibleKinds = (cat: Category, gateway: boolean) => cat.kinds.filter((k) => gateway || !GATEWAY_KINDS.has(k))

export function nsHomeTable(it: Items, gateway: boolean, now = new Date()): Table {
  return {
    columns: ["NAME", "WHAT IS IN IT", "PROBLEMS"],
    rows: CATEGORIES.map((c) => {
      const kinds = visibleKinds(c, gateway)
      const ev = eventSummary(it, now)
      const summary = c.id === "events" ? eventsSentence(ev) : kinds
        .filter((k) => k !== "pods" || true)
        .map((k) => [k, count(it, k)] as const)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${n} ${titleOfKind(k).toLowerCase().replace(" (all)", "")}`)
        .join(" · ")
      return { name: c.id, cells: [withIcon(c.id, c.title), summary || "empty", c.id === "events" ? (ev.recent ? `${RANK_MARK[2]} ${ev.recent}` : "") : problemCell(it, kinds)] }
    }),
  }
}

export function categoryTable(it: Items, id: string, gateway: boolean, now = new Date()): Table {
  const cat = CATEGORIES.find((c) => c.id === id)
  const kinds = cat ? visibleKinds(cat, gateway) : []
  return {
    columns: ["NAME", "COUNT", "PROBLEMS"],
    rows: kinds.map((k) => {
      const ev = eventSummary(it, now)
      return { name: k, cells: [withIcon(k, titleOfKind(k)), k === "events" ? String(ev.total) : String(count(it, k)), k === "events" ? (ev.recent ? `${RANK_MARK[2]} ${ev.recent}` : "") : problemCell(it, [k])] }
    }),
  }
}

// What a quick probe of the configured database said: it is not there (grey), it answers, or it is there and refuses (red, with the reason).
export type DbState = { state: "absent" | "ok" | "error"; text?: string }
const DB_WHAT = "connections, open transactions, who waits for whom, and which pod each client is"
export const dbRow = (db?: DbState): [string, string] =>
  !db || db.state === "ok" ? [DB_WHAT, ""] : db.state === "absent" ? ["· no database in this environment right now", ""] : [`${db.text ?? "does not answer"}`, `${RANK_MARK[1]} 1`]

export function homeTable(it: Items, problems: { users: number; degraded: number; cleared?: number; level?: "broken" | "degraded" | "recovering" | "healthy"; clearFor?: number } | undefined, namespaces: number, drifted = 0, db?: DbState): Table {
  const total = problems ? problems.users + problems.degraded : 0
  const mark = problems?.users ? RANK_MARK[1] : RANK_MARK[2]
  return {
    columns: ["NAME", "WHAT IS IN IT", "PROBLEMS"],
    rows: [
      { name: "problems", cells: [withIcon("problems", "Problems now"), problems === undefined ? "reading the cluster..." : problems.level === "recovering" ? `↻ recovering: no problem for ${Math.round((problems.clearFor ?? 0) / 1000)}s, confirming it stays gone: Enter opens the list` : total ? `${problems.users ? "✖ BROKEN" : "▲ DEGRADED"}: ${problems.users} users feel, ${problems.degraded} degraded: Enter opens the list` : "● healthy: nothing is failing", total ? `${mark} ${total}` : problems?.level === "recovering" ? `${RANK_MARK[2]} ↻` : ""] },
      { name: "changes", cells: [withIcon("changes", "Changes"), "opens in the editor what changed: drifted from a release, by hand, by a release", drifted ? `${RANK_MARK[3]} ${drifted}` : ""] }, // the same count as the card: values compared with the charts
      { name: "namespaces", cells: [withIcon("namespaces", "Namespaces"), namespaces < 0 ? "reading the cluster..." : plural(namespaces, "namespace", "namespaces"), ""] },
      { name: "nodes", cells: [withIcon("nodes", "Nodes"), namespaces < 0 ? "reading the cluster..." : plural(count(it, "nodes"), "node", "nodes"), problemCell(it, ["nodes"])] },
      { name: "database", cells: [withIcon("database", "Database"), ...dbRow(db)] },
      { name: "clusterwide", cells: [withIcon("clusterwide", "Cluster-wide"), "volumes, storage classes, ingress classes, roles, webhooks, CRDs", ""] },
    ],
  }
}

export function clusterWideTable(it: Items, gateway: boolean): Table {
  return {
    columns: ["NAME", "COUNT", "PROBLEMS"],
    rows: CLUSTER_WIDE.filter((k) => gateway || !GATEWAY_KINDS.has(k)).map((k) => ({ name: k, cells: [withIcon(k, titleOfKind(k)), String(count(it, k)), problemCell(it, [k])] })),
  }
}

// Kinds whose lists get the PROBLEMS column (and, for services, what is behind them): the same checks as the pages above.
// the kinds whose lists say who manages them (a release, or a hand), and which `o` opens the origin page for
export const ORIGIN_KINDS = new Set(["deployments", "statefulsets", "daemonsets", "services", "ingresses", "horizontalpodautoscalers", "roles", "rolebindings", "serviceaccounts", "persistentvolumeclaims", "clusterroles", "clusterrolebindings"])

export const DECORATED = new Set(["deployments", "statefulsets", "daemonsets", "replicasets", "services", "ingresses", "jobs", "horizontalpodautoscalers", "persistentvolumeclaims", "endpointslices", "configmaps", "secrets", "httproutes", "grpcroutes", "nodes", "resourcequotas", "roles", "rolebindings", "serviceaccounts", "clusterroles", "clusterrolebindings"])

export function decorate(kind: string, table: Table, it: Items, scopeNs: string | undefined): Table {
  if (!DECORATED.has(kind)) return table
  const find = (row: { ns?: string; name: string }) => (it[kind] ?? []).find((o) => o.metadata?.name === row.name && (!(row.ns ?? scopeNs) || o.metadata?.namespace === (row.ns ?? scopeNs)))
  const columns = [...table.columns]
  const svc = kind === "services"
  const origin = ORIGIN_KINDS.has(kind)
  if (svc) columns.push("SELECTS", "ENDPOINTS")
  if (origin) columns.push("ORIGIN")
  // which pods read a config map or a secret: counted once over the pods, not once per row. Only pods are looked at, so "none" means no pod
  // reads it now (a workload that is scaled to zero, or a job not yet run, may still name it).
  const readers = kind === "configmaps" || kind === "secrets" ? new Map<string, number>() : undefined
  if (readers) {
    columns.push("READ BY")
    for (const pod of it.pods ?? []) for (const name of podRefs(pod)[kind === "configmaps" ? "cms" : "secrets"]) readers.set(`${pod.metadata?.namespace}/${name}`, (readers.get(`${pod.metadata?.namespace}/${name}`) ?? 0) + 1)
  }
  columns.push("PROBLEMS")
  return {
    columns,
    rows: table.rows.map((row) => {
      const o = find(row)
      const cells = [...row.cells]
      if (svc) {
        const b = o && o.spec?.selector ? serviceBackends(it, o) : undefined
        cells.push(b ? `${b.pods.length} pod${b.pods.length === 1 ? "" : "s"}` : "", b ? `${b.ready}/${b.pods.length} ready` : "")
      }
      if (origin) {
        const og = originOfRef(it, kind, o?.metadata?.namespace ?? row.ns ?? scopeNs, row.name)
        cells.push(og ? originLabel(og) : "")
      }
      if (readers) {
        const n = readers.get(`${o?.metadata?.namespace ?? row.ns ?? scopeNs}/${row.name}`) ?? 0
        cells.push(n ? `${n} pod${n === 1 ? "" : "s"}` : "no pod")
      }
      const ps = o ? problems(it, kind, o).sort((a, b) => a.rank - b.rank) : []
      cells.push(ps.length ? `${RANK_MARK[ps[0]!.rank]} ${ps.map((p) => p.text).join("; ")}`.slice(0, 56) : "")
      return { ...row, cells }
    }),
  }
}

// The numbers of the cards on the cluster page: what is there and how much of it is well, from the objects the index already read.
export type Stats = { nodes: { ready: number; total: number }; pods: { ready: number; total: number }; deployments: { ready: number; total: number }; namespaces: number; warnings: number }

export function statsOf(it: Items, now = new Date()): Stats {
  const nodes = it.nodes ?? []
  const pods = (it.pods ?? []).filter((p) => p.status?.phase !== "Succeeded" && !p.metadata?.deletionTimestamp) // a finished job's pod is not a pod that should be running
  const deployments = it.deployments ?? []
  const isReady = (o: any) => (o.status?.conditions ?? []).some((c: any) => c.type === "Ready" && c.status === "True")
  return {
    nodes: { ready: nodes.filter(isReady).length, total: nodes.length },
    pods: { ready: pods.filter((p) => p.status?.phase === "Running" && isReady(p)).length, total: pods.length },
    deployments: { ready: deployments.filter((d) => (d.spec?.replicas ?? 1) > 0 && (d.status?.readyReplicas ?? 0) >= (d.spec?.replicas ?? 1)).length, total: deployments.length },
    namespaces: (it.namespaces ?? []).length,
    warnings: eventSummary(it, now).recent,
  }
}

// The clusters page: the glyph and name, where it runs, the cluster and user only when they differ from the name (a column that repeats the name says
// nothing), the namespace it opens in, and which one is in use.
export function contextsTable(list: { name: string; cluster: string; user: string; namespace: string; current: boolean }[], iconOf: (c: any) => string, placeOf: (c: any) => string, shorten: (v: string, n: number) => string): Table {
  const differs = (v: string, name: string) => {
    const short = v ? shorten(v, 44) : ""
    return short && short !== name ? short : ""
  }
  return {
    columns: ["NAME", "RUNS ON", "CLUSTER", "USER", "NAMESPACE", "IN USE"],
    rows: [...list]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({ name: c.name, cells: [`${iconOf(c)} ${c.name}`, placeOf(c), differs(c.cluster, c.name), differs(c.user, c.name), c.namespace ?? "", c.current ? "\u25cf in use" : ""] })),
  }
}

// The events list with the same event once: fourteen identical "Back-off restarting failed container" lines say one thing, so they become one row
// with a COUNT and the time of the latest. Nothing is hidden: a count above one is the number of lines it stands for. Without repeats the table is left alone.
export function groupEvents(table: Table, ageOf: (age: string) => number): Table {
  const at = (name: string) => table.columns.indexOf(name)
  const [ns, seen, type, reason, object, message] = ["NAMESPACE", "LAST SEEN", "TYPE", "REASON", "OBJECT", "MESSAGE"].map(at)
  if ([seen, type, reason, object, message].some((i) => i! < 0)) return table
  const groups = new Map<string, { row: Row; count: number }>()
  for (const row of table.rows) {
    const key = [ns! >= 0 ? row.cells[ns!] : "", row.cells[type!], row.cells[reason!], row.cells[object!], row.cells[message!]].join("\u0000")
    const found = groups.get(key)
    if (!found) groups.set(key, { row, count: 1 })
    else {
      found.count++
      if (ageOf(row.cells[seen!] ?? "") < ageOf(found.row.cells[seen!] ?? "")) found.row = row // the latest one stands for the group
    }
  }
  if (groups.size === table.rows.length) return table
  const columns = [...table.columns.slice(0, seen! + 1), "COUNT", ...table.columns.slice(seen! + 1)]
  const rows = [...groups.values()].map(({ row, count }) => ({ ...row, cells: [...row.cells.slice(0, seen! + 1), count > 1 ? `×${count}` : "", ...row.cells.slice(seen! + 1)] }))
  return { columns, rows }
}
