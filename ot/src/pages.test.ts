import { describe, expect, test } from "bun:test"
import { groupItems } from "./graph"
import { ICON } from "./icons"
import { categoryTable, clusterWideTable, decorate, eventSummary, eventsSentence, homeTable, nsHomeTable, statsOf } from "./pages"

const meta = (name: string, labels?: any) => ({ name, namespace: "app", labels })
const pod = { kind: "Pod", metadata: meta("p", { app: "a" }), spec: {}, status: { phase: "Running", conditions: [{ type: "Ready", status: "True" }] } }
const svcOk = { kind: "Service", metadata: meta("ok"), spec: { selector: { app: "a" }, ports: [{ port: 80 }] } }
const svcBad = { kind: "Service", metadata: meta("bad"), spec: { selector: { app: "zzz" }, ports: [{ port: 80 }] } }
const it = groupItems([pod, svcOk, svcBad, { kind: "Deployment", metadata: meta("d"), spec: { replicas: 0 }, status: {} }, { kind: "ConfigMap", metadata: meta("c") }])

test("the namespace page lists every category with counts, and the problems show up where they live", () => {
  const t = nsHomeTable(it, false)
  expect(t.rows.map((r) => r.name)).toEqual(["workloads", "network", "config", "storage", "access", "scaling", "events"])
  const network = t.rows.find((r) => r.name === "network")!
  expect(network.cells[1]).toContain("2 services")
  expect(network.cells[2]).toBe("✖ 1") // the service that selects no pod, someone feels it
  expect(t.rows.find((r) => r.name === "workloads")!.cells[2]).toBe("✖ 1") // scaled to 0
  expect(t.rows.find((r) => r.name === "config")!.cells[2]).toBe("")
})

test("gateway kinds appear only when the cluster has Gateway API", () => {
  expect(categoryTable(it, "network", false).rows.map((r) => r.name)).not.toContain("gateways")
  expect(categoryTable(it, "network", true).rows.map((r) => r.name)).toContain("gateways")
})

test("a category lists its kinds with counts", () => {
  const t = categoryTable(it, "workloads", false)
  expect(t.rows.find((r) => r.name === "deployments")!.cells.slice(0, 3)).toEqual([`${ICON.deployments} Deployments`, "1", "✖ 1"])
  expect(categoryTable(it, "nonsense", false).rows).toEqual([])
})

test("the cluster home leads with what users feel", () => {
  const hot = homeTable(it, { users: 2, degraded: 1, level: "broken" }, 5).rows[0]!
  expect(hot.cells[2]).toBe("✖ 3")
  expect(hot.cells[1]).toContain("✖ BROKEN: 2 users feel, 1 degraded")
  expect(homeTable(it, { users: 0, degraded: 2, level: "degraded" }, 5).rows[0]!.cells[1]).toContain("▲ DEGRADED")
  expect(homeTable(it, { users: 0, degraded: 0, level: "healthy" }, 5).rows[0]!.cells[1]).toBe("● healthy: nothing is failing")
  const blip = homeTable(it, { users: 0, degraded: 0, cleared: 2, level: "recovering", clearFor: 25000 }, 5).rows[0]!
  expect(blip.cells[1]).toContain("↻ recovering: no problem for 25s")
  expect(blip.cells[2]).toBe("▲ ↻")
  expect(homeTable(it, undefined, 5).rows[0]!.cells[1]).toContain("reading")
  expect(homeTable(it, { users: 0, degraded: 0, level: "healthy" }, 5).rows.map((r) => r.name)).toEqual(["problems", "changes", "namespaces", "nodes", "database", "clusterwide"])
})

test("cluster-wide counts", () => {
  const w = groupItems([{ kind: "PersistentVolume", metadata: { name: "pv1" }, spec: {} }])
  expect(clusterWideTable(w, false).rows.find((r) => r.name === "persistentvolumes")!.cells[1]).toBe("1")
})

test("a list gets a PROBLEMS column, and services also what is behind them", () => {
  const table = { columns: ["NAME", "TYPE"], rows: [{ name: "ok", cells: ["ok", "ClusterIP"] }, { name: "bad", cells: ["bad", "ClusterIP"] }] }
  const d = decorate("services", table, it, "app")
  expect(d.columns).toEqual(["NAME", "TYPE", "SELECTS", "ENDPOINTS", "ORIGIN", "PROBLEMS"])
  expect(d.rows[0]!.cells).toEqual(["ok", "ClusterIP", "1 pod", "1/1 ready", "", ""])
  expect(d.rows[1]!.cells).toEqual(["bad", "ClusterIP", "0 pods", "0/0 ready", "", "✖ selects no pod"])
  expect(decorate("pods", table, it, "app")).toBe(table) // not every kind is decorated
})

