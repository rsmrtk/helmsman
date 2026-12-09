import { expect, test } from "bun:test"
import { dataLines, valueText } from "./secret-lines"

const page = ["Name:         db", "Type:         Opaque", "", "Data", "====", "password:     32 bytes", "user.name:    5 bytes", "", "Events:  <none>"].join("\n")

test("the keys of the Data section are found, with their sizes, and nothing else is", () => {
  const found = dataLines(page)
  expect([...found.values()]).toEqual([{ key: "password", bytes: 32 }, { key: "user.name", bytes: 5 }])
  expect([...found.keys()]).toEqual([5, 6])
})

test("a label before the Data section, or a line after it, is not taken for a key", () => {
  expect(dataLines("Name:  x\nType:  12 bytes\n").size).toBe(0)
  expect(dataLines(page + "\nlater:   9 bytes").size).toBe(2)
})

test("a page without a Data section has no buttons", () => {
  expect(dataLines("Name:  x\nNamespace:  y").size).toBe(0)
})

test("hidden shows the size, shown shows the value, cut to fit and with a note for more lines", () => {
  expect(valueText(32, undefined, 40)).toBe("32 bytes")
  expect(valueText(7, "hunter2", 40)).toBe("hunter2")
  expect(valueText(40, "x".repeat(100), 20)).toBe("x".repeat(19) + "…")
  expect(valueText(30, "-----BEGIN-----\nAAAA\n-----END-----", 80)).toContain("+2 more lines")
})
