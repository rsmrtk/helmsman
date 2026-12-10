import { expect, test } from "bun:test"
import { costChip, upSince } from "./cost"

test("the chip multiplies the time up by the user's own rate, and is empty without a rate or a start", () => {
  const since = Date.parse("2026-12-10T00:00:00Z")
  const now = Date.parse("2026-12-10T21:00:00Z")
  expect(costChip(0.3, since, now)).toBe("⏱ up 21 h, about $6.30 at your $0.30/h")
  expect(costChip(0.3, since, since + 30 * 60_000)).toContain("up 30 min")
  expect(costChip(0.3, since, since + 3 * 86_400_000)).toContain("up 3 d")
  expect(costChip(undefined, since, now)).toBe("")
  expect(costChip(0.3, undefined, now)).toBe("")
  expect(costChip(0.3, now + 1, now)).toBe("")
})

test("the oldest node says since when the cluster has been up", () => {
  expect(upSince([{ metadata: { creationTimestamp: "2026-12-10T05:00:00Z" } }, { metadata: { creationTimestamp: "2026-12-09T18:00:00Z" } }, {}])).toBe(Date.parse("2026-12-09T18:00:00Z"))
  expect(upSince([{}])).toBeUndefined()
})
