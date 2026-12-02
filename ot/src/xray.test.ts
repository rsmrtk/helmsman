import { expect, test } from "bun:test"
import { buildXray, flatten, initialCollapsed, rollup } from "./xray"

const meta = (name: string, ns: string, uid: string, owner?: string) => ({ name, namespace: ns, uid, ownerReferences: owner ? [{ uid: owner, kind: "x" }] : undefined, labels: { app: "web" } })
const pod = (name: string, owner: string, ready: boolean, extra: any = {}) => ({
  metadata: meta(name, "shop", `uid-${name}`, owner),
  spec: { serviceAccountName: "web-sa", containers: [{ name: "app", image: "reg.io/team/web:1.2", envFrom: [{ configMapRef: { name: "web-cfg" } }], env: [{ name: "T", valueFrom: { secretKeyRef: { name: "web-tok" } } }] }], volumes: [{ configMap: { name: "web-cfg" } }, { persistentVolumeClaim: { claimName: "data" } }], ...extra },
  status: { phase: "Running", containerStatuses: [{ name: "app", ready, state: ready ? { running: {} } : { waiting: { reason: "CrashLoopBackOff" } } }] },
})
const data = {
  deployments: [{ metadata: meta("web", "shop", "d1"), spec: { replicas: 2 }, status: { readyReplicas: 1 } }],
  replicasets: [
    { metadata: meta("web-new", "shop", "r2", "d1"), spec: { replicas: 2 }, status: { readyReplicas: 1 } },
    { metadata: meta("web-old", "shop", "r1", "d1"), spec: { replicas: 0 }, status: {} },
  ],
  pods: [pod("web-new-a", "r2", true), pod("web-new-b", "r2", false), { ...pod("lonely", "none", true), metadata: meta("lonely", "other", "u9") }],
  services: [{ metadata: meta("web", "shop", "s1"), spec: { type: "ClusterIP", selector: { app: "web" } } }, { metadata: meta("ghost", "shop", "s2"), spec: { selector: { app: "nope" } } }],
}

test("deployments: namespace > deployment > active replica set > pod > containers and references", () => {
  const roots = buildXray("dp", data)
  expect(roots.map((r) => r.name)).toEqual(["shop"])
  const dep = roots[0]!.children[0]!
  expect(dep).toMatchObject({ kind: "deployments", name: "web", info: "1/2", status: "toast" })
  expect(dep.children.map((r) => r.name)).toEqual(["web-new"]) // the scaled-to-zero old replica set is left out
  const pods = dep.children[0]!.children
  expect(pods.map((p) => p.name)).toEqual(["web-new-a", "web-new-b"])
  expect(pods[0]!.status).toBe("ok")
  expect(pods[1]!.status).toBe("toast")
  const below = pods[0]!.children.map((c) => `${c.kind}:${c.name}`)
  expect(below).toEqual(["container:app", "serviceaccounts:web-sa", "configmaps:web-cfg", "persistentvolumeclaims:data", "secrets:web-tok"])
  expect(pods[0]!.children.slice(1).every((c) => c.ref)).toBe(true)
})

test("a failing pod makes every ancestor show it, even folded", () => {
  const root = buildXray("dp", data)[0]!
  expect(root.status).toBe("toast")
  expect(rollup(root.children[0]!.children[0]!)).toBe("toast")
})

test("services follow their selector; one that selects nothing is marked", () => {
  const svcs = buildXray("svc", data)[0]!.children
  expect(svcs.find((s) => s.name === "web")!.children.map((p) => p.name)).toEqual(["web-new-a", "web-new-b"])
  expect(svcs.find((s) => s.name === "ghost")!.status).toBe("toast")
})

test("a namespace filter keeps only that namespace", () => {
  expect(buildXray("po", data, "other").map((r) => r.name)).toEqual(["other"])
  expect(buildXray("po", data, "all").map((r) => r.name)).toEqual(["other", "shop"])
})

test("flatten draws guides and honours folded nodes", () => {
  const roots = buildXray("dp", data)
  const open = flatten(roots, new Set())
  expect(open[0]).toMatchObject({ depth: 0, guide: "" })
  expect(open[1]!.guide).toBe("└─")
  const folded = flatten(roots, new Set([open[1]!.node.id]))
  expect(folded).toHaveLength(2)
  expect(folded[1]!.open).toBe(false)
})

test("only a big tree starts folded, and only below the pods", () => {
  expect(initialCollapsed(buildXray("dp", data)).size).toBe(0)
  const many = { pods: Array.from({ length: 300 }, (_, i) => pod(`p${i}`, "x", true)) }
  const folded = initialCollapsed(buildXray("po", many))
  expect(folded.size).toBe(300)
})
