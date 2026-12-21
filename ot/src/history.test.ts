import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { forget, isLeaderLease, changedIn, historyFile, KEEP, linesChanged, record, versionsOf } from "./history"

const svc = (ranges: string, rv = "1") => ({ kind: "Service", metadata: { name: "a", namespace: "t", resourceVersion: rv }, spec: { loadBalancerSourceRanges: [ranges] } })
const root = () => mkdtempSync(join(tmpdir(), "hm-hist-"))
const DAY = 24 * 3600_000

test("a quiet object keeps one version, even when only its resource version moves", () => {
  const r = root()
  record(r, svc("1.1.1.1/32", "1"), 1000)
  const v = record(r, svc("1.1.1.1/32", "2"), 2000)
  expect(v.length).toBe(1)
  expect(changedIn(v, 3000, DAY)).toBe(false)
})

test("a change adds a version, newest first, and counts as changed only inside the window", () => {
  const r = root()
  record(r, svc("1.1.1.1/32"), 1000)
  const v = record(r, svc("2.2.2.2/32"), 5000)
  expect(v).toEqual([5000, 1000])
  const texts = versionsOf(r, svc("x"), v)
  expect(texts[1].text).toContain("1.1.1.1/32")
  expect(changedIn(v, 6000, DAY)).toBe(true)
  expect(changedIn(v, 5000 + 2 * DAY, DAY)).toBe(false)
  expect(linesChanged(texts[1].text, texts[0].text)).toBe(2)
})

test("only the newest KEEP versions stay", () => {
  const r = root()
  for (let i = 0; i < KEEP + 5; i++) record(r, svc(`10.0.0.${i}/32`), 1000 + i)
  expect(record(r, svc("10.0.0.0/32"), 9000).length).toBe(KEEP)
})

test("a past version has a file name with the day and the time", () => {
  expect(historyFile(svc("x"), Date.parse("2026-12-21T10:52:07")).replace(/ GMT.*/, "")).toBe("History/service/a@t/20261221 10:52:07")
})

test("a leader-election object is recognised, and what was kept for it can be dropped", () => {
  const lease = { kind: "ConfigMap", metadata: { name: "istio-leader", namespace: "i", annotations: { "control-plane.alpha.kubernetes.io/leader": "{}" } } }
  expect(isLeaderLease(lease)).toBe(true)
  expect(isLeaderLease(svc("x"))).toBe(false)
  const r = root()
  record(r, lease, 1000)
  forget(r, lease)
  expect(record(r, lease, 2000)).toEqual([2000])
})
