import { randomUUID } from "node:crypto"
import { userInfo } from "node:os"
import { redact, textHash, type Embedder } from "./embed"
import type { Incident, Store } from "./incidents"

// The brain: what nami remembers, laid out as a medallion so that nothing unconfirmed is quoted as fact.
//
//   BRONZE  brain_raw   what came in (a session summary, a note, a lesson), already redacted: a secret is never stored.
//   SILVER  knowledge   bronze distilled: split into pieces, duplicates dropped. Searchable, but labelled UNCONFIRMED.
//   GOLD    knowledge + incident.confirmed   a person confirmed it. This is what an answer may rest on.
//
// Promotion to gold is a person's decision, never the model's: a system that confirms its own lessons only repeats its mistakes.

export type Tier = "bronze" | "silver" | "gold"
export type Hit = { tier: Tier; kind: "incident" | "knowledge"; ref: string; title: string; text: string; score: number; status?: string; scope?: string; note?: string }

const now = () => new Date().toISOString()
const MAX_PIECE = 700

// split on blank lines / bullets, then cut what is still long; very short fragments are not knowledge
export function pieces(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(/\n\s*\n|\n(?=[-*•]\s)/)) {
    let p = part.trim()
    while (p.length > MAX_PIECE) {
      const at = Math.max(p.lastIndexOf(". ", MAX_PIECE), p.lastIndexOf("\n", MAX_PIECE), MAX_PIECE - 1)
      out.push(p.slice(0, at + 1).trim())
      p = p.slice(at + 1).trim()
    }
    if (p.length >= 24) out.push(p)
  }
  return out
}

export class Brain {
  constructor(readonly store: Store) {}
  private get db() {
    return this.store.db
  }

  // ---- bronze ------------------------------------------------------------------------------------------------------------
  ingest(source: string, text: string, opts: { ref?: string; session_id?: string } = {}): string {
    const id = randomUUID()
    this.db.query("INSERT INTO brain_raw(id,ts,source,ref,session_id,text,processed) VALUES (?,?,?,?,?,?,0)").run(id, now(), source, opts.ref ?? "", opts.session_id ?? "", redact(text))
    return id
  }

  // ---- silver ------------------------------------------------------------------------------------------------------------
  // bronze -> silver: pieces, deduplicated by their text. Returns how many new pieces there are.
  distill(): { raw: number; added: number; duplicates: number } {
    const rows = this.db.query("SELECT * FROM brain_raw WHERE processed = 0 ORDER BY ts").all() as any[]
    let added = 0
    let duplicates = 0
    this.db.transaction(() => {
      for (const r of rows) {
        for (const p of pieces(r.text)) {
          const h = textHash(p.toLowerCase().replace(/\s+/g, " "))
          if (this.db.query("SELECT 1 FROM knowledge WHERE text_hash = ?").get(h)) {
            duplicates++
            continue
          }
          const title = p.split("\n")[0]!.slice(0, 90)
          const id = randomUUID()
          this.db.query("INSERT INTO knowledge(id,tier,title,body,source,ref,text_hash,ts) VALUES (?,?,?,?,?,?,?,?)").run(id, "silver", title, p, r.source, r.ref, h, now())
          const rowid = (this.db.query("SELECT rowid AS r FROM knowledge WHERE id = ?").get(id) as { r: number }).r
          this.db.query("INSERT INTO knowledge_fts(rowid,title,body) VALUES (?,?,?)").run(rowid, title, p)
          added++
        }
        this.db.query("UPDATE brain_raw SET processed = 1 WHERE id = ?").run(r.id)
      }
    })()
    return { raw: rows.length, added, duplicates }
  }

  // a lesson goes straight through bronze and silver (it is stored, searchable, unconfirmed)
  learn(text: string, opts: { ref?: string; session_id?: string } = {}) {
    this.ingest("lesson", text, opts)
    return this.distill()
  }

  // ---- gold --------------------------------------------------------------------------------------------------------------
  promote(knowledgeId: string, by = userInfo().username) {
    const r = this.db.query("UPDATE knowledge SET tier = 'gold', confirmed_by = ?, confirmed_at = ? WHERE id = ? AND tier = 'silver'").run(by, now(), knowledgeId)
    if (!r.changes) throw new Error("no such unconfirmed piece of knowledge")
  }
  // An incident becomes gold when someone states its cause and confirms it. A cause is required: gold without one is just a label.
  confirmIncident(id: string, by = userInfo().username) {
    const inc = this.store.get(id)
    if (!inc) throw new Error(`no incident ${id}`)
    if (!inc.root_cause.trim()) throw new Error("an incident cannot be confirmed without a root cause")
    this.db.query("UPDATE incident SET confirmed = 1, confirmed_by = ?, confirmed_at = ? WHERE id = ?").run(by, now(), id)
    this.store.event(id, { kind: "status", text: `cause confirmed by ${by}`, actor: by })
  }

