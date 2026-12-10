import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { sideLine } from "./chrome"
import { hold, drag, release, resetClicks } from "./mouse"
import { afterEach, beforeEach } from "bun:test"
beforeEach(() => resetClicks())
afterEach(() => resetClicks())

test("a log line with a scrollbar keeps the bar in its own unselectable cells and the bar is held through a drag", async () => {
  const seen: number[] = []
  const setup = await testRender(() => <box flexDirection="column" width={40} height={3} onMouseDrag={drag} onMouseUp={release}>
    {sideLine({ color: "#fff", children: <span>{"x".repeat(60)}</span>, bar: { thumb: true }, onBar: (e: any) => seen.push(e.y) })}
  </box>, { width: 40, height: 3 })
  await setup.renderOnce()
  const frame = setup.captureCharFrame().split("\n")[0]!
  expect(frame.length).toBe(40)
  expect(frame.endsWith("██")).toBe(true)
  expect(frame.slice(0, 36)).toBe(" " + "x".repeat(35)) // the line gives up the bar's four cells
  await setup.mockMouse.pressDown(38, 0)
  await setup.mockMouse.moveTo(10, 2) // the pointer leaves the bar
  await setup.mockMouse.moveTo(5, 2)
  await setup.mockMouse.release(5, 2)
  expect(seen.length).toBeGreaterThan(1)
  expect(seen.at(-1)).toBe(2)
  expect(setup.renderer.hasSelection).toBe(false)
  setup.renderer.destroy()
})

import { createSignal } from "solid-js"
import { captureBars } from "./mouse"
test("a held bar keeps following the pointer when its own line is replaced meanwhile (live logs redraw)", async () => {
  const seen: number[] = []
  const [n, setN] = createSignal(0)
  const setup = await testRender(() => <box flexDirection="column" width={40} height={3}>
    {(() => { n(); return sideLine({ color: "#fff", children: <span>{"x".repeat(60)}</span>, bar: { thumb: true }, onBar: (e: any) => seen.push(e.y) }) })()}
  </box>, { width: 40, height: 3 })
  captureBars(setup.renderer)
  await setup.renderOnce()
  await setup.mockMouse.pressDown(38, 0)
  const before = seen.length
  setN(1) // the line under the press is replaced
  await setup.renderOnce()
  await setup.mockMouse.moveTo(38, 1)
  await setup.mockMouse.moveTo(30, 2)
  await setup.mockMouse.release(30, 2)
  expect(seen.length).toBeGreaterThan(before + 1)
  expect(seen.at(-1)).toBe(2)
  setup.renderer.destroy()
})
