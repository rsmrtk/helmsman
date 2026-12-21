import { beforeEach, describe, expect, test } from "bun:test"
import { groupItems, type Items } from "./graph"
import { collect, drainTransitions, resetMemory, triage, triageCounts, triageModel } from "./triage"

beforeEach(() => resetMemory())

const NOW = new Date("2026-12-09T18:00:00Z")
const OLD = "2026-12-09T10:00:00Z"
const meta = (name: string, ns = "app", extra: any = {}) => ({ name, namespace: ns, creationTimestamp: OLD, ...extra })
const pod = (name: string, labels: Record<string, string>, extra: any = {}, ready = true, ns = "app") => ({
  kind: "Pod", metadata: meta(name, ns, { labels }), spec: { containers: [{ name: "c", ports: [{ containerPort: 8080 }] }] },
  status: { phase: "Running", conditions: [{ type: "Ready", status: ready ? "True" : "False" }], ...extra },
})
const svc = (name: string, selector: any, ns = "app", port: any = { port: 80, targetPort: 8080 }) => ({ kind: "Service", metadata: meta(name, ns), spec: { selector, ports: [port] } })
const dep = (name: string, replicas: number, ready: number, extra: any = {}, ns = "app") => ({ kind: "Deployment", metadata: meta(name, ns), spec: { replicas, selector: { matchLabels: { app: name } }, template: { metadata: { labels: { app: name } } } }, status: { readyReplicas: ready, ...extra } })
const ing = (backend: string, status: any = { loadBalancer: { ingress: [{ hostname: "alb" }] } }, spec: any = {}, ns = "app") => ({ kind: "Ingress", metadata: meta("web", ns), spec: { ingressClassName: "alb", rules: [{ http: { paths: [{ path: "/", backend: { service: { name: backend, port: { number: 80 } } } }] } }], ...spec }, status })
const text = (it: Items, ctx = "") => triage(it, ctx, NOW, { showWatch: true }).join("\n") // the things worth knowing are listed only when asked: most tests ask
const world = (...objs: any[]) => groupItems(objs)

