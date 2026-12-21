// The relations between Kubernetes objects: who owns whom, who selects whom, who routes to whom. hm used to guess these
// from names (a replica set is `<deployment>-<hash>`); here they are read from what the objects say about each other:
// ownerReferences, label selectors, backend references. Pure functions of the JSON kubectl gives, so they can be tested.
// See docs/k8s-entities.md for the model.

import { MARK } from "./fleet"
import { selectorCandidates, selectorText } from "./fix"

export type Items = Record<string, any[]> // by plural kind: pods, deployments, services, ...
export type Rel = { key: string; label: string; kind: string; refs: string[] }

const PLURAL: Record<string, string> = {
  Pod: "pods", Deployment: "deployments", ReplicaSet: "replicasets", StatefulSet: "statefulsets", DaemonSet: "daemonsets", Job: "jobs", CronJob: "cronjobs",
  Service: "services", EndpointSlice: "endpointslices", Ingress: "ingresses", NetworkPolicy: "networkpolicies", ConfigMap: "configmaps", Secret: "secrets",
  PersistentVolumeClaim: "persistentvolumeclaims", ServiceAccount: "serviceaccounts", Role: "roles", RoleBinding: "rolebindings",
  HorizontalPodAutoscaler: "horizontalpodautoscalers", PodDisruptionBudget: "poddisruptionbudgets", ResourceQuota: "resourcequotas", LimitRange: "limitranges",
  Node: "nodes", PersistentVolume: "persistentvolumes", StorageClass: "storageclasses", IngressClass: "ingressclasses", Namespace: "namespaces",
  Gateway: "gateways", HTTPRoute: "httproutes", GRPCRoute: "grpcroutes", ReferenceGrant: "referencegrants", GatewayClass: "gatewayclasses", Event: "events",
  ClusterRole: "clusterroles", ClusterRoleBinding: "clusterrolebindings", PriorityClass: "priorityclasses", RuntimeClass: "runtimeclasses",
  ValidatingWebhookConfiguration: "validatingwebhookconfigurations", MutatingWebhookConfiguration: "mutatingwebhookconfigurations", CustomResourceDefinition: "customresourcedefinitions",
}

import { driftProblem, risksOf, type Origin } from "./provenance"
import { resourceContainers } from "./podres"

export const pluralOf = (kind: string) => PLURAL[kind] ?? kind.toLowerCase() + "s"

// One list per kind. A secret keeps its name and type only: the values are never read into memory here.
export function groupItems(list: any[]): Items {
  const out: Items = {}
  for (const item of list) {
    const key = PLURAL[item.kind]
    if (!key) continue
    if (item.kind === "Secret") delete item.data
    ;(out[key] ??= []).push(item)
  }
  return out
}

const get = (it: Items, kind: string) => it[kind] ?? []
export const ref = (o: any) => (o.metadata?.namespace ? `${o.metadata.namespace}/${o.metadata.name}` : (o.metadata?.name as string))
const same = (a: any, b: any) => ref(a) === ref(b)
const labelsOf = (o: any): Record<string, string> => o.metadata?.labels ?? {}
const matches = (sel: Record<string, string> | undefined, labels: Record<string, string> = {}) => !!sel && Object.keys(sel).length > 0 && Object.entries(sel).every(([k, v]) => labels[k] === v)
const podReady = (p: any) => !p.metadata?.deletionTimestamp && (p.status?.conditions ?? []).some((c: any) => c.type === "Ready" && c.status === "True")
const inNs = (it: Items, kind: string, ns: string | undefined) => get(it, kind).filter((o) => o.metadata?.namespace === ns)
const find = (it: Items, kind: string, ns: string | undefined, name: string) => get(it, kind).find((o) => o.metadata?.name === name && (ns === undefined || o.metadata?.namespace === ns))

export function ownerOf(o: any): { kind: string; name: string } | undefined {
  const r = (o.metadata?.ownerReferences ?? []).find((x: any) => x.controller) ?? o.metadata?.ownerReferences?.[0]
  return r ? { kind: pluralOf(r.kind), name: r.name } : undefined
}
const ownedBy = (it: Items, kind: string, owner: any, ownerKind: string) =>
  get(it, kind).filter((o) => o.metadata?.namespace === owner.metadata.namespace && (o.metadata?.ownerReferences ?? []).some((r: any) => pluralOf(r.kind) === ownerKind && r.name === owner.metadata.name))

export const podsOfWorkload = (it: Items, kind: string, o: any): any[] => {
  if (kind === "deployments") return ownedBy(it, "replicasets", o, "deployments").flatMap((rs) => ownedBy(it, "pods", rs, "replicasets"))
  if (kind === "cronjobs") return ownedBy(it, "jobs", o, "cronjobs").flatMap((j) => ownedBy(it, "pods", j, "jobs"))
  return ownedBy(it, "pods", o, kind)
}

const templateLabels = (o: any): Record<string, string> => o.spec?.template?.metadata?.labels ?? {}
const servicesFor = (it: Items, labels: Record<string, string>, ns: string) => inNs(it, "services", ns).filter((s) => s.spec?.type !== "ExternalName" && matches(s.spec?.selector, labels))

// What a service has behind it: the pods its selector picks, and how many are ready.
export function serviceBackends(it: Items, svc: any): { pods: any[]; ready: number; selector: Record<string, string> | undefined } {
  const selector = svc.spec?.selector
  const pods = selector ? inNs(it, "pods", svc.metadata.namespace).filter((p) => matches(selector, labelsOf(p))) : []
  return { pods, ready: pods.filter(podReady).length, selector }
}

