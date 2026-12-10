import { beforeEach, expect, test } from "bun:test"
import { click, once, resetClicks } from "./mouse"

beforeEach(() => resetClicks()) // another test file may have clicked a moment ago

test("a click runs once even when the release is delivered twice", async () => {
  let n = 0
  const handler = click(() => n++)
  handler({ button: 0 })
  handler({ button: 0 })
  expect(n).toBe(1)
  await new Promise((r) => setTimeout(r, 300))
  handler({ button: 0 })
  expect(n).toBe(2) // a later, separate click still works
})

test("only the left button clicks, and the event is stopped", () => {
  let n = 0
  let stopped = 0
  const handler = click(() => n++)
  handler({ button: 2, stopPropagation: () => stopped++ })
  expect(n).toBe(0)
  return new Promise<void>((resolve) =>
    setTimeout(() => {
      handler({ button: 0, stopPropagation: () => stopped++ })
      expect(n).toBe(1)
      expect(stopped).toBe(1)
      resolve()
    }, 300),
  )
})

test("once", () => {
  let n = 0
  const f = once(() => n++)
  f()
  f()
  expect(n).toBe(1)
})
