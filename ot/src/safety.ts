import { appendFileSync, chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createHash, randomUUID } from "node:crypto"
import { homedir, hostname, userInfo } from "node:os"
import path from "node:path"
import { redactSecrets } from "./embed"

// The safety layer: what may be done to a cluster from helmsman, who decides, and the record of it.
//
//  * MODE      read-only is the default. Anything that changes a cluster is refused until the mode is switched to
//              read-write, and a policy can pin a cluster (say, production) to read-only for good.
//  * POLICY    rules from an organisation file (/etc/hm/policy.yaml, which the user cannot loosen) and the user's own
//              (~/.config/hm/policy.yaml). A deny always wins.
//  * AUDIT     every attempt is written, allowed or not, to an append-only file in which each line carries the hash of
//              the one before it, so an edit or a deleted line is detectable. If the record cannot be written, the
//              action is refused: an unrecorded change is worse than a refused one.

export type Action = "delete" | "drain" | "cordon" | "uncordon" | "edit" | "exec" | "plugin" | "portforward" | "import" | "mode" | "scale" | "restart" | "rollback" | "reveal"
export type Mode = "readonly" | "readwrite"
export type Effect = "deny" | "confirm" | "allow"

// what each action is to the cluster: `mutate` changes it, `access` opens a way in, `local` only touches this machine
export const ACTION_CLASS: Record<Action, "mutate" | "access" | "local"> = {
  delete: "mutate", drain: "mutate", cordon: "mutate", uncordon: "mutate", edit: "mutate", exec: "mutate", plugin: "mutate", scale: "mutate", restart: "mutate", rollback: "mutate", reveal: "access",
  portforward: "access", import: "local", mode: "local",
}

export type Request = { action: Action; context: string; namespace?: string; kind?: string; name?: string; detail?: string; mutating?: boolean }

type Match = { action?: string | string[]; kind?: string | string[]; namespace?: string | string[]; context?: string | string[]; name?: string | string[] }
export type Rule = { match: Match; effect: Effect; reason?: string; source: string }
export type ModeRule = { context: string[]; mode: Mode; locked: boolean; source: string }
export type Policy = { defaultMode: Mode; rules: Rule[]; modes: ModeRule[]; auditRequired: boolean; auditPath?: string; sources: string[] }

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v === undefined || v === null ? [] : [String(v)])
const esc = (s: string) => s.replace(/[.+^${}()|[\]\\]/g, "\\$&")
export const globToRegex = (glob: string) => new RegExp("^" + glob.split("*").map((p) => esc(p).replace(/\?/g, ".")).join(".*") + "$", "i")
const matches = (patterns: string[], value: string | undefined) => !patterns.length || (value !== undefined && patterns.some((p) => globToRegex(p).test(value)))

const configDir = () => process.env.HM_CONFIG_DIR ?? path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "hm")
const systemPolicyFile = () => process.env.HM_SYSTEM_POLICY ?? "/etc/hm/policy.yaml"
const stateDir = () => process.env.HM_STATE_DIR ?? path.join(process.env.XDG_STATE_HOME ?? path.join(homedir(), ".local", "state"), "hm")
export const auditFile = (policy?: Policy) => policy?.auditPath ?? path.join(stateDir(), "audit.jsonl")

const EFFECTS = ["deny", "confirm", "allow"]

export function parsePolicy(text: string, source: string): Partial<Policy> & { problems: string[] } {
  const problems: string[] = []
  let doc: any
  try {
    doc = Bun.YAML.parse(text)
  } catch (error) {
    return { problems: [`${source}: not valid YAML (${(error as Error).message})`] }
  }
  if (!doc || typeof doc !== "object") return { problems: [`${source}: empty`] }
  const out: Partial<Policy> & { problems: string[] } = { problems }
  if (doc.default_mode !== undefined) {
    if (doc.default_mode === "readonly" || doc.default_mode === "readwrite") out.defaultMode = doc.default_mode
    else problems.push(`${source}: default_mode must be readonly or readwrite`)
  }
  out.rules = []
  for (const [i, raw] of (Array.isArray(doc.rules) ? doc.rules : []).entries()) {
    if (!raw || typeof raw !== "object" || !EFFECTS.includes(raw.effect)) {
      problems.push(`${source}: rule ${i + 1} needs an effect of deny, confirm or allow: skipped`)
      continue
    }
    const m = raw.match ?? {}
    out.rules.push({ match: { action: list(m.action), kind: list(m.kind), namespace: list(m.namespace), context: list(m.context), name: list(m.name) }, effect: raw.effect, reason: raw.reason ? String(raw.reason) : undefined, source })
  }
  out.modes = []
  for (const [i, raw] of (Array.isArray(doc.modes) ? doc.modes : []).entries()) {
    if (!raw || (raw.mode !== "readonly" && raw.mode !== "readwrite")) {
      problems.push(`${source}: mode entry ${i + 1} needs mode readonly or readwrite: skipped`)
      continue
    }
    out.modes.push({ context: list(raw.context ?? raw.contexts), mode: raw.mode, locked: raw.locked === true, source })
  }
  if (doc.audit && typeof doc.audit === "object") {
    if (doc.audit.required === false) out.auditRequired = false
    if (typeof doc.audit.path === "string") out.auditPath = doc.audit.path
  }
  return out
}