const backendsOfIngress = (ing: any): { svc: string; port?: string | number; path: string }[] => {
  const out: { svc: string; port?: string | number; path: string }[] = []
  const add = (b: any, path: string) => b?.service?.name && out.push({ svc: b.service.name, port: b.service.port?.number ?? b.service.port?.name, path })
  add(ing.spec?.defaultBackend, "(default)")
  for (const rule of ing.spec?.rules ?? []) for (const p of rule.http?.paths ?? []) add(p.backend, p.path ?? "/")
  return out
}

const routeBackends = (route: any): { ns: string; name: string }[] =>
  (route.spec?.rules ?? []).flatMap((r: any) => (r.backendRefs ?? []).filter((b: any) => !b.kind || b.kind === "Service").map((b: any) => ({ ns: b.namespace ?? route.metadata.namespace, name: b.name })))

const parentsOf = (route: any): { ns: string; name: string }[] => (route.spec?.parentRefs ?? []).map((p: any) => ({ ns: p.namespace ?? route.metadata.namespace, name: p.name }))

// `required` leaves out references marked optional: a pod does not fail for those.
export const podRefs = (pod: any, required = false) => {
  const cms = new Set<string>()
  const secrets = new Set<string>()
  const pvcs = new Set<string>()
  for (const v of pod.spec?.volumes ?? []) {
    if (v.configMap?.name && !(required && v.configMap.optional)) cms.add(v.configMap.name)
    if (v.secret?.secretName && !(required && v.secret.optional)) secrets.add(v.secret.secretName)
    if (v.persistentVolumeClaim?.claimName) pvcs.add(v.persistentVolumeClaim.claimName)
    for (const s of v.projected?.sources ?? []) {
      if (s.configMap?.name) cms.add(s.configMap.name)
      if (s.secret?.name) secrets.add(s.secret.name)
    }
  }
  for (const c of [...(pod.spec?.containers ?? []), ...(pod.spec?.initContainers ?? [])]) {
    for (const e of c.env ?? []) {
      if (e.valueFrom?.configMapKeyRef?.name && !(required && e.valueFrom.configMapKeyRef.optional)) cms.add(e.valueFrom.configMapKeyRef.name)
      if (e.valueFrom?.secretKeyRef?.name && !(required && e.valueFrom.secretKeyRef.optional)) secrets.add(e.valueFrom.secretKeyRef.name)
    }
    for (const e of c.envFrom ?? []) {
      if (e.configMapRef?.name && !(required && e.configMapRef.optional)) cms.add(e.configMapRef.name)
      if (e.secretRef?.name && !(required && e.secretRef.optional)) secrets.add(e.secretRef.name)
    }
  }
  return { cms, secrets, pvcs }
}

const podsUsing = (it: Items, ns: string, what: "cms" | "secrets" | "pvcs", name: string) => inNs(it, "pods", ns).filter((p) => podRefs(p)[what].has(name))
const refsOf = (objs: any[]) => objs.map(ref)

