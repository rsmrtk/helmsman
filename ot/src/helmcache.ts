// A release's manifest never changes for a given revision, so it is read from Helm once and kept on disk: opening the editor again costs no
// helm call at all. Pure file work, so it is tested; app.tsx passes in the function that asks Helm.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const manifestPath = (context: string, ns: string, release: string, revision: string, home = homedir()) =>
  join(process.env.XDG_CACHE_HOME || join(home, ".cache"), "hm", "helm", context || "current", ns, release, `${revision}.yaml`)

export async function cachedManifest(context: string, ns: string, release: string, revision: string | undefined, fetch: () => Promise<string>, home?: string): Promise<string> {
  if (!revision) return fetch() // no revision to name the file by: ask every time
  const path = manifestPath(context, ns, release, revision, home)
  try {
    return readFileSync(path, "utf8")
  } catch {}
  const text = await fetch()
  if (text) {
    // an empty answer (helm failed) is not remembered: the next open asks again
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  return text
}

// The rows of `kubectl get secrets -l owner=helm`: one secret per release revision, labelled with the release, the revision and its status. They say
// what is deployed and what came before without calling helm at all.
export type ReleaseRow = { ns: string; name: string; revision: number; status: string; at: string }
export const parseReleaseRows = (text: string): ReleaseRow[] =>
  text
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 5 && /^\d+$/.test(c[2]!))
    .map((c) => ({ ns: c[0]!, name: c[1]!, revision: Number(c[2]), status: c[3]!, at: c[4]! }))

// the revision in force and the one before it (the last that was replaced), the same two the editor compares a release's objects against
export function revisionsOf(rows: ReleaseRow[], ns: string, name: string): { current?: string; previous?: string } {
  const mine = rows.filter((r) => r.ns === ns && r.name === name)
  const current = mine.find((r) => r.status === "deployed")
  if (!current) return {}
  const previous = mine.filter((r) => r.revision < current.revision && r.status === "superseded").sort((a, b) => b.revision - a.revision)[0]
  return { current: String(current.revision), ...(previous ? { previous: String(previous.revision) } : {}) }
}

// The same, from the server-side table (`kubectl get secrets -A -l owner=helm -L name,version,status --no-headers`): the label columns come last, and
// the secrets' contents (the whole release, packed) never leave the cluster. There is no time in it, only an age, so `at` is empty.
export const parseReleaseTable = (text: string): ReleaseRow[] =>
  text
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 8 && /^\d+$/.test(c[c.length - 2]!))
    .map((c) => ({ ns: c[0]!, name: c[c.length - 3]!, revision: Number(c[c.length - 2]), status: c[c.length - 1]!, at: "" }))

// the secrets of a namespace listing (`kubectl get secrets -A --no-headers`): their names are all the index needs, not what is in them
export const parseSecretNames = (text: string): { kind: string; metadata: { name: string; namespace: string }; type: string }[] =>
  text
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 5)
    .map((c) => ({ kind: "Secret", metadata: { name: c[1]!, namespace: c[0]! }, type: c[2]! }))
