import { expect, test } from "bun:test"
import { digitOf, favouriteOf, SORT_KEY } from "./chrome"

test("the 3 key is Sort on every page, and favourites skip it in both directions", () => {
  expect(SORT_KEY).toBe("3")
  expect([0, 1, 2, 3, 4, 5].map(digitOf)).toEqual([0, 1, 2, 4, 5, 6])
  expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(favouriteOf)).toEqual([0, 1, 2, undefined, 3, 4, 5, 6, 7, 8])
  for (const favourite of [0, 1, 2, 3, 4, 5, 6, 7]) expect(favouriteOf(digitOf(favourite))).toBe(favourite) // the header and the keys agree
})

import { driftChip } from "./chrome"
test("the header names drifted objects only when there are some", () => {
  expect(driftChip(0)).toBe("")
  expect(driftChip(undefined)).toBe("")
  expect(driftChip(2)).toBe("\u{270e} 2 drifted")
})
