import { expect, test } from "bun:test"
import { mkdtempSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openStore } from "./incidents"

const store = () => openStore(":memory:")

test("an incident gets a number, an opening event, and can be read back", () => {
  const s = store()
  const a = s.open({ title: "checkout is slow", context: "prod-eu", namespace: "shop", severity: "sev2" })
  const b = s.open({ title: "disk full on db-1" })
  expect([a.num, b.num]).toEqual([1, 2])
  expect(s.get(1)?.title).toBe("checkout is slow")
  expect(s.get(a.id)?.num).toBe(1)
  expect(s.timeline(a.id).map((e) => `${e.kind}:${e.text}`)).toEqual(["status:opened"])
  expect(() => s.open({ title: "  " })).toThrow("needs a title")
})

test("status changes are on the timeline, and resolving sets the time", () => {
  const s = store()
  const i = s.open({ title: "x" })
  s.setStatus(i.id, "mitigated")
  s.setStatus(i.id, "resolved")
  s.setStatus(i.id, "resolved") // no second event for the same status
  expect(s.get(i.id)!.closed_at).not.toBeNull()
  expect(s.timeline(i.id).map((e) => e.text)).toEqual(["opened", "open → mitigated", "mitigated → resolved"])
  expect(s.list({ status: "active" })).toHaveLength(0)
})

test("the incident being worked on is remembered, and a resolved one is let go", () => {
  const s = store()
  const i = s.open({ title: "x" })
  s.setActive(i.id)
  expect(s.active()?.id).toBe(i.id)
  s.setStatus(i.id, "resolved")
  expect(s.active()).toBeUndefined()
  s.setActive(undefined)
  expect(s.active()).toBeUndefined()
})

test("actions carry the hash of their audit line and the session that did them", () => {
  const s = store()
  const i = s.open({ title: "x" })
  s.event(i.id, { kind: "action", target: "pods/web-1", text: "delete: ok", audit_hash: "ab".repeat(32), session_id: "ses_1", detail: { ms: 12 } })
  const e = s.timeline(i.id).at(-1)!
  expect(e).toMatchObject({ kind: "action", target: "pods/web-1", session_id: "ses_1", detail: { ms: 12 } })
  expect(e.audit_hash).toHaveLength(64)
})

test("a to-do is per incident and can be ticked", () => {
  const s = store()
  const i = s.open({ title: "x" })
  const t = s.addTodo(i.id, "raise the memory limit")
  s.addTodo(i.id, "add an alert")
  s.toggleTodo(t.id)
  expect(s.todos(i.id).map((x) => [x.text, x.done])).toEqual([["add an alert", false], ["raise the memory limit", true]])
  expect(() => s.addTodo(i.id, " ")).toThrow()
})

test("similar incidents are found by what was written, and a title with search syntax does not break it", () => {
  const s = store()
  const old = s.open({ title: "payments pods OOMKilled after deploy" })
  s.update(old.id, { root_cause: "memory limit too low for the new image", summary: "raised the limit to 1Gi" })
  s.open({ title: "dns timeouts in the mesh" })
  const now = s.open({ title: "checkout pods OOMKilled again" })
  const hits = s.similar(now.title, { exclude: now.id })
  expect(hits[0]!.incident.id).toBe(old.id)
  expect(hits.some((h) => h.incident.title.includes("dns"))).toBe(false)
  expect(s.similar('")( AND OR * NEAR', {})).toEqual([]) // nothing searchable, and no error
  // what was learned later is searchable too
  s.event(old.id, { kind: "note", text: "the sidecar also leaks memory" })
  expect(s.similar("sidecar leaks").map((h) => h.incident.id)).toContain(old.id)
})

test("analytics: counts, mean time to resolve, and causes that come back", () => {
  const s = store()
  for (const [title, cause, ctx] of [["a", "bad config", "prod"], ["b", "Bad config", "prod"], ["c", "disk full", "stage"], ["d", "", "prod"]] as const) {
    const i = s.open({ title, context: ctx })
    s.update(i.id, { root_cause: cause })
  }
  const first = s.get(1)!
  s.db.query("UPDATE incident SET opened_at = ? WHERE id = ?").run(new Date(Date.now() - 3600_000).toISOString(), first.id)
  s.setStatus(first.id, "resolved")
  const st = s.stats()
  expect(st.total).toBe(4)
  expect(st.resolved).toBe(1)
  expect(Math.round(st.mttrMs! / 60_000)).toBe(60)
  expect(st.byContext[0]).toEqual(["prod", 3])
  expect(st.recurring).toEqual([["bad config", 2]]) // case-insensitive; a blank cause is not a cause
})

test("the post-mortem draft is built from the record", () => {
  const s = store()
  const i = s.open({ title: "checkout down", context: "prod", severity: "sev1" })
  s.update(i.id, { root_cause: "expired certificate", summary: "renewed it" })
  s.event(i.id, { kind: "action", target: "pods/ingress-1", text: "delete: ok", audit_hash: "cd".repeat(32) })
  s.addTodo(i.id, "alert 14 days before expiry")
  s.setStatus(i.id, "resolved")
  const md = s.postmortem(i.id)
  for (const part of ["# INC-0001: checkout down", "**Severity:** sev1", "expired certificate", "pods/ingress-1: delete: ok", "_audit cdcdcdcd_", "- [ ] alert 14 days before expiry", "**Resolved:**"]) expect(md).toContain(part)
})

test("the store migrates once, is private to its owner, and a second open keeps the data", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "hm-inc-")), "sub", "incidents.db")
  const a = openStore(file)
  a.open({ title: "kept" })
  a.close()
  const b = openStore(file)
  expect(b.list()).toHaveLength(1)
  expect((b.db.query("SELECT COUNT(*) AS n FROM schema_migration").get() as { n: number }).n).toBe(3)
  expect((statSync(file).mode & 0o777).toString(8)).toBe("600")
  b.close()
})
