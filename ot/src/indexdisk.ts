// The last read of a cluster, kept on disk so the next start shows something at once (marked with its age) while the real read runs.
// Only what the index already holds is written: secrets are names, never values. The file is private to the user.
import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import type { Items } from "./graph"

const MAX_AGE = 24 * 3600_000
/** Everything hm caches lives under this folder. */
export const cacheRoot = () => path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), ".cache"), "hm")
const dir = () => path.join(cacheRoot(), "index")
const fileOf = (key: string) => path.join(dir(), (key || "current").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) + ".json")

export function saveIndex(key: string, at: number, items: Items): void {
  try {
    mkdirSync(dir(), { recursive: true, mode: 0o700 })
    const tmp = fileOf(key) + ".tmp"
    writeFileSync(tmp, JSON.stringify({ key, at, items }), { mode: 0o600 })
    renameSync(tmp, fileOf(key)) // a reader never sees half a file
  } catch {}
}

export function loadIndexFile(key: string, now = Date.now()): { at: number; items: Items } | undefined {
  try {
    const doc = JSON.parse(readFileSync(fileOf(key), "utf8"))
    if (doc?.key !== key || typeof doc.at !== "number" || now - doc.at > MAX_AGE || !doc.items) return undefined
    return { at: doc.at, items: doc.items as Items }
  } catch {
    return undefined
  }
}
