import { expect, test } from "bun:test"
import { spawn } from "node:child_process"
import { killAll, track } from "./procs"

test("killAll ends a tracked child that would never end by itself", async () => {
  const child = track(spawn("sleep", ["60"], { stdio: "ignore" }))
  const closed = new Promise<string | null>((resolve) => child.once("close", (_code, signal) => resolve(signal)))
  expect(killAll()).toBe(1)
  expect(await closed).toBe("SIGKILL")
  expect(killAll()).toBe(0)
})
