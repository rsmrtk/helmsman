import { describe, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { adaptTheme, apart, audit, contrast, lift, MIN_APART } from "./adapt"
import { THEME_JSON, THEME_NAMES, resolveTheme } from "./theme"

const raw = (name: string) => resolveTheme(THEME_JSON[name]! as any, "dark")

describe("every theme, as hm uses it", () => {
  for (const name of THEME_NAMES) {
    test(`${name}: text reads, hints read, red is not amber, the cursor text reads`, () => {
      const t = adaptTheme(raw(name))
      expect(audit(t)).toEqual([])
    })
  }
})

test("a theme that already passes comes back unchanged", () => {
  const t = raw("rsmrtk")
  const a = adaptTheme(t)
  if (audit(t).length === 0) for (const role of ["text", "textMuted", "primary", "error", "warning"] as const) expect(a[role]).toEqual(t[role])
})

test("the audit finds what it should in the themes as shipped (this is why they are adapted)", () => {
  expect(audit(raw("everforest")).join()).toContain("error and warning")
  expect(audit(raw("one-dark")).join()).toContain("textMuted")
})

test("a colour is lifted only as far as it needs, and keeps reading as itself", () => {
  const bg = RGBA.fromInts(20, 20, 30)
  const dim = RGBA.fromInts(60, 70, 90)
  const lifted = lift(dim, bg, 4.5)
  expect(contrast(lifted, bg)).toBeGreaterThanOrEqual(4.5)
  expect(contrast(RGBA.fromInts(230, 230, 230), bg)).toBeGreaterThan(4.5)
  expect(lift(RGBA.fromInts(230, 230, 230), bg, 4.5)).toEqual(RGBA.fromInts(230, 230, 230)) // already fine: untouched
})

test("when error and amber are neighbours they are pulled apart, red stays red", () => {
  const t = adaptTheme(raw("everforest"))
  expect(apart(t.error, t.warning)).toBeGreaterThanOrEqual(MIN_APART)
  expect(t.error.r).toBeGreaterThan(t.error.g * 1.5) // reads as red
})

test("a light background is handled the other way round", () => {
  const light = { ...raw("rsmrtk"), background: RGBA.fromInts(250, 250, 250), text: RGBA.fromInts(200, 200, 200) }
  expect(contrast(adaptTheme(light as any).text, RGBA.fromInts(250, 250, 250))).toBeGreaterThanOrEqual(4.5)
})
