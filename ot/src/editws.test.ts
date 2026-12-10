import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { changedFiles, metaPath, sessionDir, writeSession } from "./editws"

const dep = { kind: "Deployment", apiVersion: "apps/v1", metadata: { name: "psp", namespace: "t", resourceVersion: "1", managedFields: [] }, spec: { replicas: 1 } }
const secret = { kind: "Secret", metadata: { name: "s", namespace: "t" }, data: { k: "dg==" } }

test("a session writes one file per object in a folder per kind, never a secret, and a meta file for the editor", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hm-ws-")), "t")
  const { infos, meta } = writeSession(dir, "ctx", "t", [dep, secret])
  expect(infos.map((i) => i.file)).toEqual(["deployments/psp.yaml"])
  expect(readFileSync(join(dir, "deployments/psp.yaml"), "utf8")).toContain("replicas: 1")
  expect(existsSync(join(dir, "secrets"))).toBe(false)
  expect(JSON.parse(readFileSync(metaPath(dir), "utf8"))).toEqual(JSON.parse(JSON.stringify(meta)))
})

test("only the files a person changed come back, and a deleted file is not an instruction", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hm-ws-")), "t")
  const second = { ...dep, metadata: { ...dep.metadata, name: "other" } }
  const { infos } = writeSession(dir, "ctx", "t", [dep, second])
  expect(changedFiles(dir, infos)).toEqual([])
  writeFileSync(join(dir, "deployments/psp.yaml"), readFileSync(join(dir, "deployments/psp.yaml"), "utf8").replace("replicas: 1", "replicas: 2"))
  const changed = changedFiles(dir, infos)
  expect(changed.map((c) => c.info.name)).toEqual(["psp"])
  expect(changed[0]!.edited).toContain("replicas: 2")
})

test("the session folder is per cluster and namespace, under the cache", () => {
  expect(sessionDir("c1", "ns", "/home/u")).toContain("hm/ws/c1/ns")
})

import { syncSession } from "./editws"

const cm = (name: string, value: string, rv = "1") => ({ kind: "ConfigMap", apiVersion: "v1", metadata: { name, namespace: "t", resourceVersion: rv, managedFields: [] }, data: { k: value } })
const place = (o: any) => `G/${String(o.kind).toLowerCase()}/${o.metadata.name}.yaml`

test("a live session: new objects appear, changed ones follow the cluster, ones that stop being changes leave, and the meta file says so", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hm-sync-")), "s")
  const session = writeSession(dir, "ctx", "all", [cm("a", "one"), cm("b", "one")], [], place)
  const r = syncSession(session, [cm("a", "two", "5"), cm("c", "one")], [], place)
  expect(r.added).toEqual(["G/configmap/c.yaml"])
  expect(r.updated).toEqual(["G/configmap/a.yaml"])
  expect(r.removed).toEqual(["G/configmap/b.yaml"])
  expect(readFileSync(join(dir, "G/configmap/a.yaml"), "utf8")).toContain("k: two")
  expect(existsSync(join(dir, "G/configmap/b.yaml"))).toBe(false)
  const meta = JSON.parse(readFileSync(metaPath(dir), "utf8"))
  expect(Object.keys(meta.files).sort()).toEqual(["G/configmap/a.yaml", "G/configmap/c.yaml"])
  expect(meta.seq).toBe(1)
})

test("a change of the object's version alone is not a change, and nothing is rewritten for it", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hm-sync-")), "s")
  const session = writeSession(dir, "ctx", "all", [cm("a", "one", "1")], [], place)
  expect(syncSession(session, [cm("a", "one", "99")], [], place).updated).toEqual([])
})

test("a file with edits in it is never overwritten: it is called stale when the cluster moved, and it stays when it stops being a change", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hm-sync-")), "s")
  const session = writeSession(dir, "ctx", "all", [cm("a", "one"), cm("b", "one")], [], place)
  for (const f of ["a", "b"]) writeFileSync(join(dir, `G/configmap/${f}.yaml`), readFileSync(join(dir, `G/configmap/${f}.yaml`), "utf8").replace("k: one", "k: mine"))
  const r = syncSession(session, [cm("a", "two")], [], place) // a changed in the cluster, b is no longer in the set
  expect(r.stale).toEqual(["G/configmap/a.yaml"])
  expect(r.removed).toEqual([])
  expect(readFileSync(join(dir, "G/configmap/a.yaml"), "utf8")).toContain("k: mine")
  expect(existsSync(join(dir, "G/configmap/b.yaml"))).toBe(true)
  expect(JSON.parse(readFileSync(metaPath(dir), "utf8")).stale).toEqual(["G/configmap/a.yaml"])
})

test("a group with nothing left in it leaves the tree", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hm-sync-")), "s")
  const session = writeSession(dir, "ctx", "all", [cm("a", "one")], [], place)
  syncSession(session, [], [], place)
  expect(existsSync(join(dir, "G"))).toBe(false)
})

import { origDir } from "./editws"
test("every file is also kept as hm wrote it, for the editor's margin: renewed when the cluster moves under an untouched file, never under an edited one", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hm-orig-")), "s")
  const session = writeSession(dir, "ctx", "all", [cm("a", "one"), cm("b", "one")], [], place)
  const orig = (f: string) => readFileSync(join(origDir(dir), `G/configmap/${f}.yaml`), "utf8")
  expect(orig("a")).toBe(readFileSync(join(dir, "G/configmap/a.yaml"), "utf8"))
  writeFileSync(join(dir, "G/configmap/b.yaml"), readFileSync(join(dir, "G/configmap/b.yaml"), "utf8").replace("k: one", "k: mine"))
  syncSession(session, [cm("a", "two"), cm("b", "two")], [], place)
  expect(orig("a")).toContain("k: two") // untouched: follows the cluster
  expect(orig("b")).toContain("k: one") // edited: still what you started from
  syncSession(session, [], [], place)
  expect(existsSync(join(origDir(dir), "G/configmap/a.yaml"))).toBe(false) // gone with its file
})

import { pendingEntries } from "./editws"
import { pendingBetween, manifestObjects } from "./charts"
test("what is not released yet is written as read-only files with the deployed text as their red side, and is never applied", () => {
  const manifest = (r: number) => `---\napiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: psp\n  namespace: t\nspec:\n  replicas: ${r}\n`
  const pending = pendingBetween(manifestObjects(manifest(1)), manifestObjects(manifest(2)), "t")
  const extra = pendingEntries(pending, { release: "rel", namespace: "t", path: "/charts/x" }, "6")
  const dir = join(mkdtempSync(join(tmpdir(), "hm-pend-")), "s")
  const session = writeSession(dir, "ctx", "all", [], [], undefined, undefined, undefined, undefined, extra)
  expect(session.infos.map((i) => i.file)).toEqual(["Pending/deployment/psp@t.yaml"])
  expect(readFileSync(join(dir, "Pending/deployment/psp@t.yaml"), "utf8")).toContain("replicas: 2") // what the next release makes
  expect(readFileSync(join(`${dir}.base`, "Pending/deployment/psp@t.yaml"), "utf8")).toContain("replicas: 1") // what is deployed
  const meta = JSON.parse(readFileSync(metaPath(dir), "utf8"))
  expect(meta.files["Pending/deployment/psp@t.yaml"].pending.command).toBe("helm upgrade rel /charts/x -n t --reuse-values")
  writeFileSync(join(dir, "Pending/deployment/psp@t.yaml"), "tampered\n")
  expect(changedFiles(dir, session.infos)).toEqual([]) // read-only: not an edit to apply
})