// Every relation of one object, down (children), up (owner), and sideways (selects, routed-from, uses). The first
// relation of a kind in PRIMARY is where Enter goes.
export function relations(it: Items, kind: string, o: any): Rel[] {
  const ns = o.metadata?.namespace as string | undefined
  const name = o.metadata?.name as string
  const out: Rel[] = []
  const add = (key: string, label: string, target: string, objs: any[] | string[]) => {
    const refs = (objs as any[]).map((x) => (typeof x === "string" ? x : ref(x)))
    if (refs.length) out.push({ key, label, kind: target, refs })
  }

  switch (kind) {
    case "deployments": {
      add("replicasets", "replica sets (one per revision)", "replicasets", ownedBy(it, "replicasets", o, "deployments"))
      add("pods", "pods", "pods", podsOfWorkload(it, kind, o))
      add("services", "services that select its pods", "services", servicesFor(it, templateLabels(o), ns!))
      add("hpa", "autoscaler", "horizontalpodautoscalers", inNs(it, "horizontalpodautoscalers", ns).filter((h) => h.spec?.scaleTargetRef?.kind === "Deployment" && h.spec.scaleTargetRef.name === name))
      break
    }
    case "replicasets": {
      const owner = ownerOf(o)
      if (owner) add("owner", `owner: ${owner.name}`, owner.kind, [`${ns}/${owner.name}`])
      add("pods", "pods", "pods", ownedBy(it, "pods", o, "replicasets"))
      break
    }
    case "statefulsets":
    case "daemonsets": {
      add("pods", "pods", "pods", ownedBy(it, "pods", o, kind))
      add("services", "services that select its pods", "services", servicesFor(it, templateLabels(o), ns!))
      add("hpa", "autoscaler", "horizontalpodautoscalers", inNs(it, "horizontalpodautoscalers", ns).filter((h) => h.spec?.scaleTargetRef?.name === name))
      break
    }
    case "cronjobs":
      add("jobs", "jobs", "jobs", ownedBy(it, "jobs", o, "cronjobs"))
      break
    case "jobs": {
      const owner = ownerOf(o)
      if (owner) add("owner", `owner: ${owner.name}`, owner.kind, [`${ns}/${owner.name}`])
      add("pods", "pods", "pods", ownedBy(it, "pods", o, "jobs"))
      break
    }
    case "pods": {
      out.push({ key: "containers", label: "containers", kind: "containers", refs: [ref(o)] })
      const owner = ownerOf(o)
      if (owner) add("owner", `owner: ${owner.name}`, owner.kind, [`${ns}/${owner.name}`])
      if (o.spec?.nodeName) add("node", `node: ${o.spec.nodeName}`, "nodes", [o.spec.nodeName])
      add("services", "services that select it", "services", servicesFor(it, labelsOf(o), ns!))
      const used = podRefs(o)
      add("configmaps", "config maps it reads", "configmaps", [...used.cms].filter((n) => find(it, "configmaps", ns, n)).map((n) => `${ns}/${n}`))
      add("secrets", "secrets it reads", "secrets", [...used.secrets].filter((n) => find(it, "secrets", ns, n)).map((n) => `${ns}/${n}`))
      add("pvc", "volume claims", "persistentvolumeclaims", [...used.pvcs].map((n) => `${ns}/${n}`))
      add("serviceaccounts", "service account", "serviceaccounts", [`${ns}/${o.spec?.serviceAccountName ?? "default"}`])
      add("networkpolicies", "network policies that select it", "networkpolicies", inNs(it, "networkpolicies", ns).filter((n) => matches(n.spec?.podSelector?.matchLabels, labelsOf(o)) || Object.keys(n.spec?.podSelector?.matchLabels ?? {}).length === 0 && n.spec?.podSelector))
      add("poddisruptionbudgets", "disruption budgets", "poddisruptionbudgets", inNs(it, "poddisruptionbudgets", ns).filter((b) => matches(b.spec?.selector?.matchLabels, labelsOf(o))))
      break
    }
    case "services": {
      const { pods } = serviceBackends(it, o)
      add("endpointslices", "endpoint slices", "endpointslices", get(it, "endpointslices").filter((s) => s.metadata.namespace === ns && s.metadata.labels?.["kubernetes.io/service-name"] === name))
      add("pods", "pods it selects", "pods", pods)
      add("ingresses", "ingresses that route to it", "ingresses", inNs(it, "ingresses", ns).filter((i) => backendsOfIngress(i).some((b) => b.svc === name)))
      add("httproutes", "routes that send traffic to it", "httproutes", get(it, "httproutes").filter((r) => routeBackends(r).some((b) => b.ns === ns && b.name === name)))
      break
    }
    case "endpointslices": {
      const svc = o.metadata?.labels?.["kubernetes.io/service-name"]
      if (svc) add("service", `service: ${svc}`, "services", [`${ns}/${svc}`])
      const pods = (o.endpoints ?? []).filter((e: any) => e.targetRef?.kind === "Pod").map((e: any) => `${e.targetRef.namespace ?? ns}/${e.targetRef.name}`)
      add("pods", "pods behind it", "pods", pods)
      break
    }
    case "ingresses": {
      add("services", "backend services", "services", [...new Set(backendsOfIngress(o).map((b) => `${ns}/${b.svc}`))])
      if (o.spec?.ingressClassName) add("class", `class: ${o.spec.ingressClassName}`, "ingressclasses", [o.spec.ingressClassName])
      break
    }
    case "gateways":
      add("httproutes", "http routes", "httproutes", get(it, "httproutes").filter((r) => parentsOf(r).some((p) => p.ns === ns && p.name === name)))
      add("grpcroutes", "grpc routes", "grpcroutes", get(it, "grpcroutes").filter((r) => parentsOf(r).some((p) => p.ns === ns && p.name === name)))
      if (o.spec?.gatewayClassName) add("class", `class: ${o.spec.gatewayClassName}`, "gatewayclasses", [o.spec.gatewayClassName])
      break
    case "httproutes":
    case "grpcroutes":
      add("services", "backend services", "services", [...new Set(routeBackends(o).map((b) => `${b.ns}/${b.name}`))])
      add("gateways", "gateways", "gateways", parentsOf(o).map((p) => `${p.ns}/${p.name}`))
      break
    case "networkpolicies":
      add("pods", "pods it applies to", "pods", inNs(it, "pods", ns).filter((p) => Object.keys(o.spec?.podSelector?.matchLabels ?? {}).length === 0 || matches(o.spec?.podSelector?.matchLabels, labelsOf(p))))
      break
    case "poddisruptionbudgets":
      add("pods", "pods it protects", "pods", inNs(it, "pods", ns).filter((p) => matches(o.spec?.selector?.matchLabels, labelsOf(p))))
      break
    case "horizontalpodautoscalers": {
      const t = o.spec?.scaleTargetRef
      if (t) add("target", `scales ${t.kind} ${t.name}`, pluralOf(t.kind), [`${ns}/${t.name}`])
      break
    }
    case "configmaps":
    case "secrets":
      add("pods", "pods that read it", "pods", podsUsing(it, ns!, kind === "configmaps" ? "cms" : "secrets", name))
      break
    case "persistentvolumeclaims": {
      if (o.spec?.volumeName) add("pv", `volume: ${o.spec.volumeName}`, "persistentvolumes", [o.spec.volumeName])
      add("pods", "pods that mount it", "pods", podsUsing(it, ns!, "pvcs", name))
      if (o.spec?.storageClassName) add("class", `class: ${o.spec.storageClassName}`, "storageclasses", [o.spec.storageClassName])
      break
    }
    case "persistentvolumes": {
      const c = o.spec?.claimRef
      if (c) add("pvc", `claim: ${c.namespace}/${c.name}`, "persistentvolumeclaims", [`${c.namespace}/${c.name}`])
      if (o.spec?.storageClassName) add("class", `class: ${o.spec.storageClassName}`, "storageclasses", [o.spec.storageClassName])
      break
    }
    case "storageclasses":
      add("pvs", "volumes", "persistentvolumes", get(it, "persistentvolumes").filter((v) => v.spec?.storageClassName === name))
      break
    case "ingressclasses":
      add("ingresses", "ingresses", "ingresses", get(it, "ingresses").filter((i) => i.spec?.ingressClassName === name))
      break
    case "gatewayclasses":
      add("gateways", "gateways", "gateways", get(it, "gateways").filter((g) => g.spec?.gatewayClassName === name))
      break
    case "serviceaccounts":
      add("pods", "pods that run as it", "pods", inNs(it, "pods", ns).filter((p) => (p.spec?.serviceAccountName ?? "default") === name))
      add("rolebindings", "role bindings", "rolebindings", inNs(it, "rolebindings", ns).filter((b) => (b.subjects ?? []).some((s: any) => s.kind === "ServiceAccount" && s.name === name)))
      break
    case "rolebindings":
      if (o.roleRef) add("role", `role: ${o.roleRef.name}`, o.roleRef.kind === "ClusterRole" ? "clusterroles" : "roles", [o.roleRef.kind === "ClusterRole" ? o.roleRef.name : `${ns}/${o.roleRef.name}`])
      break
    case "nodes":
      add("pods", "pods running on it", "pods", get(it, "pods").filter((p) => p.spec?.nodeName === name))
      break
  }
  return out
}

