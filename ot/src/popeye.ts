// A sanitizer for what is running: reads pods, workloads, services, volumes, nodes, config maps and secrets and says what
// is broken, risky or left over, with a score per kind and overall. Like popeye (the standalone tool it is named for) it
// only reads. Every finding carries a code, so the same problem has the same name on every run.

export type Level = "error" | "warn" | "info"
export type Finding = { section: string; resource: string; level: Level; code: string; message: string }
export type Items = Record<string, any[]> // by kind: pods, deployments, ...

export const CODES: Record<string, string> = {
  "POP-100": "pod is not running",
  "POP-101": "container is failing to start",
  "POP-102": "container restarts a lot",
  "POP-103": "image has no pinned tag",
  "POP-104": "no readiness or liveness probe",
  "POP-105": "no resource requests or limits",
  "POP-106": "container is privileged",
  "POP-200": "workload has fewer ready replicas than wanted",
  "POP-201": "workload runs a single replica",
  "POP-300": "node is not ready",
  "POP-301": "node is under pressure",
  "POP-302": "node is cordoned",
  "POP-400": "service selects no pod",
  "POP-500": "volume claim is not bound",
  "POP-600": "config map is not used by any pod",
  "POP-601": "secret is not used by any pod",
  "POP-700": "namespace has no pods",
}

const items = (all: Items, kind: string) => all[kind] ?? []
const fqn = (o: any) => (o.metadata?.namespace ? `${o.metadata.namespace}/${o.metadata.name}` : o.metadata?.name)

const TOO_MANY_RESTARTS = 5
const FAILING = new Set(["CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError", "CreateContainerError", "InvalidImageName", "RunContainerError"])

function unpinned(image: string): boolean {
  if (image.includes("@sha256:")) return false
  const last = image.split("/").at(-1) ?? image
  const tag = last.includes(":") ? last.split(":").at(-1)! : ""
  return tag === "" || tag === "latest"
}

function checkPod(pod: any, out: Finding[]) {
  const add = (level: Level, code: string, message: string) => out.push({ section: "pods", resource: fqn(pod), level, code, message })
  const phase = pod.status?.phase
  if (pod.metadata?.deletionTimestamp) return // terminating: nothing to say yet
  if (phase !== "Running" && phase !== "Succeeded") add(phase === "Pending" || phase === "Unknown" ? "warn" : "error", "POP-100", `phase is ${phase ?? "unknown"}${pod.status?.reason ? ` (${pod.status.reason})` : ""}`)
  const statuses = [...(pod.status?.containerStatuses ?? []), ...(pod.status?.initContainerStatuses ?? [])]
  for (const st of statuses) {
    const reason = st.state?.waiting?.reason
    if (reason && FAILING.has(reason)) add("error", "POP-101", `container "${st.name}": ${reason}${st.state.waiting.message ? ` (${String(st.state.waiting.message).slice(0, 80)})` : ""}`)
    else if (st.state?.terminated && st.state.terminated.reason === "OOMKilled") add("error", "POP-101", `container "${st.name}" was OOMKilled: raise its memory limit`)
    if ((st.restartCount ?? 0) >= TOO_MANY_RESTARTS) add("warn", "POP-102", `container "${st.name}" restarted ${st.restartCount} times`)
  }
  const done = phase === "Succeeded"
  for (const c of pod.spec?.containers ?? []) {
    if (unpinned(c.image ?? "")) add("warn", "POP-103", `container "${c.name}" uses ${c.image}: pin a tag or digest`)
    if (!done && !c.readinessProbe && !c.livenessProbe && !c.startupProbe) add("info", "POP-104", `container "${c.name}" has no probes`)
    const r = c.resources ?? {}
    if (!r.requests && !r.limits) add("warn", "POP-105", `container "${c.name}" has no requests or limits`)
    else if (!r.limits?.memory) add("info", "POP-105", `container "${c.name}" has no memory limit`)
    if (c.securityContext?.privileged) add("warn", "POP-106", `container "${c.name}" runs privileged`)
  }
}

