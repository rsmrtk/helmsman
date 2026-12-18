// The database, seen from Kubernetes: who holds the connections, which transaction has been open for minutes holding locks, who
// waits behind it, and, the part nothing else gives you, which POD each client IP is. hm does not hold database credentials: it
// runs a command you configure (~/.config/hm/db.yaml) that talks to the database and prints the result of the SQL below.

import { MARK } from "./fleet"
import type { Items } from "./graph"

// One statement per question. Each starts with a marker column `section_<name>` so the output can be cut into parts. Single quotes
// only: the SQL travels through a shell-quoted argument.
export const DB_SQL = [
  "SELECT 1 AS section_connections; SELECT @@max_connections AS max_connections, COUNT(*) AS used FROM information_schema.processlist;",
  "SELECT 1 AS section_transactions; SELECT trx_mysql_thread_id AS thread, trx_state AS state, TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS open_seconds, trx_rows_locked AS rows_locked, LEFT(IFNULL(trx_query, ''), 70) AS query FROM information_schema.innodb_trx ORDER BY trx_started LIMIT 12;",
  "SELECT 1 AS section_waits; SELECT waiting_pid, blocking_pid, wait_age_secs AS seconds, LEFT(waiting_query, 70) AS waiting_query FROM sys.innodb_lock_waits ORDER BY wait_age_secs DESC LIMIT 12;",
  "SELECT 1 AS section_clients; SELECT SUBSTRING_INDEX(host, ':', 1) AS ip, user, COUNT(*) AS connections, MAX(time) AS longest_seconds, SUM(command = 'Sleep') AS sleeping FROM information_schema.processlist GROUP BY ip, user ORDER BY connections DESC LIMIT 12;",
  "SELECT 1 AS section_threads; SELECT id AS thread, SUBSTRING_INDEX(host, ':', 1) AS ip FROM information_schema.processlist;",
].join(" ")

// An answer that says the thing is simply not there (a stopped environment, a deleted instance) is not a failure: grey, no retry.
export const absent = (text: string): boolean => /NotFound|does not exist|not found|No such|could not be found|Could not resolve host|Name or service not known/i.test(text)

export type Section = { columns: string[]; rows: string[][] }

// mysql -B prints tab-separated sets one after another; a `section_x` header opens a part (its single value row is skipped).
export function parseSections(output: string): Record<string, Section> {
  const out: Record<string, Section> = {}
  let current: Section | undefined
  let state: "marker-value" | "header" | "rows" = "rows"
  for (const raw of output.split("\n")) {
    const line = raw.replace(/\r$/, "")
    if (!line.trim()) continue
    const marker = /^section_(\w+)$/.exec(line.trim())
    if (marker) {
      current = out[marker[1]!] = { columns: [], rows: [] }
      state = "marker-value"
      continue
    }
    if (!current) continue
    if (state === "marker-value") {
      state = "header"
      continue
    }
    const cells = line.split("\t")
    if (state === "header") {
      current.columns = cells
      state = "rows"
    } else current.rows.push(cells)
  }
  return out
}

const col = (s: Section | undefined, name: string, row: string[]) => row[s?.columns.indexOf(name) ?? -1] ?? ""
const secs = (n: number) => (n >= 90 ? `${Math.round(n / 60)} min` : `${n}s`)

// IP -> the pod that has it, with whether anything manages that pod: a pod without an owner is somebody's hand-made one.
export function podByIp(it: Items): Map<string, { name: string; owned: boolean }> {
  const map = new Map<string, { name: string; owned: boolean }>()
  for (const p of it.pods ?? []) if (p.status?.podIP) map.set(p.status.podIP, { name: `${p.metadata.namespace}/${p.metadata.name}`, owned: (p.metadata.ownerReferences ?? []).length > 0 })
  return map
}

export function dbReport(sections: Record<string, Section>, it: Items): string[] {
  const pods = podByIp(it)
  const who = (ip: string) => {
    const p = pods.get(ip)
    return p ? `${p.name}${p.owned ? "" : "  (no owner: nothing manages this pod)"}` : ip || "unknown"
  }
  const threadIp = new Map((sections.threads?.rows ?? []).map((r) => [col(sections.threads, "thread", r), col(sections.threads, "ip", r)]))
  const out: string[] = [`${MARK.head}DATABASE`]

  const c = sections.connections
  if (c?.rows[0]) {
    const max = Number(col(c, "max_connections", c.rows[0]))
    const used = Number(col(c, "used", c.rows[0]))
    const pct = max ? Math.round((used / max) * 100) : 0
    out.push(`${pct >= 90 ? MARK.error : pct >= 75 ? MARK.warn : MARK.ok}connections ${used} of ${max} (${pct}%)${pct >= 90 ? "   the next client is refused: Too many connections" : ""}`)
  }

  const t = sections.transactions
  const waits = sections.waits
  const blocked = new Map<string, number>() // blocking thread -> how many wait for it
  for (const r of waits?.rows ?? []) blocked.set(col(waits, "blocking_pid", r), (blocked.get(col(waits, "blocking_pid", r)) ?? 0) + 1)
  out.push("", `${MARK.head}OPEN TRANSACTIONS, OLDEST FIRST`)
  if (!t?.rows.length) out.push(`${MARK.ok}none`)
  for (const r of t?.rows ?? []) {
    const thread = col(t, "thread", r)
    const open = Number(col(t, "open_seconds", r))
    const locked = Number(col(t, "rows_locked", r))
    const behind = blocked.get(thread) ?? 0
    const bad = behind > 0 || (open > 60 && locked > 0)
    out.push(`${bad ? MARK.error : MARK.muted}thread ${thread}   open ${secs(open)}   ${locked} rows locked   ${col(t, "state", r)}${behind ? `   BLOCKS ${behind} other${behind > 1 ? "s" : ""}` : ""}`)
    out.push(`${MARK.muted}    from ${who(threadIp.get(thread) ?? "")}`)
  }

  out.push("", `${MARK.head}WHO WAITS FOR WHOM`)
  if (!waits?.rows.length) out.push(`${MARK.ok}nobody waits`)
  for (const r of waits?.rows ?? []) out.push(`${MARK.warn}thread ${col(waits, "waiting_pid", r)} waits ${secs(Number(col(waits, "seconds", r)))} for thread ${col(waits, "blocking_pid", r)}   ${col(waits, "waiting_query", r)}`)

  out.push("", `${MARK.head}CLIENTS, BY CONNECTIONS`)
  for (const r of sections.clients?.rows ?? []) out.push(`${MARK.muted}${col(sections.clients, "connections", r).padStart(3)} connections   longest ${secs(Number(col(sections.clients, "longest_seconds", r)))}   ${col(sections.clients, "user", r)}   ${who(col(sections.clients, "ip", r))}`)
  if (!sections.clients?.rows.length) out.push(`${MARK.muted}no client list: the command returned nothing for this part`)
  return out
}

export const DB_HELP = [
  `${MARK.head}DATABASE`,
  `${MARK.warn}no database command is configured`,
  "",
  "hm holds no database credentials. It runs a command you give it, which must talk to the database and print the result of the SQL it",
  "passes in the ARGS environment variable (as `-B -e \"...\"`), and it turns the output into this page, with every client IP named by the",
  "pod that has it. Put the command in ~/.config/hm/db.yaml:",
  "",
  "    command: [make, -C, /path/to/deploy, -s, stage-mysql]",
  "",
  `${MARK.muted}Any command works as long as it runs the statements in ARGS against a MySQL and writes the tab-separated result to stdout.`,
]
