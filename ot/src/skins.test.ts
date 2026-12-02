import { expect, test } from "bun:test"
import { SKINS } from "./skins-data"
import { colorOf, skinToTheme } from "./skins"
import { resolveTheme } from "./theme"

test("colour names and hex forms", () => {
  expect(colorOf("dodgerblue")).toBe("#1e90ff")
  expect(colorOf("#FFF")).toBe("#ffffff")
  expect(colorOf("default")).toBeUndefined()
})

test("every bundled skin becomes a theme that resolves, with real colours for the roles hm draws", () => {
  for (const [name, text] of Object.entries(SKINS)) {
    const json = skinToTheme(text)
    expect(json, name).toBeDefined()
    const theme = resolveTheme(json as any, "dark")
    for (const role of ["background", "text", "primary", "error", "warning", "success", "textMuted"] as const) expect(theme[role], `${name}.${role}`).toBeDefined()
  }
})

test("dracula keeps its own palette", () => {
  const json = skinToTheme(SKINS.dracula!)!
  expect(json.theme.background).toBe("#282a36")
  expect(json.theme.text).toBe("#f8f8f2")
  expect(json.theme.error).toBe("#ff5555")
})

test("a light skin is told apart from a dark one by its background", () => {
  const lum = (hex: string) => parseInt(hex.slice(1, 3), 16)
  expect(lum(skinToTheme(SKINS["solarized-light"]!)!.theme.background!)).toBeGreaterThan(200)
  expect(lum(skinToTheme(SKINS["solarized-dark"]!)!.theme.background!)).toBeLessThan(60)
})
