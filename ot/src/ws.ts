// The editing workspace: the manifests of a namespace written out as files, one per object, so the editor can show them as a tree and as
// tabs, and mark every line by who wrote it (a release or a hand). Nothing here talks to the cluster: app.tsx reads the objects and applies
// the edits through the guard. Pure, so it is tested.

import { escapeKey, getPath, originOf, shortPath, tokensOf } from "./provenance"

export type Line = { text: string; path: string }

const PLAIN = /^[A-Za-z0-9_./-]+$/
const needsQuote = (s: string) => s === "" || !/^[A-Za-z0-9_./][A-Za-z0-9_./ =+@-]*$/.test(s) || /^(true|false|null|yes|no|on|off|~)$/i.test(s) || /^[-+]?[\d.]+(e[-+]?\d+)?$/i.test(s) || /\s$/.test(s) || /: |\s#/.test(s)
const scalar = (v: unknown): string => (typeof v === "string" ? (needsQuote(v) ? JSON.stringify(v) : v) : v === null || v === undefined ? "null" : String(v))
const key = (k: string) => (PLAIN.test(k) ? k : JSON.stringify(k))
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

// YAML for an object, with the path of the value each line carries (list elements by index: `spec.containers[0].image`). A long text stays a
// block, so a ConfigMap file reads like a file.
export function emitYaml(value: unknown): Line[] {
  const out: Line[] = []
  const put = (indent: number, text: string, path: string) => out.push({ text: " ".repeat(indent) + text, path })
  const field = (indent: number, k: string, v: unknown, path: string, lead = "") => {
    const head = `${lead}${key(k)}:`
    if (typeof v === "string" && v.includes("\n")) {
      put(indent, `${head} |${v.endsWith("\n") ? "" : "-"}`, path)
      for (const line of v.replace(/\n$/, "").split("\n")) put(indent + (lead ? 2 : 0) + 2, line, path)
    } else if (isObj(v)) {
      const entries = Object.entries(v)
      if (!entries.length) put(indent, `${head} {}`, path)
      else {
        put(indent, head, path)
        entries.forEach(([ck, cv]) => field(indent + (lead ? 2 : 0) + 2, ck, cv, `${path}.${ck}`))
      }
    } else if (Array.isArray(v)) {
      if (!v.length) put(indent, `${head} []`, path)
      else {
        put(indent, head, path)
        list(indent + (lead ? 2 : 0), v, path)
      }
    } else put(indent, `${head} ${scalar(v)}`, path)
  }
  const list = (indent: number, items: unknown[], path: string) => {
    items.forEach((item, i) => {
      const p = `${path}[${i}]`
      if (isObj(item) && Object.keys(item).length) {
        const entries = Object.entries(item)
        // the first key shares the dash line, the others are two columns in; `field` indents children from the dash with `lead`
        entries.forEach(([k, v], n) => field(n === 0 ? indent : indent + 2, k, v, `${p}.${k}`, n === 0 ? "- " : ""))
      } else if (Array.isArray(item) && item.length) {
        put(indent, "-", p)
        list(indent + 2, item, p)
      } else put(indent, `- ${isObj(item) ? "{}" : Array.isArray(item) ? "[]" : scalar(item)}`, p)
    })
  }
  if (isObj(value)) Object.entries(value).forEach(([k, v]) => field(0, k, v, k))
  return out
}

// `spec.template.spec.containers[name=psp].resources.limits.memory` (what managedFields says) as the index path of the same field in this object.
export function indexPath(obj: unknown, owned: string): string | undefined {
  const tokens = tokensOf(owned)
  let cur: any = obj
  let out = ""
  for (const t of tokens) {
    if (cur === undefined || cur === null) return undefined
    if (t.startsWith("[")) {
      const inner = t.slice(1, -1)
      if (!Array.isArray(cur)) return undefined
      let at = -1
      if (/^\d+$/.test(inner)) at = Number(inner)
      else if (inner.startsWith("=")) at = cur.findIndex((x: any) => String(x) === inner.slice(1))
      else {
        const pairs = inner.split(",").map((p) => p.split("=") as [string, string])
        at = cur.findIndex((x: any) => pairs.every(([k, v]) => String(x?.[k]) === v))
      }
      if (at < 0) return undefined
      out += `[${at}]`
      cur = cur[at]
    } else {
      out += (out ? "." : "") + t
      cur = cur[t]
    }
  }
  return out
}

export type Mark = { line: number; kind: "hand" | "release"; who: string; time?: string; chart?: string; created?: boolean; was?: string } // chart: what the chart says for a field a hand changed

