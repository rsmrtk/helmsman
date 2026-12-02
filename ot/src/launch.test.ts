import { expect, test } from "bun:test"
import { parseLaunch } from "./launch"

test("flags open a place directly", () => {
  expect(parseLaunch(["--context", "prod", "-n", "web", "-c", "pods"])).toEqual({ context: "prod", namespace: "web", command: "pods" })
  expect(parseLaunch(["--context=prod", "--namespace=web", "--command=dp"])).toEqual({ context: "prod", namespace: "web", command: "dp" })
  expect(parseLaunch([])).toEqual({})
  expect(parseLaunch(["--readonly"])).toEqual({})
})
test("a flag without its value, or an unknown flag, is an error that says so", () => {
  expect(() => parseLaunch(["-n"])).toThrow("-n needs a value")
  expect(() => parseLaunch(["--context", "-n"])).toThrow("--context needs a value")
  expect(() => parseLaunch(["--nope"])).toThrow("unknown flag --nope")
})
