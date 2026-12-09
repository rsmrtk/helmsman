import { expect, test } from "bun:test"
import { alignDescribe } from "./align"
import { decodeValue, secretLines } from "./secrets"

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64")

test("a text value is decoded, a binary one is only counted", () => {
  expect(decodeValue("p", b64("hunter2"))).toMatchObject({ text: "hunter2", binary: false, bytes: 7 })
  expect(decodeValue("k", b64(Buffer.from([0, 1, 2, 255, 254])))).toMatchObject({ binary: true, bytes: 5, text: "" })
})

test("the lines show every key at one column, and say the values are real", () => {
  const out = secretLines({ metadata: { namespace: "app", name: "db" }, type: "Opaque", data: { password: b64("s3cret"), u: b64("admin"), blob: b64(Buffer.from([0, 255])) } })
  const text = out.join("\n")
  expect(text).toContain("SECRET app/db")
  expect(text).toContain("real values")
  expect(out.find((l) => l.startsWith("password"))).toBe("password  s3cret")
  expect(out.find((l) => l.startsWith("u "))).toBe("u         admin") // padded to the same column as the longest key
  expect(text).toContain("<2 bytes of binary data>")
})

test("a multi-line value keeps its lines under the value column; a huge one is cut and says so", () => {
  const out = secretLines({ metadata: { name: "c", namespace: "n" }, data: { pem: b64("-----BEGIN-----\nAAAA\n-----END-----"), big: b64("x".repeat(5000)) } })
  expect(out).toContain("     AAAA")
  expect(out.join("\n")).toContain("... 1000 more characters")
})

test("a secret without keys says so; there is nothing to leak when data is missing", () => {
  expect(secretLines({ metadata: { name: "e", namespace: "n" } }).join("\n")).toContain("no keys")
})

test("describe: every top-level value starts at one column, whatever block it was in", () => {
  const text = ["Name:         db", "Namespace:    app", "Labels:       <none>", "", "Type:  Opaque", "", "Data", "====", "password:  32 bytes"].join("\n")
  const out = alignDescribe(text).split("\n")
  const cols = out.filter((l) => /^[A-Za-z]+:/.test(l)).map((l) => l.search(/\S[^:]*$/) && l.indexOf(l.split(/:\s+/)[1]!))
  expect(new Set(cols).size).toBe(1)
  expect(out[8]).toMatch(/^password:\s+32 bytes$/)
})

test("describe: the second label under Labels moves with the first", () => {
  const out = alignDescribe(["Name:   web", "Labels:  app=web", "         tier=front", "Annotations:  <none>"].join("\n")).split("\n")
  const valueAt = out[1]!.indexOf("app=web")
  expect(out[2]!.indexOf("tier=front")).toBe(valueAt)
  expect(out[0]!.indexOf("web")).toBe(valueAt)
})

test("describe: a page with a single key line is left alone", () => {
  expect(alignDescribe("Name:   x\nplain text")).toBe("Name:   x\nplain text")
})
