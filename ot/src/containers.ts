// Logs belong to a container, not to a pod: a pod is a wrapper with a state and events, the process that writes the log lives in
// one of its containers. This reads the containers of a pod from the three places the API keeps them and joins each with its status.
// Pure, so it is tested; kube.ts and app.tsx only fetch and draw.

export type ContainerKind = "container" | "init" | "sidecar" | "ephemeral"

export type ContainerInfo = {
  name: string
  image: string
  kind: ContainerKind
  state: "running" | "waiting" | "terminated" | "unknown"
  ready: boolean
  restarts: number
  reason: string // CrashLoopBackOff, OOMKilled, Completed, ContainerCreating, ...
  lastReason: string // why the previous run ended (shown when the container restarted)
  probe: string // the newest failed probe the pod's events name for this container ("Readiness probe failed: ... 503")
}

const KIND_LABEL: Record<ContainerKind, string> = { container: "", init: "init", sidecar: "sidecar", ephemeral: "ephemeral" }
export const kindLabel = (kind: ContainerKind) => KIND_LABEL[kind]

function join(spec: any, status: any, kind: ContainerKind): ContainerInfo {
  const st = status?.state ?? {}
  const state: ContainerInfo["state"] = st.running ? "running" : st.waiting ? "waiting" : st.terminated ? "terminated" : "unknown"
  const last = status?.lastState?.terminated
  const exit = (t: any) => (t?.reason ?? (t?.exitCode !== undefined ? `exit ${t.exitCode}` : ""))
  return {
    name: String(spec.name),
    image: String(spec.image ?? status?.image ?? ""),
    kind,
    state,
    ready: Boolean(status?.ready),
    restarts: Number(status?.restartCount ?? 0),
    reason: String(st.waiting?.reason ?? (st.terminated ? exit(st.terminated) : "")),
    lastReason: last ? String(exit(last)) : "",
    probe: "",
  }
}

// spec.containers, spec.initContainers and spec.ephemeralContainers, each with its status. An init container that restarts
// always is a sidecar. Order: init, then the containers, then ephemeral, as they start.
export function containersOf(pod: any): ContainerInfo[] {
  const find = (list: any[] | undefined, name: string) => (list ?? []).find((s) => s.name === name)
  const status = pod?.status ?? {}
  return [
    ...(pod?.spec?.initContainers ?? []).map((c: any) => join(c, find(status.initContainerStatuses, c.name), c.restartPolicy === "Always" ? "sidecar" : "init")),
    ...(pod?.spec?.containers ?? []).map((c: any) => join(c, find(status.containerStatuses, c.name), "container")),
    ...(pod?.spec?.ephemeralContainers ?? []).map((c: any) => join(c, find(status.ephemeralContainerStatuses, c.name), "ephemeral")),
  ]
}

// A container that runs but is not ready says why only in the pod's events: `Unhealthy` with the probe's answer, naming the container in
// involvedObject.fieldPath (`spec.containers{checkout}`). The newest such event per container is put on it.
export function withProbes(list: ContainerInfo[], events: any[]): ContainerInfo[] {
  const latest = new Map<string, string>()
  for (const e of events) {
    if (e.reason !== "Unhealthy") continue
    const name = /\{([^}]+)\}/.exec(String(e.involvedObject?.fieldPath ?? ""))?.[1]
    if (name) latest.set(name, String(e.message ?? "").split("\n")[0]!.slice(0, 120)) // events arrive oldest first: the last one wins
  }
  return list.map((c) => ({ ...c, probe: latest.get(c.name) ?? "" }))
}

// What `kubectl logs` would pick: the one the pod names in its annotation, otherwise the first of spec.containers.
export function defaultContainer(pod: any): string | undefined {
  const named = pod?.metadata?.annotations?.["kubectl.kubernetes.io/default-container"]
  const all = containersOf(pod)
  if (named && all.some((c) => c.name === named)) return named
  return (pod?.spec?.containers ?? [])[0]?.name ?? all[0]?.name
}

