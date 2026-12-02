import { expect, test } from "bun:test"
import { MARK, collectWarnings, diffReport, diffWorkloads, driftReport, fingerprint, gpuReport, overviewReport, podProblem, podState, summarizeCluster, toneOf, warningsReport, workloadsOf } from "./fleet"

const pod = (phase: string, statuses: any[] = [], extra: any = {}) => ({ metadata: { name: "p", namespace: "web" }, status: { phase, containerStatuses: statuses }, spec: {}, ...extra })

test("pod state reads waiting reasons, init failures and deletion", () => {
  expect(podState(pod("Running", [{ ready: true }]))).toBe("Running")
  expect(podState(pod("Running", [{ state: { waiting: { reason: "CrashLoopBackOff" } } }]))).toBe("CrashLoopBackOff")
  expect(podState(pod("Pending", [], { status: { phase: "Pending", initContainerStatuses: [{ state: { waiting: { reason: "ImagePullBackOff" } } }] } }))).toBe("Init:ImagePullBackOff")
  expect(podState(pod("Running", [], { metadata: { deletionTimestamp: "t" } }))).toBe("Terminating")
  expect(podProblem(pod("Running", [{ ready: false }]))).toBe("NotReady")
  expect(podProblem(pod("Succeeded"))).toBeUndefined()
  expect(podProblem(pod("Running", [{ ready: true }]))).toBeUndefined()
})

test("overview: a row per cluster, errors and problems told apart, the active one starred", () => {
  const ready = (ok: boolean) => ({ status: { conditions: [{ type: "Ready", status: ok ? "True" : "False" }] } })
  const rows = [
    summarizeCluster("good", "v1.30", [ready(true)], [pod("Running", [{ ready: true }])]),
    summarizeCluster("sick", "v1.30", [ready(true)], [pod("Running", [{ state: { waiting: { reason: "CrashLoopBackOff" } } }]), pod("Pending")]),
    summarizeCluster("down", "v1.30", [ready(false)], []),
    { name: "gone", err: "connection refused", nodes: 0, nodesReady: 0, pods: 0, problems: 0, kinds: {} },
  ]
  const text = overviewReport(rows, "sick")
  const lines = text.map(toneOf)
  expect(lines[1]).toMatchObject({ tone: "ok" })
  expect(lines[2]).toMatchObject({ tone: "warn" })
  expect(lines[2]!.text).toContain("*sick")
  expect(lines[2]!.text).toContain("CrashLoopBackOff 1")
  expect(lines[3]).toMatchObject({ tone: "error" }) // a node not ready
  expect(lines[4]!.text).toContain("unreachable: connection refused")
})

test("gpu: nodes with a bar, and the pods holding GPUs", () => {
  const node = (name: string, gpus: string) => ({ metadata: { name }, status: { allocatable: gpus ? { "nvidia.com/gpu": gpus } : {} } })
  const holder = (name: string, node: string, n: number, phase = "Running") => ({
    metadata: { name, namespace: "ml" },
    spec: { nodeName: node, containers: [{ resources: { limits: { "nvidia.com/gpu": String(n) } } }] },
    status: { phase },
  })
  const text = gpuReport([node("g1", "4"), node("cpu", "")], [holder("train", "g1", 4), holder("done", "g1", 2, "Succeeded")]).map(toneOf)
  expect(text[1]).toMatchObject({ tone: "error" }) // 4/4 is full
  expect(text[1]!.text).toContain("4/4")
  expect(text.map((l) => l.text).join("\n")).toContain("ml/train")
  expect(text.map((l) => l.text).join("\n")).not.toContain("ml/done")
  expect(gpuReport([node("cpu", "")], [])[0]).toContain("no GPU nodes")
})

test("warnings: one line per object and reason, repeated ones first", () => {
  const ev = (reason: string, name: string, count: number, at: string, message = "m") => ({ type: "Warning", reason, count, message, lastTimestamp: at, involvedObject: { kind: "Pod", namespace: "web", name } })
  const list = collectWarnings([ev("BackOff", "a", 3, "2026-12-02T09:00:00Z"), ev("BackOff", "a", 4, "2026-12-02T09:30:00Z", "newest"), ev("Unhealthy", "b", 1, "2026-12-02T09:40:00Z"), { type: "Normal", reason: "Pulled" }])
  expect(list).toHaveLength(2)
  expect(list[0]).toMatchObject({ object: "web/pod/a", count: 7, message: "newest" })
  const text = warningsReport([ev("BackOff", "a", 3, "2026-12-02T09:00:00Z")], Date.parse("2026-12-02T10:00:00Z"))
  expect(toneOf(text[1]!).tone).toBe("error")
  expect(text[1]).toContain("1h")
  expect(warningsReport([])[0]).toContain("no warnings")
})

