import { Database } from "bun:sqlite"
import { chmodSync, existsSync, mkdirSync } from "node:fs"
import { homedir, userInfo } from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"

// The incident store: what happened, what was done about it, and what is left to do. One SQLite file shared by helmsman and
// nami on a machine (and the same schema on a team server). It is deliberately NOT part of nami's own session database: that
// one belongs to the engine nami is built on and has its own migrations, so product data there would clash with every update.
// Sessions are linked by id. The audit trail stays a separate append-only file; events here point at its lines by hash.

export type Status = "open" | "mitigated" | "resolved"
export type Severity = "sev1" | "sev2" | "sev3" | "sev4"
export type EventKind = "note" | "action" | "observation" | "status" | "session" | "summary" | "link"

export type Incident = {
  id: string
  num: number
  title: string
  status: Status
  severity: Severity
  context: string
  namespace: string
  opened_at: string
  closed_at: string | null
  opened_by: string
  root_cause: string
  summary: string
  tags: string[]
}
export type IncidentEvent = { id: string; incident_id: string; ts: string; kind: EventKind; actor: string; text: string; target: string; detail: Record<string, unknown>; audit_hash: string; session_id: string }
export type Todo = { id: string; incident_id: string; text: string; done: boolean; ts: string }

const dataDir = () => process.env.HM_DATA_DIR ?? path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local", "share"), "hm")
export const incidentsFile = () => process.env.HM_INCIDENTS_DB ?? path.join(dataDir(), "incidents.db")

