// Triage: "what is failing for users right now, and where do I look first". The cases it exists for are the ones nothing
// turns red: a service that selects no pod, an ingress that points at one, a deployment scaled to 0, a quota that stops new
// pods, a node that is full. Every pod can be Running and Ready and users still get errors.
//
// It reads the same checks as the PROBLEMS column of every list (graph.ts), so the two can never disagree: this page is
// those checks over the whole cluster, ranked by who feels them. Pure functions of the index, so they can be tested.

import { MARK } from "./fleet"
import { selectorCandidates, selectorText } from "./fix"
import { problems, ref, type Items } from "./graph"
import { CATEGORIES, titleOfKind } from "./pages"

export type Finding = { rank: 1 | 2 | 3; kind: string; who: string; why: string; next: string; where: string; ref?: string }
export type Target = { kind: string; ref: string }

// Roughly by how many users a problem takes with it: the way in first, then what runs, then where it runs.
const KIND_ORDER = ["services", "ingresses", "httproutes", "grpcroutes", "deployments", "statefulsets", "daemonsets", "replicasets", "nodes", "jobs", "cronjobs", "horizontalpodautoscalers", "persistentvolumeclaims", "resourcequotas", "namespaces", "poddisruptionbudgets", "networkpolicies", "pods"]
const SINGULAR: Record<string, string> = { services: "service", ingresses: "ingress", httproutes: "route", grpcroutes: "route", deployments: "deployment", statefulsets: "statefulset", daemonsets: "daemonset", replicasets: "replica set", nodes: "node", jobs: "job", cronjobs: "cronjob", horizontalpodautoscalers: "autoscaler", persistentvolumeclaims: "claim", resourcequotas: "quota", namespaces: "namespace", poddisruptionbudgets: "disruption budget", networkpolicies: "network policy", pods: "pod" }
const POD_CAP = 8
// events that name a cause by themselves
const CAUSES = new Set(["FailedCreate", "FailedMount", "FailedAttachVolume", "FailedCreatePodSandBox", "FailedScheduling", "NodeNotReady", "Evicted", "FailedBinding", "ProvisioningFailed"])

// How to reach the object in hm without typing a command: namespace page, category, kind, object.
export function where(kind: string, o: any): string {
  const name = o.metadata?.name
  if (kind === "nodes") return `Nodes › ${name}`
  if (kind === "namespaces") return `Namespaces › ${name}`
  const cat = CATEGORIES.find((c) => c.kinds.includes(kind))
  return `namespace ${o.metadata?.namespace} › ${cat?.title ?? "?"} › ${titleOfKind(kind)} › ${name}`
}

export function collect(it: Items, now = new Date()): Finding[] {
  const found: Finding[] = []
  const pods: Finding[] = []
  for (const kind of KIND_ORDER) {
    for (const o of it[kind] ?? []) {
      for (const p of problems(it, kind, o, now)) {
        if (p.rank === 4) continue
        let next = p.next ?? ""
        if (kind === "services" && p.rank === 1 && p.text === "selects no pod") {
          const best = selectorCandidates(o, it.pods ?? [], [...(it.deployments ?? []), ...(it.statefulsets ?? []), ...(it.daemonsets ?? [])])[0]
          if (best?.related) next = `likely fix: selector ${selectorText(best.selector)} (${best.from}, ${best.ready}/${best.pods} pods ready); press f on the service`
        }
        const f: Finding = { rank: p.rank, kind, who: `${SINGULAR[kind] ?? kind} ${ref(o)}`, why: p.text, next, where: where(kind, o), ref: ref(o) }
        ;(kind === "pods" ? pods : found).push(f)
      }
    }
  }
  // add-ons for hardware the cluster does not have come in dozens: one line, not one each
  const quiet = found.filter((f) => f.why.startsWith("add-on for hardware"))
  if (quiet.length > 1) {
    found.splice(0, found.length, ...found.filter((f) => !quiet.includes(f)))
    found.push({ rank: 3, kind: "services", who: `${quiet.length} services of add-ons`, why: `for hardware this cluster does not have: their daemon sets schedule no pod (${quiet.slice(0, 3).map((q) => q.who.split("/").pop()).join(", ")}, ...)`, next: "", where: quiet[0]!.where })
  }
  found.push(...pods.slice(0, POD_CAP))
  if (pods.length > POD_CAP) found.push({ rank: 3, kind: "pods", who: `${pods.length - POD_CAP} more pods`, why: "have the same kind of problem", next: "", where: "namespace › Workloads › Pods (all)" })

  // what the cluster itself complains about in the last half hour: causes first, then the most repeated
  const seen = new Set(found.map((f) => f.who))
  const recent = (it.events ?? []).filter((e) => e.type === "Warning" && now.getTime() - new Date(e.lastTimestamp ?? e.eventTime ?? e.metadata?.creationTimestamp ?? 0).getTime() < 30 * 60_000)
  const byObject = new Map<string, { count: number; reason: string; message: string }>()
  for (const e of recent) {
    const who = `${String(e.involvedObject?.kind ?? "").toLowerCase()} ${e.involvedObject?.namespace ? e.involvedObject.namespace + "/" : ""}${e.involvedObject?.name}`
    if (seen.has(who)) continue
    const key = `${who}|${e.reason}`
    const cur = byObject.get(key) ?? { count: 0, reason: e.reason, message: String(e.message ?? "").replace(/\s+/g, " ") }
    cur.count += e.count ?? 1
    byObject.set(key, cur)
  }
  const events = [...byObject].sort((a, b) => Number(CAUSES.has(b[1].reason)) - Number(CAUSES.has(a[1].reason)) || b[1].count - a[1].count).slice(0, 6)
  for (const [key, v] of events) found.push({ rank: CAUSES.has(v.reason) ? 2 : 3, kind: "events", who: key.split("|")[0]!, why: `${v.reason} x${v.count}: ${v.message.slice(0, 100)}`, next: "", where: "namespace › Events" })
  return found
}

