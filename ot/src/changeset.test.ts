import { expect, test } from "bun:test"
import { changeFile, changeSet, groupOf } from "./changeset"
import { writeSession } from "./editws"
import { mkdtempSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const NOW = Date.parse("2026-12-10T06:00:00Z")
const DAY = 24 * 3600_000
const mf = (manager: string, time: string, f: any) => ({ manager, operation: "Update", time, fieldsV1: f })
const obj = (kind: string, name: string, ns: string, managedFields: any[], helm = false) => ({ kind, metadata: { name, namespace: ns, ...(helm ? { annotations: { "meta.helm.sh/release-name": "ticketrush" } } : {}), managedFields }, spec: {} })
const helmWrite = mf("helm", "2026-12-10T05:00:00Z", { "f:spec": { "f:ports": {} } })
const handWrite = mf("kubectl-patch", "2026-12-10T05:10:00Z", { "f:spec": { "f:selector": {} } })

const chartSvc = { spec: { selector: { app: "other" } } }
const liveSvc = (selector: object) => ({ ...obj("Service", "a", "t", [helmWrite, handWrite], true), spec: { selector } })

test("drifted means the value differs from the release's chart; the same value written by a hand is not a change", () => {
  expect(groupOf(liveSvc({ app: "a" }), NOW, DAY, chartSvc)).toBe("Drifted")
  expect(groupOf(liveSvc({ app: "other" }), NOW, DAY, chartSvc)).toBe("Helm") // equal to the chart: only the release's own recent write remains
  expect(groupOf(liveSvc({ app: "a" }), NOW, DAY)).toBe("Unverified") // no chart and no last apply to compare with: not claimed as drift, and not called clean either
})

test("an object kubectl created and nobody touched is not a change at all; one changed after creation is hands", () => {
  const created = obj("ConfigMap", "rds-ca", "t", [mf("kubectl-client-side-apply", "2026-12-10T04:00:00Z", { "f:data": { "f:k": {} } })])
  expect(groupOf({ ...created, metadata: { ...created.metadata, creationTimestamp: "2026-12-10T04:00:00Z" } }, NOW, DAY)).toBeUndefined()
  const edited = obj("ConfigMap", "b", "t", [mf("kubectl-edit", "2026-12-10T05:00:00Z", { "f:data": { "f:k": {} } })])
  expect(groupOf({ ...edited, metadata: { ...edited.metadata, creationTimestamp: "2026-12-01T00:00:00Z" } }, NOW, DAY)).toBe("Hands")
})

test("a release's recent write is helm, and what the release wrote long ago is nothing, drift apart", () => {
  const old = (t: string) => ({ ...helmWrite, time: t })
  expect(groupOf(obj("Deployment", "c", "t", [helmWrite], true), NOW, DAY)).toBe("Helm")
  expect(groupOf(obj("Deployment", "c", "t", [old("2026-12-01T05:00:00Z")], true), NOW, DAY)).toBeUndefined()
  expect(groupOf(obj("Node", "n", "", [mf("kubelet", "2026-12-10T05:00:00Z", { "f:spec": { "f:x": {} } })]), NOW, DAY)).toBeUndefined()
})

test("each object lands once, in the groups' order, as a file named by group, kind, name and namespace", () => {
  const set = changeSet([obj("Deployment", "psp", "t", [helmWrite], true), liveSvc({ app: "a" }), obj("Secret", "s", "t", [helmWrite], true)], NOW, DAY, (o) => (o.kind === "Service" ? chartSvc : undefined))
  expect(set.map((s) => changeFile(s.group, s.obj))).toEqual(["Drifted/service/a@t.yaml", "Helm/deployment/psp@t.yaml"])
})

test("the session is written in that layout, with the groups the editor's tree shows", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hm-ch-")), "changes")
  const set = changeSet([liveSvc({ app: "a" })], NOW, DAY, () => chartSvc)
  const byObj = new Map(set.map((s) => [s.obj, s.group]))
  const { meta } = writeSession(dir, "ctx", "all", set.map((s) => s.obj), [], (o) => changeFile(byObj.get(o)!, o), [{ dir: "Drifted", label: "Drifted changes", hl: "HmDrifted", count: 1 }])
  expect(existsSync(join(dir, "Drifted/service/a@t.yaml"))).toBe(true)
  expect(Object.keys(meta.files)).toEqual(["Drifted/service/a@t.yaml"])
  expect(meta.groups?.[0]?.count).toBe(1)
})

test("an object something syncs that nothing here can compare with, written by a hand, is unverified rather than clean", () => {
  const flux = { kind: "ConfigMap", metadata: { name: "f", namespace: "t", managedFields: [mf("kustomize-controller", "2026-12-10T05:00:00Z", { "f:data": { "f:k": {} } }), mf("kubectl-edit", "2026-12-10T05:30:00Z", { "f:data": { "f:k": {} } })] }, data: { k: "v" } }
  expect(groupOf(flux, NOW, DAY)).toBe("Unverified")
  expect(changeFile("Unverified", flux)).toBe("Unverified/configmap/f@t.yaml")
})
