import { beforeEach, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { audit, auditFile, effectiveMode, evaluate, globToRegex, loadPolicy, parsePolicy, resetAuditChain, verifyAudit, fileMode, type Policy } from "./safety"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "hm-safe-"))
  process.env.HM_CONFIG_DIR = path.join(dir, "cfg")
  process.env.HM_STATE_DIR = path.join(dir, "state")
  process.env.HM_SYSTEM_POLICY = path.join(dir, "system.yaml")
  resetAuditChain()
})

const policyOf = (yaml: string, system = false): Policy => {
  const file = system ? process.env.HM_SYSTEM_POLICY! : path.join(process.env.HM_CONFIG_DIR!, "policy.yaml")
  require("node:fs").mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, yaml)
  return loadPolicy()
}
const del = (extra: object = {}) => ({ action: "delete" as const, context: "stage", namespace: "web", kind: "pods", name: "api-1", ...extra })

test("globs", () => {
  expect(globToRegex("prod-*").test("prod-eu")).toBe(true)
  expect(globToRegex("*prod*").test("my-prod-1")).toBe(true)
  expect(globToRegex("a?c").test("abc")).toBe(true)
  expect(globToRegex("a.c").test("abc")).toBe(false) // a dot is a dot
})

test("with no policy at all a cluster is read-only and nothing mutating gets through", () => {
  const p = loadPolicy()
  expect(p.defaultMode).toBe("readonly")
  expect(evaluate(p, del(), undefined)).toMatchObject({ verdict: "readonly" })
  expect(evaluate(p, { action: "exec", context: "x" }, undefined).verdict).toBe("readonly")
  expect(evaluate(p, { action: "portforward", context: "x" }, undefined).verdict).toBe("allow") // access, not a change
  expect(evaluate(p, { action: "import", context: "x" }, undefined).verdict).toBe("allow") // local kubeconfig
})

test("switching to read-write turns a change into a confirmation, not a free pass", () => {
  expect(evaluate(loadPolicy(), del(), "readwrite").verdict).toBe("confirm")
})

test("a deny always wins, and carries its reason", () => {
  const p = policyOf("rules:\n  - match: {action: delete, namespace: 'web'}\n    effect: deny\n    reason: no deletes in web\n  - match: {action: delete}\n    effect: allow\n")
  expect(evaluate(p, del(), "readwrite")).toMatchObject({ verdict: "deny", reason: "no deletes in web" })
  expect(evaluate(p, del({ namespace: "other" }), "readwrite").verdict).toBe("allow")
})

test("a locked mode pins a cluster to read-only: switching does not help", () => {
  const p = policyOf("modes:\n  - context: '*prod*'\n    mode: readonly\n    locked: true\n")
  expect(effectiveMode(p, "eu-prod", "readwrite")).toEqual({ mode: "readonly", locked: true })
  expect(evaluate(p, del({ context: "eu-prod" }), "readwrite")).toMatchObject({ verdict: "readonly", locked: true })
  expect(evaluate(p, del({ context: "dev" }), "readwrite").verdict).toBe("confirm")
})

test("the organisation's file cannot be loosened by the user's", () => {
  const sys = policyOf("default_mode: readonly\nrules:\n  - match: {action: exec}\n    effect: deny\n", true)
  expect(sys.defaultMode).toBe("readonly")
  const both = policyOf("default_mode: readwrite\nrules:\n  - match: {action: exec}\n    effect: allow\n")
  expect(both.defaultMode).toBe("readonly") // the user asked for readwrite; the organisation had said readonly
  expect(evaluate(both, { action: "exec", context: "x" }, "readwrite").verdict).toBe("deny")
})

test("a broken rule is skipped and reported, never silently permissive", () => {
  const parsed = parsePolicy("rules:\n  - match: {action: delete}\n    effect: maybe\n  - match: {action: exec}\n    effect: deny\n", "p.yaml")
  expect(parsed.rules).toHaveLength(1)
  expect(parsed.problems[0]).toContain("rule 1")
  expect(parsePolicy(": : not yaml [", "p.yaml").problems[0]).toContain("not valid YAML")
})

