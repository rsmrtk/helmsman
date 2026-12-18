// The data side of the hm browser: command aliases, table parsing,
// sorting, filtering and the colour a row gets. No rendering here, so it can be
// tested without a terminal.

// The palette, drawn in the active theme: every colour below is read from
// the theme at the moment it is drawn, so switching /themes recolours these
// pages too. What each name means is spelled out here.
import { RGBA } from "@opentui/core"
import { tint, type Theme } from "./theme"
import { isScaledToZero } from "./inspect"

const MAP = {
  black: (t: Theme) => t.selectedListItemText, // text on a filled highlight (the cursor)
  bg: (t: Theme) => t.background, // the screen
  panel: (t: Theme) => t.background, // the table sits straight on the screen: one background everywhere, no card
  raised: (t: Theme) => tint(t.background, t.text, 0.06), // a slightly lifted surface (the command prompt)
  white: (t: Theme) => t.text, // values, column names
  orange: (t: Theme) => t.accent, // header labels, logo, current crumb
  orangeRed: (t: Theme) => t.error, // error rows, error flash
  darkOrange: (t: Theme) => t.warning, // pending / not-ready rows
  dodger: (t: Theme) => t.secondary, // hotkeys, active frame
  sky: (t: Theme) => t.primary, // frame, rows, cursor
  aqua: (t: Theme) => t.info, // title, sort arrow, command frame
  fuchsia: (t: Theme) => t.secondary, // namespace + <0>..<9> keys
  papaya: (t: Theme) => t.text, // row count in the title
  cadet: (t: Theme) => t.text, // prompt
  sea: (t: Theme) => t.warning, // filter frame
  navajo: (t: Theme) => t.success, // flash line
  slate: (t: Theme) => t.textMuted, // completed / empty
  purple: (t: Theme) => t.accent, // terminating
  border: (t: Theme) => t.border,
  logoShadow: (t: Theme) => tint(t.accent, t.background, 0.45), // the darker strokes of the logo
}

export type PalColor = keyof typeof MAP

import { theme } from "./theme"

export const PAL = new Proxy({} as Record<PalColor, RGBA>, {
  get: (_target, name: string) => MAP[name as PalColor]?.(theme),
})

export type KindDef = {
  kind: string
  title: string
  aliases: string[]
  // Kinds whose pods can be reached by name prefix (how an owner names its own).
  hasPods?: boolean
}

// The 14 namespaced kinds of naki's /k8s menu first, in the same order, then the
// cluster-scoped ones reached by `:no`, `:ns`, `:pv` and friends.
export const KINDS: KindDef[] = [
  { kind: "pods", title: "Pods", aliases: ["po", "pod", "pods"] },
  { kind: "deployments", title: "Deployments", aliases: ["dp", "deploy", "deployment", "deployments"], hasPods: true },
  { kind: "statefulsets", title: "StatefulSets", aliases: ["sts", "statefulset", "statefulsets"], hasPods: true },
  { kind: "daemonsets", title: "DaemonSets", aliases: ["ds", "daemonset", "daemonsets"], hasPods: true },
  { kind: "replicasets", title: "ReplicaSets", aliases: ["rs", "replicaset", "replicasets"], hasPods: true },
  { kind: "jobs", title: "Jobs", aliases: ["job", "jobs"], hasPods: true },
  { kind: "cronjobs", title: "CronJobs", aliases: ["cj", "cronjob", "cronjobs"] },
  { kind: "services", title: "Services", aliases: ["svc", "service", "services"] },
  { kind: "ingresses", title: "Ingresses", aliases: ["ing", "ingress", "ingresses"] },
  { kind: "configmaps", title: "ConfigMaps", aliases: ["cm", "configmap", "configmaps"] },
  { kind: "secrets", title: "Secrets", aliases: ["sec", "secret", "secrets"] },
  { kind: "persistentvolumeclaims", title: "PersistentVolumeClaims", aliases: ["pvc", "persistentvolumeclaim", "persistentvolumeclaims"] },
  { kind: "serviceaccounts", title: "ServiceAccounts", aliases: ["sa", "serviceaccount", "serviceaccounts"] },
  { kind: "events", title: "Events", aliases: ["ev", "event", "events"] },
  { kind: "namespaces", title: "Namespaces", aliases: ["ns", "namespace", "namespaces"] },
  { kind: "nodes", title: "Nodes", aliases: ["no", "node", "nodes"] },
  { kind: "persistentvolumes", title: "PersistentVolumes", aliases: ["pv", "persistentvolume", "persistentvolumes"] },
  { kind: "storageclasses", title: "StorageClasses", aliases: ["sc", "storageclass", "storageclasses"] },
  { kind: "customresourcedefinitions", title: "CustomResourceDefinitions", aliases: ["crd", "crds", "customresourcedefinition", "customresourcedefinitions"] },
  // Not a kubectl kind: the kubeconfig's clusters, shown before any pod list.
  { kind: "contexts", title: "Contexts", aliases: ["ctx", "context", "contexts", "cluster", "clusters"] },
  // CRDs most clusters here have: Argo CD applications and KServe inference services
  { kind: "applications.argoproj.io", title: "Argo CD Applications", aliases: ["argo", "app", "apps", "application", "applications", "argoapp"] },
  { kind: "inferenceservices.serving.kserve.io", title: "KServe InferenceServices", aliases: ["isvc", "inferenceservice", "inferenceservices"] },
]