// Where Enter goes: the first thing under an object.
export const PRIMARY: Record<string, string> = {
  deployments: "replicasets", replicasets: "pods", statefulsets: "pods", daemonsets: "pods", jobs: "pods", cronjobs: "jobs", pods: "containers",
  services: "endpointslices", endpointslices: "pods", ingresses: "services", gateways: "httproutes", httproutes: "services", grpcroutes: "services",
  nodes: "pods", configmaps: "pods", secrets: "pods", networkpolicies: "pods", poddisruptionbudgets: "pods", horizontalpodautoscalers: "target",
  persistentvolumeclaims: "pv", persistentvolumes: "pvc", storageclasses: "pvs", ingressclasses: "ingresses", gatewayclasses: "gateways",
  serviceaccounts: "rolebindings", rolebindings: "role",
}

export const primaryOf = (rels: Rel[], kind: string) => rels.find((r) => r.key === PRIMARY[kind])

// ---------------------------------------------------------------- what is wrong with one object (the ⚠ column and the triage)
// One list of checks feeds both the PROBLEMS column of every list and the triage, so they cannot disagree. A rank says who
// feels it: 1 users, 2 degraded (capacity, risk of an outage), 3 worth knowing, 4 shown in its list only because a parent
// object already says it (a replica set that is not ready under a deployment that says so).

export type Problem = { rank: 1 | 2 | 3 | 4; text: string; next?: string }

const RESTART_LIMIT = 5
const FAILING = new Set(["CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError", "CreateContainerError", "InvalidImageName", "RunContainerError"])
const minutesSince = (t: string | undefined, now: Date) => (t ? (now.getTime() - new Date(t).getTime()) / 60000 : 0)
const short = (s: unknown, n = 90) => String(s ?? "").replace(/\s+/g, " ").slice(0, n)

export const flags = (it: Items, kind: string, o: any, now = new Date()): string[] => problems(it, kind, o, now).map((p) => p.text)

// Who wrote each object, read once per index and looked up by kind, namespace and name.
const originIndex = new WeakMap<object, Map<string, Origin>>()
export function originOfRef(it: Items, kind: string, ns: string | undefined, name: string): Origin | undefined {
  const list = it.origins
  if (!list) return undefined
  let map = originIndex.get(list)
  if (!map) originIndex.set(list, (map = new Map(list.map((t: any) => [`${t.okind}/${t.metadata.namespace ?? ""}/${t.metadata.name}`, t.origin as Origin]))))
  return map.get(`${kind}/${ns ?? ""}/${name}`)
}

// KEDA at zero replicas reports ScalingDisabled, and for a moment FailedGetExternalMetric (it has no metric to give while nothing runs).
// Both with the target at zero are the idle state; a scaler that really cannot read its source shows in the ScaledObject, which hm does not list.
const isIdleHpa = (h: any) =>
  (h.status?.currentReplicas ?? 0) === 0 &&
  (h.status?.conditions ?? []).some((c: any) => c.type === "ScalingActive" && c.status === "False" && (c.reason === "ScalingDisabled" || c.reason === "FailedGetExternalMetric"))

// An autoscaler (KEDA, HPA with minReplicas 0) that has taken its target to zero: HPA says ScalingDisabled, and that is its normal idle state.
// The target is often a CRD hm does not list (an Argo Rollout), so it is found by the autoscaler's reference, and the canary and stable
// services of the same name (worker-canary) count as the same workload.
const idleAutoscaler = (it: Items, ns: string | undefined, name: string) =>
  get(it, "horizontalpodautoscalers").find((h) => {
    if (h.metadata?.namespace !== ns) return false
    const t = h.spec?.scaleTargetRef?.name as string | undefined
    if (!t || !(name === t || name.startsWith(`${t}-`))) return false
    return isIdleHpa(h)
  })

