import { expect, test } from "bun:test"
import { BAR_CELLS, barOf } from "./bars"

test("a share becomes a bar of fixed length, coloured by how full it is, and a non-number stays text", () => {
  expect(barOf("72")).toEqual({ fill: "▇".repeat(4), empty: "░░", label: "72%", level: "warn" })
  expect(barOf("3%")).toMatchObject({ fill: "▇", level: "ok" }) // a little is still shown
  expect(barOf("0")).toMatchObject({ fill: "", label: "0%" })
  const over = barOf("340")!
  expect(over.fill.length + over.empty.length).toBe(BAR_CELLS) // over the request still fits the cell
  expect(over).toMatchObject({ label: "340%", level: "error" })
  for (const text of ["-", "n/a", "", undefined, "12m"]) expect(barOf(text)).toBeUndefined()
})
