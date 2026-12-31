import { expect, test } from "bun:test"
import { classify, driftProblem, getPath, manifestObject, originLabel, originOf, originReport, ownedPaths, risksOf } from "./provenance"

const psp = (extra: any[] = []) => ({
  kind: "Deployment",
  metadata: {
    name: "psp",
    namespace: "ticketrush",
    annotations: { "meta.helm.sh/release-name": "ticketrush" },
    managedFields: [
      { manager: "kube-controller-manager", operation: "Update", subresource: "status", time: "2026-12-10T05:34:00Z", fieldsV1: { "f:status": { "f:replicas": {} } } },
      { manager: "helm", operation: "Update", time: "2026-12-10T05:32:50Z", fieldsV1: { "f:spec": { "f:replicas": {}, "f:strategy": { "f:rollingUpdate": { "f:maxSurge": {} }, "f:type": {} }, "f:template": { "f:spec": { "f:containers": { 'k:{"name":"psp"}': { ".": {}, "f:image": {}, "f:resources": { "f:limits": { "f:memory": {} } } } } } } } } },
      { manager: "kubectl-patch", operation: "Update", time: "2026-12-10T05:15:29Z", fieldsV1: { "f:spec": { "f:strategy": { "f:type": {} } } } },
      { manager: "kubectl-patch", operation: "Update", time: "2026-12-10T05:14:35Z", fieldsV1: { "f:spec": { "f:template": { "f:spec": { "f:containers": { 'k:{"name":"psp"}': { "f:resources": { "f:limits": { "f:memory": {} } } } } } } } } },
      ...extra,
    ],
  },
  spec: { strategy: { type: "Recreate" }, template: { spec: { containers: [{ name: "psp", resources: { limits: { memory: "64Mi" } } }] } } },
})
const chart = { kind: "Deployment", metadata: { name: "psp" }, spec: { strategy: { type: "RollingUpdate" }, template: { spec: { containers: [{ name: "psp", resources: { limits: { memory: "128Mi" } } }] } } } }

test("managers are told apart: a release, a hand, the cluster itself", () => {
  expect(classify("helm")).toEqual({ source: "release", tool: "helm" })
  expect(classify("argocd-controller").source).toBe("release")
  expect(classify("kubectl-patch").source).toBe("hand")
  expect(classify("kubectl-client-side-apply").source).toBe("hand")
  expect(classify("kube-controller-manager").source).toBe("system")
  expect(classify("kubelet").source).toBe("system")
  expect(classify("some-script").source).toBe("hand")
  expect(classify("manager").source).toBe("system") // an operator that never set a name
  expect(classify("Kubernetes Java Client").source).toBe("system")
})

test("fieldsV1 becomes paths, list elements by key, and status is left out", () => {
  expect(ownedPaths({ "f:spec": { "f:template": { "f:spec": { "f:containers": { 'k:{"name":"psp"}': { "f:image": {} } } } } }, "f:status": { "f:x": {} } })).toEqual(["spec.template.spec.containers[name=psp].image"])
})

test("a release object with fields a hand owns is drift, and says who, when and what", () => {
  const o = originOf(psp())
  expect(o.source).toBe("release+hand")
  expect(o.hand.map((h) => h.path).sort()).toEqual(["spec.strategy.type", "spec.template.spec.containers[name=psp].resources.limits.memory"])
  expect(originLabel(o)).toBe("helm ticketrush + hand (2)")
  expect(driftProblem(o)).toContain("kubectl-patch")
  expect(driftProblem(o)).toContain("strategy.type")
})

test("an object only a release wrote is clean, one only kubectl wrote has no release, a controller-only one is the cluster's", () => {
  const clean = { metadata: { annotations: { "meta.helm.sh/release-name": "r" }, managedFields: [{ manager: "helm", operation: "Update", time: "2026-12-10T05:00:00Z", fieldsV1: { "f:spec": { "f:replicas": {} } } }] } }
  expect(originOf(clean).source).toBe("release")
  expect(driftProblem(originOf(clean))).toBeUndefined()
  const manual = { metadata: { managedFields: [{ manager: "kubectl-client-side-apply", operation: "Update", time: "2026-12-10T05:00:00Z", fieldsV1: { "f:spec": { "f:replicas": {} } } }] } }
  expect(originLabel(originOf(manual))).toBe("kubectl, no release")
  expect(originOf({ metadata: { managedFields: [{ manager: "kubelet", operation: "Update", fieldsV1: { "f:spec": { "f:nodeName": {} } } }] } }).source).toBe("system")
})

