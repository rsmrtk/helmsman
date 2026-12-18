import { expect, test } from "bun:test"
import { createCallGuard, isRead } from "./calls"

const never = () => new Promise<string>(() => {})
const later = (ms: number, v: string) => new Promise<string>((r) => setTimeout(() => r(v), ms))

test("the same read in flight is shared, a different one is not", async () => {
  const g = createCallGuard()
  let started = 0
  const fn = () => (started++, later(20, "ok"))
  const [a, b] = await Promise.all([g.call("c", ["get", "pods", "-A"], fn), g.call("c", ["get", "pods", "-A"], fn)])
  expect([a, b, started]).toEqual(["ok", "ok", 1])
  await g.call("c", ["get", "nodes"], fn)
  expect(started).toBe(2)
})

test("at most `limit` reads run at once", async () => {
  const g = createCallGuard({ limit: 2 })
  let live = 0, peak = 0
  const fn = () => (live++, (peak = Math.max(peak, live)), later(15, "x").finally(() => live--))
  await Promise.all([1, 2, 3, 4, 5].map((i) => g.call("c", ["get", `k${i}`], fn)))
  expect(peak).toBe(2)
})

test("a change is never merged or held back", async () => {
  const g = createCallGuard({ limit: 1 })
  expect(isRead(["delete", "pod", "x"])).toBe(false)
  let n = 0
  const fn = () => (n++, later(5, "done"))
  void g.call("c", ["get", "pods"], never) // occupies the only slot forever
  await Promise.all([g.call("c", ["scale", "d"], fn), g.call("c", ["scale", "d"], fn)])
  expect(n).toBe(2)
})

test("repeated timeouts hold the cluster off, with growing pauses, and one success resets it", async () => {
  let t = 1_000_000
  const g = createCallGuard({ now: () => t })
  const slow = () => Promise.reject(new Error("Unable to connect to the server: context deadline exceeded"))
  for (let i = 0; i < 3; i++) await g.call("c", ["get", `p${i}`], slow).catch(() => {})
  expect(g.heldOff("c")).toBeGreaterThan(0)
  await expect(g.call("c", ["get", "pods"], () => later(1, "never runs"))).rejects.toThrow(/not answering/)
  expect(await g.call("other", ["get", "pods"], () => later(1, "fine"))).toBe("fine") // another cluster is unaffected
  t += 6_000 // the pause is over: one read is let through
  await g.call("c", ["get", "pods"], slow).catch(() => {})
  expect(g.heldOff("c")).toBeGreaterThan(5_000) // and the next pause is longer
  t += 70_000
  expect(await g.call("c", ["get", "pods"], () => later(1, "back"))).toBe("back")
  expect(g.heldOff("c")).toBe(0)
})

test("an ordinary error (not found, forbidden) does not trip the breaker", async () => {
  const g = createCallGuard()
  for (let i = 0; i < 5; i++) await g.call("c", ["get", `x${i}`], () => Promise.reject(new Error('pods "x" not found'))).catch(() => {})
  expect(g.heldOff("c")).toBe(0)
})

import { createMemo, restFor } from "./calls"

test("memo keeps an answer for its ttl, shares it, and forgets a failure", async () => {
  let t = 0
  let n = 0
  const m = createMemo(1000, () => t)
  const ask = () => m.get("k", async () => String(++n))
  expect(await ask()).toBe("1")
  expect(await ask()).toBe("1")
  t = 1500
  expect(await ask()).toBe("2")
  const bad = createMemo(1000, () => t)
  await bad.get("x", () => Promise.reject(new Error("no"))).catch(() => {})
  await Promise.resolve()
  expect(await bad.get("x", async () => "ok")).toBe("ok")
})

test("a slow read rests as long as it took, within bounds", () => {
  expect(restFor(500)).toBe(4000)
  expect(restFor(30_000)).toBe(45_000)
  expect(restFor(120_000)).toBe(60_000)
})