// The first 14 are what the namespace-level menu offers (naki's NAMESPACED_KINDS).
export const NAMESPACED_KINDS = KINDS.slice(0, 14)

// Resource kinds that live outside any namespace: they ignore the namespace
// hotkeys and titled `(all)`.
export const CLUSTER_SCOPED = new Set(["contexts", "home", "clusterwide", "namespaces", "ingressclasses", "gatewayclasses", "clusterroles", "clusterrolebindings", "priorityclasses", "runtimeclasses", "validatingwebhookconfigurations", "mutatingwebhookconfigurations", "nodes", "persistentvolumes", "storageclasses", "customresourcedefinitions"])

export function resolveKind(token: string): KindDef {
  const word = token.trim().toLowerCase()
  const found = KINDS.find((item) => item.aliases.includes(word))
  // Anything else goes to kubectl as-is, so a CRD (`:certificates`) just works.
  return found ?? { kind: word, title: word, aliases: [word] }
}

// Command-line completion for `:` — the full resource name first (`pods`,
// `deployments`), then a short alias. Returns only the missing tail, so the
// prompt can draw it dimmed after what was typed.
export function suggest(typed: string): string {
  const word = typed.trim().toLowerCase()
  if (!word || /\s/.test(typed.trim())) return ""
  for (const item of KINDS) {
    if (item.kind.startsWith(word) && item.kind !== word) return item.kind.slice(word.length)
  }
  for (const item of KINDS) {
    const hit = item.aliases.find((alias) => alias.startsWith(word) && alias !== word)
    if (hit) return hit.slice(word.length)
  }
  return ""
}

export type Row = { ns?: string; name: string; cells: string[] }
export type Table = { columns: string[]; rows: Row[] }

// The server returns kubectl's own table: with -A the first column is the
// namespace and the name is the second, otherwise the name leads.
export function toTable(input: { columns: readonly string[]; rows: readonly { key: string; cells: readonly string[] }[] }): Table {
  const columns = input.columns.map((column) => column.toUpperCase())
  const hasNs = columns[0] === "NAMESPACE"
  return {
    columns,
    rows: input.rows.map((row) => ({
      ns: hasNs ? row.cells[0] : undefined,
      name: hasNs ? (row.cells[1] ?? row.key) : row.key,
      // the count alone is shown; kubectl appends "(3h42m ago)".
      cells: row.cells.map((cell, i) => (columns[i] === "RESTARTS" ? (cell.split(" ")[0] ?? cell) : cell)),
    })),
  }
}

// "6d11h", "10d", "5m3s", "37s" → seconds. Anything unparsable sorts as 0.
export function ageSeconds(age: string): number {
  const unit: Record<string, number> = { y: 31536000, d: 86400, h: 3600, m: 60, s: 1 }
  let total = 0
  for (const match of age.matchAll(/(\d+)([ydhms])/g)) total += Number(match[1]) * unit[match[2]!]!
  return total
}

export type Sort = { column: string; desc: boolean }

export function defaultSort(columns: string[]): Sort {
  return { column: columns[0] === "NAMESPACE" ? "NAMESPACE" : (columns[0] ?? "NAME"), desc: false }
}

export function sortRows(table: Table, sort: Sort): Row[] {
  const index = table.columns.indexOf(sort.column)
  if (index < 0) return table.rows
  // The synthetic `all` row of the nodes and namespaces pages stays on top whatever the sort.
  const pinned = table.rows.filter((row) => row.name === "all" && row.ns === undefined)
  const rows = table.rows.filter((row) => !pinned.includes(row))
  const sign = sort.desc ? -1 : 1
  const age = sort.column === "AGE" || sort.column === "LAST SEEN" || sort.column === "FIRST SEEN"
  rows.sort((a, b) => {
    const left = a.cells[index] ?? ""
    const right = b.cells[index] ?? ""
    let order: number
    if (age) order = ageSeconds(left) - ageSeconds(right)
    else if (/^\d+$/.test(left) && /^\d+$/.test(right)) order = Number(left) - Number(right)
    else order = left.localeCompare(right, undefined, { numeric: true })
    // Ties fall back to name so the order stays stable between refreshes.
    return order !== 0 ? order * sign : a.name.localeCompare(b.name)
  })
  return [...pinned, ...rows]
}

