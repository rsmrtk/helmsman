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
  // a release elsewhere on the row is not a click on the chip: it used to open the editor
  await setup.mockMouse.click(2, 0)
  expect(opened).toBe(0)
  await setup.mockMouse.click(row.indexOf("2 drifted") + 1, 0)
  expect(opened).toBe(1)
  setup.renderer.destroy()
})

test("with nothing drifted the header says nothing about it", async () => {
  const setup = await testRender(() => headerLine({ ...base, drifted: 0 }), { width: 120, height: 3 })
  await setup.renderOnce()
  expect(setup.captureCharFrame()).not.toContain("drifted")
  setup.renderer.destroy()
})

test("the header shows the cost estimate when there is one, and nothing when there is not", async () => {
  const withCost = await testRender(() => headerLine({ ...base, width: 160, cost: "⏱ up 21 h, about $6.30 at your $0.30/h" }), { width: 160, height: 3 })
  await withCost.renderOnce()
  expect(withCost.captureCharFrame()).toContain("about $6.30 at your $0.30/h")
  withCost.renderer.destroy()
  const without = await testRender(() => headerLine({ ...base }), { width: 160, height: 3 })
  await without.renderOnce()
  expect(without.captureCharFrame()).not.toContain("at your")
  without.renderer.destroy()
})
