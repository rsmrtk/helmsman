import { describe, expect, test } from "bun:test"
import { flags, groupItems, nodeSummary, ownerOf, primaryOf, quantity, relations, trace, type Items } from "./graph"

const meta = (name: string, ns = "app", extra: any = {}) => ({ name, namespace: ns, ...extra })
const owner = (kind: string, name: string) => [{ kind, name, controller: true }]
const pod = (name: string, labels: Record<string, string>, own: any, ready = true, extra: any = {}) => ({
  kind: "Pod", metadata: meta(name, "app", { labels, ownerReferences: own }), spec: { nodeName: "n1", containers: [{ name: "c", ports: [{ containerPort: 8080 }] }], ...extra },
  status: { phase: "Running", conditions: [{ type: "Ready", status: ready ? "True" : "False" }] },
})
const dep = { kind: "Deployment", metadata: meta("checkout"), spec: { replicas: 1, selector: { matchLabels: { app: "checkout" } }, template: { metadata: { labels: { app: "checkout" } } } }, status: { readyReplicas: 1 } }
const rs = { kind: "ReplicaSet", metadata: meta("checkout-abc", "app", { ownerReferences: owner("Deployment", "checkout") }), spec: { replicas: 1 }, status: { readyReplicas: 1 } }
const p1 = pod("checkout-abc-1", { app: "checkout" }, owner("ReplicaSet", "checkout-abc"))
const svc = (selector: Record<string, string>) => ({ kind: "Service", metadata: meta("checkout"), spec: { type: "ClusterIP", selector, ports: [{ port: 8080, targetPort: 8080 }] } })
const ing = { kind: "Ingress", metadata: meta("web"), spec: { ingressClassName: "alb", rules: [{ http: { paths: [{ path: "/api", backend: { service: { name: "checkout", port: { number: 8080 } } } }] } }] }, status: { loadBalancer: { ingress: [{ hostname: "alb.example.com" }] } } }
const world = (selector = { app: "checkout" }): Items => groupItems([dep, rs, p1, svc(selector), ing, { kind: "Node", metadata: { name: "n1" }, status: { conditions: [{ type: "Ready", status: "True" }], allocatable: { cpu: "2", memory: "4Gi", pods: "11" } }, spec: {} }])
const keys = (it: Items, kind: string, o: any) => relations(it, kind, o).map((r) => r.key)

describe("ownership comes from ownerReferences, not from names", () => {
  test("a deployment owns replica sets, which own pods", () => {
    const it = world()
    expect(relations(it, "deployments", dep).find((r) => r.key === "replicasets")!.refs).toEqual(["app/checkout-abc"])
    expect(relations(it, "deployments", dep).find((r) => r.key === "pods")!.refs).toEqual(["app/checkout-abc-1"])
    expect(relations(it, "replicasets", rs).find((r) => r.key === "pods")!.refs).toEqual(["app/checkout-abc-1"])
  })
  test("a replica set with a name that merely looks like another deployment's is not confused", () => {
    const lookalike = { kind: "ReplicaSet", metadata: meta("checkout-api-zzz", "app", { ownerReferences: owner("Deployment", "checkout-api") }), spec: {} }
    const it = groupItems([dep, rs, lookalike])
    expect(relations(it, "deployments", dep).find((r) => r.key === "replicasets")!.refs).toEqual(["app/checkout-abc"])
  })
  test("up: a pod's owner and node", () => {
    const it = world()
    expect(ownerOf(p1)).toEqual({ kind: "replicasets", name: "checkout-abc" })
    const r = relations(it, "pods", p1)
    expect(r.find((x) => x.key === "owner")!.refs).toEqual(["app/checkout-abc"])
    expect(r.find((x) => x.key === "node")!.refs).toEqual(["n1"])
  })
})

