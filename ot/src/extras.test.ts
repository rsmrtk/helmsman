import { beforeEach, expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadBookmarks, toggleBookmark } from "./bookmarks"
import { expandVars, inScope, parsePlugins, parseShortcut } from "./plugins"
import { resolveKind } from "./model"

beforeEach(() => {
  process.env.HM_CONFIG_DIR = mkdtempSync(path.join(tmpdir(), "hm-cfg-"))
})

test("a bookmark is saved, listed and removed by the same toggle", () => {
  const place = { context: "prod-sim", namespace: "observability", view: "pods" }
  expect(loadBookmarks()).toEqual([])
  expect(toggleBookmark(place)).toEqual({ added: true })
  expect(toggleBookmark({ ...place, view: "deployments" }).added).toBe(true)
  expect(loadBookmarks()).toHaveLength(2)
  expect(toggleBookmark(place)).toEqual({ added: false })
  expect(loadBookmarks()).toEqual([{ context: "prod-sim", namespace: "observability", view: "deployments" }])
})

const FILE = `
plugins:
  blame:
    shortCut: b
    description: Blame
    scopes: [all]
    command: sh
    args:
      - -c
      - "kubectl-blame $RESOURCE_NAME $NAME -n $NAMESPACE --context $CONTEXT | less"
  restart:
    shortCut: Shift-R
    scopes: [deployments, sts]
    command: kubectl
    args: [rollout, restart, deployment, $NAME]
    dangerous: true
    confirm: true
    background: true
  broken:
    description: no command
`

test("plugins are read from a k9s plugin file", () => {
  const list = parsePlugins(FILE)
  expect(list.map((p) => p.name)).toEqual(["blame", "restart"])
  expect(list[1]).toMatchObject({ dangerous: true, confirm: true, background: true, scopes: ["deployments", "sts"] })
  expect(parsePlugins("blame:\n  shortCut: x\n  command: ls\n")[0]!.name).toBe("blame") // the multi-file shape
  expect(parsePlugins(": nonsense: [")).toEqual([])
})

test("shortcuts", () => {
  expect(parseShortcut("b")).toEqual({ key: "b", ctrl: false })
  expect(parseShortcut("Shift-L")).toEqual({ key: "L", ctrl: false })
  expect(parseShortcut("Ctrl-D")).toEqual({ key: "D", ctrl: true })
  expect(parseShortcut("Alt-X")).toBeUndefined()
})

test("scopes name resources, with aliases, or all", () => {
  const [blame, restart] = parsePlugins(FILE)
  const resolve = (t: string) => resolveKind(t).kind
  expect(inScope(blame!, "pods", resolve)).toBe(true)
  expect(inScope(restart!, "deployments", resolve)).toBe(true)
  expect(inScope(restart!, "statefulsets", resolve)).toBe(true) // `sts` is an alias
  expect(inScope(restart!, "pods", resolve)).toBe(false)
})

test("variables, and column values", () => {
  expect(expandVars("kubectl -n $NAMESPACE get $RESOURCE_NAME $NAME --context $CONTEXT", { NAMESPACE: "web", RESOURCE_NAME: "pods", NAME: "api-1", CONTEXT: "prod" })).toBe("kubectl -n web get pods api-1 --context prod")
  expect(expandVars("$COL-STATUS $COL-NODE-NAME $UNKNOWN", {}, { STATUS: "Running", "NODE NAME": "n1" })).toBe("Running n1 $UNKNOWN")
})
