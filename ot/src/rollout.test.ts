import { expect, test } from "bun:test"
import { rolloutReport } from "./rollout"
import { toneOf } from "./fleet"

const rs = (rev: number, image: string, replicas: number, ready: number) => ({
  metadata: { annotations: { "deployment.kubernetes.io/revision": String(rev) }, creationTimestamp: "2026-12-10T08:00:00Z" },
  spec: { replicas, template: { spec: { containers: [{ name: "app", image }] } } },
  status: { readyReplicas: ready },
})
const dep = (over: any = {}) => ({ metadata: { name: "checkout" }, spec: { replicas: 3, strategy: { type: "RollingUpdate", rollingUpdate: { maxUnavailable: 0, maxSurge: 1 } } }, status: { replicas: 3, updatedReplicas: 3, readyReplicas: 3, conditions: [] }, ...over })
const text = (lines: string[]) => lines.map((l) => toneOf(l).text).join("\n")
const NOW = Date.parse("2026-12-10T09:00:00Z")

test("a finished rollout is green, newest revision first, with the image that changed", () => {
  const out = rolloutReport(dep(), [rs(1, "app:1.0", 0, 0), rs(2, "app:1.1", 3, 3)], NOW)
  expect(toneOf(out[2]!).tone).toBe("ok")
  const t = text(out)
  expect(t.indexOf("revision 2")).toBeLessThan(t.indexOf("revision 1"))
  expect(t).toContain("revision 2  in force")
  expect(t).toContain("revision 1  kept for undo")
  expect(t).toContain("app: app:1.0  to  app:1.1")
})

test("a rollout that is not done says it is still rolling, and one Kubernetes calls stuck says why", () => {
  const rolling = rolloutReport(dep({ status: { replicas: 4, updatedReplicas: 1, readyReplicas: 3, conditions: [] } }), [rs(1, "a:1", 3, 3), rs(2, "a:2", 1, 0)], NOW)
  expect(text(rolling)).toContain("still rolling out")
  expect(toneOf(rolling[2]!).tone).toBe("warn")
  const stuck = rolloutReport(dep({ status: { replicas: 4, updatedReplicas: 1, readyReplicas: 3, conditions: [{ type: "Progressing", status: "False", reason: "ProgressDeadlineExceeded", message: "timed out" }] } }), [rs(2, "a:2", 1, 0)], NOW)
  expect(toneOf(stuck[2]!).tone).toBe("error")
  expect(text(stuck)).toContain("stuck: ProgressDeadlineExceeded, timed out")
})

test("when only another field changed it says the images are the same", () => {
  expect(text(rolloutReport(dep(), [rs(1, "a:1", 0, 0), rs(2, "a:1", 3, 3)], NOW))).toContain("the images are the same")
  expect(text(rolloutReport(dep(), [], NOW))).toContain("no replica sets found")
})
