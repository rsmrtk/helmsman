import { expect, test } from "bun:test"
import { blameFor, editable, emitYaml, exportObject, indexPath } from "./ws"

const deployment = {
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: {
    name: "psp",
    namespace: "ticketrush",
    uid: "u",
    resourceVersion: "123",
    annotations: { "meta.helm.sh/release-name": "ticketrush", note: "has: a colon and # a hash" },
    managedFields: [
      { manager: "helm", operation: "Update", time: "2026-12-10T05:32:50Z", fieldsV1: { "f:spec": { "f:replicas": {}, "f:template": { "f:spec": { "f:containers": { 'k:{"name":"psp"}': { "f:image": {}, "f:resources": { "f:limits": { "f:memory": {} } } } } } } } } },
      { manager: "kubectl-patch", operation: "Update", time: "2026-12-10T05:14:35Z", fieldsV1: { "f:spec": { "f:template": { "f:spec": { "f:containers": { 'k:{"name":"psp"}': { "f:resources": { "f:limits": { "f:memory": {} } } } } } } } } },
    ],
  },
  spec: {
    replicas: 1,
    template: { spec: { containers: [{ name: "psp", image: "repo/x:1", env: [{ name: "A", value: "true" }, { name: "B", value: "" }], resources: { limits: { memory: "64Mi" } }, args: ["--port", "8080", "a b"] }] } },
  },
  status: { replicas: 1 },
}

test("the file is valid YAML that reads back as the same object, with awkward strings, lists of maps and block text", () => {
  const obj = { a: "x", b: "true", c: "", d: "12", e: "has: colon", f: "multi\nline\n", g: "no newline at end\nsecond", h: { i: [1, "two", { k: "v", l: [{ m: 1 }] }], j: {}, n: [] }, "weird key": null, o: 1.5, p: false }
  const text = emitYaml(obj).map((l) => l.text).join("\n") + "\n"
  expect((globalThis as any).Bun.YAML.parse(text)).toEqual(obj)
})

test("the object a person edits has no status and no bookkeeping, but keeps the resource version", () => {
  const e = editable(deployment)
  expect(e.status).toBeUndefined()
  expect(e.metadata.managedFields).toBeUndefined()
  expect(e.metadata.resourceVersion).toBe("123")
})

test("a managed path becomes the index path of the same field in the object", () => {
  expect(indexPath(deployment, "spec.template.spec.containers[name=psp].resources.limits.memory")).toBe("spec.template.spec.containers[0].resources.limits.memory")
  expect(indexPath(deployment, "spec.template.spec.containers[name=nope].image")).toBeUndefined()
})

test("the lines of the memory limit are marked as written by a hand, the image by the release, and the file says who", () => {
  const info = exportObject("deployments", deployment)
  const lines = info.text.split("\n")
  const mark = (needle: string) => info.marks.find((m) => lines[m.line - 1]!.includes(needle))
  expect(mark("memory: 64Mi")).toMatchObject({ kind: "hand", who: "kubectl-patch" })
  expect(mark("image:")).toMatchObject({ kind: "release", who: "helm" })
  expect(info.release).toBe("ticketrush")
  expect(info.handFields).toEqual(["containers[psp].resources.limits.memory"])
  expect(info.file).toBe("deployments/psp.yaml")
})

test("a block text is marked once, on its first line", () => {
  const cm = { kind: "ConfigMap", metadata: { name: "c", managedFields: [{ manager: "kubectl-edit", operation: "Update", time: "2026-12-10T05:00:00Z", fieldsV1: { "f:data": { "f:a.txt": {} } } }] }, data: { "a.txt": "l1\nl2\nl3\n" } }
  const lines = emitYaml(editable(cm))
  expect(blameFor(cm, lines)).toHaveLength(1)
})

test("a line a hand changed shows what the chart says for it, or that the chart has no such field", () => {
  const chart = { spec: { template: { spec: { containers: [{ name: "psp", resources: { limits: { memory: "128Mi" } } }] } } } }
  const info = exportObject("deployments", deployment, chart)
  const lines = info.text.split("\n")
  expect(info.marks.find((m) => lines[m.line - 1]!.includes("memory: 64Mi"))?.chart).toBe("128Mi")
  const missing = exportObject("deployments", deployment, { spec: {} })
  expect(missing.marks.find((m) => lines[m.line - 1]!.includes("memory: 64Mi"))?.chart).toBe("(not in the chart)")
  expect(exportObject("deployments", deployment).marks.find((m) => lines[m.line - 1]!.includes("memory: 64Mi"))?.chart).toBeUndefined() // no chart: nothing to compare
})