describe("the way in: services and ingresses", () => {
  test("a selector that matches nothing is a problem users feel, with the likely fix and the way to it in hm", () => {
    const out = text(world(pod("c-1", { app: "checkout" }), dep("checkout", 1, 1), svc("checkout", { app: "checkout-v2" })))
    expect(out).toContain("USERS ARE AFFECTED")
    expect(out).toContain("service app/checkout   selects no pod")
    expect(out).toContain("selector app=checkout")
    expect(out).toContain("in hm: namespace app › Network › Services › checkout")
  })
  test("an unrelated workload is never called the likely fix", () => {
    const out = text(world(pod("p-1", { app: "postgres" }), dep("postgres", 1, 1), svc("api", { app: "api" })))
    expect(out).toContain("service app/api   selects no pod")
    expect(out).not.toContain("likely fix")
  })
  test("the control-plane scrape services of kube-prometheus-stack are not a problem users feel", () => {
    const s = { kind: "Service", metadata: { name: "kube-prometheus-stack-kube-etcd", namespace: "kube-system", labels: { "app.kubernetes.io/part-of": "kube-prometheus-stack" } }, spec: { selector: { component: "etcd" }, ports: [{ port: 2381 }] } }
    const out = text(world(s))
    expect(out).not.toContain("USERS ARE AFFECTED")
    expect(out).not.toContain("selects no pod")
  })
  test("an ingress with a backend that does not exist, a port that does not exist, or nobody behind it", () => {
    expect(text(world(ing("nope")))).toContain("backend nope not found")
    expect(text(world(ing("a"), svc("a", { app: "a" }, "app", { port: 9999 }), pod("a-1", { app: "a" })))).toContain("has no port 80")
    expect(text(world(ing("a"), svc("a", { app: "a" }), pod("a-1", { app: "a" }, {}, false)))).toContain("a has no ready pod")
  })
  test("an ingress without an address after a few minutes, and one without a class", () => {
    expect(text(world(ing("a", {}), svc("a", { app: "a" }), pod("a-1", { app: "a" })))).toContain("no load balancer address")
    expect(text(world(ing("a", undefined, { ingressClassName: undefined }), svc("a", { app: "a" }), pod("a-1", { app: "a" })))).toContain("no ingress class")
  })
  test("a service whose port is one no container declares", () => {
    const out = text(world(svc("a", { app: "a" }, "app", { port: 80, targetPort: 9000 }), pod("a-1", { app: "a" })))
    expect(out).toContain("targetPort 9000 is not declared")
    expect(out).not.toContain("DEGRADED") // only documentation: worth knowing, not a degradation
  })
  test("cluster DNS without a pod behind it is the loudest thing, even in a system namespace", () => {
    const out = text(world(svc("kube-dns", { "k8s-app": "kube-dns" }, "kube-system")))
    expect(out).toContain("USERS ARE AFFECTED")
    expect(out).toContain("cluster DNS has no pod behind it")
  })
  test("an add-on service for hardware the cluster does not have is one quiet line, not a problem", () => {
    const ds = { kind: "DaemonSet", metadata: meta("gpu", "amazon-cloudwatch"), spec: { template: { metadata: { labels: { app: "gpu" } } } }, status: { desiredNumberScheduled: 0 } }
    const out = text(world(ds, svc("dcgm", { app: "gpu" }, "amazon-cloudwatch")))
    expect(out).not.toContain("USERS ARE AFFECTED")
    expect(out).toContain("add-on for hardware this cluster does not have")
  })
  test("many add-on services collapse into one line", () => {
    const ds = { kind: "DaemonSet", metadata: meta("gpu", "amazon-cloudwatch"), spec: { template: { metadata: { labels: { app: "gpu" } } } }, status: { desiredNumberScheduled: 0 } }
    const out = text(world(ds, svc("a", { app: "gpu" }, "amazon-cloudwatch"), svc("b", { app: "gpu" }, "amazon-cloudwatch"), svc("c", { app: "gpu" }, "amazon-cloudwatch")))
    expect(out).toContain("3 services of add-ons")
    expect(out.match(/amazon-cloudwatch\/a /g)).toBeNull()
  })
  test("a selector mismatch in a system namespace is still a problem: nothing could back it", () => {
    expect(text(world(svc("metrics-server", { app: "wrong" }, "kube-system")))).toContain("USERS ARE AFFECTED")
  })
})