export function problems(it: Items, kind: string, o: any, now = new Date()): Problem[] {
  const out: Problem[] = []
  const add = (rank: Problem["rank"], text: string, next?: string) => out.push({ rank, text, next })
  const ns = o.metadata?.namespace
  const name = o.metadata?.name as string
  switch (kind) {
    case "services": {
      if (o.spec?.type === "ExternalName" || !o.spec?.selector) break
      const b = serviceBackends(it, o)
      const dns = ns === "kube-system" && /kube-dns|coredns/.test(name)
      if (!b.pods.length) {
        // an add-on shipped for hardware this cluster does not have: a daemon set that matches the selector and schedules nothing
        const quiet = get(it, "daemonsets").some((d) => d.metadata.namespace === ns && matches(o.spec.selector, templateLabels(d)) && (d.status?.desiredNumberScheduled ?? 0) === 0)
        // kube-prometheus-stack ships a service for each control-plane component. On EKS, GKE and AKS those run outside the cluster: no pod to select
        const scrape = ns === "kube-system" && /-kube-(controller-manager|etcd|scheduler|proxy)$/.test(name) && /kube-prometheus-stack/.test(`${o.metadata?.labels?.["app.kubernetes.io/part-of"] ?? ""} ${o.metadata?.labels?.app ?? ""} ${o.metadata?.labels?.release ?? ""} ${name}`)
        if (scrape) add(3, "monitoring target of a control-plane component that this cluster does not run as pods (managed control plane)")
        else if (quiet) add(3, "add-on for hardware this cluster does not have: its daemon set schedules no pod")
        else if (idleAutoscaler(it, ns, name)) add(3, "no pod behind it: its workload is scaled to zero by an autoscaler (KEDA starts it on demand)")
        else add(1, dns ? "cluster DNS has no pod behind it: every call between services fails" : "selects no pod", "compare the service's selector with the labels of the pods; f fixes it")
      } else if (!b.ready) add(1, `${b.pods.length} pod(s), none ready`, "look at the readiness probe of its pods")
      else {
        // endpoints exist, but the port the service sends to is one no container declares
        const declared = (pod: any) => (pod.spec?.containers ?? []).flatMap((c: any) => c.ports ?? [])
        const anyDeclared = b.pods.some((p) => declared(p).length > 0)
        for (const sp of o.spec?.ports ?? []) {
          const t = sp.targetPort ?? sp.port
          const known = b.pods.some((p) => declared(p).some((cp: any) => (typeof t === "number" ? cp.containerPort === t : cp.name === t)))
          // containerPort is only documentation, so many healthy apps leave ports out: worth knowing, not a degradation
          if (anyDeclared && !known) add(3, `targetPort ${t} is not declared by its pods`, "if the app listens on another port, connections are refused")
        }
      }
      break
    }
    case "ingresses": {
      const created = o.metadata?.creationTimestamp
      for (const b of backendsOfIngress(o)) {
        // an AWS load balancer action (redirect, fixed response) is named like a service but is not one: the annotation defines it
        if (`alb.ingress.kubernetes.io/actions.${b.svc}` in (o.metadata?.annotations ?? {})) continue
        const svc = find(it, "services", ns, b.svc)
        if (!svc) add(1, `backend ${b.svc} not found`, "the service named in the ingress does not exist in this namespace")
        else {
          const ports: any[] = svc.spec?.ports ?? []
          if (b.port !== undefined && !ports.some((p) => p.port === b.port || p.name === b.port)) add(1, `${b.svc} has no port ${b.port}`, "the port in the ingress is not one the service exposes")
          else if (svc.spec?.selector && !serviceBackends(it, svc).ready) add(1, `${b.svc} has no ready pod`, "outside traffic gets 503 until its pods are ready")
        }
      }
      if (!o.status?.loadBalancer?.ingress?.length && minutesSince(created, now) > 3) add(1, "no load balancer address", "the controller has not built the load balancer: check its logs and the ingress events")
      const defaultClass = get(it, "ingressclasses").some((c) => c.metadata?.annotations?.["ingressclass.kubernetes.io/is-default-class"] === "true")
      if (!o.spec?.ingressClassName && !o.metadata?.annotations?.["kubernetes.io/ingress.class"] && !defaultClass) add(2, "no ingress class: no controller will pick it up")
      break
    }
    case "deployments":
    case "statefulsets": {
      const want = o.spec?.replicas ?? 1
      const ready = o.status?.readyReplicas ?? 0
      if (want === 0 && idleAutoscaler(it, ns, name)) add(3, "scaled to 0 by an autoscaler: idle, it starts on demand")
      else if (want === 0) add(1, "scaled to 0", "nothing runs: s scales it back up; check who scaled it and whether an autoscaler or Helm expects replicas")
      else if (ready === 0) add(1, `0/${want} ready`, "open its pods: the reason is in their status and events")
      else if (ready < want) add(2, `${ready}/${want} ready`)
      const conds: any[] = o.status?.conditions ?? []
      const stuck = conds.find((c) => c.type === "Progressing" && c.status === "False")
      if (stuck) add(2, `rollout stuck: ${stuck.reason ?? ""}`.trim(), "u undoes the rollout")
      const failed = conds.find((c) => c.type === "ReplicaFailure" && c.status === "True")
      if (failed) add(1, `cannot create pods: ${short(failed.message)}`, "usually a quota, a limit range or an admission rule: read the message")
      break
    }
    case "daemonsets": {
      const want = o.status?.desiredNumberScheduled ?? 0
      const ready = o.status?.numberReady ?? 0
      if (want > 0 && ready < want) add(ready === 0 ? 1 : 2, `${ready}/${want} ready`)
      break
    }
    case "replicasets": {
      const failed = (o.status?.conditions ?? []).find((c: any) => c.type === "ReplicaFailure" && c.status === "True")
      if (failed) add(1, `cannot create pods: ${short(failed.message)}`)
      const want = o.spec?.replicas ?? 0
      if (want > 0 && (o.status?.readyReplicas ?? 0) < want) add(4, `${o.status?.readyReplicas ?? 0}/${want} ready`)
      break
    }
    case "pods": {
      const age = minutesSince(o.metadata?.deletionTimestamp, now)
      if (o.metadata?.deletionTimestamp) {
        if (age > 5) add(2, `stuck terminating for ${Math.round(age)} min`, "a finalizer or an unreachable node is holding it")
        break
      }
      if (o.status?.phase === "Failed") add(2, o.status?.reason === "Evicted" ? `Evicted: ${short(o.status?.message, 70)}` : `failed${o.status?.reason ? `: ${o.status.reason}` : ""}`, "the node ran short of resources: check its pressure")
      for (const st of o.status?.containerStatuses ?? []) {
        const reason = st.state?.waiting?.reason
        if (reason && FAILING.has(reason)) add(2, reason, "x diagnoses it; L shows the previous logs")
        else if (st.lastState?.terminated?.reason === "OOMKilled" || st.state?.terminated?.reason === "OOMKilled") add(2, "OOMKilled", "raise its memory limit")
        else if ((st.restartCount ?? 0) >= RESTART_LIMIT) add(2, `restarted ${st.restartCount}x`)
        else if (reason === "ContainerCreating" && minutesSince(o.metadata?.creationTimestamp, now) > 2) {
          const ev = get(it, "events").filter((e) => e.involvedObject?.name === name && e.involvedObject?.namespace === ns).at(-1)
          add(2, `ContainerCreating for ${Math.round(minutesSince(o.metadata?.creationTimestamp, now))} min${ev ? `: ${ev.reason} ${short(ev.message, 60)}` : ""}`, "usually the image, a volume, or no IP left on the node")
        }
      }
      if (!out.length && o.status?.phase === "Pending") {
        const c = (o.status?.conditions ?? []).find((x: any) => x.type === "PodScheduled" && x.status === "False")
        add(2, `pending${c?.message ? `: ${short(c.message, 80)}` : ""}`, "no node fits it: resources, taints, affinity or a volume")
      }
      if (!out.length && o.status?.phase === "Running" && !podReady(o)) add(2, "not ready", "its readiness probe fails: it receives no traffic")
      const used = podRefs(o, true)
      for (const n of used.cms) if (!find(it, "configmaps", ns, n)) add(2, `reads config map ${n}, which does not exist`)
      for (const n of used.secrets) if (!find(it, "secrets", ns, n)) add(2, `reads secret ${n}, which does not exist`)
      break
    }
    case "jobs":
      if ((o.status?.failed ?? 0) > 0) add(2, `${o.status.failed} failed`)
      break
    case "cronjobs":
      if (o.spec?.suspend) add(3, "suspended: it will not run")
      break
    case "horizontalpodautoscalers": {
      const bad = (o.status?.conditions ?? []).find((c: any) => c.type === "ScalingActive" && c.status === "False")
      if (bad && isIdleHpa(o)) add(3, "idle: its target is at zero replicas and starts on demand (if it never wakes, read the ScaledObject conditions)")
      else if (bad) add(2, `not scaling: ${bad.reason ?? ""}`.trim(), "often metrics-server or missing resource requests on the pods")
      else if (o.spec?.maxReplicas && (o.status?.currentReplicas ?? 0) >= o.spec.maxReplicas && (o.status?.desiredReplicas ?? 0) >= o.spec.maxReplicas) add(2, "at its maximum", "more load cannot be absorbed")
      break
    }
    case "persistentvolumeclaims":
      if (o.status?.phase !== "Bound") add(2, String(o.status?.phase ?? "unknown"), "pods that need it stay Pending: check the storage class and the events")
      break
    case "endpointslices": {
      const eps: any[] = o.endpoints ?? []
      if (!eps.some((e) => e.conditions?.ready !== false)) add(4, "no ready endpoint")
      break
    }
    case "httproutes":
    case "grpcroutes":
      for (const b of routeBackends(o)) if (!find(it, "services", b.ns, b.name)) add(1, `backend ${b.name} not found`)
      break
    case "nodes": {
      const conds: any[] = o.status?.conditions ?? []
      const ready = conds.find((c) => c.type === "Ready")
      if (!ready || ready.status !== "True") add(1, "not ready", "pods cannot run or be kept there")
      for (const c of conds) if (c.type !== "Ready" && c.status === "True") add(2, c.type, "pods may be evicted from it")
      if (o.spec?.unschedulable) add(3, "cordoned", "no new pods are scheduled here")
      const alloc = o.status?.allocatable ?? {}
      const here = get(it, "pods").filter((p) => p.spec?.nodeName === name && p.status?.phase !== "Succeeded" && p.status?.phase !== "Failed")
      const sum = (res: "requests" | "limits", key: string) => here.reduce((t, p) => t + resourceContainers(p).reduce((u: number, c: any) => u + quantity(c.resources?.[res]?.[key] ?? 0), 0), 0)
      for (const key of ["cpu", "memory"]) {
        const total = quantity(alloc[key] ?? 0)
        if (!total) continue
        const req = Math.round((sum("requests", key) / total) * 100)
        const lim = Math.round((sum("limits", key) / total) * 100)
        if (req >= 90) add(2, `${key} requests ${req}% of what it has`, "full: new pods will stay Pending")
        else if (key === "memory" && lim >= 95) add(3, `memory limits ${lim}% of what it has`, "overcommitted: pods can be OOM-killed under load")
      }
      break
    }
    case "resourcequotas": {
      const hard = o.status?.hard ?? {}
      const used = o.status?.used ?? {}
      for (const k of Object.keys(hard)) if (hard[k] && used[k] && quantity(hard[k]) > 0 && quantity(used[k]) >= quantity(hard[k])) add(2, `${k} at its limit`, "new pods of this namespace are refused")
      break
    }
    case "poddisruptionbudgets":
      if ((o.status?.expectedPods ?? 0) > 0 && o.status?.disruptionsAllowed === 0) add(3, "allows no disruption", "node drains and upgrades will wait on it")
      break
    case "networkpolicies":
      if ((o.spec?.policyTypes ?? []).includes("Ingress") && !(o.spec?.ingress ?? []).length) add(3, "denies all ingress to the pods it selects", "a pod it selects receives nothing: nothing logs this")
      break
    case "namespaces":
      if (o.status?.phase === "Terminating" && minutesSince(o.metadata?.deletionTimestamp, now) > 5) add(2, "stuck terminating", "a finalizer or an object inside will not go away")
      break
  }
  // a release owns it and a hand changed it; a setting that takes the service down at the next update
  const drift = driftProblem(originOfRef(it, kind, ns, name))
  if (drift) add(3, drift, "o puts the chart's value next to the cluster's")
  for (const risk of risksOf(kind, o)) add(3, risk)
  // the cluster's own DNS is the one thing everything else depends on
  if (ns === "kube-system" && /coredns|kube-dns/.test(name)) for (const p of out) if (p.rank === 2) p.rank = 1
  // two paths of one ingress can name the same missing backend: say it once
  const seen = new Set<string>()
  return out.filter((p) => !seen.has(p.text) && !!seen.add(p.text))
}

