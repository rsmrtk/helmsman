import { expect, test } from "bun:test"
import { hintLine, hintsFor } from "./hints"

const keys = (h: ReturnType<typeof hintsFor>) => h.map((x) => x.key)
const text = (h: ReturnType<typeof hintsFor>) => h.map((x) => `${x.key} ${x.desc}`).join(" | ")

test("Enter says where it goes, per kind", () => {
  expect(text(hintsFor({ type: "table", kind: "deployments" }))).toContain("enter replica sets")
  expect(text(hintsFor({ type: "table", kind: "services" }))).toContain("enter endpoint slices")
  expect(text(hintsFor({ type: "table", kind: "ingresses" }))).toContain("enter services")
  expect(text(hintsFor({ type: "table", kind: "pods" }))).toContain("enter containers")
})

test("the keys that used to live only in the help screen are on the page that needs them", () => {
  expect(keys(hintsFor({ type: "table", kind: "services" }))).toEqual(expect.arrayContaining(["t", "f", "space"]))
  expect(keys(hintsFor({ type: "table", kind: "secrets" }))).toContain("x")
  expect(keys(hintsFor({ type: "table", kind: "deployments" }))).toEqual(expect.arrayContaining(["s", "r", "u", "l"]))
  expect(keys(hintsFor({ type: "table", kind: "pods" }))).toEqual(expect.arrayContaining(["l", "L", "x", "J"]))
})

test("a change key says it needs :rw while you are read-only, and not otherwise", () => {
  expect(text(hintsFor({ type: "table", kind: "deployments" }, { readOnly: true }))).toContain("scale / масштаб (:rw)")
  expect(text(hintsFor({ type: "table", kind: "deployments" }, { readOnly: false }))).not.toContain(":rw")
})

test("the pages above the lists, the cluster picker and text pages each have their own", () => {
  expect(text(hintsFor({ type: "table", kind: "nshome" }))).toContain("enter open")
  expect(text(hintsFor({ type: "table", kind: "contexts" }))).toContain("use this cluster")
  expect(text(hintsFor({ type: "text", name: "logs" }, { selecting: true }))).toContain("copy selection")
  expect(text(hintsFor({ type: "text", name: "logs" }))).toContain("copy all")
  expect(text(hintsFor({ type: "text", name: "triage" }))).toContain("enter open it")
})

test("the line is cut on a whole hint, never in the middle of one", () => {
  const all = hintsFor({ type: "table", kind: "deployments" })
  const cut = hintLine(all, 50)
  expect(cut.length).toBeLessThan(all.length)
  expect(cut.length).toBeGreaterThan(0)
  expect(cut.reduce((n, h) => n + h.key.length + 1 + h.desc.length + 3, 0)).toBeLessThanOrEqual(50)
  expect(hintLine(all, 500)).toEqual(all)
  expect(hintLine(all, 1).length).toBe(1) // always at least one
})

test("the secret page says its buttons are there", () => {
  expect(text(hintsFor({ type: "text", name: "secretd" }))).toContain("Show click to reveal a value")
})

import { hintsFor as hintsForLogs } from "./hints"
test("a logs page names the keys that switch container, previous run and line count", () => {
  const keys = hintsForLogs({ type: "text", name: "logs", logCtx: {} }).map((h) => h.key)
  expect(keys).toContain("[ ]")
  expect(keys).toContain("p")
  expect(keys).toContain("t")
})

test("every hint is in English and Ukrainian together", () => {
  expect(text(hintsFor({ type: "table", kind: "deployments" }))).toContain("scale / масштаб")
  expect(text(hintsFor({ type: "table", kind: "deployments" }, { readOnly: true }))).toContain("scale / масштаб (:rw)")
  expect(text(hintsFor({ type: "table", kind: "pods" }))).toContain("logs / логи")
})