test("a field written at the moment the object was made is a creation, and a change after a kubectl apply shows what was applied", () => {
  const made = { kind: "ConfigMap", metadata: { name: "c", creationTimestamp: "2026-12-09T13:44:34Z", managedFields: [{ manager: "kubectl-client-side-apply", operation: "Update", time: "2026-12-09T13:44:34Z", fieldsV1: { "f:data": { "f:k": {} } } }] }, data: { k: "v" } }
  const m = exportObject("configmaps", made).marks[0]!
  expect([m.kind, m.created, m.chart, m.was]).toEqual(["hand", true, undefined, undefined])
  const edited = { kind: "ConfigMap", metadata: { name: "c", creationTimestamp: "2026-12-09T13:44:34Z", annotations: { "kubectl.kubernetes.io/last-applied-configuration": JSON.stringify({ data: { k: "before" } }) }, managedFields: [{ manager: "kubectl-edit", operation: "Update", time: "2026-12-09T15:00:00Z", fieldsV1: { "f:data": { "f:k": {} } } }] }, data: { k: "after" } }
  const e = exportObject("configmaps", edited).marks[0]!
  expect([e.created, e.was]).toEqual([undefined, "before"])
})

import { baselineFor, diffLeaves } from "./ws"

const hand = { kind: "Deployment", metadata: { name: "psp", namespace: "t", annotations: { "meta.helm.sh/release-name": "ticketrush" }, managedFields: [
  { manager: "helm", operation: "Update", time: "2026-12-10T05:32:50Z", fieldsV1: { "f:spec": { "f:replicas": {}, "f:strategy": { "f:type": {} }, "f:template": { "f:spec": { "f:containers": { 'k:{"name":"psp"}': { "f:image": {}, "f:resources": { "f:limits": { "f:memory": {} } } } } } } } } },
  { manager: "kubectl-patch", operation: "Update", time: "2026-12-10T05:14:35Z", fieldsV1: { "f:spec": { "f:strategy": { "f:type": {} }, "f:template": { "f:spec": { "f:containers": { 'k:{"name":"psp"}': { "f:resources": { "f:limits": { "f:memory": {} } } } } } } } } },
] }, spec: { replicas: 1, strategy: { type: "Recreate" }, template: { spec: { containers: [{ name: "psp", image: "repo/x:1", resources: { limits: { memory: "64Mi" } } }] } } } }
const chartObj = { spec: { replicas: 1, strategy: { type: "RollingUpdate" }, template: { spec: { containers: [{ name: "psp", image: "repo/x:1", resources: { limits: { memory: "128Mi" } } }] } } } }

test("the left side of a drifted object is the live text with only the hand's fields put back to the chart's values", () => {
  const b = baselineFor(hand, chartObj, undefined, { current: "6" })!
  const live = exportObject("deployments", hand).text.split("\n")
  const base = b.text.split("\n")
  expect(b.count).toBe(2)
  expect(b.label).toContain("revision 6")
  expect(base.length).toBe(live.length) // the same lines, so the diff is line for line
  const changed = live.map((l, i) => [l, base[i]]).filter(([l, r]) => l !== r)
  expect(changed).toEqual([["    type: Recreate", "    type: RollingUpdate"], ["            memory: 64Mi", "            memory: 128Mi"]])
})

test("a value that is the same as the chart's is not a difference, and an object without a source of truth has no left side", () => {
  const same = { ...hand, spec: { ...hand.spec, strategy: { type: "RollingUpdate" }, template: { spec: { containers: [{ name: "psp", image: "repo/x:1", resources: { limits: { memory: "128Mi" } } }] } } } }
  expect(baselineFor(same, chartObj)).toBeUndefined()
  expect(baselineFor(hand)).toBeUndefined()
})

test("what kubectl apply last sent is the left side for a change made after it; a field a hand added is absent on the left", () => {
  const cm = { kind: "ConfigMap", metadata: { name: "c", creationTimestamp: "2026-12-09T13:00:00Z", annotations: { "kubectl.kubernetes.io/last-applied-configuration": JSON.stringify({ data: { k: "before" } }) }, managedFields: [
    { manager: "kubectl-edit", operation: "Update", time: "2026-12-09T15:00:00Z", fieldsV1: { "f:data": { "f:k": {}, "f:extra": {} } } }] }, data: { k: "after", extra: "added" } }
  const b = baselineFor(cm)!
  expect(b.label).toBe("what kubectl apply last sent")
  expect(b.text).toContain("k: before")
  expect(b.text).not.toContain("extra")
})

test("for what the last release changed the left side is the previous revision", () => {
  const rel = { kind: "Deployment", metadata: { name: "psp", annotations: { "meta.helm.sh/release-name": "r" }, managedFields: [{ manager: "helm", operation: "Update", time: "2026-12-10T05:00:00Z", fieldsV1: { "f:spec": { "f:replicas": {} } } }] }, spec: { replicas: 3 } }
  const b = baselineFor(rel, { spec: { replicas: 3 } }, { spec: { replicas: 1 } }, { previous: "5" })!
  expect(b.label).toContain("previous revision 5")
  expect(b.text).toContain("replicas: 1")
})

test("differences are found by path, lists matched by name", () => {
  expect(diffLeaves({ a: [{ name: "x", v: 1 }, { name: "y", v: 2 }] }, { a: [{ name: "y", v: 3 }, { name: "x", v: 1 }] })).toEqual([{ path: "a[name=y].v", a: 2, b: 3 }])
  expect(diffLeaves({ k: 1 }, { k: 1 })).toEqual([])
})
