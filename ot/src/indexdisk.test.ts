import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

test("an index written to disk comes back with its time, and an old or other one does not", async () => {
  process.env.XDG_CACHE_HOME = mkdtempSync(path.join(tmpdir(), "hm-idx-"))
  const { saveIndex, loadIndexFile } = await import("./indexdisk")
  saveIndex("pulse", 1000, { pods: [{ metadata: { name: "a" } }] })
  expect(loadIndexFile("pulse", 2000)?.at).toBe(1000)
  expect(loadIndexFile("pulse", 2000)?.items.pods).toHaveLength(1)
  expect(loadIndexFile("other", 2000)).toBeUndefined()
  expect(loadIndexFile("pulse", 1000 + 25 * 3600_000)).toBeUndefined()
})
