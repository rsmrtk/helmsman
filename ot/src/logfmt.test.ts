import { expect, test } from "bun:test"
import { formatLogLine, levelOf } from "./logfmt"

const line = (o: object) => JSON.stringify(o)

test("a pino line becomes time, level, service, what happened, then the rest", () => {
  const out = formatLogLine(line({ level: 30, time: 1796839964927, service: "checkout", reqId: "8a2f11db-b3f3-4965", trace_id: "a3f9cab5980f235736d93c2782ef26dc", span_id: "7ee8", trace_flags: "00", operation: "POST /api/reservations", status: 201, duration_ms: 21 }))
  expect(out).toBe("18:12:44.927 INFO checkout POST /api/reservations reqId=8a2f11db trace_id=a3f9cab5 status=201 duration_ms=21")
})

test("an error carries its type and message, and its level is found for colouring", () => {
  const out = formatLogLine(line({ level: 50, time: 1796839956636, service: "checkout", err: { type: "CircuitOpenError", message: "inventory circuit open", stack: "long" }, operation: "POST /api/reservations", status: 400 }))
  expect(out).toContain("ERROR checkout POST /api/reservations err: CircuitOpenError: inventory circuit open status=400")
  expect(out).not.toContain("stack")
  expect(levelOf(out)).toBe("ERROR")
  expect(levelOf("18:00:00.000 WARN x")).toBe("WARN")
  expect(levelOf("[app] 18:00:00.000 INFO x")).toBeUndefined()
})

test("text that is not a JSON log line passes through, with its container prefix kept on the ones that are", () => {
  expect(formatLogLine("Emitted 2 IncidentSnapshot log records via OTLP")).toBe("Emitted 2 IncidentSnapshot log records via OTLP")
  expect(formatLogLine('{"just":"data"}')).toBe('{"just":"data"}')
  expect(formatLogLine("{broken")).toBe("{broken")
  expect(formatLogLine(`[web] ${line({ level: "warn", msg: "slow query", ms: 900 })}`)).toBe("[web] WARN slow query ms=900")
})

test("the strip maps the whole log to a row of cells coloured by the worst level, and findLevel walks from one error to the next", async () => {
  const { levelStrip, findLevel } = await import("./logfmt")
  const log = ["12:00:00 INFO a", "12:00:01 INFO b", "12:00:02 WARN c", "12:00:03 INFO d", "12:00:04 ERROR e", "12:00:05 INFO f", "12:00:06 INFO g", "12:00:07 ERROR h"]
  expect(levelStrip(log, 4)).toEqual(["ok", "warn", "error", "error"])
  expect(levelStrip(log, 8).filter((c) => c === "error")).toHaveLength(2)
  expect(levelStrip([], 5)).toEqual(["ok", "ok", "ok", "ok", "ok"])
  expect(levelStrip(log, 0)).toEqual([])
  expect(findLevel(log, -1, 1)).toBe(4)
  expect(findLevel(log, 4, 1)).toBe(7)
  expect(findLevel(log, 7, 1)).toBeUndefined()
  expect(findLevel(log, 7, -1)).toBe(4)
  expect(findLevel(log, 7, -1, "WARN")).toBe(2)
})