// A rule that does not parse is skipped and reported, never turned into a permissive default and never a crash.
export function loadPolicy(): Policy {
  const policy: Policy = { defaultMode: "readonly", rules: [], modes: [], auditRequired: true, sources: [] }
  const problems: string[] = []
  const systemFile = systemPolicyFile()
  let systemHasDefault = false
  for (const [file, isSystem] of [[systemFile, true], [path.join(configDir(), "policy.yaml"), false]] as const) {
    let text: string
    try {
      text = readFileSync(file, "utf8")
    } catch {
      continue
    }
    const got = parsePolicy(text, file)
    problems.push(...got.problems)
    policy.sources.push(file)
    policy.rules.push(...(got.rules ?? []))
    policy.modes.push(...(got.modes ?? []))
    // the organisation's word on the default and on the audit trail stands: the user's file may only tighten the default
    if (got.defaultMode) {
      if (isSystem) policy.defaultMode = got.defaultMode
      else if (got.defaultMode === "readonly") policy.defaultMode = "readonly"
      else if (!systemHasDefault) policy.defaultMode = "readwrite"
    }
    if (isSystem && got.defaultMode) systemHasDefault = true
    if (got.auditRequired === false && isSystem) policy.auditRequired = false
    if (got.auditPath && isSystem) policy.auditPath = got.auditPath
  }
  ;(policy as Policy & { problems?: string[] }).problems = problems
  return policy
}

export type Verdict = { verdict: "deny" | "readonly" | "confirm" | "allow"; reason: string; locked?: boolean; rule?: Rule }

const ruleMatches = (r: Rule, q: Request) =>
  matches(list(r.match.action), q.action) && matches(list(r.match.kind), q.kind) && matches(list(r.match.namespace), q.namespace) && matches(list(r.match.context), q.context) && matches(list(r.match.name), q.name)

// the mode a cluster is in: a locked entry wins, otherwise what was chosen, otherwise the default
export function effectiveMode(policy: Policy, context: string, chosen: Mode | undefined): { mode: Mode; locked: boolean } {
  const hit = policy.modes.filter((m) => m.locked && m.mode === "readonly" && matches(m.context, context))
  if (hit.length) return { mode: "readonly", locked: true }
  const own = [...policy.modes].reverse().find((m) => !m.locked && matches(m.context, context))
  return { mode: chosen ?? own?.mode ?? policy.defaultMode, locked: false }
}

export function evaluate(policy: Policy, q: Request, chosen: Mode | undefined): Verdict {
  const mutating = q.mutating ?? ACTION_CLASS[q.action] === "mutate"
  const hits = policy.rules.filter((r) => ruleMatches(r, q))
  const denied = hits.find((r) => r.effect === "deny")
  if (denied) return { verdict: "deny", reason: denied.reason ?? "denied by policy", rule: denied }
  const { mode, locked } = effectiveMode(policy, q.context, chosen)
  if (mutating && mode === "readonly")
    return { verdict: "readonly", locked, reason: locked ? `${q.context} is pinned to read-only by policy` : "read-only: switch with :rw to make changes" }
  const confirm = hits.find((r) => r.effect === "confirm")
  if (confirm) return { verdict: "confirm", reason: confirm.reason ?? "policy asks for confirmation", rule: confirm }
  if (hits.some((r) => r.effect === "allow")) return { verdict: "allow", reason: "allowed by policy" }
  return mutating ? { verdict: "confirm", reason: "changes the cluster" } : { verdict: "allow", reason: "" }
}

// ---- the audit trail ------------------------------------------------------------------------------------------------

export type Outcome = "approved" | "cancelled" | "denied" | "blocked" | "ok" | "error" | "started"
export type AuditEntry = {
  ts: string
  session: string
  user: string
  host: string
  context: string
  namespace?: string
  action: Action
  kind?: string
  name?: string
  detail?: string
  outcome: Outcome
  reason?: string
  mode?: Mode
  ms?: number
  prev: string
  hash: string
}

export const SESSION = randomUUID()
const hashOf = (prev: string, body: object) => createHash("sha256").update(prev).update(JSON.stringify(body)).digest("hex")
const GENESIS = "0".repeat(64)

// The last hash is read from the FILE on every write, not remembered: helmsman and nami write the same trail, and a remembered
// hash made the second process continue a chain that the first had already moved on, which `verifyAudit` then reported as tampering.
function readLastHash(file: string): string {
  const fromLine = (text: string) => JSON.parse(text.trimEnd().split("\n").at(-1)!).hash ?? GENESIS
  try {
    const fd = openSync(file, "r")
    try {
      const size = fstatSync(fd).size
      const length = Math.min(size, 65536)
      const buffer = Buffer.alloc(length)
      readSync(fd, buffer, 0, length, size - length)
      return fromLine(buffer.toString("utf8"))
    } finally {
      closeSync(fd)
    }
  } catch {
    try {
      return fromLine(readFileSync(file, "utf8")) // a last line longer than the window
    } catch {
      return GENESIS
    }
  }
}