describe("the traffic chain", () => {
  test("pod to the services that select it, and service to the ingress that routes to it", () => {
    const it = world()
    expect(relations(it, "pods", p1).find((r) => r.key === "services")!.refs).toEqual(["app/checkout"])
    const s = it.services![0]
    expect(relations(it, "services", s).find((r) => r.key === "ingresses")!.refs).toEqual(["app/web"])
    expect(relations(it, "ingresses", ing).find((r) => r.key === "services")!.refs).toEqual(["app/checkout"])
  })
  test("a selector that matches nothing: no pods and no selected-by", () => {
    const it = world({ app: "checkout-v2" })
    const s = it.services![0]
    expect(keys(it, "services", s)).not.toContain("pods")
    expect(relations(it, "pods", p1).find((r) => r.key === "services")).toBeUndefined()
  })
  test("enter goes to the first thing under an object", () => {
    const it = world()
    expect(primaryOf(relations(it, "deployments", dep), "deployments")!.kind).toBe("replicasets")
    expect(primaryOf(relations(it, "pods", p1), "pods")!.kind).toBe("containers")
    expect(primaryOf(relations(it, "ingresses", ing), "ingresses")!.kind).toBe("services")
  })
  test("gateway api: route to service across namespaces, gateway to its routes", () => {
    const route = { kind: "HTTPRoute", metadata: meta("r", "edge"), spec: { parentRefs: [{ name: "gw" }], rules: [{ backendRefs: [{ name: "checkout", namespace: "app" }] }] } }
    const gw = { kind: "Gateway", metadata: meta("gw", "edge"), spec: { gatewayClassName: "alb" } }
    const it = groupItems([dep, svc({ app: "checkout" }), route, gw])
    expect(relations(it, "services", it.services![0]).find((r) => r.key === "httproutes")!.refs).toEqual(["edge/r"])
    expect(relations(it, "gateways", gw).find((r) => r.key === "httproutes")!.refs).toEqual(["edge/r"])
    expect(relations(it, "httproutes", route).find((r) => r.key === "services")!.refs).toEqual(["app/checkout"])
  })
  test("config and storage: who reads a config map, a claim", () => {
    const withCm = pod("p2", { app: "x" }, undefined, true, { volumes: [{ configMap: { name: "cfg" } }, { persistentVolumeClaim: { claimName: "data" } }] })
    const it = groupItems([withCm, { kind: "ConfigMap", metadata: meta("cfg") }, { kind: "PersistentVolumeClaim", metadata: meta("data"), spec: { volumeName: "pv1" }, status: { phase: "Bound" } }])
    expect(relations(it, "configmaps", it.configmaps![0]).find((r) => r.key === "pods")!.refs).toEqual(["app/p2"])
    expect(relations(it, "persistentvolumeclaims", it.persistentvolumeclaims![0]).map((r) => r.key)).toEqual(["pv", "pods"])
    expect(relations(it, "pods", withCm).find((r) => r.key === "configmaps")!.refs).toEqual(["app/cfg"])
  })
  test("secrets are never kept in memory with their values", () => {
    const it = groupItems([{ kind: "Secret", metadata: meta("s"), type: "Opaque", data: { password: "c2VjcmV0" } }])
    expect(JSON.stringify(it)).not.toContain("c2VjcmV0")
  })
})

