import { expect, test } from "bun:test"
import { offsetAt, position, thumb } from "./scrollbar"

test("no thumb when everything fits", () => {
  expect(thumb(10, 20, 0, 20)).toBeUndefined()
  expect(thumb(20, 20, 0, 20)).toBeUndefined()
})

test("the thumb is as long as the share that shows, and moves from the top to the bottom of the track", () => {
  expect(thumb(100, 25, 0, 20)).toEqual({ start: 0, size: 5 })
  expect(thumb(100, 25, 75, 20)).toEqual({ start: 15, size: 5 }) // at the end the thumb touches the bottom
  const mid = thumb(100, 25, 37, 20)!
  expect(mid.start).toBeGreaterThan(0)
  expect(mid.start + mid.size).toBeLessThan(20)
})

test("a very long text still has a visible thumb, and scrolling past the end does not push it out", () => {
  expect(thumb(1_000_000, 20, 0, 20)!.size).toBe(1)
  expect(thumb(100, 25, 9999, 20)).toEqual({ start: 15, size: 5 })
  expect(thumb(100, 25, -5, 20)).toEqual({ start: 0, size: 5 })
})

test("a click on the track puts the thumb under the pointer, and the ends are the ends", () => {
  expect(offsetAt(100, 25, 20, 0)).toBe(0)
  expect(offsetAt(100, 25, 20, 19)).toBe(75)
  const half = offsetAt(100, 25, 20, 10)
  expect(half).toBeGreaterThan(30)
  expect(half).toBeLessThan(45)
  expect(offsetAt(10, 25, 20, 5)).toBe(0)
})

test("the position in the title is 1-based and ends at the total", () => {
  expect(position(980, 30, 0)).toBe("1-30/980")
  expect(position(980, 30, 950)).toBe("951-980/980")
  expect(position(10, 30, 0)).toBe("1-10/10")
  expect(position(0, 30, 0)).toBe("")
})

test("a capped thumb stays short and still reaches both ends", () => {
  expect(thumb(1000, 500, 0, 100, 8)).toEqual({ start: 0, size: 8 })
  expect(thumb(1000, 500, 500, 100, 8)).toEqual({ start: 92, size: 8 })
  expect(offsetAt(1000, 500, 100, 99, 8)).toBe(500)
})
