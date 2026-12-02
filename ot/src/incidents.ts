import { Database } from "bun:sqlite"
import { chmodSync, existsSync, mkdirSync } from "node:fs"
import { homedir, userInfo } from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { decode, dot, encode, textHash, type Embedder, type Encoding } from "./embed"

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
  /** a person confirmed the cause: the incident is gold, trusted as a source */
  confirmed: boolean
  confirmed_by?: string
  confirmed_at?: string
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
  // the vectors: one row per piece of text worth finding an incident by. `model` and `dims` are kept so a change of model is
  // noticed (old vectors are not comparable with new ones) instead of silently giving nonsense.
  `CREATE TABLE incident_vec (
     id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incident(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, text_hash TEXT NOT NULL,
     model TEXT NOT NULL, dims INTEGER NOT NULL, enc TEXT NOT NULL, vec BLOB NOT NULL, ts TEXT NOT NULL
   );
   CREATE INDEX incident_vec_inc_idx ON incident_vec(incident_id);
   CREATE INDEX incident_vec_model_idx ON incident_vec(model, dims);`,
  // the medallion: bronze (what came in, redacted at write), silver (distilled and deduplicated, NOT yet trusted), gold
  // (confirmed by a person). An incident is gold when its cause was confirmed.
  `ALTER TABLE incident ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE incident ADD COLUMN confirmed_by TEXT NOT NULL DEFAULT '';
   CREATE TABLE brain_raw (
     id TEXT PRIMARY KEY, ts TEXT NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', session_id TEXT NOT NULL DEFAULT '',
     text TEXT NOT NULL, processed INTEGER NOT NULL DEFAULT 0
   );
   CREATE INDEX brain_raw_idx ON brain_raw(processed, ts);
   CREATE TABLE knowledge (
     id TEXT PRIMARY KEY, tier TEXT NOT NULL DEFAULT 'silver', title TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL DEFAULT '',
     ref TEXT NOT NULL DEFAULT '', text_hash TEXT NOT NULL UNIQUE, ts TEXT NOT NULL, confirmed_by TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX knowledge_tier_idx ON knowledge(tier, ts);
   CREATE VIRTUAL TABLE knowledge_fts USING fts5(title, body, tokenize = 'porter unicode61');`,
  // when a person confirmed: gold ages (a cause confirmed a year ago may no longer hold on today's infrastructure)
  `ALTER TABLE incident ADD COLUMN confirmed_at TEXT NOT NULL DEFAULT '';
   ALTER TABLE knowledge ADD COLUMN confirmed_at TEXT NOT NULL DEFAULT '';
   UPDATE incident SET confirmed_at = COALESCE(closed_at, opened_at) WHERE confirmed = 1;
   UPDATE knowledge SET confirmed_at = ts WHERE tier = 'gold';`,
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
const rowToIncident = (r: any): Incident => ({ ...r, tags: JSON.parse(r.tags ?? "[]"), confirmed: !!r.confirmed })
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

  // ---- semantic memory: vectors from the provider, searched here -------------------------------------------------------------

  // The pieces of an incident worth finding it by: what it is called, what caused it, how it ended, and what was seen on the way.
  chunks(id: string): { key: string; kind: string; text: string }[] {
    const inc = this.get(id)
    if (!inc) return []
    const out: { key: string; kind: string; text: string }[] = []
    const head = [inc.title, inc.root_cause && `cause: ${inc.root_cause}`, inc.summary && `outcome: ${inc.summary}`].filter(Boolean).join("\n")
    out.push({ key: "head", kind: "incident", text: head })
    // the root cause is already in the head; its "observation" event would be the same text twice
    for (const e of this.timeline(id)) if ((e.kind === "note" || e.kind === "observation") && e.text.trim().length > 12 && !e.text.startsWith("root cause:")) out.push({ key: e.id, kind: e.kind, text: e.text })
    return out
  }

  // Embeds what is new or changed since last time and nothing else (the hash of the text decides), and drops vectors whose
  // text is gone. Returns how many texts were sent to the provider.
  async index(id: string, embedder: Embedder, enc: Encoding = "f32"): Promise<number> {
    const want = this.chunks(id)
    const have = new Map((this.db.query("SELECT source, text_hash, model, dims FROM incident_vec WHERE incident_id = ?").all(id) as any[]).map((r) => [r.source, r]))
    const todo = want.filter((c) => {
      const h = have.get(c.key)
      return !h || h.text_hash !== textHash(c.text) || h.model !== embedder.model || (embedder.dims && h.dims !== embedder.dims)
    })
    if (todo.length) {
      const vecs = await embedder.embed(todo.map((c) => c.text))
      this.db.transaction(() => {
        for (const [i, c] of todo.entries()) {
          this.db.query("DELETE FROM incident_vec WHERE incident_id = ? AND source = ?").run(id, c.key)
          this.db.query("INSERT INTO incident_vec(id,incident_id,kind,source,text,text_hash,model,dims,enc,vec,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(randomUUID(), id, c.kind, c.key, c.text, textHash(c.text), embedder.model, vecs[i]!.length, enc, encode(vecs[i]!, enc), now())
        }
      })()
    }
    const keep = new Set(want.map((c) => c.key))
    for (const key of have.keys()) if (!keep.has(key)) this.db.query("DELETE FROM incident_vec WHERE incident_id = ? AND source = ?").run(id, key)
    return todo.length
  }

  // Everything that has no vectors yet (or has stale ones): a first run over an existing store, or after a change of model.
  async indexAll(embedder: Embedder, enc: Encoding = "f32", onProgress?: (done: number, total: number) => void): Promise<{ incidents: number; sent: number }> {
    const ids = (this.db.query("SELECT id FROM incident ORDER BY opened_at").all() as { id: string }[]).map((r) => r.id)
    let sent = 0
    for (const [i, id] of ids.entries()) {
      sent += await this.index(id, embedder, enc)
      onProgress?.(i + 1, ids.length)
    }
    return { incidents: ids.length, sent }
  }

  vectorStats() {
    const r = this.db.query("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(vec)),0) AS bytes, COUNT(DISTINCT incident_id) AS incidents, GROUP_CONCAT(DISTINCT model) AS models, MAX(dims) AS dims FROM incident_vec").get() as any
    return { vectors: r.n as number, bytes: r.bytes as number, incidents: r.incidents as number, models: (r.models ?? "") as string, dims: (r.dims ?? 0) as number }
  }

  // Nearest by meaning: a brute-force scan of the vectors of one model. At the sizes an incident store reaches (tens of
  // thousands of vectors) this is milliseconds and needs no index; see the measurements in the README.
  // `minScore` is the cosine below which a vector is "not about this": without it the nearest ones are returned however far
  // they are. Unrelated texts do not score zero with real embeddings, so the right value depends on the model and has to be
  // measured on real incidents (HM_EMBED_MIN); 0.3 is a starting point, not a finding.
  semantic(query: Float32Array, model: string, limit = 5, minScore = Number(process.env.HM_EMBED_MIN ?? 0.3)): { incident: Incident; score: number; text: string }[] {
    const rows = this.db.query("SELECT incident_id, text, enc, vec FROM incident_vec WHERE model = ? AND dims = ?").iterate(model, query.length) as Iterable<{ incident_id: string; text: string; enc: Encoding; vec: Uint8Array }>
    const best = new Map<string, { score: number; text: string }>()
    for (const r of rows) {
      const score = dot(query, decode(r.vec, r.enc))
      const cur = best.get(r.incident_id)
      if (!cur || score > cur.score) best.set(r.incident_id, { score, text: r.text })
    }
    return [...best].filter(([, v]) => v.score >= minScore).sort((a, b) => b[1].score - a[1].score).slice(0, limit).flatMap(([id, v]) => {
      const incident = this.get(id)
      return incident ? [{ incident, ...v }] : []
    })
  }

  // Words and meaning together, fused by rank (reciprocal rank fusion): an incident that both a word search and a vector search
  // like beats one that only one likes, and neither scale has to be trusted. Without an embedder, or when the provider fails,
  // it is the word search alone, and `mode` says which one answered.
  async recall(text: string, embedder: Embedder | undefined, opts: { exclude?: string; limit?: number } = {}): Promise<{ mode: "hybrid" | "words"; why?: string; hits: { incident: Incident; score: number; text?: string }[] }> {
    const limit = opts.limit ?? 5
    const words = this.similar(text, { exclude: opts.exclude, limit: limit * 3 })
    if (!embedder) return { mode: "words", why: "no embeddings configured", hits: words.slice(0, limit) }
    let meaning: ReturnType<Store["semantic"]> = []
    try {
      const [q] = await embedder.embed([text])
      meaning = this.semantic(q!, embedder.model, limit * 3).filter((h) => h.incident.id !== opts.exclude)
    } catch (error) {
      return { mode: "words", why: error instanceof Error ? error.message : String(error), hits: words.slice(0, limit) }
    }
    const K = 60
    const fused = new Map<string, { incident: Incident; score: number; text?: string }>()
    const add = (list: { incident: Incident; text?: string }[]) => list.forEach((h, i) => {
      const cur = fused.get(h.incident.id) ?? { incident: h.incident, score: 0, text: h.text }
      cur.score += 1 / (K + i + 1)
      cur.text ??= h.text
      fused.set(h.incident.id, cur)
    })
    add(words)
    add(meaning)
    return { mode: "hybrid", hits: [...fused.values()].sort((a, b) => b.score - a.score).slice(0, limit) }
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
