import { afterEach, beforeEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { headerLine } from "./chrome"
import { resetClicks } from "./mouse"

beforeEach(() => resetClicks())
afterEach(() => resetClicks())

const base = { index: 1, width: 120, context: "stage", readOnly: false, app: "2.5.0", canGoBack: false, numbers: [], sort: false, onBack: () => {}, onExit: () => {}, onTheme: () => {} } as any

test("the header line shows the drifted chip next to the health badge, and a click on it opens them", async () => {
  let opened = 0
  const setup = await testRender(() => headerLine({ ...base, badge: { level: "healthy", users: 0, degraded: 0, cleared: 0, clearFor: 0 }, drifted: 2, onDrifted: () => opened++ }), { width: 120, height: 3 })
  await setup.renderOnce()
  const row = setup.captureCharFrame().split("\n")[0]!
  expect(row).toContain("● ok")
  expect(row).toContain("2 drifted")
  await setup.mockMouse.click(60, 0)
  expect(opened).toBe(1)
  setup.renderer.destroy()
})

test("with nothing drifted the header says nothing about it", async () => {
  const setup = await testRender(() => headerLine({ ...base, drifted: 0 }), { width: 120, height: 3 })
  await setup.renderOnce()
  expect(setup.captureCharFrame()).not.toContain("drifted")
  setup.renderer.destroy()
})
