import { MARK } from "./fleet"
import type { Incident, IncidentEvent, Store, Todo } from "./incidents"

// The incident screens as text with tone markers (the pages colour them), built from the store so they can be tested.

const id = (i: Incident) => `INC-${String(i.num).padStart(4, "0")}`
const when = (iso: string) => iso.slice(5, 16).replace("T", " ")
export const duration = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)}s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : ms < 172_800_000 ? `${(ms / 3_600_000).toFixed(1)} h` : `${(ms / 86_400_000).toFixed(1)} d`)
const statusTone = (s: string) => (s === "resolved" ? MARK.ok : s === "mitigated" ? MARK.warn : MARK.error)
const eventTone = (e: IncidentEvent) => (e.kind === "action" ? (/: ok/.test(e.text) ? MARK.ok : /error|denied|blocked/.test(e.text) ? MARK.error : MARK.warn) : e.kind === "status" ? MARK.head : "")

export const incidentId = id

export function headerChip(i: Incident | undefined) {
  return i ? `${id(i)}  ${i.title.length > 44 ? i.title.slice(0, 43) + "…" : i.title}  ·  ${i.status}  ·  ${i.severity}` : ""
}

export function incidentLines(i: Incident, events: IncidentEvent[], todos: Todo[], similar: { incident: Incident }[] = [], now = Date.now()): string[] {
  const age = duration((i.closed_at ? Date.parse(i.closed_at) : now) - Date.parse(i.opened_at))
  const out = [
    MARK.head + `${id(i)}  ${i.title}`,
    statusTone(i.status) + `${i.status}   ${i.severity}   ${i.context || "-"}${i.namespace ? " / " + i.namespace : ""}   opened ${when(i.opened_at)} by ${i.opened_by}   ${i.closed_at ? "resolved after " : "open for "}${age}`,
  ]
  if (i.root_cause) out.push(`root cause: ${i.root_cause}`)
  if (i.summary) out.push(`summary: ${i.summary}`)
  const sim = similar.filter((s) => s.incident.id !== i.id)
  if (sim.length) {
    out.push("", MARK.head + "HAS THIS HAPPENED BEFORE?")
    for (const s of sim) out.push(MARK.warn + `${id(s.incident)}  ${s.incident.title}   ${s.incident.status}${s.incident.root_cause ? `   cause: ${s.incident.root_cause}` : ""}`)
  }
  out.push("", MARK.head + "TO-DO")
  out.push(...(todos.length ? todos.map((t) => (t.done ? MARK.muted + `[x] ${t.text}` : MARK.warn + `[ ] ${t.text}`)) : [MARK.muted + "nothing yet: :todo <text>"]))
  out.push("", MARK.head + "TIMELINE")
  for (const e of events) out.push(eventTone(e) + `${e.ts.slice(11, 19)}  ${e.kind.padEnd(11)}${(e.actor || "").padEnd(10)}${[e.target, e.text].filter(Boolean).join("  ")}`)
  return out
}

export function incidentsLines(store: Store, current?: Incident, days = 90): string[] {
  const s = store.stats(days)
  const list = store.list({ limit: 100 })
  const out = [
    MARK.head + `INCIDENTS   last ${days} days`,
    `${s.total} incidents   ${s.open} open   ${s.mitigated} mitigated   ${s.resolved} resolved   mean time to resolve ${s.mttrMs === undefined ? "-" : duration(s.mttrMs)}   ${s.actions} recorded actions`,
  ]
  if (s.byContext.length) out.push(MARK.muted + `by cluster: ${s.byContext.slice(0, 4).map(([c, n]) => `${c} ${n}`).join("   ")}`)
  if (s.recurring.length) out.push(MARK.warn + `coming back: ${s.recurring.slice(0, 4).map(([c, n]) => `"${c}" x${n}`).join("   ")}`)
  out.push("", MARK.head + `${"INCIDENT".padEnd(10)}${"STATUS".padEnd(11)}${"SEV".padEnd(6)}${"OPENED".padEnd(13)}${"CLUSTER".padEnd(18)}TITLE`)
  if (!list.length) out.push(MARK.muted + "none yet: :incident new <title>")
  for (const i of list) out.push(statusTone(i.status) + `${(current?.id === i.id ? "*" : " ") + id(i)}`.padEnd(10) + i.status.padEnd(11) + i.severity.padEnd(6) + when(i.opened_at).padEnd(13) + (i.context || "-").slice(0, 16).padEnd(18) + i.title)
  out.push("", MARK.muted + "* is the incident being worked on. :incident <number> opens one, :pm <number> drafts its post-mortem")
  return out
}
