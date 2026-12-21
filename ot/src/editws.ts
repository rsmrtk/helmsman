// The files of an editing session, on disk: the manifests of one namespace (one file per object, in a folder per kind), a meta file that
// tells the editor who wrote which line, and, after the editor closes, which files a person changed. The cluster is not touched here.

import { execFile } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { baselineFor, comparableWith, editable, emitYaml, exportObject, type Baseline, type FileInfo, type Mark } from "./ws"
import type { ChartConf, Pending } from "./charts"
import { pluralOf } from "./graph"
import { linesChanged, previousVersion } from "./history"

// What the namespace shows in the sidebar. Secrets are never written out.
export const EDIT_KINDS = "deployments,statefulsets,daemonsets,services,ingresses,configmaps,horizontalpodautoscalers,poddisruptionbudgets,networkpolicies,cronjobs,roles,rolebindings,serviceaccounts,persistentvolumeclaims"
// not in a namespace: who may do what in the whole cluster. A hand on these is the change that matters most, and nothing else shows it.
export const EDIT_KINDS_CLUSTER = "clusterroles,clusterrolebindings"

export type Revision = { release: string; revision: string | number; status?: string; updated?: string; description?: string }
export type GroupMeta = { dir: string; label: string; hl: string; count: number }
export type Meta = { namespace: string; context: string; history: Revision[]; groups?: GroupMeta[]; seq?: number; syncedAt?: number; stale?: string[]; error?: string; files: Record<string, { kind: string; name: string; release?: string; source: string; tool?: string; comparable?: boolean; readonly?: boolean; pending?: { state: string; release: string; command: string }; handFields: string[]; marks: Mark[]; baseline?: { label: string; count: number } }> }

// next to the session folder, not in it: the editor's tree must show manifests only
export const metaPath = (dir: string) => `${dir}.meta.json`
// the left side of each file's diff, laid out like the session (the editor opens it beside the file)
export const baseDir = (dir: string) => `${dir}.base`
// each file as hm last wrote it: what the editor's margin compares your edits with (green added, blue changed, red removed, as in an IDE's git margin)
export const origDir = (dir: string) => `${dir}.orig`

export const sessionDir = (context: string, ns: string, home = homedir()) => join(process.env.XDG_CACHE_HOME || join(home, ".cache"), "hm", "ws", context || "current", ns)

type Previous = (item: any) => { chart?: any; previous?: any; revision?: { current?: string; previous?: string } }
export type Entry = { info: FileInfo; baseline?: Baseline; comparable: boolean }

// A file's record for the editor: who wrote which line, where its "was" comes from.
const metaOf = (e: Entry) => ({ kind: e.info.kind, name: e.info.name, ...(e.info.release ? { release: e.info.release } : {}), source: e.info.source, ...(e.info.tool ? { tool: e.info.tool } : {}), ...(e.info.readonly ? { readonly: true, pending: e.info.pending } : {}), comparable: e.comparable, handFields: e.info.handFields, writes: e.info.writes, marks: e.info.marks, ...(e.baseline ? { baseline: { label: e.baseline.label, count: e.baseline.count } } : {}) })

// The files of a session for these objects, not yet written. `place` decides where an object's file goes (the default is a folder per kind);
// the baseline is what it was meant to be, for the editor's red lines: only when the data says something (a chart, a last apply, a previous revision).
function buildEntries(items: any[], place?: (item: any) => string, chartOf?: (item: any) => any, previousOf?: Previous, extra: Entry[] = []): Entry[] {
  const out: Entry[] = [...extra]
  for (const item of items) {
    if (!item?.kind || !item.metadata?.name || item.kind === "Secret") continue
    const exported = exportObject(pluralOf(item.kind), item, chartOf?.(item))
    const info = place ? { ...exported, file: place(item) } : exported
    const rev = previousOf?.(item)
    const chart = rev?.chart ?? chartOf?.(item)
    let baseline = baselineFor(item, chart, rev?.previous, rev?.revision)
    // nothing says what it should be (no chart, no last apply): what hm saw before the newest change is the "was"
    const before = previousVersion.get(item)
    if (!baseline && before) baseline = { label: `what hm saw at ${new Date(before.time).toTimeString().slice(0, 5)} on ${new Date(before.time).toDateString().slice(4, 10)}, before the change`, text: before.text, count: before.count }
    out.push({ info, baseline, comparable: comparableWith(item, chart) || !!before })
  }
  return out
}

