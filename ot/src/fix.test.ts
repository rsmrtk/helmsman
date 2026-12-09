import { expect, test } from "bun:test"
import { selectorCandidates, selectorPatch, selectorText } from "./fix"

const svc = (selector: Record<string, string>) => ({ metadata: { name: "checkout", namespace: "app" }, spec: { selector } })
const pod = (name: string, labels: Record<string, string>, ready = true) => ({ metadata: { name, namespace: "app", labels }, status: { conditions: [{ type: "Ready", status: ready ? "True" : "False" }] } })
const dep = (name: string, labels: Record<string, string>) => ({ kind: "Deployment", metadata: { name, namespace: "app" }, spec: { selector: { matchLabels: labels } } })

test("the workload named like the service comes first, with how many of its pods are ready", () => {
  const c = selectorCandidates(svc({ app: "checkout-v2" }), [pod("c-1", { app: "checkout" }), pod("i-1", { app: "inventory" })], [dep("inventory", { app: "inventory" }), dep("checkout", { app: "checkout" })])
  expect(c[0]!.selector).toEqual({ app: "checkout" })
  expect(c[0]!.from).toBe("deployment checkout")
  expect(c[0]!.ready).toBe(1)
  expect(c.length).toBe(2)
})

test("a selector that already is the workload's, and workloads without pods, are not offered", () => {
  expect(selectorCandidates(svc({ app: "checkout" }), [pod("c-1", { app: "checkout" })], [dep("checkout", { app: "checkout" })])).toEqual([])
  expect(selectorCandidates(svc({ app: "x" }), [], [dep("checkout", { app: "checkout" })])).toEqual([])
})

test("another namespace is never offered", () => {
  const other = { kind: "Deployment", metadata: { name: "checkout", namespace: "elsewhere" }, spec: { selector: { matchLabels: { app: "checkout" } } } }
  expect(selectorCandidates(svc({ app: "x" }), [pod("c-1", { app: "checkout" })], [other])).toEqual([])
})

test("the patch replaces the whole selector", () => {
  expect(JSON.parse(selectorPatch({ app: "checkout" }))).toEqual([{ op: "replace", path: "/spec/selector", value: { app: "checkout" } }])
  expect(selectorText({ app: "checkout", tier: "web" })).toBe("app=checkout,tier=web")
})