describe("what is wrong, even when the pods are green", () => {
  test("a service that selects no pod, and one whose pods are not ready", () => {
    expect(flags(world({ app: "x" }), "services", world().services![0])).toEqual([])
    const it = world({ app: "x" })
    expect(flags(it, "services", it.services![0])).toEqual(["selects no pod"])
    const notReady = groupItems([pod("p", { app: "checkout" }, undefined, false), svc({ app: "checkout" })])
    expect(flags(notReady, "services", notReady.services![0])[0]).toContain("none ready")
  })
  test("an AWS load balancer action is not a missing service", () => {
    const redirect = { kind: "Ingress", metadata: { ...meta("web-redirect"), annotations: { "alb.ingress.kubernetes.io/actions.apex-redirect": "{}" } }, spec: { ingressClassName: "alb", rules: [{ host: "example.com", http: { paths: [{ path: "/", backend: { service: { name: "apex-redirect", port: { name: "use-annotation" } } } }] } }] } }
    expect(flags(groupItems([redirect]), "ingresses", redirect)).toEqual([])
  })

  test("an ingress whose backend is missing, has a wrong port, or has nobody behind it", () => {
    expect(flags(groupItems([ing]), "ingresses", ing)).toEqual(["backend checkout not found"])
    const wrongPort = groupItems([{ ...svc({ app: "checkout" }), spec: { selector: { app: "checkout" }, ports: [{ port: 9999 }] } }, p1])
    expect(flags(wrongPort, "ingresses", ing)[0]).toContain("no port 8080")
    const it = world({ app: "x" })
    expect(flags(it, "ingresses", ing)[0]).toContain("no ready pod")
    expect(flags(world(), "ingresses", ing)).toEqual([])
  })
  test("deployments: scaled to 0, not ready, stuck", () => {
    expect(flags({}, "deployments", { ...dep, spec: { ...dep.spec, replicas: 0 } })).toEqual(["scaled to 0"])
    expect(flags({}, "deployments", { ...dep, status: { readyReplicas: 0 } })).toEqual(["0/1 ready"])
    expect(flags({}, "deployments", { ...dep, status: { readyReplicas: 1, conditions: [{ type: "Progressing", status: "False", reason: "ProgressDeadlineExceeded" }] } })[0]).toContain("rollout stuck")
    expect(flags({}, "deployments", dep)).toEqual([])
  })
  test("two paths naming the same missing backend say it once", () => {
    const twice = { ...ing, spec: { ...ing.spec, rules: [{ http: { paths: [{ path: "/a", backend: { service: { name: "gone", port: { number: 80 } } } }, { path: "/b", backend: { service: { name: "gone", port: { number: 80 } } } }] } }] } }
    expect(flags(groupItems([twice]), "ingresses", twice)).toEqual(["backend gone not found"])
  })
  test("pods, nodes, claims, quotas", () => {
    expect(flags({}, "pods", pod("c", {}, undefined, false, {}) && { ...p1, status: { phase: "Running", containerStatuses: [{ state: { waiting: { reason: "CrashLoopBackOff" } }, restartCount: 9 }] } })).toEqual(["CrashLoopBackOff"])
    expect(flags({}, "nodes", { metadata: { name: "n" }, spec: { unschedulable: true }, status: { conditions: [{ type: "Ready", status: "True" }, { type: "DiskPressure", status: "True" }] } })).toEqual(["DiskPressure", "cordoned"])
    expect(flags({}, "persistentvolumeclaims", { status: { phase: "Pending" } })).toEqual(["Pending"])
    expect(flags({}, "resourcequotas", { status: { hard: { pods: "10" }, used: { pods: "10" } } })).toEqual(["pods at its limit"])
  })
})

test("quantities", () => {
  expect(quantity("100m")).toBeCloseTo(0.1)
  expect(quantity("128Mi")).toBe(134217728)
  expect(quantity("2")).toBe(2)
})

test("a node summary shows what is promised to pods against what the node can give", () => {
  const p = pod("big", { a: "b" }, undefined, true, { containers: [{ name: "c", resources: { requests: { cpu: "500m", memory: "1Gi" }, limits: { cpu: "1900m", memory: "3Gi" } } }] })
  const it = groupItems([p, { kind: "Node", metadata: { name: "n1" }, status: { conditions: [{ type: "Ready", status: "True" }], allocatable: { cpu: "2", memory: "4Gi", pods: "11" } }, spec: {} }])
  const text = nodeSummary(it, it.nodes![0]).join("\n")
  expect(text).toContain("500m  of    2000m")
  expect(text).toContain("95%")
  expect(text).toContain("app/big")
})

describe("trace", () => {
  test("a healthy path has every step ok and says what it does not read", () => {
    const it = world()
    const out = trace(it, it.services![0]).join("\n")
    expect(out).toContain("alb.example.com")
    expect(out).toContain("1 ready of 1")
    expect(out).toContain("every step answers")
  })
  test("the first broken step is marked, the rest not reached, and a likely fix is named", () => {
    const it = world({ app: "checkout-v2" })
    const out = trace(it, it.services![0]).join("\n")
    expect(out).toContain("matches no pod")
    expect(out).toContain("(not reached)")
    expect(out).toContain("selector app=checkout")
    expect(out).toContain("press f")
  })
  test("an ingress with no address is the broken step", () => {
    const it = world()
    it.ingresses![0] = { ...ing, status: {} }
    expect(trace(it, it.services![0]).join("\n")).toContain("no address yet")
  })
})