test("the mark in the PROBLEMS cell decides the colour of the whole row", async () => {
  const { problemSeverity } = await import("./model")
  const table = { columns: ["NAME", "PROBLEMS"], rows: [] }
  expect(problemSeverity(table, { name: "a", cells: ["a", "✖ selects no pod"] })).toBe("error")
  expect(problemSeverity(table, { name: "a", cells: ["a", "▲ 1/3 ready"] })).toBe("warn")
  expect(problemSeverity(table, { name: "a", cells: ["a", "· only worth knowing"] })).toBeUndefined()
  expect(problemSeverity(table, { name: "a", cells: ["a", ""] })).toBeUndefined()
  expect(problemSeverity({ columns: ["NAME"], rows: [] }, { name: "a", cells: ["a"] })).toBeUndefined()
  const warn = homeTable(it, { users: 0, degraded: 2, level: "degraded" }, 5).rows[0]!.cells[2]
  expect(warn).toBe("▲ 2") // degraded only: amber, not red
})

describe("events, said honestly", () => {
  const NOW = new Date("2026-12-09T18:00:00Z")
  const warn = (minutesAgo: number) => ({ kind: "Event", type: "Warning", reason: "Unhealthy", lastTimestamp: new Date(NOW.getTime() - minutesAgo * 60000).toISOString(), involvedObject: { kind: "Pod", name: "p" }, metadata: { namespace: "app" } })
  const total = (n: number) => ({ events_total: Array.from({ length: n }, () => ({ metadata: { namespace: "app" } })) })
  const world = (events: any[], n: number) => ({ ...groupItems(events), ...total(n) })

  test("an old warning is history: it is counted and named, but it does not turn the page amber", () => {
    const it = world([warn(38)], 57)
    expect(eventSummary(it, NOW)).toMatchObject({ total: 57, warnings: 1, recent: 0 })
    const row = nsHomeTable(it, false, NOW).rows.find((r) => r.name === "events")!
    expect(row.cells[1]).toBe("57 events · 1 warning, the last 38 min ago (history, nothing is wrong now)")
    expect(row.cells[2]).toBe("")
  })
  test("a recent warning is a problem, and says so", () => {
    const it = world([warn(4), warn(40)], 20)
    const row = nsHomeTable(it, false, NOW).rows.find((r) => r.name === "events")!
    expect(row.cells[2]).toBe("▲ 1")
    expect(row.cells[1]).toContain("2 warnings, the last 4 min ago")
    expect(row.cells[1]).not.toContain("history")
  })
  test("the count on the category page is the number of events the list will show, not the number of warnings", () => {
    const it = world([warn(38)], 57)
    expect(categoryTable(it, "events", false, NOW).rows[0]!.cells).toEqual([`${ICON.events} Events`, "57", ""])
  })
  test("no warnings at all says so", () => {
    expect(eventsSentence(eventSummary(world([], 12), NOW))).toBe("12 events · no warnings")
  })
})

describe("the events list", () => {
  test("a Warning row is amber so the one warning among fifty events is found, and the others are not", async () => {
    const { rowColor, PAL } = await import("./model")
    const table = { columns: ["LAST SEEN", "TYPE", "REASON", "OBJECT", "MESSAGE"], rows: [] }
    expect(rowColor(table, { name: "a", cells: ["37m", "Warning", "Unhealthy", "pod/x", "probe failed"] })).toEqual(PAL.darkOrange)
    expect(rowColor(table, { name: "b", cells: ["5m", "Normal", "Pulled", "pod/x", "ok"] })).not.toEqual(PAL.darkOrange)
  })
  test("sorted by LAST SEEN the newest event comes first", async () => {
    const { sortRows } = await import("./model")
    const table = { columns: ["LAST SEEN", "TYPE"], rows: [{ name: "old", cells: ["45m", "Normal"] }, { name: "new", cells: ["20s", "Normal"] }, { name: "mid", cells: ["5m", "Normal"] }] }
    expect(sortRows(table, { column: "LAST SEEN", desc: false }).map((r) => r.name)).toEqual(["new", "mid", "old"])
  })
})

test("a list says who manages each object, and a hand change on top of a release is a problem worth knowing", async () => {
  const { originOf } = await import("./provenance")
  const live = { kind: "Service", metadata: { name: "ok", namespace: "app", annotations: { "meta.helm.sh/release-name": "ticketrush" }, managedFields: [
    { manager: "helm", operation: "Update", time: "2026-12-10T05:32:50Z", fieldsV1: { "f:spec": { "f:ports": {} } } },
    { manager: "kubectl-patch", operation: "Update", time: "2026-12-10T05:14:35Z", fieldsV1: { "f:spec": { "f:type": {} } } },
  ] } }
  const withOrigin = { ...it, origins: [{ okind: "services", metadata: { name: "ok", namespace: "app" }, origin: originOf(live) }] }
  const table = { columns: ["NAME", "TYPE"], rows: [{ name: "ok", cells: ["ok", "ClusterIP"] }] }
  const d = decorate("services", table, withOrigin, "app")
  expect(d.rows[0]!.cells.at(-2)).toBe("helm ticketrush + hand (1)")
  expect(d.rows[0]!.cells.at(-1)).toContain("hand-written")
  expect(homeTable(withOrigin, { users: 0, degraded: 0, level: "healthy" }, 5, 1).rows[1]!.cells[2]).toBe("· 1") // the count comes from comparing values, not from the managed fields
  expect(homeTable(withOrigin, { users: 0, degraded: 0, level: "healthy" }, 5).rows[1]!.cells[2]).toBe("")
})