  // ---- recall ------------------------------------------------------------------------------------------------------------
  // Gold first, then silver, each hit labelled with its tier so the answer can say what it rests on. `goldOnly` for decisions.
  async recall(query: string, embedder: Embedder | undefined, opts: { limit?: number; goldOnly?: boolean; exclude?: string; context?: string; namespace?: string; ttlDays?: number } = {}): Promise<{ mode: "hybrid" | "words"; why?: string; hits: Hit[] }> {
    const limit = opts.limit ?? 6
    const inc = await this.store.recall(query, embedder, { limit: limit * 2, exclude: opts.exclude })
    const inc_by_ref = new Map(inc.hits.map((h) => [`INC-${String(h.incident.num).padStart(4, "0")}`, h.incident]))
    const hits: Hit[] = inc.hits.map((h) => ({ tier: h.incident.confirmed ? "gold" : "silver", kind: "incident", ref: `INC-${String(h.incident.num).padStart(4, "0")}`, title: h.incident.title, text: [h.incident.root_cause && `cause: ${h.incident.root_cause}`, h.incident.summary && `outcome: ${h.incident.summary}`, h.text].filter(Boolean).join(" | "), score: h.score, status: h.incident.status }))
    const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 12)
    if (terms.length) {
      const rows = this.db.query("SELECT k.*, bm25(knowledge_fts) AS s FROM knowledge_fts JOIN knowledge k ON k.rowid = knowledge_fts.rowid WHERE knowledge_fts MATCH ? ORDER BY s LIMIT ?").all(terms.map((t) => `"${t}"`).join(" OR "), limit * 2) as any[]
      rows.forEach((k, i) => hits.push({ tier: k.tier, kind: "knowledge", ref: k.id.slice(0, 8), title: k.title, text: k.body, score: 1 / (60 + i + 1) }))
    }
    // Gold is not forever and not everywhere: a confirmed cause from another cluster/namespace, or older than the TTL, is still
    // shown (it may be exactly right) but flagged and ranked below fresh in-scope gold, so it cannot anchor the investigation.
    const ttl = (opts.ttlDays ?? Number(process.env.HM_GOLD_TTL_DAYS ?? 180)) * 86400_000
    for (const h of hits) {
      if (h.kind !== "incident") continue
      const inc = inc_by_ref.get(h.ref)
      if (!inc) continue
      h.scope = [inc.context, inc.namespace].filter(Boolean).join("/")
      const notes: string[] = []
      if (opts.context && inc.context && inc.context !== opts.context) notes.push(`other cluster (${inc.context})`)
      if (opts.namespace && inc.namespace && inc.namespace !== opts.namespace) notes.push(`other namespace (${inc.namespace})`)
      if (h.tier === "gold" && inc.confirmed_at && Date.now() - Date.parse(inc.confirmed_at) > ttl) notes.push("stale: confirmed long ago, re-verify")
      if (notes.length) h.note = notes.join("; ")
    }
    const order = { gold: 0, silver: 1, bronze: 2 } as const
    const kept = hits.filter((h) => !opts.goldOnly || h.tier === "gold").sort((a, b) => order[a.tier] - order[b.tier] || Number(!!a.note) - Number(!!b.note) || b.score - a.score).slice(0, limit)
    return { mode: inc.mode, why: inc.why, hits: kept }
  }

  // ---- what the menu shows -------------------------------------------------------------------------------------------------
  overview() {
    const n = (sql: string) => (this.db.query(sql).get() as { n: number }).n
    return {
      incidents: n("SELECT COUNT(*) AS n FROM incident"),
      open: n("SELECT COUNT(*) AS n FROM incident WHERE status != 'resolved'"),
      confirmed: n("SELECT COUNT(*) AS n FROM incident WHERE confirmed = 1"),
      bronze: n("SELECT COUNT(*) AS n FROM brain_raw WHERE processed = 0"),
      silver: n("SELECT COUNT(*) AS n FROM knowledge WHERE tier = 'silver'"),
      gold: n("SELECT COUNT(*) AS n FROM knowledge WHERE tier = 'gold'"),
      todosOpen: n("SELECT COUNT(*) AS n FROM todo WHERE done = 0"),
    }
  }

  // the most recent thing that was written anywhere: an event on an incident, or a piece of knowledge
  last(): { when: string; what: string } | undefined {
    const e = this.db.query("SELECT e.ts, e.kind, e.text, e.target, i.num FROM incident_event e JOIN incident i ON i.id = e.incident_id ORDER BY e.ts DESC, e.rowid DESC LIMIT 1").get() as any
    const k = this.db.query("SELECT ts, title FROM knowledge ORDER BY ts DESC LIMIT 1").get() as any
    const ev = e && { when: e.ts as string, what: `INC-${String(e.num).padStart(4, "0")} ${e.kind}: ${[e.target, e.text].filter(Boolean).join("  ")}` }
    const kn = k && { when: k.ts as string, what: `knowledge: ${k.title}` }
    return [ev, kn].filter(Boolean).sort((a, b) => b!.when.localeCompare(a!.when))[0]
  }

  openTodos(limit = 20): { incident: Incident; text: string; id: string }[] {
    const rows = this.db.query("SELECT t.id, t.text, t.incident_id FROM todo t JOIN incident i ON i.id = t.incident_id WHERE t.done = 0 ORDER BY t.ts DESC LIMIT ?").all(limit) as any[]
    return rows.flatMap((r) => {
      const incident = this.store.get(r.incident_id)
      return incident ? [{ incident, text: r.text as string, id: r.id as string }] : []
    })
  }
}
