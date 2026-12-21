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
  expect(groupOf(liveSvc({ app: "a" }), NOW, DAY)).toBe("Check") // no chart and no last apply to compare with: not claimed as drift, not called clean, and a selector is worth a look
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
  expect(set.map((s) => changeFile(s.group, s.obj))).toEqual(["Drifted/service/a@t.yaml", expect.stringMatching(/^Helm\/\d{8} \d\d:\d\d GMT[+-]\d+(:\d\d)?\/deployment\/psp@t\.yaml$/)])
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

test("an object nothing explains, but that hm saw change, is filed as Since, with the older version as its was and as a History file", async () => {
  const { previousVersion, historyFile } = await import("./history")
  const { historyEntries } = await import("./editws")
  const argoSvc = { kind: "Service", metadata: { name: "ing", namespace: "i", resourceVersion: "9", managedFields: [] }, spec: { loadBalancerSourceRanges: ["2.2.2.2/32"] } }
  const before = "kind: Service\nspec:\n  loadBalancerSourceRanges:\n    - 1.1.1.1/32\n"
  expect(groupOf(argoSvc, NOW, DAY)).toBeUndefined()
  previousVersion.set(argoSvc, { time: NOW - 1000, text: before, count: 2 })
  const set = changeSet([argoSvc], NOW, DAY, undefined, (o) => previousVersion.has(o))
  expect(set.map((s) => s.group)).toEqual(["Since"])
  const dir = join(mkdtempSync(join(tmpdir(), "hm-since-")), "s")
  const past = historyEntries([{ obj: argoSvc, versions: [{ time: NOW, text: "now" }, { time: NOW - 1000, text: before }] }], historyFile)
  const { meta, infos } = writeSession(dir, "ctx", "all", [argoSvc], [], (o) => changeFile("Since", o), undefined, undefined, undefined, past)
  expect(existsSync(join(dir + ".base", "Since/service/ing@i.yaml"))).toBe(true)
  expect(meta.files["Since/service/ing@i.yaml"].baseline?.label).toContain("what hm saw")
  expect(infos.filter((i) => i.file.startsWith("History/")).length).toBe(1)
  expect(infos.find((i) => i.source === "history")?.readonly).toBe(true)
})

test("a file says which fields each writer wrote, newest first", async () => {
  const { exportObject } = await import("./ws")
  const info = exportObject("services", liveSvc({ app: "a" }))
  expect(info.writes?.[0].who).toBe("kubectl-patch")
  expect(info.writes?.[0].fields).toContain("selector")
  expect(info.writes?.[1].who).toBe("helm")
  expect(info.writes?.[1].fields).toContain("ports")
})

test("the number beside Helm changes counts only the newest burst", async () => {
  const { lastBurstCount } = await import("./changeset")
  const at = (time: string) => ({ kind: "Deployment", metadata: { name: time, namespace: "t", managedFields: [mf("helm", time, { "f:spec": { "f:replicas": {} } })], annotations: { "meta.helm.sh/release-name": "r" } } })
  const set = [at("2026-12-10T05:00:00Z"), at("2026-12-10T05:01:00Z"), at("2026-12-10T05:20:00Z")].map((obj) => ({ group: "Helm" as const, obj }))
  expect(lastBurstCount(set)).toBe(1)
  expect(lastBurstCount(set.slice(0, 2))).toBe(2)
})

test("a hand change nothing can compare with is grey when harmless and red when it matters", () => {
  const argo = mf("argocd-controller", "2026-12-10T05:00:00Z", { "f:spec": { "f:replicas": {} } })
  const rel = { annotations: { "meta.helm.sh/release-name": "r" } }
  const restart = { kind: "Deployment", metadata: { name: "d", namespace: "t", ...rel, managedFields: [argo, mf("kubectl-rollout", "2026-12-10T05:10:00Z", { "f:spec": { "f:template": { "f:metadata": { "f:annotations": { "f:kubectl.kubernetes.io/restartedAt": {} } } } } })] } }
  expect(groupOf(restart, NOW, DAY)).toBe("Unverified")
  const ranges = (v: string[]) => ({ kind: "Service", metadata: { name: "s", namespace: "t", ...rel, managedFields: [argo, mf("kubectl-patch", "2026-12-10T05:10:00Z", { "f:spec": { "f:loadBalancerSourceRanges": {} } })] }, spec: { loadBalancerSourceRanges: v } })
  expect(groupOf(ranges(["45.89.89.255/32"]), NOW, DAY)).toBe("Unverified")
  expect(groupOf(ranges(["0.0.0.0/0"]), NOW, DAY)).toBe("Check")
  const image = { kind: "Deployment", metadata: { name: "d", namespace: "t", ...rel, managedFields: [argo, mf("kubectl-set", "2026-12-10T05:10:00Z", { "f:spec": { "f:template": { "f:spec": { "f:containers": { "k:{\"name\":\"a\"}": { "f:image": {} } } } } } })] } }
  expect(groupOf(image, NOW, DAY)).toBe("Check")
})