describe("what runs", () => {
  test("scaled to 0, nothing ready, partly ready, a stuck rollout, a creation failure", () => {
    const out = text(world(dep("a", 0, 0), dep("b", 3, 0), dep("c", 3, 1), dep("d", 1, 1, { conditions: [{ type: "Progressing", status: "False", reason: "ProgressDeadlineExceeded" }] }), dep("e", 1, 1, { conditions: [{ type: "ReplicaFailure", status: "True", message: "exceeded quota: q" }] })))
    for (const part of ["scaled to 0", "0/3 ready", "1/3 ready", "ProgressDeadlineExceeded", "cannot create pods: exceeded quota"]) expect(out).toContain(part)
    expect(out.indexOf("deployment app/b")).toBeLessThan(out.indexOf("deployment app/c")) // 0 ready outranks some ready
  })
  test("CoreDNS not ready is a problem users feel, an ordinary workload that is partly ready is only degraded", () => {
    expect(text(world(dep("coredns", 2, 1, {}, "kube-system")))).toContain("USERS ARE AFFECTED")
    expect(text(world(dep("web", 2, 1)))).not.toContain("USERS ARE AFFECTED")
  })
  test("pods: crash loop, OOM, not ready, evicted, stuck terminating, ContainerCreating, missing config", () => {
    const crash = pod("crash", {}, { containerStatuses: [{ name: "c", state: { waiting: { reason: "CrashLoopBackOff" } }, restartCount: 9 }] })
    const oom = pod("oom", {}, { containerStatuses: [{ name: "c", state: {}, lastState: { terminated: { reason: "OOMKilled" } }, restartCount: 1 }] })
    const notReady = pod("nr", {}, {}, false)
    const evicted = { ...pod("ev", {}), status: { phase: "Failed", reason: "Evicted", message: "node had memory pressure" } }
    const dying = { ...pod("dying", {}), metadata: meta("dying", "app", { deletionTimestamp: "2026-12-09T17:30:00Z" }) }
    const creating = pod("cc", {}, { phase: "Pending", containerStatuses: [{ name: "c", state: { waiting: { reason: "ContainerCreating" } } }] })
    const withCfg = { ...pod("cfg", {}), spec: { containers: [{ name: "c", envFrom: [{ configMapRef: { name: "missing" } }, { secretRef: { name: "opt", optional: true } }] }] } }
    const out = text(world(crash, oom, notReady, evicted, dying, creating, withCfg))
    for (const part of ["CrashLoopBackOff", "OOMKilled", "not ready", "Evicted: node had memory pressure", "stuck terminating for 30 min", "ContainerCreating for", "reads config map missing"]) expect(out).toContain(part)
    expect(out).not.toContain("opt") // an optional reference is not a failure
  })
  test("more than a handful of pod problems are summarised", () => {
    const many = Array.from({ length: 12 }, (_, i) => pod(`p${i}`, {}, {}, false))
    expect(text(world(...many))).toContain("4 more pods")
  })
  test("jobs, autoscalers, claims, quotas", () => {
    const hpa = { kind: "HorizontalPodAutoscaler", metadata: meta("h"), spec: { maxReplicas: 3 }, status: { conditions: [{ type: "ScalingActive", status: "False", reason: "FailedGetResourceMetric" }] } }
    const out = text(world({ kind: "Job", metadata: meta("j"), status: { failed: 2 } }, hpa, { kind: "PersistentVolumeClaim", metadata: meta("pvc"), status: { phase: "Pending" } }, { kind: "ResourceQuota", metadata: meta("q"), status: { hard: { pods: "10" }, used: { pods: "10" } } }))
    for (const part of ["2 failed", "not scaling: FailedGetResourceMetric", "Pending", "pods at its limit"]) expect(out).toContain(part)
  })
})

describe("where it runs", () => {
  const node = (name: string, extra: any = {}, alloc: any = { cpu: "2", memory: "4Gi" }) => ({ kind: "Node", metadata: { name }, spec: extra.spec ?? {}, status: { allocatable: alloc, conditions: extra.conditions ?? [{ type: "Ready", status: "True" }] } })
  const big = (cpu: string, mem: string, limMem = mem) => ({ ...pod("big", {}), spec: { nodeName: "n1", containers: [{ name: "c", resources: { requests: { cpu, memory: mem }, limits: { memory: limMem } } }] } })
  test("not ready, pressure and cordoned", () => {
    expect(text(world(node("n1", { conditions: [{ type: "Ready", status: "False" }] })))).toContain("node n1   not ready")
    expect(text(world(node("n1", { conditions: [{ type: "Ready", status: "True" }, { type: "DiskPressure", status: "True" }] })))).toContain("DiskPressure")
    expect(text(world(node("n1", { spec: { unschedulable: true } })))).toContain("cordoned")
  })
  test("a full node is degraded, an overcommitted one is only worth knowing", () => {
    const full = text(world(node("n1"), big("1900m", "1Gi")))
    expect(full).toContain("cpu requests 95% of what it has")
    expect(full).toContain("DEGRADED")
    const over = text(world(node("n1"), big("100m", "1Gi", "3900Mi")))
    expect(over).toContain("memory limits")
    expect(over).not.toContain("DEGRADED")
  })
})