test("the report sets what the cluster has next to what the chart says, and the way back through the release", () => {
  const text = originReport("deployment/psp", "deployments", "ticketrush", psp(), chart, { name: "ticketrush", revision: "6", status: "deployed" }).join("\n")
  expect(text).toContain("changed by hand since")
  expect(text).toMatch(/strategy\.type\n\s+now\s+Recreate\n\s+chart\s+RollingUpdate/)
  expect(text).toMatch(/limits\.memory\n\s+now\s+64Mi\n\s+chart\s+128Mi/)
  expect(text).toContain("helm rollback ticketrush 6 -n ticketrush --server-side=false --force-replace")
  expect(text).toContain("strategy Recreate")
})

test("a path is read from the live object and from the chart, lists by key", () => {
  expect(getPath(psp(), "spec.template.spec.containers[name=psp].resources.limits.memory")).toBe("64Mi")
  expect(getPath(chart, "spec.strategy.type")).toBe("RollingUpdate")
  expect(getPath(chart, "spec.nothing.here")).toBeUndefined()
  expect(risksOf("deployments", psp())[0]).toContain("Recreate")
  expect(risksOf("deployments", chart)).toEqual([])
})

test("the chart's object is found among the documents of helm get manifest", () => {
  const manifest = "---\napiVersion: v1\nkind: Service\nmetadata:\n  name: psp\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: psp\nspec:\n  replicas: 1\n"
  expect(manifestObject(manifest, "Deployment", "psp").spec.replicas).toBe(1)
  expect(manifestObject(manifest, "Deployment", "other")).toBeUndefined()
})

test("the report says where an earlier value is, and says a creation is not a change", () => {
  const text = originReport("deployment/psp", "deployments", "ticketrush", psp(), chart, { name: "ticketrush", revision: "6", status: "deployed" }, "ticketrush-stage").join("\n")
  expect(text).toContain("WHAT IT WAS BEFORE")
  expect(text).toContain("/aws/eks/ticketrush-stage/cluster")
  expect(text).toContain('objectRef.name = "psp"')
  expect(text).toContain("--revision <N>")
  const made = { kind: "ConfigMap", metadata: { name: "c", namespace: "t", creationTimestamp: "2026-12-09T13:44:34Z", managedFields: [{ manager: "kubectl-client-side-apply", operation: "Update", time: "2026-12-09T13:44:34Z", fieldsV1: { "f:data": { "f:k": {} } } }] }, data: { k: "v" } }
  const created = originReport("configmap/c", "configmaps", "t", made, undefined, undefined).join("\n")
  expect(created).toContain("NOT A CHANGE")
  expect(created).not.toContain("WHAT IT WAS BEFORE")
})

import { withoutClusterRbac } from "./provenance"
test("the cluster's own roles are dropped, one a hand or a release wrote stays, and other kinds are untouched", () => {
  const rbac = (kind: string, name: string, manager: string) => ({ kind, metadata: { name, managedFields: [{ manager, operation: "Update", time: "2026-12-10T05:00:00Z", fieldsV1: { "f:rules": {} } }] } })
  const kept = withoutClusterRbac([
    rbac("ClusterRole", "system:node", "kube-apiserver"),
    rbac("ClusterRole", "admin-by-hand", "kubectl-edit"),
    rbac("RoleBinding", "from-release", "helm"),
    rbac("Role", "eks:addon", "eks"),
    { kind: "ConfigMap", metadata: { name: "kube-root-ca.crt", managedFields: [] } },
  ])
  expect(kept.map((o) => o.metadata.name)).toEqual(["admin-by-hand", "from-release", "kube-root-ca.crt"])
})

test("manifestObject: the first document of a kind and name wins, a missing one is undefined, a repeated lookup gives the same object", () => {
  const text = "kind: ConfigMap\nmetadata:\n  name: a\ndata:\n  v: first\n---\nkind: ConfigMap\nmetadata:\n  name: a\ndata:\n  v: second\n---\nkind: Service\nmetadata:\n  name: a\n"
  expect(manifestObject(text, "ConfigMap", "a").data.v).toBe("first")
  expect(manifestObject(text, "Service", "a").kind).toBe("Service")
  expect(manifestObject(text, "Service", "b")).toBeUndefined()
  expect(manifestObject(text, "ConfigMap", "a")).toBe(manifestObject(text, "ConfigMap", "a"))
})