// The files for what is not released yet: each object as the chart would make it (or as it is deployed, when the chart drops it), read-only. The red
// lines of the editor come from the deployed text, the green ones from the rendered one, so a file shows what the next release changes.
export function pendingEntries(list: Pending[], conf: ChartConf, revision?: string): Entry[] {
  const command = `helm upgrade ${conf.release} ${conf.path} -n ${conf.namespace} --reuse-values`
  const text = (o: any) => emitYaml(editable(o)).map((l) => l.text).join("\n") + "\n"
  return list.map((p) => {
    const shown = p.state === "removed" ? p.deployed : p.rendered
    const info: FileInfo = {
      file: `Pending/${String(p.kind).toLowerCase()}/${p.name}${p.ns ? "@" + p.ns : ""}.yaml`,
      kind: pluralOf(p.kind), name: p.name, ...(p.ns ? { ns: p.ns } : {}), text: text(shown), marks: [], release: conf.release, source: "pending", handFields: [],
      readonly: true, pending: { state: p.state, release: conf.release, command },
    }
    const baseline: Baseline | undefined = p.state === "changed" ? { label: `what is deployed now (release ${conf.release}${revision ? ", revision " + revision : ""})`, text: text(p.deployed), count: p.fields } : undefined
    return { info, ...(baseline ? { baseline } : {}), comparable: true }
  })
}

// The older versions of the changed objects as read-only files (the newest version is the object itself, so it is not repeated).
export function historyEntries(objs: { obj: any; versions: { time: number; text: string }[] }[], file: (obj: any, time: number) => string): Entry[] {
  const out: Entry[] = []
  for (const { obj, versions } of objs) {
    for (const v of versions.slice(1)) {
      const info: FileInfo = { file: file(obj, v.time), kind: pluralOf(obj.kind), name: obj.metadata.name, ...(obj.metadata.namespace ? { ns: obj.metadata.namespace } : {}), text: v.text, marks: [], source: "history", handFields: [], readonly: true, writes: [{ who: "hm", time: new Date(v.time).toISOString(), source: "history" }] }
      out.push({ info, comparable: true })
    }
  }
  return out
}

export type Session = { dir: string; context: string; infos: FileInfo[]; meta: Meta }

// The version of an object changes with every write to it, its status included, so it is not part of "did the cluster change this".
export const withoutVersion = (text: string) => text.replace(/^\s*resourceVersion: .*$/m, "")

// the same text with the object's current version, so a replace is accepted when only the version moved (a status update is a new version)
export const withVersion = (text: string, version: string) => text.replace(/^(\s*)resourceVersion: .*$/m, `$1resourceVersion: ${JSON.stringify(version)}`)

const writeFile = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

// the editor watches this file: write it whole or not at all
const writeMeta = (dir: string, meta: Meta) => {
  const path = metaPath(dir)
  writeFileSync(`${path}.tmp`, JSON.stringify(meta))
  renameSync(`${path}.tmp`, path)
}

// Writes the session (replacing the last one of this namespace).
export function writeSession(dir: string, context: string, ns: string, items: any[], history: Revision[] = [], place?: (item: any) => string, groups?: GroupMeta[], chartOf?: (item: any) => any, previousOf?: Previous, extra?: Entry[]): Session {
  rmSync(dir, { recursive: true, force: true })
  rmSync(baseDir(dir), { recursive: true, force: true })
  rmSync(origDir(dir), { recursive: true, force: true })
  const meta: Meta = { namespace: ns, context, history, ...(groups ? { groups } : {}), files: {}, seq: 0, syncedAt: Date.now(), stale: [] }
  const infos: FileInfo[] = []
  for (const e of buildEntries(items, place, chartOf, previousOf, extra)) {
    writeFile(join(dir, e.info.file), e.info.text)
    writeFile(join(origDir(dir), e.info.file), e.info.text)
    if (e.baseline) writeFile(join(baseDir(dir), e.info.file), e.baseline.text)
    infos.push(e.info)
    meta.files[e.info.file] = metaOf(e)
  }
  writeMeta(dir, meta)
  return { dir, context, infos, meta }
}

export type SyncResult = { added: string[]; removed: string[]; updated: string[]; stale: string[] }