describe("rules and limits", () => {
  test("a disruption budget that allows none, a policy that denies all ingress, a cronjob that is suspended, a namespace stuck terminating", () => {
    const out = text(world(
      { kind: "PodDisruptionBudget", metadata: meta("pdb"), status: { expectedPods: 1, disruptionsAllowed: 0 } },
      { kind: "NetworkPolicy", metadata: meta("deny"), spec: { policyTypes: ["Ingress"], podSelector: {} } },
      { kind: "CronJob", metadata: meta("cj"), spec: { suspend: true } },
      { kind: "Namespace", metadata: { name: "gone", deletionTimestamp: "2026-12-09T17:00:00Z" }, status: { phase: "Terminating" } },
    ))
    for (const part of ["allows no disruption", "denies all ingress", "suspended", "namespace gone   stuck terminating"]) expect(out).toContain(part)
  })
  test("warning events: a cause outranks a repeat, old ones and already-explained objects are left out", () => {
    const e = (reason: string, name: string, count: number, at = "2026-12-09T17:50:00Z") => ({ type: "Warning", reason, message: "m", count, lastTimestamp: at, involvedObject: { kind: "Pod", namespace: "app", name } })
    const out = text(world(pod("crash", {}, { containerStatuses: [{ name: "c", state: { waiting: { reason: "CrashLoopBackOff" } }, restartCount: 9 }] }), { ...e("FailedCreate", "x", 1), kind: "Event" }, { ...e("BackOff", "y", 50), kind: "Event" }, { ...e("Old", "z", 99, "2026-12-09T15:00:00Z"), kind: "Event" }, { ...e("BackOff", "crash", 50), kind: "Event" }))
    expect(out.indexOf("FailedCreate")).toBeLessThan(out.indexOf("BackOff x50"))
    expect(out).not.toContain("Old x")
    expect(out).not.toContain("pod app/crash|")
  })
})

describe("the whole", () => {
  test("a healthy cluster says so, and says what it cannot see", () => {
    const out = text(world(pod("a-1", { app: "a" }), svc("a", { app: "a" }), dep("a", 1, 1), ing("a", undefined)), "ctx")
    expect(out).toContain("HEALTHY   nothing is failing")
    expect(out).toContain("NOT CHECKED HERE")
    expect(out).toContain("load balancer target health")
  })
  test("counts agree with what is listed, and the list and the PROBLEMS column use the same checks", () => {
    const it = world(svc("checkout", { app: "x" }), dep("d", 0, 0), dep("e", 2, 1))
    expect(triageCounts(it, NOW)).toMatchObject({ users: 2, degraded: 1, cleared: 0, level: "broken" })
    expect(collect(it, NOW).map((f) => f.why)).toContain("selects no pod")
  })
})

describe("a problem that comes and goes reads as one flapping problem", () => {
  const sick = () => world(pod("a-1", { app: "a" }, {}, false), svc("a", { app: "a" }), dep("a", 1, 1))
  const well = () => world(pod("a-1", { app: "a" }), svc("a", { app: "a" }), dep("a", 1, 1))
  const at = (sec: number) => new Date(NOW.getTime() + sec * 1000)

  test("when it clears it stays listed as cleared, and the header does not claim all is well", () => {
    triage(sick(), "", at(0))
    const out = triage(well(), "", at(5)).join("\n")
    expect(out).toContain("RECOVERING")
    expect(out).toContain("CLEARED IN THE LAST 10 MIN")
    expect(out).toContain("pod app/a-1   not ready   cleared 5s ago")
    expect(out).not.toContain("nothing is failing")
  })
  test("when it comes back it is marked as flapping, and the count of returns grows", () => {
    triage(sick(), "", at(0))
    triage(well(), "", at(5))
    const out = triage(sick(), "", at(10)).join("\n")
    expect(out).toContain("[flapping: came back 1x]")
    expect(out).not.toContain("CLEARED") // it is active again
    triage(well(), "", at(15))
    expect(triage(sick(), "", at(20)).join("\n")).toContain("came back 2x")
  })
  test("after ten minutes of quiet it is forgotten and the page says all is well", () => {
    triage(sick(), "", at(0))
    expect(triage(well(), "", at(11 * 60)).join("\n")).toContain("nothing is failing")
  })
  test("the cluster page says the same: cleared recently, not a plain all clear", () => {
    triageCounts(sick(), at(0))
    expect(triageCounts(well(), at(5))).toMatchObject({ users: 0, degraded: 0, cleared: 2, level: "recovering" }) // the pod and the service that depends on it
  })
})

