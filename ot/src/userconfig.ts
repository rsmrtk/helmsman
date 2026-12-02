import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

// Your own aliases, hotkeys and column views, in the files k9s uses: `aliases.yaml`, `hotkeys.yaml`, `views.yaml`,
// read from ~/.config/hm and from k9s's own folder (hm's wins on a clash), so a setup you already have carries over.

const dirs = () => (process.env.HM_CONFIG_DIR ? [process.env.HM_CONFIG_DIR] : [path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "k9s"), path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "hm")])

function readAll<T>(file: string, parse: (text: string) => T, merge: (all: T[]) => T): T {
  const found: T[] = []
  for (const dir of dirs()) {
    try {
      found.push(parse(readFileSync(path.join(dir, file), "utf8")))
    } catch {}
  }
  return merge(found)
}

const yaml = (text: string): any => {
  try {
    return Bun.YAML.parse(text)
  } catch {
    return undefined
  }
}

// ---- aliases: `pp: v1/pods`, `dp: apps/v1/deployments` ---------------------------------------------------------------

// "apps/v1/deployments" -> "deployments", "argoproj.io/v1alpha1/applications" -> "applications.argoproj.io": the name kubectl takes
export function kindOfGvr(gvr: string, known: (resource: string) => string | undefined): string {
  const parts = gvr.trim().split("/").filter(Boolean)
  const resource = parts.at(-1) ?? gvr
  const builtin = known(resource)
  if (builtin) return builtin
  return parts.length === 3 && parts[0] ? `${resource}.${parts[0]}` : resource
}

export function parseAliases(text: string): Record<string, string> {
  const doc = yaml(text)
  const map = doc?.aliases && typeof doc.aliases === "object" ? doc.aliases : {}
  const out: Record<string, string> = {}
  for (const [alias, gvr] of Object.entries(map)) if (typeof gvr === "string" && alias.trim()) out[alias.trim().toLowerCase()] = gvr
  return out
}
export const loadAliases = () => readAll(`aliases.yaml`, parseAliases, (all) => Object.assign({}, ...all))

// ---- hotkeys: a key that runs a command --------------------------------------------------------------------------------

export type Hotkey = { name: string; shortCut: string; description: string; command: string }

export function parseHotkeys(text: string): Hotkey[] {
  const doc = yaml(text)
  const map = doc?.hotKeys ?? doc?.hotkeys
  if (!map || typeof map !== "object") return []
  return Object.entries<any>(map)
    .filter(([, h]) => h && typeof h.shortCut === "string" && typeof h.command === "string")
    .map(([name, h]) => ({ name, shortCut: h.shortCut, description: String(h.description ?? h.command), command: h.command }))
}
export const loadHotkeys = () => readAll(`hotkeys.yaml`, parseHotkeys, (all) => [...new Map(all.flat().map((h) => [h.name, h])).values()])

// ---- views: which columns a resource shows, in which order, and how it starts out sorted ---------------------------------------

export type ViewSpec = { columns: string[]; sort?: { column: string; desc: boolean } }

// The column names of a spec: `NAMESPACE|W` loses its width modifier; a custom jsonpath column (`NAME:.metadata.name`) is
// not a column kubectl's table has, so it is left out rather than guessed.
export function parseViews(text: string): Record<string, ViewSpec> {
  const doc = yaml(text)
  const out: Record<string, ViewSpec> = {}
  for (const [gvr, raw] of Object.entries<any>(doc?.views ?? {})) {
    const columns = (Array.isArray(raw?.columns) ? raw.columns : []).map(String).filter((c: string) => !c.includes(":")).map((c: string) => c.split("|")[0]!.trim()).filter(Boolean)
    const sortText = typeof raw?.sortColumn === "string" ? raw.sortColumn : ""
    const [column, order] = sortText.split(":")
    out[gvr] = { columns, ...(column ? { sort: { column: column.trim(), desc: (order ?? "asc").trim().toLowerCase() === "desc" } } : {}) }
  }
  return out
}
export const loadViews = () => readAll(`views.yaml`, parseViews, (all) => Object.assign({}, ...all))

// the spec for a resource, however the file spelled it (`v1/pods`, `pods`, `apps/v1/deployments`)
export function viewFor(views: Record<string, ViewSpec>, kind: string): ViewSpec | undefined {
  for (const [gvr, spec] of Object.entries(views)) {
    const resource = gvr.split("/").at(-1)!
    if (resource === kind || (gvr.split("/").length === 3 && `${resource}.${gvr.split("/")[0]}` === kind)) return spec
  }
  return undefined
}

// Keeps the listed columns, in that order. Names the table does not have are skipped; with none left the table is untouched.
export function applyColumns<T extends { columns: string[]; rows: { cells: string[] }[] }>(table: T, spec: ViewSpec | undefined): T {
  if (!spec?.columns.length) return table
  const picked = spec.columns.map((name) => table.columns.indexOf(name)).filter((i) => i >= 0)
  if (!picked.length) return table
  return { ...table, columns: picked.map((i) => table.columns[i]!), rows: table.rows.map((row) => ({ ...row, cells: picked.map((i) => row.cells[i] ?? "") })) }
}
