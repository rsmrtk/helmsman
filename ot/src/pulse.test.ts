import { expect, test } from "bun:test"
import { ageShort, bar, pulseLines, spark, summarize } from "./pulse"

const pod = (phase: string, ready: boolean, restarts = 0, extra: any = {}) => ({ metadata: { name: "p" }, status: { phase, containerStatuses: [{ ready, restartCount: restarts }] }, ...extra })
const now = Date.parse("2026-12-02T10:00:00Z")

test("pods by phase, not-ready and restarts", () => {
  const s = summarize({ pods: [pod("Running", true), pod("Running", false, 3), pod("Pending", false), pod("Failed", false, 2), pod("Running", true, 0, { metadata: { name: "x", deletionTimestamp: "t" } })] }, [], now)
  expect(s.pods).toEqual({ total: 5, byPhase: { Running: 2, Pending: 1, Failed: 1, Terminating: 1 }, notReady: 1, restarts: 5 })
})

test("nodes, workloads and jobs", () => {
  const ready = (ok: boolean) => ({ conditions: [{ type: "Ready", status: ok ? "True" : "False" }] })
  const s = summarize(
    {
      nodes: [{ metadata: { name: "a" }, status: ready(true) }, { metadata: { name: "b" }, spec: { unschedulable: true }, status: ready(false) }],
      deployments: [{ spec: { replicas: 2 }, status: { readyReplicas: 2 } }, { spec: { replicas: 3 }, status: { readyReplicas: 1 } }],
      daemonsets: [{ status: { desiredNumberScheduled: 2, numberReady: 2 } }],
      jobs: [{ status: { active: 1 } }, { status: { failed: 1 } }, { status: { succeeded: 1 } }],
      cronjobs: [{ spec: { suspend: true } }, { spec: {} }],
      services: [{}, {}],
    },
    [],
    now,
  )
  expect(s.nodes).toEqual({ total: 2, ready: 1, notReady: ["b"], cordoned: 1 })
  expect(s.workloads.find((w) => w.kind === "deployments")).toEqual({ kind: "deployments", ready: 1, total: 2 })
  expect(s.jobs).toEqual({ active: 1, failed: 1, succeeded: 1 })
  expect(s.cronjobs).toEqual({ total: 2, suspended: 1 })
  expect(s.services).toBe(2)
})

test("events: warnings only, newest first, capped", () => {
  const ev = (reason: string, at: string, type = "Warning") => ({ type, reason, message: `m ${reason}`, lastTimestamp: at, involvedObject: { kind: "Pod", namespace: "web", name: "api" } })
  const s = summarize({}, [ev("Old", "2026-12-02T09:00:00Z"), ev("New", "2026-12-02T09:59:30Z"), ev("Fine", "2026-12-02T09:59:59Z", "Normal"), ...Array.from({ length: 12 }, (_, i) => ev(`x${i}`, "2026-12-01T00:00:00Z"))], now)
  expect(s.events).toHaveLength(8)
  expect(s.events[0]).toMatchObject({ reason: "New", age: "30s", object: "Pod web/api" })
  expect(s.events.some((e) => e.reason === "Fine")).toBe(false)
})

test("small helpers", () => {
  expect(ageShort("2026-12-02T08:00:00Z", now)).toBe("2h")
  expect(ageShort(undefined)).toBe("?")
  expect(spark([0, 50, 100], 5)).toBe("  ▁▅█")
  expect(bar(1, 4, 8)).toBe("██░░░░░░")
  expect(bar(0, 0, 4)).toBe("░░░░")
})

test("the screen has a section per topic and tones that say what is wrong", () => {
  const p = summarize({ pods: [pod("Running", true), pod("Failed", false)], nodes: [] }, [], now)
  const lines = pulseLines(p, { cpu: [10, 90], mem: [] }, 120)
  const text = lines.map((l) => l.map((s) => s.text).join("")).join("\n")
  for (const word of ["PODS", "NODES", "WORKLOADS", "LOAD", "RECENT WARNINGS"]) expect(text).toContain(word)
  expect(lines.flat().some((s) => s.tone === "error" && s.text.startsWith("Failed"))).toBe(true)
  expect(text).toContain("90%")
})