test("the cards count what is well: nodes ready, pods running and ready (a finished job's pod is not counted), deployments at their replicas, scaled to zero is not ready", () => {
  const ready = (ok: boolean) => ({ conditions: [{ type: "Ready", status: ok ? "True" : "False" }] })
  const stats = statsOf({
    nodes: [{ status: ready(true) }, { status: ready(false) }],
    pods: [{ status: { phase: "Running", ...ready(true) } }, { status: { phase: "Running", ...ready(false) } }, { status: { phase: "Succeeded" } }, { metadata: { deletionTimestamp: "x" }, status: { phase: "Running", ...ready(true) } }],
    deployments: [{ spec: { replicas: 2 }, status: { readyReplicas: 2 } }, { spec: { replicas: 2 }, status: { readyReplicas: 1 } }, { spec: { replicas: 0 }, status: {} }],
    namespaces: [{}, {}, {}],
  } as any)
  expect(stats.nodes).toEqual({ ready: 1, total: 2 })
  expect(stats.pods).toEqual({ ready: 1, total: 2 })
  expect(stats.deployments).toEqual({ ready: 1, total: 3 })
  expect(stats.namespaces).toBe(3)
})

test("the clusters table repeats nothing: cluster and user show only when they differ from the name, and the one in use is marked", async () => {
  const { contextsTable } = await import("./pages")
  const t = contextsTable(
    [
      { name: "b", cluster: "b", user: "b", namespace: "", current: false },
      { name: "a", cluster: "arn:aws:eks:x/a", user: "a", namespace: "mlflow", current: true },
    ],
    () => "*",
    () => "where",
    (v) => v,
  )
  expect(t.rows.map((r) => r.name)).toEqual(["a", "b"])
  expect(t.rows[0]!.cells).toEqual(["* a", "where", "arn:aws:eks:x/a", "", "mlflow", "● in use"])
  expect(t.rows[1]!.cells.slice(2, 4)).toEqual(["", ""])
})

test("a cluster whose address shortens to its own name is not repeated in the clusters table", async () => {
  const { contextsTable } = await import("./pages")
  const t = contextsTable([{ name: "stage", cluster: "arn:aws:eks:x:1:cluster/stage", user: "arn:aws:eks:x:1:cluster/stage", namespace: "", current: false }], () => "*", () => "w", (v) => v.split("/").at(-1)!)
  expect(t.rows[0]!.cells.slice(2, 4)).toEqual(["", ""])
})

test("identical events become one row with a count and the latest time, and a list without repeats is untouched", async () => {
  const { groupEvents } = await import("./pages")
  const age = (a: string) => parseInt(a, 10)
  const columns = ["NAMESPACE", "LAST SEEN", "TYPE", "REASON", "OBJECT", "MESSAGE"]
  const row = (name: string, seen: string, message = "back-off") => ({ name, ns: "t", cells: ["t", seen, "Warning", "BackOff", "pod/a", message] })
  const t = groupEvents({ columns, rows: [row("e1", "9"), row("e2", "2"), row("e3", "5"), row("e4", "3", "other")] }, age)
  expect(t.columns).toEqual(["NAMESPACE", "LAST SEEN", "COUNT", "TYPE", "REASON", "OBJECT", "MESSAGE"])
  expect(t.rows).toHaveLength(2)
  expect(t.rows[0]!.cells.slice(1, 3)).toEqual(["2", "×3"]) // the latest of the three
  expect(t.rows[1]!.cells[2]).toBe("")
  const plain = { columns, rows: [row("e1", "1", "a"), row("e2", "2", "b")] }
  expect(groupEvents(plain, age)).toBe(plain)
  expect(groupEvents({ columns: ["NAME"], rows: [] }, age).columns).toEqual(["NAME"])
})

test("config maps and secrets say how many pods read them, counted over the pods once", async () => {
  const { decorate } = await import("./pages")
  const pod = (name: string, cm: string[], secret: string[]) => ({
    metadata: { name, namespace: "t" },
    spec: { containers: [{ name: "c", envFrom: [...cm.map((n) => ({ configMapRef: { name: n } })), ...secret.map((n) => ({ secretRef: { name: n } }))] }] },
  })
  const it = { pods: [pod("a", ["cfg"], ["db"]), pod("b", ["cfg"], [])], configmaps: [{ metadata: { name: "cfg", namespace: "t" } }, { metadata: { name: "lonely", namespace: "t" } }] } as any
  const t = decorate("configmaps", { columns: ["NAME", "DATA"], rows: [{ name: "cfg", ns: "t", cells: ["cfg", "1"] }, { name: "lonely", ns: "t", cells: ["lonely", "1"] }] }, it, "t")
  const at = t.columns.indexOf("READ BY")
  expect(t.rows.map((r) => r.cells[at])).toEqual(["2 pods", "no pod"])
})