function checkWorkload(kind: string, o: any, out: Finding[]) {
  const add = (level: Level, code: string, message: string) => out.push({ section: kind, resource: fqn(o), level, code, message })
  const want = kind === "daemonsets" ? (o.status?.desiredNumberScheduled ?? 0) : (o.spec?.replicas ?? 1)
  const ready = kind === "daemonsets" ? (o.status?.numberReady ?? 0) : (o.status?.readyReplicas ?? 0)
  if (want > 0 && ready < want) add(ready === 0 ? "error" : "warn", "POP-200", `${ready}/${want} replicas are ready`)
  if (kind !== "daemonsets" && want === 1) add("info", "POP-201", "a single replica: no redundancy during a node loss or rollout")
}

function checkNode(node: any, out: Finding[]) {
  const add = (level: Level, code: string, message: string) => out.push({ section: "nodes", resource: node.metadata.name, level, code, message })
  const conds: any[] = node.status?.conditions ?? []
  const ready = conds.find((c) => c.type === "Ready")
  if (!ready || ready.status !== "True") add("error", "POP-300", `Ready is ${ready?.status ?? "missing"}${ready?.reason ? ` (${ready.reason})` : ""}`)
  for (const c of conds) if (c.type !== "Ready" && c.status === "True") add("warn", "POP-301", `${c.type}${c.reason ? `: ${c.reason}` : ""}`)
  if (node.spec?.unschedulable) add("warn", "POP-302", "new pods are not scheduled onto it")
}

function matches(selector: Record<string, string>, labels: Record<string, string> = {}) {
  const keys = Object.keys(selector)
  return keys.length > 0 && keys.every((k) => labels[k] === selector[k])
}

export function sanitize(all: Items): { findings: Finding[]; counts: Record<string, number> } {
  const out: Finding[] = []
  const pods = items(all, "pods")
  for (const pod of pods) checkPod(pod, out)
  for (const kind of ["deployments", "statefulsets", "daemonsets"]) for (const o of items(all, kind)) checkWorkload(kind, o, out)
  for (const node of items(all, "nodes")) checkNode(node, out)

  for (const svc of items(all, "services")) {
    const selector = svc.spec?.selector
    if (!selector || svc.spec?.type === "ExternalName") continue
    const ns = svc.metadata.namespace
    if (!pods.some((p) => p.metadata.namespace === ns && matches(selector, p.metadata.labels)))
      out.push({ section: "services", resource: fqn(svc), level: "error", code: "POP-400", message: "its selector matches no pod: the service has no endpoints" })
  }
  for (const pvc of items(all, "persistentvolumeclaims"))
    if (pvc.status?.phase !== "Bound") out.push({ section: "persistentvolumeclaims", resource: fqn(pvc), level: pvc.status?.phase === "Pending" ? "warn" : "error", code: "POP-500", message: `phase is ${pvc.status?.phase ?? "unknown"}` })

  // what the pods reach: config maps and secrets nothing mounts or reads are leftovers
  const usedCm = new Set<string>()
  const usedSecret = new Set<string>()
  for (const pod of pods) {
    const ns = pod.metadata.namespace
    for (const v of pod.spec?.volumes ?? []) {
      if (v.configMap?.name) usedCm.add(`${ns}/${v.configMap.name}`)
      if (v.secret?.secretName) usedSecret.add(`${ns}/${v.secret.secretName}`)
      for (const src of v.projected?.sources ?? []) {
        if (src.configMap?.name) usedCm.add(`${ns}/${src.configMap.name}`)
        if (src.secret?.name) usedSecret.add(`${ns}/${src.secret.name}`)
      }
    }
    for (const c of [...(pod.spec?.containers ?? []), ...(pod.spec?.initContainers ?? [])]) {
      for (const e of c.env ?? []) {
        if (e.valueFrom?.configMapKeyRef?.name) usedCm.add(`${ns}/${e.valueFrom.configMapKeyRef.name}`)
        if (e.valueFrom?.secretKeyRef?.name) usedSecret.add(`${ns}/${e.valueFrom.secretKeyRef.name}`)
      }
      for (const e of c.envFrom ?? []) {
        if (e.configMapRef?.name) usedCm.add(`${ns}/${e.configMapRef.name}`)
        if (e.secretRef?.name) usedSecret.add(`${ns}/${e.secretRef.name}`)
      }
    }
    for (const s of pod.spec?.imagePullSecrets ?? []) usedSecret.add(`${ns}/${s.name}`)
  }
  for (const cm of items(all, "configmaps"))
    if (cm.metadata.name !== "kube-root-ca.crt" && !usedCm.has(fqn(cm))) out.push({ section: "configmaps", resource: fqn(cm), level: "info", code: "POP-600", message: "no pod mounts or reads it" })
  for (const s of items(all, "secrets")) {
    const type = s.type ?? ""
    if (type === "kubernetes.io/service-account-token" || type.startsWith("helm.sh/release") || type === "kubernetes.io/tls") continue
    if (!usedSecret.has(fqn(s))) out.push({ section: "secrets", resource: fqn(s), level: "info", code: "POP-601", message: "no pod mounts or reads it" })
  }
  const busy = new Set(pods.map((p) => p.metadata.namespace))
  for (const ns of items(all, "namespaces"))
    if (!busy.has(ns.metadata.name) && !ns.metadata.name.startsWith("kube-")) out.push({ section: "namespaces", resource: ns.metadata.name, level: "info", code: "POP-700", message: "no pods run in it" })

  const counts: Record<string, number> = {}
  for (const kind of SECTIONS) counts[kind] = items(all, kind).length
  return { findings: out, counts }
}