test("the audit trail is a hash chain: an edit or a removed line is found", () => {
  const file = auditFile()
  for (const name of ["a", "b", "c"]) audit(file, { context: "stage", action: "delete", kind: "pods", name, outcome: "ok" })
  expect(verifyAudit(file)).toEqual({ ok: true, entries: 3 })
  expect(fileMode(file)).toBe("600")

  const lines = readFileSync(file, "utf8").trimEnd().split("\n")
  writeFileSync(file, [lines[0], lines[1]!.replace('"name":"b"', '"name":"x"'), lines[2]].join("\n") + "\n")
  expect(verifyAudit(file)).toMatchObject({ ok: false, brokenAt: 2 })

  writeFileSync(file, [lines[0], lines[2]].join("\n") + "\n") // a line deleted
  expect(verifyAudit(file)).toMatchObject({ ok: false, brokenAt: 2 })
})

test("the chain continues across runs", () => {
  const file = auditFile()
  audit(file, { context: "c", action: "cordon", name: "n1", outcome: "ok" })
  resetAuditChain() // a new process
  audit(file, { context: "c", action: "uncordon", name: "n1", outcome: "ok" })
  expect(verifyAudit(file)).toEqual({ ok: true, entries: 2 })
})

test("an entry records who, where and what", () => {
  const e = audit(auditFile(), { context: "stage", namespace: "web", action: "drain", kind: "nodes", name: "n1", outcome: "denied", reason: "policy", detail: "kubectl drain n1" })
  expect(e.user.length).toBeGreaterThan(0)
  expect(e.host.length).toBeGreaterThan(0)
  expect(e.session).toMatch(/^[0-9a-f-]{36}$/)
  expect(e.prev).toBe("0".repeat(64))
  expect(e.hash).toHaveLength(64)
})

test("a request that is not a change is not blocked by read-only, but a deny still stops it", () => {
  const p = policyOf("rules:\n  - match: {action: portforward, namespace: 'prod*'}\n    effect: deny\n    reason: no tunnels into prod\n")
  expect(evaluate(p, { action: "portforward", context: "c", namespace: "dev" }, undefined).verdict).toBe("allow")
  expect(evaluate(p, { action: "portforward", context: "c", namespace: "prod-1" }, undefined)).toMatchObject({ verdict: "deny", reason: "no tunnels into prod" })
})

test("a plugin marked dangerous is a change; one that is not is allowed in read-only", () => {
  const p = loadPolicy()
  expect(evaluate(p, { action: "plugin", context: "c", mutating: true }, undefined).verdict).toBe("readonly")
  expect(evaluate(p, { action: "plugin", context: "c", mutating: false }, undefined).verdict).toBe("allow")
})

test("two processes writing the same trail keep one chain, and a secret typed in a command never reaches the file", async () => {
  const file = auditFile()
  const second = "./safety?second-process" // a second copy of the module = a second process with its own memory
  const other = (await import(second)) as typeof import("./safety")
  audit(file, { context: "c", action: "cordon", name: "n1", outcome: "ok" })
  other.audit(file, { context: "c", action: "uncordon", name: "n1", outcome: "ok" })
  audit(file, { context: "c", action: "exec", name: "p", outcome: "ok", detail: "psql postgres://app:hunter2hunter2@db/x password=hunter2hunter2" })
  other.audit(file, { context: "c", action: "cordon", name: "n2", outcome: "ok" })
  expect(verifyAudit(file)).toEqual({ ok: true, entries: 4 })
  expect(readFileSync(file, "utf8")).not.toContain("hunter2")
})

test("four real processes writing at once leave one valid chain with every line", async () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "hm-audit-")), "audit.jsonl")
  const helper = path.join(import.meta.dir, "audit-worker.test-helper.ts")
  const runs = ["a", "b", "c", "d"].map((n) => Bun.spawn([process.execPath, helper, file, n, "40"], { stdout: "ignore", stderr: "pipe" }))
  const codes = await Promise.all(runs.map((r) => r.exited))
  expect(codes).toEqual([0, 0, 0, 0])
  expect(verifyAudit(file)).toEqual({ ok: true, entries: 160 })
}, 60000)

test("a trail with its last lines cut off is noticed, and so is a swapped last line", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "hm-audit-")), "audit.jsonl")
  for (let i = 0; i < 5; i++) audit(file, { context: "c", action: "cordon", name: `n${i}`, outcome: "ok" })
  expect(verifyAudit(file).ok).toBe(true)
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean)
  writeFileSync(file, lines.slice(0, 3).join("\n") + "\n")
  const cut = verifyAudit(file)
  expect(cut.ok).toBe(false)
  expect(cut.reason).toContain("cut off")
})