// ---------------------------------------------------------------- quantities and nodes

// "100m" -> 0.1, "128Mi" -> 134217728, "2" -> 2. Enough to compare what pods ask for with what a node has.
export function quantity(q: string | number): number {
  const m = /^([0-9.]+)([a-zA-Z]*)$/.exec(String(q))
  if (!m) return 0
  const n = Number(m[1])
  const unit: Record<string, number> = { "": 1, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4 }
  return n * (unit[m[2]!] ?? 1)
}

export function nodeSummary(it: Items, node: any): string[] {
  const out: string[] = [`${MARK.head}NODE ${node.metadata.name}`]
  const conds: any[] = node.status?.conditions ?? []
  const ready = conds.find((c) => c.type === "Ready")
  out.push(`${ready?.status === "True" ? MARK.ok : MARK.error}${ready?.status === "True" ? "Ready" : `not Ready (${ready?.reason ?? "unknown"})`}${node.spec?.unschedulable ? "   cordoned: no new pods are scheduled here" : ""}`)
  for (const c of conds) if (c.type !== "Ready" && c.status === "True") out.push(`${MARK.warn}${c.type}: ${c.reason ?? ""}`)
  const taints: any[] = node.spec?.taints ?? []
  out.push(`${MARK.muted}taints: ${taints.length ? taints.map((t) => `${t.key}=${t.value ?? ""}:${t.effect}`).join(", ") : "none"}`)
  const alloc = node.status?.allocatable ?? {}
  const pods = get(it, "pods").filter((p) => p.spec?.nodeName === node.metadata.name && p.status?.phase !== "Succeeded" && p.status?.phase !== "Failed")
  const sum = (res: "requests" | "limits", key: string) => pods.reduce((s, p) => s + resourceContainers(p).reduce((t: number, c: any) => t + quantity(c.resources?.[res]?.[key] ?? 0), 0), 0)
  out.push("", `${MARK.head}PROMISED TO PODS (of what the node can give)`)
  for (const [key, label, fmt] of [["cpu", "cpu   ", (n: number) => `${Math.round(n * 1000)}m`], ["memory", "memory", (n: number) => `${Math.round(n / 1024 ** 2)}Mi`]] as const) {
    const total = quantity(alloc[key] ?? 0)
    for (const res of ["requests", "limits"] as const) {
      const v = sum(res, key)
      const pct = total ? Math.round((v / total) * 100) : 0
      out.push(`${pct >= 90 && res === "limits" ? MARK.warn : MARK.muted}${label} ${res.padEnd(8)} ${fmt(v).padStart(8)}  of ${fmt(total).padStart(8)}   ${String(pct).padStart(3)}%`)
    }
  }
  out.push("", `${MARK.head}PODS ON IT (${pods.length} of ${alloc.pods ?? "?"})`)
  for (const p of pods.slice(0, 30)) out.push(`${podReady(p) ? MARK.muted : MARK.warn}${ref(p)}`)
  if (pods.length > 30) out.push(`${MARK.muted}... ${pods.length - 30} more: Enter lists them all`)
  return out
}