export const SECTIONS = ["nodes", "namespaces", "pods", "deployments", "statefulsets", "daemonsets", "services", "persistentvolumeclaims", "configmaps", "secrets"]

// A resource with an error scores 0, one with only warnings 60, a clean one 100 (info does not count against it).
export function scoreOf(findings: Finding[], counts: Record<string, number>, section?: string): number {
  const kinds = section ? [section] : SECTIONS
  let total = 0
  let sum = 0
  for (const kind of kinds) {
    const n = counts[kind] ?? 0
    if (!n) continue
    const bad = new Map<string, Level>()
    for (const f of findings.filter((x) => x.section === kind && x.level !== "info")) {
      if (bad.get(f.resource) !== "error") bad.set(f.resource, f.level)
    }
    let kindSum = n * 100
    for (const level of bad.values()) kindSum -= level === "error" ? 100 : 40
    total += n
    sum += kindSum
  }
  return total ? Math.round(sum / total) : 100
}

export const gradeOf = (score: number) => (score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : score >= 50 ? "E" : "F")

const MARK: Record<Level, string> = { error: "✖", warn: "!", info: "·" }

export function popeyeReport(all: Items, title: string): string {
  const { findings, counts } = sanitize(all)
  const total = scoreOf(findings, counts)
  const n = (level: Level) => findings.filter((f) => f.level === level).length
  const lines = [`SANITIZER  ${title}`, "", `  score ${total}  grade ${gradeOf(total)}   ${n("error")} errors   ${n("warn")} warnings   ${n("info")} notes`, ""]
  for (const kind of SECTIONS) {
    const count = counts[kind] ?? 0
    if (!count) continue
    const mine = findings.filter((f) => f.section === kind)
    const score = scoreOf(findings, counts, kind)
    lines.push(`${kind.toUpperCase()}  (${count})  ${score} ${gradeOf(score)}`)
    if (!mine.length) {
      lines.push("  ✓ all good", "")
      continue
    }
    const byResource = new Map<string, Finding[]>()
    for (const f of mine) byResource.set(f.resource, [...(byResource.get(f.resource) ?? []), f])
    const rank = (list: Finding[]) => (list.some((f) => f.level === "error") ? 0 : list.some((f) => f.level === "warn") ? 1 : 2)
    for (const [resource, list] of [...byResource].sort((a, b) => rank(a[1]) - rank(b[1]) || a[0].localeCompare(b[0]))) {
      lines.push(`  ${resource}`)
      for (const f of list.sort((a, b) => ["error", "warn", "info"].indexOf(a.level) - ["error", "warn", "info"].indexOf(b.level))) lines.push(`    ${MARK[f.level]} [${f.code}] ${f.message}`)
    }
    lines.push("")
  }
  lines.push("codes", ...Object.entries(CODES).map(([code, text]) => `  ${code}  ${text}`))
  return lines.join("\n")
}
