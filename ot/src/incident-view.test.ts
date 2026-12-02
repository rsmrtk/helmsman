import { expect, test } from "bun:test"
import { openStore } from "./incidents"
import { headerChip, incidentLines, incidentsLines } from "./incident-view"
import { toneOf } from "./fleet"

const text = (lines: string[]) => lines.map((l) => toneOf(l).text).join("\n")

test("an incident screen lists the cause, the to-do and the timeline, with the earlier look-alikes", () => {
  const s = openStore(":memory:")
  const old = s.open({ title: "payments OOMKilled" })
  s.update(old.id, { root_cause: "memory limit too low" })
  s.setStatus(old.id, "resolved")
  const i = s.open({ title: "checkout OOMKilled", context: "prod", namespace: "shop", severity: "sev2" })
  s.event(i.id, { kind: "action", target: "pods/web-1", text: "delete: ok" })
  s.addTodo(i.id, "raise the limit")
  const lines = incidentLines(s.get(i.id)!, s.timeline(i.id), s.todos(i.id), s.similar(i.title, { exclude: i.id }))
  const shown = text(lines)
  for (const part of ["INC-0002  checkout OOMKilled", "prod / shop", "HAS THIS HAPPENED BEFORE?", "INC-0001  payments OOMKilled", "cause: memory limit too low", "[ ] raise the limit", "pods/web-1  delete: ok"]) expect(shown).toContain(part)
  expect(toneOf(lines.find((l) => l.includes("delete: ok"))!).tone).toBe("ok") // a finished action is green
})

test("the list leads with the numbers that matter and marks the current incident", () => {
  const s = openStore(":memory:")
  const a = s.open({ title: "a", context: "prod" })
  s.update(a.id, { root_cause: "bad config" })
  const b = s.open({ title: "b", context: "prod" })
  s.update(b.id, { root_cause: "bad config" })
  const shown = text(incidentsLines(s, s.get(b.id)))
  expect(shown).toContain("2 incidents   2 open")
  expect(shown).toContain('"bad config" x2')
  expect(shown).toMatch(/\*INC-0002/)
  expect(text(incidentsLines(openStore(":memory:")))).toContain("none yet")
})

test("the chip in the header", () => {
  const s = openStore(":memory:")
  expect(headerChip(undefined)).toBe("")
  expect(headerChip(s.open({ title: "checkout is slow", severity: "sev2" }))).toBe("INC-0001  checkout is slow  ·  open  ·  sev2")
})
