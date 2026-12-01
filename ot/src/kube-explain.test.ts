import { expect, test } from "bun:test"
import { explain } from "./kube"

const klog = `E1201 20:07:49.380006     421 memcache.go:265] "Unhandled Error" err="couldn't get current server API group list: Get \\"https://127.0.0.1:54018/api?timeout=32s\\": dial tcp 127.0.0.1:54018: connect: connection refused"`

test("a refused connection is said in words, with the address", () => {
  const out = explain(klog, "kind-kserve-lab")
  expect(out).toContain("Cannot reach kind-kserve-lab")
  expect(out).toContain("connection refused [127.0.0.1:54018]")
  expect(out).not.toContain("memcache")
})

test("a timeout and an expired login are told apart", () => {
  expect(explain("Unable to connect to the server: dial tcp 10.0.0.1:443: i/o timeout", "prod")).toContain("timed out")
  expect(explain("error: You must be logged in to the server (Unauthorized)", "prod")).toContain("Not authorized")
})

test("an unknown failure keeps kubectl's line without the log prefix", () => {
  expect(explain('E1201 20:07:49.380006 421 x.go:1] "Unhandled Error" err="something odd"', "c")).toBe("something odd")
  expect(explain("Error from server (NotFound): pods \"x\" not found")).toContain("NotFound")
})