const dep = (name: string, image: string, ready = 1, want = 1, ns = "web") => ({ kind: "Deployment", metadata: { name, namespace: ns }, spec: { replicas: want, template: { spec: { containers: [{ image }] } } }, status: { readyReplicas: ready } })

test("diff: changed images, one-sided objects and equal ones", () => {
  const a = workloadsOf([dep("api", "api:1"), dep("only-a", "x:1"), dep("same", "s:1"), { kind: "ConfigMap", metadata: { name: "cfg", namespace: "web" }, data: { k: "v1" } }])
  const b = workloadsOf([dep("api", "api:2"), dep("only-b", "y:1"), dep("same", "s:1"), { kind: "ConfigMap", metadata: { name: "cfg", namespace: "web" }, data: { k: "v2" } }])
  const rows = diffWorkloads(a, b)
  expect(rows.map((r) => `${r.kind} ${r.key}`)).toEqual(["differs cm/web/cfg", "differs deploy/web/api", "only-a deploy/web/only-a", "only-b deploy/web/only-b", "same deploy/web/same"])
  const text = diffReport("prod", "stage", "web", rows).join("\n")
  expect(text).toContain("≠ deploy/web/api")
  expect(text).toContain("prod: api:1 (1/1)")
  expect(text).toContain("1 identical, 4 to look at")
  expect(diffReport("a", "b", "x", diffWorkloads(a, a)).join("\n")).toContain("no differences")
})

test("diff never shows a secret value, only a fingerprint that changes with it", () => {
  const secret = (v: string) => workloadsOf([{ kind: "Secret", metadata: { name: "tok", namespace: "web" }, type: "Opaque", data: { password: v } }])
  const w1 = secret("c2VjcmV0MQ==")
  const shown = JSON.stringify(w1)
  expect(shown).not.toContain("c2VjcmV0MQ==")
  expect(fingerprint("a", "b")).toHaveLength(8)
  expect(diffWorkloads(w1, secret("c2VjcmV0Mg==")).map((r) => r.kind)).toEqual(["differs"])
  expect(diffWorkloads(w1, secret("c2VjcmV0MQ==")).map((r) => r.kind)).toEqual(["same"])
  expect(workloadsOf([{ kind: "Secret", metadata: { name: "t", namespace: "w" }, type: "kubernetes.io/service-account-token" }])).toEqual({})
})

test("drift: the worst resources first, with their messages", () => {
  const app = {
    metadata: { name: "shop" },
    status: {
      sync: { status: "OutOfSync", revision: "0123456789abcdef" },
      health: { status: "Degraded" },
      operationState: { phase: "Failed" },
      resources: [
        { kind: "Service", name: "ok", namespace: "web", status: "Synced", health: { status: "Healthy" } },
        { kind: "Deployment", name: "api", namespace: "web", status: "OutOfSync", health: { status: "Degraded", message: "  0/2   pods ready " } },
        { kind: "ConfigMap", name: "cfg", namespace: "web", status: "OutOfSync" },
      ],
      conditions: [{ type: "ComparisonError", message: "repo\nunreachable" }],
    },
  }
  const text = driftReport(app).map(toneOf)
  expect(text[0]!.text).toContain("shop    sync OutOfSync   health Degraded   revision 01234567   last operation Failed")
  expect(text.find((l) => l.text.includes("2 of 3"))).toBeDefined()
  const i = text.findIndex((l) => l.text.endsWith("web/Deployment/api"))
  expect(text[i]!.tone).toBe("error")
  expect(text[i + 1]!.text.trim()).toBe("0/2 pods ready")
  expect(text.findIndex((l) => l.text.endsWith("web/ConfigMap/cfg"))).toBeGreaterThan(i)
  expect(text.at(-1)!.text).toBe("ComparisonError: repo unreachable")
  expect(driftReport({ metadata: { name: "x" }, status: {} }).join("\n")).toContain("no drift")
})

test("tone markers", () => {
  expect(toneOf(MARK.error + "boom")).toEqual({ tone: "error", text: "boom" })
  expect(toneOf("plain")).toEqual({ tone: "plain", text: "plain" })
})
