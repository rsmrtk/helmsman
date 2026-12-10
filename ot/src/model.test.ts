import { expect, test } from "bun:test"

test("rowTone is the one word behind a row's colour: problems and statuses decide it", async () => {
  const { rowTone } = await import("./model")
  const t = { columns: ["NAME", "READY", "STATUS"], rows: [] }
  expect(rowTone(t, { name: "a", cells: ["a", "1/1", "Running"] })).toBe("ok")
  expect(rowTone(t, { name: "a", cells: ["a", "1/2", "Running"] })).toBe("warn")
  expect(rowTone(t, { name: "a", cells: ["a", "0/1", "CrashLoopBackOff"] })).toBe("error")
  expect(rowTone(t, { name: "a", cells: ["a", "0/1", "Completed"] })).toBe("muted")
  expect(rowTone(t, { name: "a", cells: ["a", "1/1", "Terminating"] })).toBe("drift")
})