// `/text` keeps matching rows, `/!text` the rest. A pattern that isn't a valid
// regex is matched literally — same forgiveness while you type.
export function filterRows(rows: Row[], filter: string): Row[] {
  if (!filter) return rows
  const inverse = filter.startsWith("!")
  const body = inverse ? filter.slice(1) : filter
  if (!body) return rows
  let test: (line: string) => boolean
  try {
    const pattern = new RegExp(body, "i")
    test = (line) => pattern.test(line)
  } catch {
    const needle = body.toLowerCase()
    test = (line) => line.toLowerCase().includes(needle)
  }
  return rows.filter((row) => test(row.cells.join(" ")) !== inverse)
}

const ERROR_STATUS = /(error|fail|backoff|crashloop|oomkilled|evicted|invalid|unknown|imageinspect|errimage)/i
const PENDING_STATUS = /(pending|creating|init:|podinitializing|containercreating|waiting)/i

// What colour a row is drawn in — the stock skin: errors orange-red, pending
// dark orange, completed grey, terminating purple, everything else sky blue.
// How bad the row's PROBLEMS cell says it is: "✖" someone feels it, "▲" degraded. The mark is the cell's first character.
export function problemSeverity(table: Table, row: Row): "error" | "warn" | undefined {
  const at = table.columns.indexOf("PROBLEMS")
  const mark = at >= 0 ? (row.cells[at] ?? "").trimStart()[0] : undefined
  return mark === "✖" ? "error" : mark === "▲" ? "warn" : undefined
}

export type RowTone = "ok" | "warn" | "error" | "drift" | "muted"

// What a row says about itself, in one word: the colour and the page's cards both come from it.
export function rowTone(table: Table, row: Row, kind?: string): RowTone {
  // an event of type Warning is amber in the events list: the one thing to find in fifty lines must not look like the other forty-nine
  const type = row.cells[table.columns.indexOf("TYPE")]
  if (type === "Warning" && table.columns.includes("REASON")) return "warn"
  // a problem lights the whole row in the theme's colour for it, whatever else the row says
  const severity = problemSeverity(table, row)
  if (severity) return severity
  if ((row.cells[1] ?? "").startsWith("· ")) return "muted" // a thing that is not there right now
  const status = row.cells[table.columns.indexOf("STATUS")] ?? ""
  if (status) {
    if (/terminating/i.test(status)) return "drift"
    if (ERROR_STATUS.test(status)) return "error"
    if (PENDING_STATUS.test(status)) return "warn"
    if (/(completed|succeeded)/i.test(status)) return "muted"
  }
  const ready = row.cells[table.columns.indexOf("READY")] ?? ""
  // A scaled-down deployment is 0/0: Kubernetes calls that healthy and nothing in a plain table is red, yet nothing runs.
  if (kind && isScaledToZero(kind, ready)) return "error"
  const fraction = /^(\d+)\/(\d+)$/.exec(ready)
  // Running but not every container ready yet.
  if (fraction && fraction[1] !== fraction[2]) return "warn"
  return "ok"
}

export function rowColor(table: Table, row: Row, kind?: string): RGBA {
  const tone = rowTone(table, row, kind)
  return tone === "error" ? PAL.orangeRed : tone === "warn" ? PAL.darkOrange : tone === "drift" ? PAL.purple : tone === "muted" ? PAL.slate : PAL.sky
}

// Numbers read better flush right, as in helmsman: the digits of a column line up.
// Every column is left-aligned: a header and its values start at the same place, and the gaps between columns are equal.
// Right-aligned numbers put different amounts of empty space on the left of different columns, which reads as uneven.
export function isRightAligned(_column: string): boolean {
  return false
}

// When the terminal is too narrow for every column, these go first (least
// useful first). helmsman scrolls sideways instead; a page that never loses
// NAMESPACE or NAME and drops the rest is easier to read at a glance.
export const DROP_ORDER = [
  "SH-GPU/C", "SH-GPU/A", "GPU/C", "GPU/A", "%CPU/L", "%MEM/L", "IP", "CPU TREND", "NODE", "PF", "AGE",
  "TAINTS", "VERSION", "ROLE", "%MEM/R", "%CPU/R", "MEM/A", "CPU/A", "LAST RESTART", "MEM", "CPU", "RESTARTS", "READY",
]


