import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

// A bookmark is a saved place: a cluster, a namespace and a view. Ctrl-B on a screen saves it (or removes it when it is
// already saved); `:bookmarks` lists them, and they head the `:` palette. The file is ~/.config/hm/bookmarks.yaml.

export type Bookmark = { context: string; namespace: string; view: string }

const dir = () => process.env.HM_CONFIG_DIR ?? path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "hm")
export const bookmarksFile = () => path.join(dir(), "bookmarks.yaml")

export const sameBookmark = (a: Bookmark, b: Bookmark) => a.context === b.context && a.namespace === b.namespace && a.view === b.view
export const bookmarkLabel = (b: Bookmark) => `★ ${b.context} › ${b.namespace} › ${b.view}`

export function loadBookmarks(): Bookmark[] {
  try {
    const doc = Bun.YAML.parse(readFileSync(bookmarksFile(), "utf8"))
    if (!Array.isArray(doc)) return []
    return doc.filter((x) => x && typeof x.context === "string" && typeof x.view === "string").map((x) => ({ context: x.context, namespace: String(x.namespace ?? "all"), view: x.view }))
  } catch {
    return []
  }
}

export function saveBookmarks(list: Bookmark[]) {
  const file = bookmarksFile()
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, Bun.YAML.stringify(list, null, 2) + "\n", { mode: 0o600 })
  renameSync(tmp, file)
}

// Saves `place`, or removes it when it is already there. Returns what happened.
export function toggleBookmark(place: Bookmark): { added: boolean } {
  const list = loadBookmarks()
  const at = list.findIndex((b) => sameBookmark(b, place))
  if (at >= 0) {
    list.splice(at, 1)
    saveBookmarks(list)
    return { added: false }
  }
  saveBookmarks([...list, place])
  return { added: true }
}
