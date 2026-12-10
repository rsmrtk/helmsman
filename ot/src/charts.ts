// What is not released yet: a chart on disk (the repository's) that renders differently from what is deployed. hm renders it with the values the release
// already has (`helm get values`), so what differs is only what the chart's own files changed, and compares it, object by object, with the deployed
// manifest. It never changes anything: the files are shown read-only with the red (deployed) and green (what the next release makes) lines.
// Which charts belong to which releases is in ~/.config/hm/charts.yaml (a list of release, namespace, path).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { diffLeaves } from "./ws"

export type ChartConf = { release: string; namespace: string; path: string }

export function loadChartConfig(home = homedir()): ChartConf[] {
  const file = join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "hm", "charts.yaml")
  if (!existsSync(file)) return []
  try {
    const list = (globalThis as any).Bun.YAML.parse(readFileSync(file, "utf8"))
    return (Array.isArray(list) ? list : [])
      .filter((c) => c && typeof c.release === "string" && typeof c.path === "string")
      .map((c) => ({ release: c.release, namespace: String(c.namespace ?? "default"), path: String(c.path).replace(/^~(?=$|\/)/, home) }))
  } catch {
    return []
  }
}

// a change of any file of the chart (or of its values file) is a change of the chart: the modification times of its files say so without reading them
export function chartFingerprint(path: string): string {
  const parts: string[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return
    for (const name of readdirSync(dir)) {
      if (name === ".git" || name === "charts" || name.startsWith(".")) continue
      const full = join(dir, name)
      const st = statSync(full)
      if (st.isDirectory()) walk(full, depth + 1)
      else parts.push(`${full}:${st.mtimeMs}:${st.size}`)
    }
  }
  try {
    walk(path, 0)
  } catch {
    return "missing"
  }
  return parts.sort().join("|")
}

// every object of a `helm get manifest` or `helm template` output
export function manifestObjects(text: string): any[] {
  const out: any[] = []
  for (const doc of text.split(/^---\s*$/m)) {
    if (!doc.trim()) continue
    try {
      const parsed = (globalThis as any).Bun.YAML.parse(doc)
      if (parsed?.kind && parsed?.metadata?.name) out.push(parsed)
    } catch {}
  }
  return out
}

export type Pending = { kind: string; name: string; ns?: string; state: "changed" | "new" | "removed"; deployed?: any; rendered?: any; fields: number }

const idOf = (o: any, ns: string) => `${o.kind}/${o.metadata.namespace ?? ns}/${o.metadata.name}`
// the part of an object two renders of one chart must agree on to be the same release: its own content, not the labels Helm puts on everything
const content = (o: any) => {
  const copy = JSON.parse(JSON.stringify(o))
  delete copy.status
  return copy
}

// A hook (a migration job run before an upgrade) is rendered by `helm template` but is not part of the release's manifest, so it is neither new nor changed.
const isHook = (o: any) => !!o?.metadata?.annotations?.["helm.sh/hook"]

export function pendingBetween(deployed: any[], rendered: any[], ns: string): Pending[] {
  const was = new Map(deployed.filter((o) => !isHook(o)).map((o) => [idOf(o, ns), o]))
  const will = new Map(rendered.filter((o) => !isHook(o)).map((o) => [idOf(o, ns), o]))
  const out: Pending[] = []
  for (const [id, r] of will) {
    const d = was.get(id)
    const namespace = r.metadata.namespace ?? ns
    if (!d) out.push({ kind: r.kind, name: r.metadata.name, ns: namespace, state: "new", rendered: content(r), fields: 0 })
    else {
      const fields = diffLeaves(content(d), content(r)).length
      if (fields) out.push({ kind: r.kind, name: r.metadata.name, ns: namespace, state: "changed", deployed: content(d), rendered: content(r), fields })
    }
  }
  for (const [id, d] of was) if (!will.has(id)) out.push({ kind: d.kind, name: d.metadata.name, ns: d.metadata.namespace ?? ns, state: "removed", deployed: content(d), fields: 0 })
  return out.sort((a, b) => `${a.kind}/${a.name}`.localeCompare(`${b.kind}/${b.name}`))
}