// Which lines of the file were written by a hand and which by a release. A line carries the mark of the field it shows.
export function blameFor(obj: any, lines: Line[], chart?: any): Mark[] {
  const o = originOf(obj)
  const byPath = new Map<string, Mark>()
  let lastApplied: any
  try {
    const raw = obj?.metadata?.annotations?.["kubectl.kubernetes.io/last-applied-configuration"]
    lastApplied = raw ? JSON.parse(raw) : undefined
  } catch {}
  for (const w of o.writers) {
    for (const owned of w.paths) {
      const at = indexPath(obj, owned)
      if (!at || (byPath.has(at) && byPath.get(at)!.kind === "hand")) continue
      const hand = w.source === "hand"
      // for a field a hand changed in an object a chart describes: what the chart says, so the line shows what it was meant to be
      const was = hand && chart ? getPath(chart, owned) : undefined
      const chartText = hand && chart ? (was === undefined ? "(not in the chart)" : (typeof was === "string" ? was : JSON.stringify(was)).slice(0, 60)) : undefined
      // the value kubectl apply last sent: what it was before somebody changed it by another way (when it differs from what is there now)
      let wasText: string | undefined
      if (hand && !w.created && lastApplied) {
        const before = getPath(lastApplied, owned)
        if (before !== undefined && JSON.stringify(before) !== JSON.stringify(getPath(obj, owned))) wasText = (typeof before === "string" ? before : JSON.stringify(before)).slice(0, 60)
      }
      byPath.set(at, { line: 0, kind: hand ? "hand" : "release", who: w.manager, ...(w.time ? { time: w.time } : {}), ...(w.created && hand ? { created: true } : {}), ...(chartText !== undefined && !w.created ? { chart: chartText } : {}), ...(wasText !== undefined ? { was: wasText } : {}) })
    }
  }
  const marks: Mark[] = []
  const seen = new Set<string>()
  lines.forEach((l, i) => {
    const m = byPath.get(l.path)
    if (!m) return
    // a block text is one field on many lines: mark it once, on the first
    if (seen.has(l.path)) return
    seen.add(l.path)
    marks.push({ ...m, line: i + 1 })
  })
  return marks
}

// What the editor is given for one object: no status, no managed fields (they are bookkeeping, and noise in a file a person edits). The
// resource version stays, so a replace fails if somebody else changed the object meanwhile.
export function editable(obj: any): any {
  const copy = JSON.parse(JSON.stringify(obj))
  delete copy.status
  if (copy.metadata) {
    delete copy.metadata.managedFields
    delete copy.metadata.uid
    delete copy.metadata.creationTimestamp
    delete copy.metadata.generation
    delete copy.metadata.selfLink
  }
  return copy
}

// whether something can say what an object should be: a chart, or what the last apply sent. Without it (Flux, Terraform, a server-side sync) hm cannot tell a
// difference from none, and says so instead of saying nothing differs.
export const comparableWith = (obj: any, chart?: any) => !!chart || !!obj?.metadata?.annotations?.["kubectl.kubernetes.io/last-applied-configuration"]

export type FileInfo = { file: string; kind: string; name: string; ns?: string; text: string; marks: Mark[]; release?: string; source: string; tool?: string; handFields: string[]; writes?: { who: string; time?: string; source: string; fields?: string[] }[]; readonly?: boolean; pending?: { state: string; release: string; command: string } }

export const fileOf = (kind: string, name: string) => `${kind}/${name}.yaml`

// One object as its file, with the marks.
export function exportObject(kind: string, obj: any, chart?: any): FileInfo {
  const lines = emitYaml(editable(obj))
  const o = originOf(obj)
  return {
    file: fileOf(kind, obj.metadata.name),
    kind,
    name: obj.metadata.name,
    ...(obj.metadata.namespace ? { ns: obj.metadata.namespace } : {}),
    text: lines.map((l) => l.text).join("\n") + "\n",
    marks: blameFor(obj, lines, chart),
    ...(o.release ? { release: o.release } : {}),
    source: o.source,
    ...(o.tool ? { tool: o.tool } : {}),
    handFields: [...new Set(o.hand.map((h) => shortPath(h.path)))],
    // newest first: who wrote the object last and when, shown above the file
    writes: o.writers.filter((w) => w.source !== "system" && w.time).slice(0, 3).map((w) => ({ who: w.manager, time: w.time, source: w.source, fields: [...new Set(w.paths.map(shortPath))].slice(0, 12) })),
  }
}

export { getPath }

// ---- the other side of a diff: what an object was meant to be -------------------------------------------------------------------------------
// The left side of the editor's diff is the live object with ONLY the fields that differ put back to a value the data proves: the chart (for what
// a hand changed on a release's object), what `kubectl apply` last sent (for what was changed after it), or the previous revision (for what
// the last release changed). Everything else is the live text, so the diff shows exactly those fields and nothing the cluster filled in.

type Assign = { path: string; value: unknown } // value undefined: the field was not there

