import { expect, test } from "bun:test"
import { gradeOf, popeyeReport, sanitize, scoreOf } from "./popeye"

const pod = (name: string, extra: any = {}, ns = "web") => ({
  metadata: { name, namespace: ns, labels: { app: name } },
  spec: { containers: [{ name: "c", image: "nginx:1.25", readinessProbe: {}, resources: { requests: { cpu: "1" }, limits: { memory: "1Gi" } } }] },
  status: { phase: "Running", containerStatuses: [{ name: "c", restartCount: 0, state: { running: {} } }] },
  ...extra,
})
const codes = (all: any) => sanitize(all).findings.map((f) => `${f.resource} ${f.code}`)

test("a healthy pod has no findings", () => {
  expect(sanitize({ pods: [pod("api")] }).findings).toEqual([])
})

test("a pod that cannot start, restarts, or runs :latest is named with the right codes", () => {
  const bad = pod("bad", {
    spec: { containers: [{ name: "c", image: "busybox", securityContext: { privileged: true } }] },
    status: { phase: "Pending", containerStatuses: [{ name: "c", restartCount: 9, state: { waiting: { reason: "ImagePullBackOff", message: "pull failed" } } }] },
  })
  const got = codes({ pods: [bad] })
  for (const code of ["POP-100", "POP-101", "POP-102", "POP-103", "POP-104", "POP-105", "POP-106"]) expect(got).toContain(`web/bad ${code}`)
})

test("workloads, nodes, services and claims", () => {
  const all = {
    pods: [pod("api")],
    deployments: [{ metadata: { name: "api", namespace: "web" }, spec: { replicas: 3 }, status: { readyReplicas: 1 } }, { metadata: { name: "solo", namespace: "web" }, spec: { replicas: 1 }, status: { readyReplicas: 1 } }],
    nodes: [{ metadata: { name: "n1" }, spec: { unschedulable: true }, status: { conditions: [{ type: "Ready", status: "False", reason: "KubeletDown" }, { type: "DiskPressure", status: "True" }] } }],
    services: [{ metadata: { name: "ok", namespace: "web" }, spec: { selector: { app: "api" } } }, { metadata: { name: "lost", namespace: "web" }, spec: { selector: { app: "ghost" } } }],
    persistentvolumeclaims: [{ metadata: { name: "data", namespace: "web" }, status: { phase: "Pending" } }],
  }
  const got = codes(all)
  expect(got).toEqual(expect.arrayContaining(["web/api POP-200", "web/solo POP-201", "n1 POP-300", "n1 POP-301", "n1 POP-302", "web/lost POP-400", "web/data POP-500"]))
  expect(got).not.toContain("web/ok POP-400")
})

test("config maps and secrets nobody reads are leftovers; the ones in use and the system ones are not", () => {
  const user = pod("api", {
    spec: { containers: [{ name: "c", image: "nginx:1", readinessProbe: {}, resources: { requests: {} }, envFrom: [{ configMapRef: { name: "used" } }], env: [{ name: "X", valueFrom: { secretKeyRef: { name: "tok" } } }] }], volumes: [{ secret: { secretName: "mounted" } }] },
  })
  const all = {
    pods: [user],
    configmaps: ["used", "orphan", "kube-root-ca.crt"].map((n) => ({ metadata: { name: n, namespace: "web" } })),
    secrets: [{ metadata: { name: "tok", namespace: "web" } }, { metadata: { name: "mounted", namespace: "web" } }, { metadata: { name: "old", namespace: "web" } }, { metadata: { name: "sh.helm.release.v1.x.v1", namespace: "web" }, type: "helm.sh/release.v1" }],
  }
  const got = codes(all)
  expect(got).toContain("web/orphan POP-600")
  expect(got).toContain("web/old POP-601")
  expect(got.filter((c) => /POP-60[01]/.test(c))).toHaveLength(2)
})

test("scores and grades", () => {
  const all = { pods: [pod("a"), pod("b", { status: { phase: "Failed" } })] }
  const { findings, counts } = sanitize(all)
  expect(scoreOf(findings, counts, "pods")).toBe(50)
  expect(scoreOf([], { pods: 3 })).toBe(100)
  expect([95, 85, 75, 65, 55, 10].map(gradeOf)).toEqual(["A", "B", "C", "D", "E", "F"])
})

test("the report leads with the verdict and puts the worst resources first", () => {
  const text = popeyeReport({ pods: [pod("fine"), pod("broken", { status: { phase: "Failed" } })] }, "prod-sim")
  expect(text.split("\n")[0]).toBe("SANITIZER  prod-sim")
  expect(text).toMatch(/score \d+  grade [A-F]/)
  expect(text.indexOf("web/broken")).toBeGreaterThan(0)
  expect(text).toContain("✖ [POP-100]")
})
