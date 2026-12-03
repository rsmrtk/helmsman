import { expect, test } from "bun:test"
import { assess, assessClaim, assessDrain, assessPod, assessWorkload } from "./blast"
import { toneOf } from "./fleet"

const pod = (name: string, over: any = {}) => ({
  metadata: { name, namespace: "web", labels: { app: "api" }, ownerReferences: [{ kind: "ReplicaSet", name: "api-rs", uid: "rs1", controller: true }], ...over.metadata },
  spec: { nodeName: "n1", volumes: [], ...over.spec },
  status: { phase: "Running", containerStatuses: [{ ready: true }], ...over.status },
})
const svc = (name = "api") => ({ metadata: { name }, spec: { selector: { app: "api" } } })
const text = (a: { lines: string[] }) => a.lines.map((l) => toneOf(l).text).join("\n")

test("a pod with company and a controller is low impact", () => {
  const a = assessPod(pod("a"), [pod("a"), pod("b")], [svc()], [])
  expect(a.level).toBe("low")
  expect(text(a)).toContain("ReplicaSet api-rs will start a replacement")
  expect(text(a)).toContain("1 other ready pod(s) keep serving")
})

test("the only ready pod of a service is a high-impact delete", () => {
  const a = assessPod(pod("a"), [pod("a")], [svc()], [])
  expect(a.level).toBe("high")
  expect(text(a)).toContain("only ready pod")
})

test("a pod nobody owns does not come back", () => {
  const a = assessPod(pod("bare", { metadata: { ownerReferences: undefined } }), [], [], [])
  expect(a.level).toBe("high")
  expect(text(a)).toContain("will NOT come back")
})

test("scratch volumes and a budget with no room are named", () => {
  const withScratch = pod("a", { spec: { volumes: [{ name: "tmp", emptyDir: {} }, { name: "data", persistentVolumeClaim: { claimName: "pvc-a" } }] } })
  const a = assessPod(withScratch, [withScratch, pod("b")], [], [{ metadata: { name: "api-pdb" }, spec: { selector: { matchLabels: { app: "api" } } }, status: { disruptionsAllowed: 0 } }])
  expect(text(a)).toContain("temporary volumes are lost: tmp")
  expect(text(a)).toContain("volume claims stay: pvc-a")
  expect(text(a)).toContain("budget api-pdb allows no disruption")
  expect(a.level).toBe("high")
})

test("a workload delete removes all its pods", () => {
  const dep = { metadata: { name: "api" }, spec: { selector: { matchLabels: { app: "api" } }, template: { metadata: { labels: { app: "api" } } } } }
  const a = assessWorkload("deployment", dep, [pod("a"), pod("b")], [svc()])
  expect(a.level).toBe("high")
  expect(text(a)).toContain("all 2 pod(s) of deployment api will be removed")
  expect(text(a)).toContain("service api loses all its endpoints")
})

const node = (name: string, ready = true, extra: any = {}) => ({ metadata: { name }, spec: extra, status: { conditions: [{ type: "Ready", status: ready ? "True" : "False" }] } })

test("drain: orphans are lost, daemon sets stay, and the last node is a stop", () => {
  const orphan = pod("lonely", { metadata: { ownerReferences: undefined } })
  const ds = pod("agent", { metadata: { ownerReferences: [{ kind: "DaemonSet", name: "agent", uid: "d", controller: true }] } })
  const a = assessDrain(node("n1"), [node("n1"), node("n2")], [pod("a"), orphan, ds], [])
  expect(text(a)).toContain("2 pod(s) will be evicted")
  expect(text(a)).toContain("1 have no controller and will NOT come back: lonely")
  expect(text(a)).toContain("1 other node(s) can take them")
  expect(a.level).toBe("high")
  const last = assessDrain(node("n1"), [node("n1"), node("n2", true, { unschedulable: true })], [pod("a")], [])
  expect(text(last)).toContain("nowhere to go")
})

test("deleting a claim: reclaim policy and users decide", () => {
  const pvc = { metadata: { name: "data" } }
  const user = pod("db", { spec: { volumes: [{ persistentVolumeClaim: { claimName: "data" } }] } })
  expect(assessClaim(pvc, { spec: { persistentVolumeReclaimPolicy: "Delete" } }, [user]).level).toBe("high")
  expect(text(assessClaim(pvc, { spec: { persistentVolumeReclaimPolicy: "Retain" } }, []))).toContain("data stays")
})

test("assess fetches what the object needs, and a failure is said, not hidden", async () => {
  const calls: string[] = []
  const get = async (args: string[]) => {
    calls.push(args.slice(0, 2).join(" "))
    if (args[1] === "pod") return pod("a")
    if (args[2] === "-n" || args[1] === "pods") return { items: [pod("a"), pod("b")] }
    return { items: [] }
  }
  const a = await assess("pods", "a", "web", get)
  expect(a.level).toBe("low")
  expect(calls).toContain("get pod")
  const broken = await assess("pods", "a", "web", async () => {
    throw new Error("forbidden: cannot list pods")
  })
  expect(broken.level).toBe("medium")
  expect(text(broken)).toContain("could not work out")
  expect(text(await assess("ingresses", "x", "web", get))).toContain("no impact check exists")
})

test("a pod that is not ready itself is not called the only ready replica", () => {
  const sick = pod("a", { status: { phase: "Running", containerStatuses: [{ ready: false }] } })
  const a = assessPod(sick, [sick], [], [])
  expect(text(a)).toContain("not ready itself")
  expect(text(a)).not.toContain("only ready replica")
})

test("a list that could not be read is a gap, never an empty cluster: a drain is not called harmless", async () => {
  const get = async (args: string[]) => {
    if (args[1] === "node") return node("n1")
    if (args[1] === "nodes") return { items: [node("n1"), node("n2")] }
    throw new Error("forbidden") // pods and PDBs cannot be listed
  }
  const a = await assess("nodes", "n1", undefined, get)
  expect(a.level).not.toBe("low")
  expect(text(a)).toContain("could not read")
  expect(text(a)).toContain("pods")
})

test("a ReplicaSet owned by a Deployment is made again, and expression-only selectors are not counted as zero pods", () => {
  const rs = { metadata: { name: "api-7", uid: "r1", ownerReferences: [{ kind: "Deployment", name: "api", controller: true }] }, spec: { selector: { matchLabels: { app: "api" } } } }
  const owned = assessWorkload("replicaset", rs, [pod("a"), pod("b")], [])
  expect(owned.level).toBe("medium")
  expect(text(owned)).toContain("will create them again")
  expect(text(owned)).not.toContain("nothing recreates")
  const expr = { metadata: { name: "web" }, spec: { selector: { matchExpressions: [{ key: "app", operator: "In", values: ["web"] }] } } }
  const unknown = assessWorkload("deployment", expr, [pod("a")], [])
  expect(unknown.level).toBe("medium")
  expect(text(unknown)).toContain("expressions")
})