// ---------------------------------------------------------------- the traffic path of one service

type Step = { label: string; text: string; ok: boolean; why?: string }

// From the outside in: where the traffic comes from, the ingress that routes it, the service, what is behind it, the port.
// The first broken step is marked and the ones after it are shown as not reached.
export function trace(it: Items, svc: any): string[] {
  const ns = svc.metadata.namespace
  const name = svc.metadata.name
  const steps: Step[] = []
  const ingresses = inNs(it, "ingresses", ns).filter((i) => backendsOfIngress(i).some((b) => b.svc === name))
  const routes = get(it, "httproutes").filter((r) => routeBackends(r).some((b) => b.ns === ns && b.name === name))

  if (!ingresses.length && !routes.length) steps.push({ label: "ENTRY", text: "no ingress or route sends traffic here: reachable inside the cluster only", ok: true })
  for (const i of ingresses) {
    const host = i.status?.loadBalancer?.ingress?.[0]?.hostname ?? i.status?.loadBalancer?.ingress?.[0]?.ip
    const where = backendsOfIngress(i).filter((b) => b.svc === name).map((b) => `${b.path} -> ${name}:${b.port ?? "?"}`).join(", ")
    steps.push({ label: "LOAD BALANCER", text: host ? `${host}` : "no address yet", ok: !!host, why: "the ingress has no address: the controller has not built the load balancer" })
    steps.push({ label: "INGRESS", text: `${ref(i)}   ${where}   class ${i.spec?.ingressClassName ?? i.metadata?.annotations?.["kubernetes.io/ingress.class"] ?? "?"}`, ok: true })
  }
  for (const r of routes) steps.push({ label: "ROUTE", text: `${ref(r)} -> ${name}`, ok: true })

  const ports: any[] = svc.spec?.ports ?? []
  steps.push({ label: "SERVICE", text: `${ref(svc)}   ${svc.spec?.type ?? "ClusterIP"}   ${ports.map((p) => `${p.port}->${p.targetPort ?? p.port}`).join(", ")}   selector ${svc.spec?.selector ? selectorText(svc.spec.selector) : "(none)"}`, ok: true })

  const b = serviceBackends(it, svc)
  const noSelector = !svc.spec?.selector
  if (!noSelector) {
    const total = b.pods.length
    steps.push({
      label: "ENDPOINTS",
      text: `${b.ready} ready of ${total}`,
      ok: b.ready > 0,
      why: total === 0 ? `its selector ${selectorText(b.selector!)} matches no pod, so it has no endpoints` : `${total} pod(s) match but none is ready: check the readiness probe`,
    })
    const portOk = b.pods.length === 0 || ports.every((p) => typeof p.targetPort !== "number" || b.pods.some((pod) => (pod.spec?.containers ?? []).some((c: any) => (c.ports ?? []).some((cp: any) => cp.containerPort === p.targetPort)) || !(pod.spec?.containers ?? []).some((c: any) => (c.ports ?? []).length)))
    steps.push({ label: "PODS", text: b.pods.slice(0, 4).map((p) => `${p.metadata.name}${podReady(p) ? "" : " (not ready)"}`).join(", ") || "none", ok: b.pods.length > 0 })
    steps.push({ label: "PORT", text: ports.map((p) => String(p.targetPort ?? p.port)).join(", "), ok: portOk, why: "no container declares the target port: check that the app listens on it" })
  } else steps.push({ label: "ENDPOINTS", text: "no selector: endpoints are managed by hand", ok: true })

  const out: string[] = [`${MARK.head}TRAFFIC PATH  ${ref(svc)}`, `${MARK.muted}from the outside in; the first broken step is marked`, ""]
  let broken = false
  for (const s of steps) {
    if (broken) out.push(`${MARK.muted}${s.label.padEnd(14)} ${s.text}   (not reached)`)
    else if (!s.ok) {
      broken = true
      out.push(`${MARK.error}${s.label.padEnd(14)} ${s.text}`, `${MARK.error}${"".padEnd(14)} ${s.why ?? "broken"}`)
    } else out.push(`${MARK.ok}${s.label.padEnd(14)} ${s.text}`)
  }
  if (broken && !noSelector && b.pods.length === 0) {
    const workloads = [...get(it, "deployments"), ...get(it, "statefulsets"), ...get(it, "daemonsets")]
    const best = selectorCandidates(svc, get(it, "pods"), workloads)[0]
    if (best) out.push("", `${MARK.head}LIKELY FIX`, `${MARK.warn}selector ${selectorText(best.selector)}   (${best.from}, ${best.ready}/${best.pods} pods ready)   press f on the service`)
  }
  if (!broken) out.push("", `${MARK.ok}every step answers. A load balancer's own health checks are not read here (Kubernetes only).`)
  return out
}

// The objects of one namespace, plus everything that is not in a namespace (nodes, volumes, classes).
export function scoped(it: Items, ns: string | undefined): Items {
  if (!ns || ns === "all") return it
  const out: Items = {}
  for (const [kind, list] of Object.entries(it)) out[kind] = list.filter((o) => !o.metadata?.namespace || o.metadata.namespace === ns)
  return out
}