// every field of `a` and `b` that is not the same, by path; lists whose elements all have a name are matched by it
export function diffLeaves(a: any, b: any, prefix = ""): { path: string; a: unknown; b: unknown }[] {
  const named = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((x) => isObj(x) && typeof (x as any).name === "string")
  if (isObj(a) && isObj(b)) {
    const out: { path: string; a: unknown; b: unknown }[] = []
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out.push(...diffLeaves(a[k], b[k], prefix + (prefix ? "." : "") + escapeKey(k)))
    return out
  }
  if (named(a) && named(b)) {
    const out: { path: string; a: unknown; b: unknown }[] = []
    for (const n of new Set([...(a as any[]).map((x) => x.name), ...(b as any[]).map((x) => x.name)])) {
      out.push(...diffLeaves((a as any[]).find((x) => x.name === n), (b as any[]).find((x) => x.name === n), `${prefix}[name=${n}]`))
    }
    return out
  }
  if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path: prefix, a, b }]
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path: prefix, a, b }]
}

// put `value` at `path` of a copy (a missing value removes the field); false when the path cannot be followed (a list element that is not there)
function assign(root: any, path: string, value: unknown): boolean {
  const tokens = tokensOf(path)
  let cur: any = root
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    const last = i === tokens.length - 1
    if (t.startsWith("[")) {
      if (!Array.isArray(cur)) return false
      const inner = t.slice(1, -1)
      let at = -1
      if (/^\d+$/.test(inner)) at = Number(inner)
      else {
        const pairs = inner.split(",").map((p) => p.split("=") as [string, string])
        at = cur.findIndex((x: any) => pairs.every(([k, v]) => String(x?.[k]) === v))
      }
      if (at < 0) return false
      if (last) {
        if (value === undefined) cur.splice(at, 1)
        else cur[at] = value
        return true
      }
      cur = cur[at]
    } else {
      if (last) {
        if (value === undefined) delete cur[t]
        else cur[t] = value
        return true
      }
      if (cur[t] === undefined || cur[t] === null) {
        if (value === undefined) return true
        cur[t] = tokens[i + 1]!.startsWith("[") ? [] : {}
      }
      cur = cur[t]
    }
  }
  return false
}

// The fields a hand changed that the edit puts back to the chart's value: the ones whose ownership has to go back to the release.
export function restoredPaths(live: any, edited: any, chart: any): string[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  return [...new Set(originOf(live).hand.filter((h) => !h.created).map((h) => h.path))].filter((p) => {
    const want = getPath(chart, p)
    return want !== undefined && same(getPath(edited, p), want) && !same(getPath(live, p), want)
  })
}

export type Baseline = { label: string; text: string; count: number }

// `chart`: the object as the release's current revision renders it; `previous`: as the revision before it did; the last-applied annotation is read from the object.
export function baselineFor(obj: any, chart?: any, previous?: any, revision?: { current?: string; previous?: string }): Baseline | undefined {
  const o = originOf(obj)
  const live = editable(obj)
  let label = ""
  let wanted: Assign[] = []
  const handPaths = [...new Set(o.hand.filter((h) => !h.created).map((h) => h.path))]
  let lastApplied: any
  try {
    const raw = obj?.metadata?.annotations?.["kubectl.kubernetes.io/last-applied-configuration"]
    lastApplied = raw ? JSON.parse(raw) : undefined
  } catch {}
  if (o.source === "release+hand" && chart && handPaths.length) {
    label = o.tool === "argo" ? "what Argo CD wants (its source in git, rendered now)" : `the chart of ${o.release ? "release " + o.release : "its release"}${revision?.current ? ", revision " + revision.current : ""}`
    wanted = handPaths.map((path) => ({ path, value: getPath(chart, path) }))
  } else if (handPaths.length && lastApplied) {
    // Argo CD applies with kubectl and leaves the same annotation: what it last applied is what it wants
    label = o.tool === "argo" ? "what Argo CD last applied" : o.tool ? `what ${o.tool} last applied` : "what kubectl apply last sent"
    wanted = handPaths.map((path) => ({ path, value: getPath(lastApplied, path) }))
  } else if (o.source === "release" && chart && previous) {
    label = o.tool === "argo" ? `the previous release of the Argo CD application${revision?.previous ? " (git " + revision.previous + ")" : ""}` : `the previous revision${revision?.previous ? " " + revision.previous : ""} of release ${o.release ?? ""}`.trim()
    wanted = diffLeaves(previous, chart).filter((d) => !/^(metadata|status)(\.|$)/.test(d.path)).map((d) => ({ path: d.path, value: d.a }))
  }
  const restored = JSON.parse(JSON.stringify(live))
  let count = 0
  for (const w of wanted) {
    if (JSON.stringify(getPath(live, w.path)) === JSON.stringify(w.value)) continue // the same value: nothing to show
    if (assign(restored, w.path, w.value)) count++
  }
  if (!count) return undefined
  return { label, text: emitYaml(restored).map((l) => l.text).join("\n") + "\n", count }
}
