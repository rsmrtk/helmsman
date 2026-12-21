import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { clearClusters, emptyKubeconfig, parseRmArgs, stamp } from "./rm"

const CONFIG = `apiVersion: v1
kind: Config
current-context: dead
preferences:
  colors: true
clusters:
  - {name: dead, cluster: {server: "https://dead.example.com"}}
users:
  - {name: u, user: {token: abc}}
contexts:
  - {name: dead, context: {cluster: dead, user: u}}
  - {name: dead2, context: {cluster: dead, user: u}}
`

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "hm-rm-"))
  const kubeconfig = path.join(dir, "config")
  const cacheDir = path.join(dir, "cache", "hm")
  writeFileSync(kubeconfig, CONFIG)
  mkdirSync(path.join(cacheDir, "index"), { recursive: true })
  writeFileSync(path.join(cacheDir, "index", "dead.json"), "{}")
  return { dir, kubeconfig, cacheDir }
}

test("emptyKubeconfig keeps the file's shape and preferences, drops every cluster", () => {
  const out = emptyKubeconfig({ apiVersion: "v1", kind: "Config", preferences: { colors: true }, clusters: [1], users: [1], contexts: [1], "current-context": "x" })
  expect(out).toEqual({ apiVersion: "v1", kind: "Config", preferences: { colors: true }, clusters: [], users: [], contexts: [], "current-context": "" })
  expect(emptyKubeconfig({}).kind).toBe("Config")
})

test("a dry run reports and changes nothing", () => {
  const t = setup()
  const r = clearClusters({ dryRun: true, kubeconfig: t.kubeconfig, cacheDir: t.cacheDir })
  expect(r.contexts).toEqual(["dead", "dead2"])
  expect(r.cacheCleared).toBe(true)
  expect(readFileSync(t.kubeconfig, "utf8")).toBe(CONFIG)
  expect(existsSync(t.cacheDir)).toBe(true)
  expect(readdirSync(t.dir).filter((f) => f.includes("backup"))).toEqual([])
})

test("the real run copies the kubeconfig aside, empties it and clears the cache", () => {
  const t = setup()
  const r = clearClusters({ dryRun: false, kubeconfig: t.kubeconfig, cacheDir: t.cacheDir, now: new Date("2026-12-18T15:04:05Z") })
  expect(r.backup).toBe(`${t.kubeconfig}.hm-backup-20261218-150405`)
  expect(readFileSync(r.backup!, "utf8")).toBe(CONFIG) // the original, byte for byte
  const after = Bun.YAML.parse(readFileSync(t.kubeconfig, "utf8")) as any
  expect(after.contexts).toEqual([])
  expect(after.clusters).toEqual([])
  expect(after.users).toEqual([])
  expect(after["current-context"]).toBe("")
  expect(after.preferences).toEqual({ colors: true })
  expect(existsSync(t.cacheDir)).toBe(false)
})

test("an already empty kubeconfig is not rewritten and gets no backup", () => {
  const t = setup()
  clearClusters({ dryRun: false, kubeconfig: t.kubeconfig, cacheDir: t.cacheDir })
  const before = readdirSync(t.dir).length
  const r = clearClusters({ dryRun: false, kubeconfig: t.kubeconfig, cacheDir: t.cacheDir })
  expect(r.backup).toBeUndefined()
  expect(readdirSync(t.dir).length).toBe(before)
})

test("a missing kubeconfig and cache are not an error", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hm-rm-"))
  const r = clearClusters({ dryRun: false, kubeconfig: path.join(dir, "none"), cacheDir: path.join(dir, "nocache") })
  expect(r).toEqual({ kubeconfig: path.join(dir, "none"), contexts: [], cacheCleared: false })
})

test("a file that is not a kubeconfig is left alone", () => {
  const t = setup()
  writeFileSync(t.kubeconfig, "just text")
  expect(() => clearClusters({ dryRun: false, kubeconfig: t.kubeconfig, cacheDir: t.cacheDir })).toThrow("not a kubeconfig")
  expect(readFileSync(t.kubeconfig, "utf8")).toBe("just text")
})

test("arguments", () => {
  expect(parseRmArgs([])).toEqual({ yes: false, dryRun: false })
  expect(parseRmArgs(["-y", "--dry-run"])).toEqual({ yes: true, dryRun: true })
  expect(() => parseRmArgs(["--all"])).toThrow("unknown argument")
  expect(stamp(new Date("2026-01-02T03:04:05Z"))).toBe("20260102-030405")
})