// The chain proves nothing was changed or removed in the MIDDLE; cutting off the last lines leaves a valid chain. A small side
// file remembers how many lines there should be and the last hash, so a shorter file is noticed. It is no defence against someone
// who can edit both files: that needs the trail forwarded off the machine. It does catch an accident and a careless edit.
const anchorFile = (file: string) => file + ".head"
type Anchor = { entries: number; hash: string }
function readAnchor(file: string): Anchor | undefined {
  try {
    return JSON.parse(readFileSync(anchorFile(file), "utf8")) as Anchor
  } catch {
    return undefined
  }
}
function writeAnchor(file: string, hash: string, entries: number) {
  try {
    writeFileSync(anchorFile(file), JSON.stringify({ entries, hash }), { mode: 0o600 })
  } catch {} // the trail line is already written; a missing anchor only weakens the tail check
}
const countLines = (file: string) => readFileSync(file, "utf8").split("\n").filter(Boolean).length

// One writer at a time: a directory is created atomically, so it works as a lock between processes. A lock older than ten seconds
// belongs to a process that died and is taken over.
function withLock<T>(file: string, run: () => T): T {
  const lock = file + ".lock"
  const deadline = Date.now() + 3000
  for (;;) {
    try {
      mkdirSync(lock, { mode: 0o700 })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
      try {
        if (Date.now() - statSync(lock).mtimeMs > 10_000) {
          rmSync(lock, { recursive: true, force: true })
          continue
        }
      } catch {}
      if (Date.now() > deadline) throw new Error("the audit trail is busy: another process holds its lock")
      Bun.sleepSync(10)
    }
  }
  try {
    return run()
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

// Writes one line. Throws when it cannot: the caller refuses the action. A command line can carry a password, so the detail is
// scrubbed of secrets before it is written (the trail is meant to be forwarded and read by others).
export function audit(file: string, entry: Omit<AuditEntry, "ts" | "session" | "user" | "host" | "prev" | "hash">): AuditEntry {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  return withLock(file, () => {
    const fresh = !existsSync(file)
    const prev = fresh ? GENESIS : readLastHash(file)
    const clean = entry.detail === undefined ? entry : { ...entry, detail: redactSecrets(entry.detail) }
    const body = { ts: new Date().toISOString(), session: SESSION, user: userInfo().username, host: hostname(), ...clean }
    const full = { ...body, prev, hash: hashOf(prev, body) } as AuditEntry
    appendFileSync(file, JSON.stringify(full) + "\n", { mode: 0o600 })
    if (fresh) chmodSync(file, 0o600)
    writeAnchor(file, full.hash, fresh ? 1 : (readAnchor(file)?.entries ?? countLines(file) - 1) + 1)
    return full
  })
}

/** Kept for callers that used to reset a remembered hash; there is none any more. */
export const resetAuditChain = () => undefined

// Reads the file back and checks every link: the first line that does not follow from the one before it is where it was altered.
export function verifyAudit(file: string): { ok: boolean; entries: number; brokenAt?: number; reason?: string } {
  let lines: string[]
  try {
    lines = readFileSync(file, "utf8").split("\n").filter(Boolean)
  } catch {
    return { ok: true, entries: 0 }
  }
  let prev = GENESIS
  for (const [i, line] of lines.entries()) {
    let e: AuditEntry
    try {
      e = JSON.parse(line)
    } catch {
      return { ok: false, entries: i, brokenAt: i + 1, reason: "a line is not valid JSON" }
    }
    const { prev: p, hash, ...body } = e
    if (p !== prev) return { ok: false, entries: i, brokenAt: i + 1, reason: "the chain does not follow from the line before: a line was removed or changed" }
    if (hashOf(prev, body) !== hash) return { ok: false, entries: i, brokenAt: i + 1, reason: "the line does not match its hash: it was edited" }
    prev = hash
  }
  const anchor = readAnchor(file)
  if (anchor && anchor.entries > lines.length) return { ok: false, entries: lines.length, brokenAt: lines.length + 1, reason: `the trail has ${lines.length} lines but ${anchor.entries} were written: the end was cut off` }
  if (anchor && anchor.entries === lines.length && anchor.hash !== prev) return { ok: false, entries: lines.length, brokenAt: lines.length, reason: "the last line is not the one that was written last" }
  return { ok: true, entries: lines.length }
}

export function readAudit(file: string, limit = 200): AuditEntry[] {
  try {
    return readFileSync(file, "utf8").split("\n").filter(Boolean).slice(-limit).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}

export const fileMode = (file: string) => (statSync(file).mode & 0o777).toString(8)