// Brings an open session up to date with the cluster without touching what a person is editing: a file nobody edited follows the cluster (new
// objects appear, changed ones are rewritten, ones that are no longer a change disappear); a file with edits in it is left alone, and named stale
// when the cluster changed that object since. The editor sees the meta file change and redraws.
export function syncSession(session: Session, items: any[], history: Revision[], place?: (item: any) => string, groups?: GroupMeta[], chartOf?: (item: any) => any, previousOf?: Previous, extra?: Entry[]): SyncResult {
  const { dir, infos, meta } = session
  const result: SyncResult = { added: [], removed: [], updated: [], stale: [] }
  const entries = buildEntries(items, place, chartOf, previousOf, extra)
  const wanted = new Set(entries.map((e) => e.info.file))
  const read = (file: string) => {
    try {
      return readFileSync(join(dir, file), "utf8")
    } catch {
      return undefined
    }
  }
  for (const e of entries) {
    const file = e.info.file
    const cur = infos.find((i) => i.file === file)
    if (!cur) {
      writeFile(join(dir, file), e.info.text)
      writeFile(join(origDir(dir), file), e.info.text)
      infos.push(e.info)
      result.added.push(file)
    } else {
      const onDisk = read(file)
      const edited = onDisk !== undefined && onDisk !== cur.text
      const changed = withoutVersion(e.info.text) !== withoutVersion(cur.text)
      if (!edited && (changed || onDisk === undefined)) {
        writeFile(join(dir, file), e.info.text)
        writeFile(join(origDir(dir), file), e.info.text) // the margin compares with the cluster's latest, for a file nobody edited
        cur.text = e.info.text
        result.updated.push(file)
      } else if (edited && changed) result.stale.push(file)
      Object.assign(cur, { marks: e.info.marks, release: e.info.release, source: e.info.source, handFields: e.info.handFields, writes: e.info.writes })
    }
    const basePath = join(baseDir(dir), file)
    if (e.baseline) writeFile(basePath, e.baseline.text)
    else rmSync(basePath, { force: true })
    meta.files[file] = metaOf(e)
  }
  for (const cur of [...infos]) {
    if (wanted.has(cur.file)) continue
    const onDisk = read(cur.file)
    if (onDisk !== undefined && onDisk !== cur.text) continue // it has edits in it: it stays, as it is
    rmSync(join(dir, cur.file), { force: true })
    rmSync(join(baseDir(dir), cur.file), { force: true })
    rmSync(join(origDir(dir), cur.file), { force: true })
    infos.splice(infos.indexOf(cur), 1)
    delete meta.files[cur.file]
    result.removed.push(cur.file)
    // a folder left empty goes too, so a group with nothing in it leaves the tree
    for (let d = dirname(join(dir, cur.file)); d.startsWith(dir) && d !== dir; d = dirname(d)) {
      try {
        rmdirSync(d)
      } catch {
        break
      }
    }
  }
  meta.history = history
  if (groups) meta.groups = groups
  meta.stale = result.stale
  meta.syncedAt = Date.now()
  meta.seq = (meta.seq ?? 0) + 1
  delete meta.error
  writeMeta(dir, meta)
  return result
}

// A pause the editor can show: the cluster could not be read.
export function markSyncError(session: Session, message: string) {
  session.meta.error = message.slice(0, 120)
  session.meta.syncedAt = Date.now()
  session.meta.seq = (session.meta.seq ?? 0) + 1
  writeMeta(session.dir, session.meta)
}

// The files a person changed in the editor, with what they were and what they are now.
export function changedFiles(dir: string, infos: FileInfo[]): { info: FileInfo; edited: string }[] {
  const out: { info: FileInfo; edited: string }[] = []
  for (const info of infos) {
    if (info.readonly) continue // what is not released yet is shown, never applied
    let edited: string
    try {
      edited = readFileSync(join(dir, info.file), "utf8")
    } catch {
      continue // deleted in the editor: not an instruction to delete the object
    }
    if (edited !== info.text) out.push({ info, edited })
  }
  return out
}

// What changed in a file, as `diff -u` says it (without its two header lines). Empty when the system has no diff.
export function diffText(before: string, after: string): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), "hm-diff-"))
  writeFileSync(join(dir, "before"), before)
  writeFileSync(join(dir, "after"), after)
  return new Promise((resolve) => {
    execFile("diff", ["-u", join(dir, "before"), join(dir, "after")], (_error, stdout) => {
      rmSync(dir, { recursive: true, force: true })
      resolve(stdout.split("\n").slice(2).filter((l) => l !== ""))
    })
  })
}