// Each migration runs once, in order, in a transaction. Never edit an applied one: add the next.
const MIGRATIONS: string[] = [
  `CREATE TABLE incident (
     id TEXT PRIMARY KEY, num INTEGER NOT NULL UNIQUE, title TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open', severity TEXT NOT NULL DEFAULT 'sev3',
     context TEXT NOT NULL DEFAULT '', namespace TEXT NOT NULL DEFAULT '',
     opened_at TEXT NOT NULL, closed_at TEXT, opened_by TEXT NOT NULL DEFAULT '',
     root_cause TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]'
   );
   CREATE INDEX incident_status_idx ON incident(status, opened_at);
   CREATE INDEX incident_context_idx ON incident(context, opened_at);
   CREATE TABLE incident_event (
     id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incident(id) ON DELETE CASCADE,
     ts TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
     target TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '{}', audit_hash TEXT NOT NULL DEFAULT '', session_id TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX incident_event_idx ON incident_event(incident_id, ts);
   CREATE TABLE todo (
     id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incident(id) ON DELETE CASCADE,
     text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, ts TEXT NOT NULL
   );
   CREATE INDEX todo_idx ON todo(incident_id, done);
   CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  // full-text search over what a person would remember an incident by, for "has this happened before?"
  `CREATE VIRTUAL TABLE incident_fts USING fts5(title, root_cause, summary, notes, tokenize = 'porter unicode61');`,
]

export function openStore(file = incidentsFile()): Store {
  const fresh = file === ":memory:" ? false : !existsSync(file)
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const db = new Database(file, { create: true })
  if (fresh) chmodSync(file, 0o600)
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;")
  db.exec("CREATE TABLE IF NOT EXISTS schema_migration (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
  const done = new Set((db.query("SELECT version FROM schema_migration").all() as { version: number }[]).map((r) => r.version))
  MIGRATIONS.forEach((sql, i) => {
    if (done.has(i + 1)) return
    db.transaction(() => {
      db.exec(sql)
      db.query("INSERT INTO schema_migration(version, applied_at) VALUES (?, ?)").run(i + 1, new Date().toISOString())
    })()
  })
  return new Store(db)
}

const now = () => new Date().toISOString()
const rowToIncident = (r: any): Incident => ({ ...r, tags: JSON.parse(r.tags ?? "[]") })
const rowToEvent = (r: any): IncidentEvent => ({ ...r, detail: JSON.parse(r.detail ?? "{}") })

export class Store {
  constructor(readonly db: Database) {}
  close() {
    this.db.close()
  }

  // ---- incidents ----------------------------------------------------------------------------------------------------

  open(input: { title: string; context?: string; namespace?: string; severity?: Severity; actor?: string }): Incident {
    const title = input.title.trim()
    if (!title) throw new Error("an incident needs a title")
    const num = ((this.db.query("SELECT MAX(num) AS n FROM incident").get() as { n: number | null }).n ?? 0) + 1
    const row = { id: randomUUID(), num, title, status: "open", severity: input.severity ?? "sev3", context: input.context ?? "", namespace: input.namespace ?? "", opened_at: now(), closed_at: null, opened_by: input.actor ?? userInfo().username, root_cause: "", summary: "", tags: "[]" }
    this.db.query("INSERT INTO incident(id,num,title,status,severity,context,namespace,opened_at,closed_at,opened_by,root_cause,summary,tags) VALUES ($id,$num,$title,$status,$severity,$context,$namespace,$opened_at,$closed_at,$opened_by,$root_cause,$summary,$tags)").run(Object.fromEntries(Object.entries(row).map(([k, v]) => [`$${k}`, v])) as any)
    this.reindex(row.id)
    this.event(row.id, { kind: "status", text: "opened", actor: row.opened_by })
    return rowToIncident(row)
  }

  get(idOrNum: string | number): Incident | undefined {
    const r = typeof idOrNum === "number" || /^\d+$/.test(String(idOrNum)) ? this.db.query("SELECT * FROM incident WHERE num = ?").get(Number(idOrNum)) : this.db.query("SELECT * FROM incident WHERE id = ?").get(String(idOrNum))
    return r ? rowToIncident(r) : undefined
  }

  list(filter: { status?: Status | "active"; context?: string; limit?: number } = {}): Incident[] {
    const where: string[] = []
    const args: any[] = []
    if (filter.status === "active") where.push("status != 'resolved'")
    else if (filter.status) (where.push("status = ?"), args.push(filter.status))
    if (filter.context) (where.push("context = ?"), args.push(filter.context))
    const sql = `SELECT * FROM incident ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY opened_at DESC LIMIT ?`
    return (this.db.query(sql).all(...args, filter.limit ?? 200) as any[]).map(rowToIncident)
  }

  update(id: string, patch: Partial<Pick<Incident, "title" | "severity" | "root_cause" | "summary" | "tags" | "namespace">>, actor = userInfo().username) {
    const inc = this.get(id)
    if (!inc) throw new Error(`no incident ${id}`)
    const next = { ...inc, ...patch }
    this.db.query("UPDATE incident SET title=?, severity=?, root_cause=?, summary=?, tags=?, namespace=? WHERE id=?").run(next.title, next.severity, next.root_cause, next.summary, JSON.stringify(next.tags), next.namespace, id)
    if (patch.root_cause !== undefined && patch.root_cause !== inc.root_cause) this.event(id, { kind: "observation", text: `root cause: ${patch.root_cause}`, actor })
    if (patch.summary !== undefined && patch.summary !== inc.summary) this.event(id, { kind: "summary", text: patch.summary, actor })
    this.reindex(id)
  }

  setStatus(id: string, status: Status, actor = userInfo().username) {
    const inc = this.get(id)
    if (!inc) throw new Error(`no incident ${id}`)
    if (inc.status === status) return
    this.db.query("UPDATE incident SET status=?, closed_at=? WHERE id=?").run(status, status === "resolved" ? now() : null, id)
    this.event(id, { kind: "status", text: `${inc.status} → ${status}`, actor })
  }

  // ---- the timeline -------------------------------------------------------------------------------------------------

  event(incident_id: string, e: { kind: EventKind; text?: string; actor?: string; target?: string; detail?: Record<string, unknown>; audit_hash?: string; session_id?: string; ts?: string }): IncidentEvent {
    const row = { id: randomUUID(), incident_id, ts: e.ts ?? now(), kind: e.kind, actor: e.actor ?? userInfo().username, text: e.text ?? "", target: e.target ?? "", detail: JSON.stringify(e.detail ?? {}), audit_hash: e.audit_hash ?? "", session_id: e.session_id ?? "" }
    this.db.query("INSERT INTO incident_event(id,incident_id,ts,kind,actor,text,target,detail,audit_hash,session_id) VALUES ($id,$incident_id,$ts,$kind,$actor,$text,$target,$detail,$audit_hash,$session_id)").run(Object.fromEntries(Object.entries(row).map(([k, v]) => [`$${k}`, v])) as any)
    if (e.kind === "note" || e.kind === "observation" || e.kind === "summary") this.reindex(incident_id)
    return rowToEvent(row)
  }

  timeline(incident_id: string): IncidentEvent[] {
    return (this.db.query("SELECT * FROM incident_event WHERE incident_id = ? ORDER BY ts, rowid").all(incident_id) as any[]).map(rowToEvent)
  }

  // ---- the to-do list of an incident ---------------------------------------------------------------------------------

  addTodo(incident_id: string, text: string): Todo {
    const t = { id: randomUUID(), incident_id, text: text.trim(), done: 0, ts: now() }
    if (!t.text) throw new Error("a to-do needs text")
    this.db.query("INSERT INTO todo(id,incident_id,text,done,ts) VALUES (?,?,?,?,?)").run(t.id, incident_id, t.text, 0, t.ts)
    return { ...t, done: false }
  }
  todos(incident_id: string): Todo[] {
    return (this.db.query("SELECT * FROM todo WHERE incident_id = ? ORDER BY done, ts").all(incident_id) as any[]).map((r) => ({ ...r, done: !!r.done }))
  }
  toggleTodo(id: string) {
    this.db.query("UPDATE todo SET done = 1 - done WHERE id = ?").run(id)
  }

  // ---- the incident being worked on ---------------------------------------------------------------------------------

  setActive(id: string | undefined) {
    if (id === undefined) this.db.query("DELETE FROM meta WHERE key = 'active_incident'").run()
    else this.db.query("INSERT INTO meta(key,value) VALUES ('active_incident', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(id)
  }
  active(): Incident | undefined {
    const r = this.db.query("SELECT value FROM meta WHERE key = 'active_incident'").get() as { value: string } | null
    const inc = r ? this.get(r.value) : undefined
    return inc && inc.status !== "resolved" ? inc : undefined
  }

  // ---- "has this happened before?" ----------------------------------------------------------------------------------

  private reindex(id: string) {
    const inc = this.db.query("SELECT rowid AS r, title, root_cause, summary FROM incident WHERE id = ?").get(id) as any
    if (!inc) return
    const notes = (this.db.query("SELECT text FROM incident_event WHERE incident_id = ? AND kind IN ('note','observation','summary')").all(id) as { text: string }[]).map((n) => n.text).join("\n")
    this.db.query("DELETE FROM incident_fts WHERE rowid = ?").run(inc.r)
    this.db.query("INSERT INTO incident_fts(rowid,title,root_cause,summary,notes) VALUES (?,?,?,?,?)").run(inc.r, inc.title, inc.root_cause, inc.summary, notes)
  }

  similar(text: string, opts: { exclude?: string; limit?: number } = {}): { incident: Incident; score: number }[] {
    // words only: FTS5 syntax characters in a title must not turn into an operator or an error
    const terms = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 12)
    if (!terms.length) return []
    const q = terms.map((t) => `"${t}"`).join(" OR ")
    const rows = this.db.query("SELECT i.*, bm25(incident_fts) AS score FROM incident_fts JOIN incident i ON i.rowid = incident_fts.rowid WHERE incident_fts MATCH ? ORDER BY score LIMIT ?").all(q, (opts.limit ?? 5) + 1) as any[]
    return rows.filter((r) => r.id !== opts.exclude).slice(0, opts.limit ?? 5).map((r) => ({ incident: rowToIncident(r), score: -r.score }))
  }

  // ---- analytics --------------------------------------------------------------------------------------------------------

  stats(sinceDays = 90) {
    const since = new Date(Date.now() - sinceDays * 86400_000).toISOString()
    const rows = this.db.query("SELECT * FROM incident WHERE opened_at >= ?").all(since) as any[]
    const incidents = rows.map(rowToIncident)
    const resolved = incidents.filter((i) => i.closed_at)
    const mttr = resolved.length ? resolved.reduce((s, i) => s + (Date.parse(i.closed_at!) - Date.parse(i.opened_at)), 0) / resolved.length : undefined
    const count = <K extends string>(key: (i: Incident) => K) => {
      const m = new Map<K, number>()
      for (const i of incidents) m.set(key(i), (m.get(key(i)) ?? 0) + 1)
      return [...m].sort((a, b) => b[1] - a[1])
    }
    // a root cause named more than once is a recurrence: the incidents that keep coming back
    const causes = count((i) => i.root_cause.trim().toLowerCase() as string).filter(([c]) => c)
    return {
      days: sinceDays,
      total: incidents.length,
      open: incidents.filter((i) => i.status === "open").length,
      mitigated: incidents.filter((i) => i.status === "mitigated").length,
      resolved: resolved.length,
      mttrMs: mttr,
      bySeverity: count((i) => i.severity),
      byContext: count((i) => i.context || "-"),
      recurring: causes.filter(([, n]) => n > 1),
      actions: (this.db.query("SELECT COUNT(*) AS n FROM incident_event e JOIN incident i ON i.id = e.incident_id WHERE e.kind = 'action' AND i.opened_at >= ?").get(since) as { n: number }).n,
    }
  }

  // ---- the draft of a post-mortem, from what was recorded -------------------------------------------------------------

  postmortem(id: string): string {
    const inc = this.get(id)
    if (!inc) throw new Error(`no incident ${id}`)
    const events = this.timeline(id)
    const todos = this.todos(id)
    const dur = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)}s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`)
    const lines = [
      `# INC-${String(inc.num).padStart(4, "0")}: ${inc.title}`,
      "",
      `- **Status:** ${inc.status}   **Severity:** ${inc.severity}`,
      `- **Where:** ${inc.context || "-"}${inc.namespace ? ` / ${inc.namespace}` : ""}`,
      `- **Opened:** ${inc.opened_at} by ${inc.opened_by}`,
      ...(inc.closed_at ? [`- **Resolved:** ${inc.closed_at} (after ${dur(Date.parse(inc.closed_at) - Date.parse(inc.opened_at))})`] : []),
      "",
      "## Root cause",
      inc.root_cause || "_not recorded_",
      "",
      "## Summary",
      inc.summary || "_not recorded_",
      "",
      "## Timeline",
      ...events.map((e) => `- \`${e.ts.slice(11, 19)}\` **${e.kind}** ${e.actor ? `(${e.actor}) ` : ""}${[e.target, e.text].filter(Boolean).join(": ")}${e.audit_hash ? `  _audit ${e.audit_hash.slice(0, 8)}_` : ""}`),
      "",
      "## Follow-ups",
      ...(todos.length ? todos.map((t) => `- [${t.done ? "x" : " "}] ${t.text}`) : ["_none_"]),
    ]
    return lines.join("\n")
  }
}
