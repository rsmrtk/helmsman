// What hm saw of each object, version by version, on disk. A version is kept only when the text differs from the newest one, so a quiet cluster
// writes nothing. This is the "past changes": the newest version is the state now, the older ones are what it was before.
// Pure but for the folder it is given, so it is tested with a temp folder.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { stamp } from "./changeset"
import { editable, emitYaml } from "./ws"

export type Version = { time: number; text: string }
export const KEEP = 15 // versions per object: enough to see a week of rollouts, not a log that grows for ever

export const historyRoot = (context: string, home = homedir()) => join(process.env.XDG_CACHE_HOME || join(home, ".cache"), "hm", "hist", context || "current")

// the object as the editor shows it, without its version number: the number moves with every status write and is not a change
export const snapshotText = (obj: any) =>
  emitYaml(editable(obj)).map((l) => l.text).join("\n").replace(/^\s*resourceVersion: .*\n?/m, "") + "\n"

// Leader election: the controller rewrites a lease annotation every few seconds, so the object "changes" all the time and says nothing. Not tracked.
export const isLeaderLease = (obj: any) => obj?.metadata?.annotations?.["control-plane.alpha.kubernetes.io/leader"] !== undefined

// drops what was kept for an object that turned out not to be worth keeping
export const forget = (root: string, obj: any) => rmSync(join(root, keyOf(obj)), { recursive: true, force: true })

const keyOf = (obj: any) => `${String(obj.kind).toLowerCase()}/${obj.metadata.name}${obj.metadata.namespace ? "@" + obj.metadata.namespace : ""}`

const names = (dir: string): number[] => {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(".yaml")).map((f) => Number(f.slice(0, -5))).filter(Number.isFinite).sort((a, b) => b - a)
  } catch {
    return []
  }
}

// Records the object when it differs from the newest kept version (only that one file is read, so a quiet cluster costs little); returns the times
// of its versions, newest first. The first is the state now.
export function record(root: string, obj: any, now = Date.now()): number[] {
  const dir = join(root, keyOf(obj))
  const text = snapshotText(obj)
  const times = names(dir)
  if (times.length) {
    try {
      if (readFileSync(join(dir, `${times[0]}.yaml`), "utf8") === text) return times
    } catch {}
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${now}.yaml`), text)
  const all = [now, ...times]
  for (const old of all.slice(KEEP)) rmSync(join(dir, `${old}.yaml`), { force: true })
  return all.slice(0, KEEP)
}

// the versions with their text, newest first
export const versionsOf = (root: string, obj: any, times: number[]): Version[] =>
  times.flatMap((time) => {
    try {
      return [{ time, text: readFileSync(join(root, keyOf(obj), `${time}.yaml`), "utf8") }]
    } catch {
      return []
    }
  })

// An object changed in the window when the newest version is recent and there is one before it.
export const changedIn = (times: number[], now: number, windowMs: number) => times.length >= 2 && now - times[0] <= windowMs

// `History/service/istio-ingress@istio-ingress/20261221 10:52:07 GMT+3.yaml`: a past version as a read-only file, named by when hm saw it.
export function historyFile(obj: any, time: number): string {
  return `History/${keyOf(obj)}/${stamp(time, true)}.yaml`
}

// the line count that differs, for the "N fields" number of a baseline
export function linesChanged(before: string, after: string): number {
  const a = new Set(before.split("\n"))
  const b = new Set(after.split("\n"))
  return [...b].filter((l) => !a.has(l)).length + [...a].filter((l) => !b.has(l)).length
}

// the version before the newest, for an object, filled in by the Changes session and read when its files are built
export const previousVersion = new WeakMap<object, Version & { count: number }>()