// ---------------------------------------------------------------- one clear answer: is something wrong, or not
// A page that says "nothing is failing" one second and "a problem" the next makes you doubt both. So the answer is a state, not a
// reading: BROKEN (users feel something), DEGRADED, RECOVERING (nothing failing right now, but a problem was there a moment ago and
// has not stayed gone for STABLE_MS yet) or HEALTHY (nothing failing for at least that long). A blip never flips the page straight to
// HEALTHY: it passes through RECOVERING, and every problem that cleared stays listed, with how often it came back.

export const MEMORY_MS = 10 * 60_000
export const STABLE_MS = 60_000
export type Level = "broken" | "degraded" | "recovering" | "healthy"
export type Health = { level: Level; since: number; users: number; degraded: number; watch: number; clearFor: number; watching: number }

type Seen = { finding: Finding; first: number; last: number; since: number; active: boolean; returns: number }
const memory = new Map<string, Seen>()
let state: { level: Level; since: number } | undefined
let lastProblemAt = 0
let watchingSince = 0
export const resetMemory = () => {
  memory.clear()
  queue.length = 0
  state = undefined
  lastProblemAt = 0
  watchingSince = 0
}

// What changed since the last look, for the incident timeline: a problem seen for the first time (or back), and one that cleared.
// Only the ones somebody feels or that degrade things (rank 1 and 2) are worth a line on a timeline.
export type Transition = { type: "detected" | "cleared"; finding: Finding; at: number; returns: number }
const queue: Transition[] = []
export function drainTransitions(): Transition[] {
  return queue.splice(0, queue.length)
}
const keyOf = (f: Finding) => `${f.who}|${f.why}`

export type Settled = { active: (Finding & { returns: number; since: number })[]; cleared: { finding: Finding; ago: number; lasted: number; returns: number }[]; health: Health }

// Records what is failing now, what failed in the last ten minutes and stopped, and the state that follows from both.
export function settle(found: Finding[], now: Date): Settled {
  const t = now.getTime()
  if (!watchingSince) watchingSince = t
  const current = new Set(found.map(keyOf))
  for (const f of found) {
    const seen = memory.get(keyOf(f))
    if (!seen) {
      memory.set(keyOf(f), { finding: f, first: t, last: t, since: t, active: true, returns: 0 })
      if (f.rank <= 2) queue.push({ type: "detected", finding: f, at: t, returns: 0 })
    } else {
      if (!seen.active) {
        seen.returns++
        seen.since = t
        if (f.rank <= 2) queue.push({ type: "detected", finding: f, at: t, returns: seen.returns })
      }
      Object.assign(seen, { finding: f, last: t, active: true })
    }
  }
  for (const [k, seen] of memory) {
    if (current.has(k)) continue
    if (seen.active && seen.finding.rank <= 2) queue.push({ type: "cleared", finding: seen.finding, at: t, returns: seen.returns })
    seen.active = false
    if (t - seen.last > MEMORY_MS) memory.delete(k)
  }

  const users = found.filter((f) => f.rank === 1).length
  const degraded = found.filter((f) => f.rank === 2).length
  if (users || degraded) lastProblemAt = t
  const next: Level = users ? "broken" : degraded ? "degraded" : lastProblemAt && t - lastProblemAt < STABLE_MS ? "recovering" : "healthy"
  if (!state || state.level !== next) state = { level: next, since: next === "healthy" ? lastProblemAt || watchingSince : next === "recovering" ? lastProblemAt : t }
  return {
    active: found.map((f) => ({ ...f, returns: memory.get(keyOf(f))!.returns, since: memory.get(keyOf(f))!.since })),
    cleared: [...memory.values()].filter((m) => !m.active).map((m) => ({ finding: m.finding, ago: t - m.last, lasted: m.last - m.first, returns: m.returns })).sort((a, b) => a.ago - b.ago),
    health: { level: state.level, since: state.since, users, degraded, watch: found.filter((f) => f.rank === 3).length, clearFor: lastProblemAt ? t - lastProblemAt : t - watchingSince, watching: watchingSince },
  }
}