test("each finding's line knows which object it is about, so a key can act on it", () => {
  const it = world(pod("a-1", { app: "a" }, {}, false), svc("checkout", { app: "x" }), dep("d", 0, 0))
  const { lines, targets } = triageModel(it, "", NOW)
  const found = Object.entries(targets).map(([i, t]) => ({ line: lines[Number(i)]!, ...t }))
  expect(found.map((f) => f.kind).sort()).toEqual(["deployments", "pods", "services", "services"].sort().slice(0, found.length))
  const svcLine = found.find((f) => f.kind === "services" && f.ref === "app/checkout")!
  expect(svcLine.line).toContain("service app/checkout")
  expect(found.find((f) => f.kind === "deployments")!.ref).toBe("app/d")
  expect(Object.keys(targets).every((i) => /^[✖▲·] /.test(lines[Number(i)]!))).toBe(true) // only head lines, never a hint or a heading
})

describe("what the incident timeline hears", () => {
  const sick = () => world(pod("a-1", { app: "a" }, {}, false), dep("a", 1, 1))
  const well = () => world(pod("a-1", { app: "a" }), dep("a", 1, 1))
  const at = (sec: number) => new Date(NOW.getTime() + sec * 1000)

  test("a problem is announced once when it is first seen, and once when it clears", () => {
    triage(sick(), "", at(0))
    expect(drainTransitions().map((x) => x.type)).toEqual(["detected"])
    triage(sick(), "", at(3)) // still there: nothing new to say
    expect(drainTransitions()).toEqual([])
    triage(well(), "", at(6))
    const gone = drainTransitions()
    expect(gone.map((x) => x.type)).toEqual(["cleared"])
    expect(gone[0]!.finding.who).toBe("pod app/a-1")
  })
  test("a problem that comes back is announced again, with how many times", () => {
    triage(sick(), "", at(0)); triage(well(), "", at(5)); drainTransitions()
    triage(sick(), "", at(10))
    const back = drainTransitions()
    expect(back[0]).toMatchObject({ type: "detected", returns: 1 })
  })
  test("things only worth knowing (rank 3) never reach the timeline", () => {
    const watch = world({ kind: "CronJob", metadata: meta("cj"), spec: { suspend: true } })
    triage(watch, "", at(0))
    expect(drainTransitions()).toEqual([])
  })
})