// YAML takes its colours from the theme, so it changes with it and keeps the contrast the theme was adapted to:
// keys are the primary colour, values the success colour, strings the info colour, numbers and booleans the accent,
// anchors and block markers the secondary, comments the muted text.
export const YAML_COLORS = {
  get key() { return theme.primary },
  get sign() { return theme.secondary },
  get value() { return theme.success },
  get string() { return theme.info },
  get constant() { return theme.accent },
  get comment() { return theme.textMuted },
  get plain() { return theme.text },
}

export type Segment = { text: string; fg: RGBA }

function yamlValue(value: string): Segment[] {
  if (!value) return []
  const hash = value.search(/\s#/)
  const quoted = /^["']/.test(value)
  if (hash > 0 && !quoted) return [...yamlValue(value.slice(0, hash)), { text: value.slice(hash), fg: YAML_COLORS.comment }]
  const bare = value.trim()
  if (quoted) return [{ text: value, fg: YAML_COLORS.string }]
  if (/^(true|false|null|~|yes|no)$/i.test(bare) || /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(bare)) return [{ text: value, fg: YAML_COLORS.constant }]
  if (/^[|>][-+0-9]*$/.test(bare) || /^[&*!]/.test(bare)) return [{ text: value, fg: YAML_COLORS.sign }]
  return [{ text: value, fg: YAML_COLORS.value }]
}

// One line of YAML as coloured segments. Line by line, no parser: enough for
// kubectl's block-style output (keys, `- ` items, scalars, comments).
export function yamlSegments(line: string): Segment[] {
  const head = /^(\s*)((?:-\s+)*)(.*)$/.exec(line)!
  const out: Segment[] = []
  if (head[1]) out.push({ text: head[1], fg: YAML_COLORS.plain })
  if (head[2]) out.push({ text: head[2], fg: YAML_COLORS.sign })
  const rest = head[3] ?? ""
  if (rest.startsWith("#")) return [...out, { text: rest, fg: YAML_COLORS.comment }]
  const key = /^("[^"]*"|'[^']*'|[^\s:#"'[\]{},][^:#]*?)(:)(?=\s|$)(\s*)(.*)$/.exec(rest)
  if (!key) return [...out, ...yamlValue(rest)]
  out.push({ text: key[1]!, fg: YAML_COLORS.key }, { text: key[2]!, fg: YAML_COLORS.sign })
  if (key[3]) out.push({ text: key[3], fg: YAML_COLORS.plain })
  return [...out, ...yamlValue(key[4] ?? "")]
}

// The closest known command to what was typed, or undefined when nothing is near enough to be a typo.
export function didYouMean(typed: string, known: string[]): string | undefined {
  const word = typed.toLowerCase()
  const distance = (a: string, b: string) => {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
    return prev[b.length]!
  }
  const best = known
    .filter(Boolean)
    .map((name) => ({ name, d: distance(word, name.toLowerCase()) }))
    .sort((a, b) => a.d - b.d || a.name.length - b.name.length)[0]
  return best && best.d <= 1 + Math.floor(word.length / 4) ? best.name : undefined
}

export function knownCommands(): string[] {
  return [...KINDS.flatMap((item) => [item.kind, ...item.aliases]), "quit", "qa", "help", "ctx", "overview", "diff", "gpu", "drift", "warnings", "warn", "cloud", "init", "brain", "last", "backlog", "recall", "lessons", "confirm", "incident", "incidents", "note", "todo", "resolve", "mitigate", "pm", "audit", "policy", "aws", "gcp", "azure", "xray", "pulse", "popeye", "triage", "tr", "db", "bookmarks", "pf", "plugins", "theme"]
}

// An ARN is long and says little: keep the name after `cluster/` (or the last path segment) and cut anything still
// wider than `max` in the middle. The contexts list keeps the full value.
export function shortenValue(value: string, max = 30): string {
  let text = value
  const at = text.lastIndexOf("cluster/")
  if (at >= 0 && at + 8 < text.length) text = text.slice(at + 8)
  else if (text.startsWith("arn:") && text.includes("/")) text = text.slice(text.lastIndexOf("/") + 1) || text
  if (text.length <= max) return text
  const keep = max - 1
  const head = Math.floor(keep / 2)
  return text.slice(0, head) + "…" + text.slice(text.length - (keep - head))
}
