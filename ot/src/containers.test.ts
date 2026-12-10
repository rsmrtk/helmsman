import { expect, test } from "bun:test"
import { containerProblem, containersOf, defaultContainer, mergeByTime, tagLine, tagOf, whyNoLogs } from "./containers"

const pod = {
  metadata: { annotations: { "kubectl.kubernetes.io/default-container": "app" } },
  spec: {
    initContainers: [{ name: "migrate", image: "m" }, { name: "proxy", image: "p", restartPolicy: "Always" }],
    containers: [{ name: "sidekick", image: "s" }, { name: "app", image: "a" }],
    ephemeralContainers: [{ name: "debugger", image: "d" }],
  },
  status: {
    initContainerStatuses: [{ name: "migrate", state: { terminated: { reason: "Completed" } } }, { name: "proxy", ready: true, state: { running: {} } }],
    containerStatuses: [
      { name: "sidekick", ready: true, state: { running: {} } },
      { name: "app", ready: false, restartCount: 7, state: { waiting: { reason: "CrashLoopBackOff", message: "back-off 5m" } }, lastState: { terminated: { reason: "OOMKilled", exitCode: 137 } } },
    ],
    ephemeralContainerStatuses: [{ name: "debugger", state: { running: {} } }],
  },
}

test("containers come from spec.containers, initContainers and ephemeralContainers, an init with restartPolicy Always is a sidecar", () => {
  const list = containersOf(pod)
  expect(list.map((c) => `${c.name}:${c.kind}`)).toEqual(["migrate:init", "proxy:sidecar", "sidekick:container", "app:container", "debugger:ephemeral"])
  const app = list.find((c) => c.name === "app")!
  expect([app.state, app.reason, app.restarts, app.ready, app.lastReason]).toEqual(["waiting", "CrashLoopBackOff", 7, false, "OOMKilled"])
})

test("the default container is the annotation, else the first of spec.containers, never a stale annotation", () => {
  expect(defaultContainer(pod)).toBe("app")
  expect(defaultContainer({ ...pod, metadata: {} })).toBe("sidekick")
  expect(defaultContainer({ ...pod, metadata: { annotations: { "kubectl.kubernetes.io/default-container": "gone" } } })).toBe("sidekick")
})

test("problems: a crash loop is an error, a restart or a past OOM is a warning, a finished init is fine", () => {
  const by = Object.fromEntries(containersOf(pod).map((c) => [c.name, containerProblem(c)]))
  expect(by).toEqual({ migrate: undefined, proxy: undefined, sidekick: undefined, app: "error", debugger: undefined })
})

test("an empty log says why: the container state, the last death and the events of the pod", () => {
  const out = whyNoLogs(pod, "app", [{ type: "Warning", reason: "BackOff", count: 12, message: "Back-off restarting failed container" }]).join("\n")
  expect(out).toContain("waiting (CrashLoopBackOff)")
  expect(out).toContain("the previous run ended with: OOMKilled")
  expect(out).toContain("! BackOff x12: Back-off restarting failed container")
})

test("all containers: merged by time, tagged with the container, the long timestamp shortened, one container keeps its order", () => {
  const lines = mergeByTime([
    { container: "a", line: "2026-12-10T10:00:02.500000000Z second of a" },
    { container: "b", line: "2026-12-10T10:00:01.100000000Z first of b" },
    { container: "a", line: "2026-12-10T10:00:02.500000000Z same time, later in a" },
  ])
  expect(lines).toEqual(["[b] 10:00:01.100 first of b", "[a] 10:00:02.500 second of a", "[a] 10:00:02.500 same time, later in a"])
  expect(tagOf(lines[0]!)).toBe("b")
  expect(tagLine("x", "no stamp here")).toBe("[x] no stamp here")
})

import { ALL, containersTable } from "./containers"
test("the containers page: a merged row first, a crash loop marked as a problem, sidecar and ephemeral named", () => {
  const t = containersTable(containersOf(pod))
  expect(t.rows[0]!.name).toBe(ALL)
  const app = t.rows.find((r) => r.name === "app")!
  expect(app.cells.slice(0, 5)).toEqual(["app", "container", "waiting (CrashLoopBackOff)", "no", "7"])
  expect(app.cells.at(-1)).toBe("✖ CrashLoopBackOff")
  expect(t.rows.find((r) => r.name === "proxy")!.cells[1]).toBe("sidecar")
  expect(t.rows.find((r) => r.name === "debugger")!.cells[1]).toBe("ephemeral")
  expect(containersTable(containersOf({ spec: { containers: [{ name: "one" }] } })).rows.map((r) => r.name)).toEqual(["one"])
})

import { withProbes } from "./containers"
test("a running container that is not ready shows the probe's answer from the pod's events", () => {
  const stuck = { spec: { containers: [{ name: "checkout" }, { name: "side" }] }, status: { containerStatuses: [{ name: "checkout", ready: false, state: { running: {} } }, { name: "side", ready: true, state: { running: {} } }] } }
  const list = withProbes(containersOf(stuck), [
    { reason: "Unhealthy", involvedObject: { fieldPath: "spec.containers{checkout}" }, message: "Readiness probe failed: HTTP probe failed with statuscode: 500" },
    { reason: "Unhealthy", involvedObject: { fieldPath: "spec.containers{checkout}" }, message: "Readiness probe failed: HTTP probe failed with statuscode: 503" },
    { reason: "BackOff", involvedObject: { fieldPath: "spec.containers{side}" }, message: "not a probe" },
  ])
  expect(list[0]!.probe).toBe("Readiness probe failed: HTTP probe failed with statuscode: 503")
  expect(list[1]!.probe).toBe("")
  expect(containerProblem(list[0]!)).toBe("warn")
  expect(containersTable(list).rows.find((r) => r.name === "checkout")!.cells.at(-1)).toBe("▲ Readiness probe failed: HTTP probe failed with statuscode: 503")
})