describe("one clear answer: broken, degraded, recovering or healthy", () => {
  const sick = () => world(pod("a-1", { app: "a" }, {}, false), dep("a", 1, 1))
  const slow = () => world(dep("a", 2, 1)) // degraded only: partly ready
  const well = () => world(pod("a-1", { app: "a" }), dep("a", 1, 1))
  const at = (sec: number) => new Date(NOW.getTime() + sec * 1000)
  const head = (it: Items, sec: number) => triage(it, "", at(sec)).join("\n")

  test("the first line of the answer names the state", () => {
    expect(head(world(dep("a", 0, 0)), 0)).toContain("✖ BROKEN")
    resetMemory()
    expect(head(slow(), 0)).toContain("▲ DEGRADED")
    resetMemory()
    expect(head(well(), 0)).toContain("● HEALTHY")
  })
  test("a problem that clears does not make the page healthy at once: it recovers first, and only after a minute is it healthy", () => {
    head(sick(), 0)
    expect(head(well(), 5)).toContain("↻ RECOVERING")
    expect(head(well(), 40)).toContain("↻ RECOVERING")
    expect(head(well(), 70)).toContain("● HEALTHY")
    expect(head(well(), 70)).toContain("nothing is failing for")
  })
  test("a problem that returns while recovering goes straight back to its level, and says it is flapping", () => {
    head(sick(), 0)
    head(well(), 5)
    const out = head(sick(), 12)
    expect(out).toContain("▲ DEGRADED")
    expect(out).not.toContain("RECOVERING")
    expect(out).toContain("[flapping: came back 1x]")
  })
  test("each finding says how long it has been going on", () => {
    head(sick(), 0)
    expect(head(sick(), 125)).toContain("[for 2 min]")
    expect(head(sick(), 125)).toContain("for 2 min (since")
  })
  test("the state is also what the header and the cluster page get", () => {
    triageCounts(sick(), at(0))
    expect(triageCounts(well(), at(5))).toMatchObject({ level: "recovering" })
    expect(triageCounts(well(), at(90))).toMatchObject({ level: "healthy", users: 0, degraded: 0 })
  })
  test("things worth knowing never decide the state, and are listed only when asked", () => {
    const watch = world({ kind: "CronJob", metadata: meta("cj"), spec: { suspend: true } })
    const quiet = triage(watch, "", NOW).join("\n")
    expect(quiet).toContain("● HEALTHY")
    expect(quiet).toContain("1 more thing worth knowing, none of them a problem   (m lists them)")
    expect(quiet).not.toContain("suspended")
    resetMemory()
    const asked = triage(watch, "", NOW, { showWatch: true }).join("\n")
    expect(asked).toContain("WORTH KNOWING (1)")
    expect(asked).toContain("suspended")
  })
  test("a line of the answer never names an object, so Enter on it does nothing", () => {
    const { lines, targets } = triageModel(world(dep("a", 0, 0)), "", NOW)
    expect(Object.values(targets).length).toBe(1)
    expect(lines[Number(Object.keys(targets)[0])]).toContain("deployment app/a")
  })
})

describe("scale to zero by an autoscaler is idle, not broken", () => {
  const hpa = (name: string, target: string, reason = "ScalingDisabled", current = 0) => ({
    kind: "HorizontalPodAutoscaler", metadata: meta(name),
    spec: { scaleTargetRef: { kind: "Rollout", name: target }, maxReplicas: 5 },
    status: { currentReplicas: current, conditions: [{ type: "ScalingActive", status: "False", reason }] },
  })
  test("services of a workload that KEDA keeps at zero, and its HPA, do not break the cluster", () => {
    const out = text(world(svc("worker", { app: "worker" }), svc("worker-canary", { app: "worker" }), hpa("keda-hpa-worker", "worker")))
    expect(out).not.toContain("USERS ARE AFFECTED")
    expect(out).not.toContain("DEGRADED")
    expect(out).not.toContain("not scaling")
    expect(out).not.toContain("selects no pod")
  })
  test("KEDA reports FailedGetExternalMetric for a moment after it scales to zero: still idle", () => {
    const out = text(world(svc("worker", { app: "worker" }), svc("worker-canary", { app: "worker" }), hpa("keda-hpa-worker", "worker", "FailedGetExternalMetric")))
    expect(out).not.toContain("USERS ARE AFFECTED")
    expect(out).not.toContain("DEGRADED")
  })
  test("the same failure with replicas running is still a problem", () => {
    expect(text(world(hpa("keda-hpa-worker", "worker", "FailedGetExternalMetric", 2)))).toContain("not scaling: FailedGetExternalMetric")
  })
  test("a deployment at zero under an idle autoscaler is not a problem", () => {
    const out = text(world(dep("worker", 0, 0), hpa("keda-hpa-worker", "worker")))
    expect(out).not.toContain("scaled to 0   ")
    expect(collect(world(dep("worker", 0, 0), hpa("keda-hpa-worker", "worker")), NOW).filter((f) => f.rank < 3)).toEqual([])
  })
  test("without an autoscaler it still is a problem, and so is a real metrics failure", () => {
    expect(text(world(svc("worker", { app: "worker" })))).toContain("selects no pod")
    expect(text(world(hpa("h", "api", "FailedGetResourceMetric")))).toContain("not scaling: FailedGetResourceMetric")
    expect(text(world(svc("api", { app: "api" }), hpa("keda-hpa-worker", "worker")))).toContain("selects no pod")
  })
})