const span = (ms: number) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.round(ms / 60_000)} min`)
const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 8)

// What the header and the cluster page say: the state, and how many things are behind it.
export function triageCounts(it: Items, now = new Date()): Health & { cleared: number } {
  const { cleared, health } = settle(collect(it, now), now)
  return { ...health, cleared: cleared.filter((c) => c.finding.rank <= 2).length }
}

export function triage(it: Items, context = "", now = new Date(), opts: { showWatch?: boolean } = {}): string[] {
  return triageModel(it, context, now, opts).lines
}

// The page, and for each line that names an object which object it is: that is what lets Enter, l, e and d act on the line.
export function triageModel(it: Items, context = "", now = new Date(), opts: { showWatch?: boolean } = {}): { lines: string[]; targets: Record<number, Target> } {
  const t = now.getTime()
  const settled = settle(collect(it, now), now)
  const h = settled.health
  const targets: Record<number, Target> = {}
  const found = settled.active
  const mark = { 1: MARK.error, 2: MARK.warn, 3: MARK.muted } as const
  const out: string[] = [`${MARK.head}TRIAGE ${context}`.trim()]

  // 1. the answer, first and alone
  const lasted = span(t - h.since)
  if (h.level === "broken") out.push(`${MARK.error}✖ BROKEN   ${h.users} problem${h.users > 1 ? "s" : ""} users feel${h.degraded ? `, ${h.degraded} degraded` : ""}   for ${lasted} (since ${clock(h.since)})`)
  else if (h.level === "degraded") out.push(`${MARK.warn}▲ DEGRADED   ${h.degraded} degraded, nothing users feel   for ${lasted} (since ${clock(h.since)})`)
  else if (h.level === "recovering") out.push(`${MARK.warn}↻ RECOVERING   no problem for ${span(h.clearFor)}; it counts as healthy after ${span(STABLE_MS)} without one`)
  else out.push(`${MARK.ok}● HEALTHY   nothing is failing${t - h.since > 5000 ? ` for ${lasted}` : ""}${h.since === h.watching ? ` (hm has watched since ${clock(h.watching)})` : ""}`)
  out.push(`${MARK.muted}checked ${clock(t)}, refreshed every few seconds`)

  // 2. what is wrong now, who feels it first
  const now1 = found.filter((f) => f.rank <= 2)
  if (now1.length) {
    for (const rank of [1, 2] as const) {
      const list = found.filter((f) => f.rank === rank)
      if (!list.length) continue
      out.push("", `${MARK.head}${rank === 1 ? "USERS ARE AFFECTED" : "DEGRADED"}`)
      for (const f of list) {
        if (f.ref) targets[out.length] = { kind: f.kind, ref: f.ref }
        out.push(`${mark[rank]}${f.who}   ${f.why}   [for ${span(t - f.since)}]${f.returns ? `   [flapping: came back ${f.returns}x]` : ""}`)
        if (f.next) out.push(`${MARK.muted}    → ${f.next}`)
        out.push(`${MARK.muted}    in hm: ${f.where}`)
      }
    }
  }

  // 3. what was wrong a moment ago: a blip stays visible instead of vanishing
  const gone = settled.cleared.filter((c) => c.finding.rank <= 2)
  if (gone.length) {
    out.push("", `${MARK.head}CLEARED IN THE LAST 10 MIN`)
    for (const c of gone.slice(0, 8)) out.push(`${MARK.muted}${c.finding.who}   ${c.finding.why}   cleared ${span(c.ago)} ago after ${span(c.lasted)}${c.returns ? `   [flapping: came back ${c.returns}x]` : ""}`)
  }

  // 4. things worth knowing: counted, and listed only when asked, so they never muddy the answer above
  const watch = found.filter((f) => f.rank === 3)
  if (watch.length) {
    if (opts.showWatch) {
      out.push("", `${MARK.head}WORTH KNOWING (${watch.length})   m hides them`)
      for (const f of watch) {
        if (f.ref) targets[out.length] = { kind: f.kind, ref: f.ref }
        out.push(`${MARK.muted}${f.who}   ${f.why}`)
        if (f.next) out.push(`${MARK.muted}    → ${f.next}`)
      }
    } else out.push("", `${MARK.muted}${watch.length} more thing${watch.length > 1 ? "s" : ""} worth knowing, none of them a problem   (m lists them)`)
  }

  out.push("", `${MARK.muted}NOT CHECKED HERE (needs AWS or metrics): load balancer target health, IAM and Pod Identity, certificates, errors and latency inside the app, the database.`, `${MARK.muted}HEALTHY here means Kubernetes shows no problem, not that the system is fine: check the SLO dashboard and the alarms too.`)
  return { lines: out, targets }
}
