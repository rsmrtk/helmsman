import { expect, test } from "bun:test"
import { Brain, pieces } from "./brain"
import { openStore } from "./incidents"

const mk = () => new Brain(openStore(":memory:"))

test("bronze is redacted at write: a secret never reaches the store", () => {
  const b = mk()
  b.ingest("session", "the db password=hunter2xyz was in the logs; host 10.1.2.3")
  const raw = (b.store.db.query("SELECT text FROM brain_raw").get() as { text: string }).text
  expect(raw).not.toContain("hunter2xyz")
  expect(raw).not.toContain("10.1.2.3")
})

test("distill makes silver pieces, drops duplicates, and is idempotent", () => {
  const b = mk()
  b.ingest("session", "Checkout pods were evicted because the memory limit was far too low.\n\n- raised the limit to 1Gi and redeployed the service\n\nok")
  b.ingest("session", "Checkout pods were evicted because the memory limit was far too low.") // the same finding again
  const r = b.distill()
  expect(r).toEqual({ raw: 2, added: 2, duplicates: 1 })
  expect(b.distill()).toEqual({ raw: 0, added: 0, duplicates: 0 })
  expect(b.overview()).toMatchObject({ silver: 2, gold: 0, bronze: 0 })
  expect(pieces("tiny")).toEqual([]) // a fragment is not knowledge
  expect(pieces("x".repeat(1500)).every((p) => p.length <= 701)).toBe(true)
})

test("an answer is labelled with its tier, gold first, and goldOnly leaves silver out", async () => {
  const b = mk()
  b.learn("Evicted pods after a deploy usually mean the memory limit is too low for the new image.")
  const inc = b.store.open({ title: "checkout pods evicted after deploy" })
  b.store.update(inc.id, { root_cause: "memory limit too low" })
  let r = await b.recall("pods evicted memory limit", undefined)
  expect(r.hits.map((h) => h.tier)).toEqual(["silver", "silver"]) // nothing confirmed yet
  b.confirmIncident(inc.id, "ana")
  r = await b.recall("pods evicted memory limit", undefined)
  expect(r.hits[0]).toMatchObject({ tier: "gold", kind: "incident", ref: "INC-0001" })
  expect(r.hits[0]!.text).toContain("cause: memory limit too low")
  const gold = await b.recall("pods evicted memory limit", undefined, { goldOnly: true })
  expect(gold.hits.every((h) => h.tier === "gold")).toBe(true)
  expect(gold.hits).toHaveLength(1)
})

test("only a person promotes, and an incident without a cause cannot be confirmed", () => {
  const b = mk()
  b.learn("Always check the budget before draining a node in production.")
  const k = (b.store.db.query("SELECT id FROM knowledge").get() as { id: string }).id
  b.promote(k, "ana")
  expect(b.overview().gold).toBe(1)
  expect(() => b.promote(k)).toThrow("unconfirmed") // already gold
  const inc = b.store.open({ title: "x" })
  expect(() => b.confirmIncident(inc.id)).toThrow("without a root cause")
  expect(b.store.timeline(inc.id).some((e) => e.text.includes("confirmed"))).toBe(false)
})

test("the menu numbers, the last entry and the open to-dos", () => {
  const b = mk()
  expect(b.last()).toBeUndefined()
  const inc = b.store.open({ title: "dns timeouts" })
  b.store.addTodo(inc.id, "raise coredns replicas")
  b.store.event(inc.id, { kind: "note", text: "coredns pods restarting" })
  expect(b.last()!.what).toContain("INC-0001 note")
  expect(b.openTodos().map((t) => t.text)).toEqual(["raise coredns replicas"])
  expect(b.overview()).toMatchObject({ incidents: 1, open: 1, todosOpen: 1, confirmed: 0 })
})

test("gold is flagged when it is from another cluster or older than the TTL, and ranks below fresh in-scope gold", async () => {
  const b = mk()
  const mkGold = (title: string, context: string) => {
    const i = b.store.open({ title, context, namespace: "shop" })
    b.store.update(i.id, { root_cause: "memory limit too low for checkout" })
    b.confirmIncident(i.id, "me")
    return i
  }
  mkGold("checkout evicted oom", "prod-a")
  const old = mkGold("checkout evicted oom again", "prod-b")
  b.store.db.query("UPDATE incident SET confirmed_at = '2020-01-01T00:00:00Z' WHERE id = ?").run(old.id)
  const r = await b.recall("checkout evicted oom", undefined, { context: "prod-a", namespace: "shop" })
  const gold = r.hits.filter((h) => h.tier === "gold")
  expect(gold[0]!.note).toBeUndefined()
  expect(gold[1]!.note).toContain("other cluster")
  expect(gold[1]!.note).toContain("stale")
})
