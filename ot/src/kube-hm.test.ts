import { describe, expect, test } from "bun:test"
import { age, cpuMilli, memBytes, nodesTable, podsTable, recordTrend, trendLabel } from "./kube-hm"

const NOW = Date.parse("2026-12-01T10:00:00Z")
const pod = (over: any = {}) => ({
  metadata: { namespace: "shop", name: "web-1", creationTimestamp: "2026-12-01T09:00:00Z" },
  spec: { nodeName: "n1", containers: [{ name: "a", ports: [{ containerPort: 80 }], resources: { requests: { cpu: "100m", memory: "128Mi" }, limits: { cpu: "200m", memory: "256Mi" } } }] },
  status: { phase: "Running", podIP: "10.0.0.5", containerStatuses: [{ ready: true, restartCount: 2 }] },
  ...over,
})
const metric = (cpu: string, mem: string) => ({ items: [{ metadata: { namespace: "shop", name: "web-1" }, containers: [{ usage: { cpu, memory: mem } }] }] })

describe("quantities", () => {
  test("cpu reads nano, micro, milli and whole cores", () => {
    expect([cpuMilli("500m"), cpuMilli("2"), cpuMilli("250000000n"), cpuMilli("1500u")]).toEqual([500, 2000, 250, 1.5])
  })
  test("memory reads binary and decimal suffixes", () => {
    expect(memBytes("128Mi")).toBe(134217728)
    expect(memBytes("1G")).toBe(1e9)
  })
})

describe("age is kubectl's, not a stopwatch", () => {
  test.each([["2026-12-01T09:59:30Z", "30s"], ["2026-12-01T09:55:30Z", "4m30s"], ["2026-12-01T09:15:00Z", "45m"], ["2026-12-01T06:30:00Z", "3h30m"], ["2026-11-29T10:00:00Z", "2d"], ["2026-11-01T10:00:00Z", "30d"]])("%s", (created, expected) => {
    expect(age(created, NOW)).toBe(expected)
  })
})

describe("the pods table", () => {
  test("usage is shown as a share of requests and of limits", () => {
    const row = podsTable({ items: [pod()] }, metric("50m", "64Mi"), "c", NOW).rows[0]!
    // CPU 50m of 100m request / 200m limit; MEM 64Mi of 128Mi / 256Mi.
    expect(row.cells.slice(0, 13)).toEqual(["shop", "web-1", "*", "1/1", "Running", "2", "50", "50", "25", "64", "50", "25", ""])
    expect(row.cells.slice(13)).toEqual(["10.0.0.5", "n1", "60m"])
  })

  test("a native sidecar (istio-proxy) counts in the requests, because its usage is in the metrics", () => {
    const base = pod()
    const meshed = pod({ spec: { ...base.spec, initContainers: [
      { name: "istio-init", resources: { requests: { memory: "1Gi" } } }, // a plain init container ends before the app starts: not counted
      { name: "istio-proxy", restartPolicy: "Always", resources: { requests: { cpu: "100m", memory: "128Mi" }, limits: { cpu: "200m", memory: "256Mi" } } },
    ] } })
    // 128Mi + 128Mi requested, 256Mi + 256Mi limited; 128Mi used is 50% of the request, 25% of the limit (not 100% and 50%).
    const row = podsTable({ items: [meshed] }, metric("100m", "128Mi"), "c", NOW).rows[0]!
    expect(row.cells.slice(7, 12)).toEqual(["50", "25", "128", "50", "25"])
  })

  test("without metrics-server usage is a dash, never zero", () => {
    const row = podsTable({ items: [pod()] }, undefined, "c", NOW).rows[0]!
    expect(row.cells.slice(6, 12)).toEqual(["-", "-", "-", "-", "-", "-"])
  })

  test("no requests or limits means no percentage", () => {
    const bare = pod({ spec: { nodeName: "n1", containers: [{ name: "a" }] } })
    const row = podsTable({ items: [bare] }, metric("50m", "64Mi"), "c", NOW).rows[0]!
    expect(row.cells[7]).toBe("-")
    expect(row.cells[8]).toBe("-")
  })

  test("a waiting reason beats the phase, and a deleting pod is Terminating", () => {
    const crash = pod({ status: { phase: "Running", containerStatuses: [{ ready: false, restartCount: 5, state: { waiting: { reason: "CrashLoopBackOff" } } }] } })
    expect(podsTable({ items: [crash] }, undefined, "c", NOW).rows[0]!.cells[4]).toBe("CrashLoopBackOff")
    const gone = pod({ metadata: { namespace: "shop", name: "web-1", deletionTimestamp: "2026-12-01T09:59:00Z", creationTimestamp: "2026-12-01T09:00:00Z" } })
    expect(podsTable({ items: [gone] }, undefined, "c", NOW).rows[0]!.cells[4]).toBe("Terminating")
  })
})

describe("the CPU trend", () => {
  test("one reading says nothing; wobble is an arrow", () => {
    expect(trendLabel([100])).toBe("")
    expect(trendLabel([100, 100, 103])).toBe("→")
  })
  test("a real move says which way and by how much", () => {
    expect(trendLabel([100, 100, 160])).toBe("↑ +60m")
    expect(trendLabel([100, 100, 40])).toBe("↓ -60m")
  })
  test("readings are remembered per pod across refreshes", () => {
    recordTrend("t/ns/a", 100)
    recordTrend("t/ns/a", 100)
    expect(recordTrend("t/ns/a", 200)).toBe("↑ +100m")
    expect(recordTrend("t/ns/b", 200)).toBe("")
  })
})

describe("the nodes table", () => {
  const node = { metadata: { name: "n1", creationTimestamp: "2026-12-01T09:00:00Z", labels: {} }, spec: { taints: [{}, {}] }, status: { nodeInfo: { kubeletVersion: "v1.34" }, conditions: [{ type: "Ready", status: "True" }], allocatable: { cpu: "2", memory: "4Gi" }, capacity: {} } }
  test("an `all` row leads, then nodes with usage against what is allocatable", () => {
    const table = nodesTable({ items: [node] }, { items: [pod(), pod()] }, { items: [{ metadata: { name: "n1" }, usage: { cpu: "500m", memory: "1Gi" } }] }, NOW)
    expect(table.rows[0]!.key).toBe("all")
    expect(table.rows[0]!.cells[5]).toBe("2")
    expect(table.rows[1]!.cells).toEqual(["n1", "Ready", "<none>", "2", "v1.34", "2", "500", "2000", "25", "1024", "4096", "25", "n/a", "n/a", "n/a", "n/a", "60m"])
  })
  test("a cordoned node says so", () => {
    const cordoned = { ...node, spec: { unschedulable: true } }
    expect(nodesTable({ items: [cordoned] }, { items: [] }, undefined, NOW).rows[1]!.cells[1]).toBe("Ready,SchedulingDisabled")
  })
})
