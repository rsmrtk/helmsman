import { expect, test } from "bun:test"
import { applyColumns, kindOfGvr, parseAliases, parseHotkeys, parseViews, viewFor } from "./userconfig"

const builtin = (r: string) => ({ pods: "pods", deployments: "deployments" } as Record<string, string>)[r]

test("aliases map a word to a resource, built-in or custom", () => {
  expect(parseAliases("aliases:\n  PP: v1/pods\n  dp: apps/v1/deployments\n  app: argoproj.io/v1alpha1/applications\n  bad: 3\n")).toEqual({ pp: "v1/pods", dp: "apps/v1/deployments", app: "argoproj.io/v1alpha1/applications" })
  expect(kindOfGvr("v1/pods", builtin)).toBe("pods")
  expect(kindOfGvr("apps/v1/deployments", builtin)).toBe("deployments")
  expect(kindOfGvr("argoproj.io/v1alpha1/applications", builtin)).toBe("applications.argoproj.io")
  expect(kindOfGvr("certificates", builtin)).toBe("certificates")
  expect(parseAliases(": : :")).toEqual({})
})

test("hotkeys", () => {
  const list = parseHotkeys("hotKeys:\n  shift-0:\n    shortCut: Shift-0\n    description: Viewing pods\n    command: pods\n  broken:\n    description: no key\n")
  expect(list).toEqual([{ name: "shift-0", shortCut: "Shift-0", description: "Viewing pods", command: "pods" }])
})

const TABLE = { columns: ["NAMESPACE", "NAME", "READY", "AGE"], rows: [{ cells: ["web", "api", "1/1", "3d"] }, { cells: ["db", "pg", "0/1", "1h"] }] }

test("views pick and order columns, ignore modifiers and custom columns, and carry a sort", () => {
  const views = parseViews("views:\n  v1/pods:\n    columns: [AGE, NAMESPACE|W, NAME, 'IP:.status.podIP', NOPE]\n    sortColumn: AGE:desc\n  apps/v1/deployments:\n    columns: [NAME]\n")
  expect(views["v1/pods"]).toEqual({ columns: ["AGE", "NAMESPACE", "NAME", "NOPE"], sort: { column: "AGE", desc: true } })
  expect(viewFor(views, "pods")).toBeDefined()
  expect(viewFor(views, "deployments")!.columns).toEqual(["NAME"])
  expect(viewFor(views, "services")).toBeUndefined()
  const shown = applyColumns(TABLE, views["v1/pods"])
  expect(shown.columns).toEqual(["AGE", "NAMESPACE", "NAME"])
  expect(shown.rows[0]!.cells).toEqual(["3d", "web", "api"])
  expect(applyColumns(TABLE, { columns: ["X", "Y"] })).toBe(TABLE) // nothing it knows: untouched
  expect(applyColumns(TABLE, undefined)).toBe(TABLE)
})