// A container that is not fine: waiting on something, killed, or restarted. Drives the colour of the page row.
export function containerProblem(c: ContainerInfo): "error" | "warn" | undefined {
  if (["CrashLoopBackOff", "OOMKilled", "Error", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError", "RunContainerError"].includes(c.reason)) return "error"
  if (c.kind !== "init" && c.state === "terminated" && c.reason !== "Completed") return "error"
  if (c.lastReason === "OOMKilled") return "warn"
  if (c.state === "running" && !c.ready && c.probe) return "warn"
  if (c.restarts > 0 || (c.state === "waiting" && c.reason && c.reason !== "PodInitializing" && c.reason !== "ContainerCreating")) return "warn"
  return undefined
}

// The state column: "running", "waiting (CrashLoopBackOff)", "terminated (OOMKilled)".
export const stateText = (c: ContainerInfo) => (c.reason ? `${c.state} (${c.reason})` : c.state)

// Why there is nothing to read, for the page that would otherwise be empty: the container's own state, why it last died, and the
// events of the pod (the newest last). Given the pod and its events as the API returns them.
export function whyNoLogs(pod: any, container: string | undefined, events: any[], error?: string): string[] {
  const out: string[] = []
  const c = containersOf(pod).find((x) => x.name === container)
  if (error) out.push(error.trim())
  if (c) {
    out.push(`container ${c.name} (${c.kind === "container" ? "container" : c.kind}): ${stateText(c)}, ready ${c.ready ? "yes" : "no"}, restarts ${c.restarts}`)
    if (c.lastReason) out.push(`the previous run ended with: ${c.lastReason}`)
    const waiting = (pod?.status?.containerStatuses ?? []).find((s: any) => s.name === c.name)?.state?.waiting?.message
    if (waiting) out.push(String(waiting).split("\n")[0]!)
  } else if (pod?.status?.phase) out.push(`pod phase: ${pod.status.phase}${pod.status.reason ? ` (${pod.status.reason})` : ""}`)
  const recent = events.slice(-10)
  out.push("", recent.length ? "EVENTS OF THE POD" : "no events for this pod (they are kept for about an hour)")
  for (const e of recent) out.push(`  ${e.type === "Warning" ? "!" : " "} ${e.reason}${e.count > 1 ? ` x${e.count}` : ""}: ${String(e.message).split("\n")[0]}`)
  return out
}

// "All containers": every line carries the container it came from and its own timestamp (kubectl --timestamps puts an RFC3339
// time first), and the streams are merged by that time. A stable sort keeps the order inside one container.
export type Tagged = { container: string; line: string }
export function mergeByTime(parts: Tagged[]): string[] {
  const stamp = (line: string) => /^(\d{4}-\d\d-\d\dT[\d:.]+Z?)\s/.exec(line)?.[1] ?? ""
  return parts
    .map((p, index) => ({ p, index, time: stamp(p.line) }))
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.index - b.index))
    .map(({ p }) => tagLine(p.container, p.line))
}

// `[name] 12:00:01.123 message`: the long timestamp becomes its time of day.
export function tagLine(container: string, line: string): string {
  const m = /^\d{4}-\d\d-\d\dT([\d:]+)(\.\d{1,3})?\d*Z?\s(.*)$/s.exec(line)
  return `[${container}] ${m ? `${m[1]}${m[2] ?? ""} ${m[3]}` : line}`
}

// the container a merged line came from, for colouring
export const tagOf = (line: string): string | undefined => /^\[([^\]]+)\] /.exec(line)?.[1]

// The page of one pod's containers: what each one is doing, so a crash loop or an OOM kill is red here before any log is opened.
// The row named "*" is the merged view of all of them (shown when there is more than one container).
export const ALL = "*"
export function containersTable(list: ContainerInfo[]): { columns: string[]; rows: { name: string; cells: string[] }[] } {
  const rows = list.map((c) => {
    const problem = containerProblem(c)
    const mark = problem === "error" ? "✖" : problem === "warn" ? "▲" : ""
    const why = c.probe && c.state === "running" && !c.ready ? c.probe : c.reason && problem ? c.reason : c.lastReason && problem ? `last: ${c.lastReason}` : ""
    return {
      name: c.name,
      cells: [c.name, kindLabel(c.kind) || "container", stateText(c), c.ready ? "yes" : "no", String(c.restarts), c.lastReason || "-", c.image, mark ? `${mark} ${why}`.trim() : ""],
    }
  })
  const all = list.length > 1 ? [{ name: ALL, cells: ["All containers", "merged", "", "", "", "", "by time, prefixed with the container", ""] }] : []
  return { columns: ["NAME", "KIND", "STATE", "READY", "RESTARTS", "LAST ENDED", "IMAGE", "PROBLEMS"], rows: [...all, ...rows] }
}
