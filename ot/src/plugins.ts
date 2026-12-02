import { readdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

// k9s-style plugins: a shortcut on a screen runs an external command with the selected object filled in. Plugins are
// read from `plugins.yaml` and `plugins/*.yaml` in ~/.config/hm and in k9s's own config folder, so the files the
// k9s community shares work as they are. Each file is `plugins: {name: {...}}` or just `{name: {...}}`.

export type Plugin = {
  name: string
  shortCut: string
  description: string
  scopes: string[]
  command: string
  args: string[]
  background: boolean
  confirm: boolean
  dangerous: boolean
}

const asList = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === "string" ? [value] : [])

export function parsePlugins(text: string): Plugin[] {
  let doc: any
  try {
    doc = Bun.YAML.parse(text)
  } catch {
    return []
  }
  if (!doc || typeof doc !== "object") return []
  const map = doc.plugins && typeof doc.plugins === "object" ? doc.plugins : doc
  const out: Plugin[] = []
  for (const [name, raw] of Object.entries<any>(map)) {
    if (!raw || typeof raw !== "object" || typeof raw.command !== "string" || !raw.shortCut) continue
    out.push({
      name,
      shortCut: String(raw.shortCut),
      description: String(raw.description ?? name),
      scopes: asList(raw.scopes),
      command: raw.command,
      args: asList(raw.args),
      background: !!raw.background,
      confirm: !!raw.confirm,
      dangerous: !!raw.dangerous,
    })
  }
  return out
}

export function loadPlugins(): Plugin[] {
  const base = process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config")
  const roots = process.env.HM_CONFIG_DIR ? [process.env.HM_CONFIG_DIR] : [path.join(base, "k9s"), path.join(base, "hm")]
  const files: string[] = []
  for (const root of roots) {
    files.push(path.join(root, "plugins.yaml"))
    try {
      for (const entry of readdirSync(path.join(root, "plugins")).sort()) if (/\.ya?ml$/.test(entry)) files.push(path.join(root, "plugins", entry))
    } catch {}
  }
  const byName = new Map<string, Plugin>()
  for (const file of files) {
    try {
      for (const plugin of parsePlugins(readFileSync(file, "utf8"))) byName.set(plugin.name, plugin)
    } catch {}
  }
  return [...byName.values()]
}

// "Shift-L" -> L, "Ctrl-D" -> ctrl d, "b" -> b. Alt and function keys are not supported (undefined).
export function parseShortcut(text: string): { key: string; ctrl: boolean } | undefined {
  const parts = text.split("-").filter((p, i, all) => p !== "" || i === all.length - 1)
  const key = text.endsWith("--") ? "-" : (parts.at(-1) ?? "")
  const mods = parts.slice(0, -1).map((m) => m.toLowerCase())
  if (!key || mods.some((m) => !["shift", "ctrl"].includes(m)) || key.length !== 1) return undefined
  const shift = mods.includes("shift")
  return { key: shift ? key.toUpperCase() : key, ctrl: mods.includes("ctrl") }
}

// Does a plugin apply on this screen? `kind` is the resource kind being listed; scopes name resources (pods, po,
// deployments...) or `all`.
export function inScope(plugin: Plugin, kind: string, resolve: (token: string) => string): boolean {
  return plugin.scopes.some((scope) => scope === "all" || scope === "*" || scope === kind || resolve(scope.split("/")[0]!) === kind)
}

// $NAME, $NAMESPACE, $CONTEXT ... and $COL-<COLUMN> (the value of a column in the selected row)
export function expandVars(text: string, vars: Record<string, string>, columns: Record<string, string> = {}): string {
  return text.replace(/\$(COL-[A-Z0-9_%/]+(?:-[A-Z0-9_%/]+)*|[A-Z][A-Z0-9_]*)/g, (match, name: string) => {
    if (name.startsWith("COL-")) return columns[name.slice(4).replace(/-/g, " ")] ?? columns[name.slice(4)] ?? ""
    return vars[name] ?? match
  })
}
