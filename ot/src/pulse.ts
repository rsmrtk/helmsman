// pulse: the whole cluster on one screen. Pods by phase, nodes, workloads, a trend of CPU and memory, and the latest
// warnings. Built from one kubectl read plus the load history the header already keeps.

export type PulseItems = Record<string, any[]>
export type Tone = "ok" | "warn" | "error" | "muted" | "accent" | "text"
export type Seg = { text: string; tone?: Tone; bold?: boolean }

export type Pulse = {
  pods: { total: number; byPhase: Record<string, number>; notReady: number; restarts: number }
  nodes: { total: number; ready: number; notReady: string[]; cordoned: number }
  workloads: { kind: string; ready: number; total: number }[]
  jobs: { active: number; failed: number; succeeded: number }
  cronjobs: { total: number; suspended: number }
  services: number
  events: { age: string; object: string; reason: string; message: string; count: number }[]
}

export function ageShort(iso: string | undefined, now = Date.now()): string {
  if (!iso) return "?"
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

export function summarize(items: PulseItems, events: any[], now = Date.now()): Pulse {
  const pods = items.pods ?? []
  const byPhase: Record<string, number> = {}
  let notReady = 0
  let restarts = 0
  for (const p of pods) {
    const phase = p.metadata?.deletionTimestamp ? "Terminating" : (p.status?.phase ?? "Unknown")
    byPhase[phase] = (byPhase[phase] ?? 0) + 1
    const st: any[] = p.status?.containerStatuses ?? []
    if (phase === "Running" && st.some((c) => !c.ready)) notReady++
    for (const c of st) restarts += c.restartCount ?? 0
  }
  const nodes = items.nodes ?? []
  const nodeReady = (n: any) => (n.status?.conditions ?? []).some((c: any) => c.type === "Ready" && c.status === "True")
  const full = (kind: string, ok: (o: any) => boolean) => {
    const list = items[kind] ?? []
    return { kind, ready: list.filter(ok).length, total: list.length }
  }
  const jobs = items.jobs ?? []
  const cronjobs = items.cronjobs ?? []
  const warnings = [...events]
    .filter((e) => (e.type ?? "Warning") === "Warning")
    .sort((a, b) => Date.parse(b.lastTimestamp ?? b.eventTime ?? b.metadata?.creationTimestamp ?? 0) - Date.parse(a.lastTimestamp ?? a.eventTime ?? a.metadata?.creationTimestamp ?? 0))
    .slice(0, 8)
    .map((e) => ({
      age: ageShort(e.lastTimestamp ?? e.eventTime ?? e.metadata?.creationTimestamp, now),
      object: `${e.involvedObject?.kind ?? ""} ${e.involvedObject?.namespace ? e.involvedObject.namespace + "/" : ""}${e.involvedObject?.name ?? ""}`.trim(),
      reason: e.reason ?? "",
      message: String(e.message ?? "").replace(/\s+/g, " "),
      count: e.count ?? 1,
    }))
  return {
    pods: { total: pods.length, byPhase, notReady, restarts },
    nodes: { total: nodes.length, ready: nodes.filter(nodeReady).length, notReady: nodes.filter((n) => !nodeReady(n)).map((n) => n.metadata.name), cordoned: nodes.filter((n) => n.spec?.unschedulable).length },
    workloads: [
      full("deployments", (o) => (o.status?.readyReplicas ?? 0) >= (o.spec?.replicas ?? 1)),
      full("statefulsets", (o) => (o.status?.readyReplicas ?? 0) >= (o.spec?.replicas ?? 1)),
      full("daemonsets", (o) => (o.status?.numberReady ?? 0) >= (o.status?.desiredNumberScheduled ?? 0)),
    ],
    jobs: { active: jobs.filter((j) => j.status?.active).length, failed: jobs.filter((j) => j.status?.failed).length, succeeded: jobs.filter((j) => j.status?.succeeded).length },
    cronjobs: { total: cronjobs.length, suspended: cronjobs.filter((c) => c.spec?.suspend).length },
    services: (items.services ?? []).length,
    events: warnings,
  }
}

const BARS = "▁▂▃▄▅▆▇█"
// 0..100 per cell; a missing sample is a blank
export function spark(values: number[], width: number): string {
  const cut = values.slice(-width)
  const line = cut.map((v) => BARS[Math.min(BARS.length - 1, Math.max(0, Math.round((v / 100) * (BARS.length - 1))))]!).join("")
  return line.padStart(width, " ")
}

export function bar(done: number, total: number, width: number): string {
  if (total <= 0) return "░".repeat(width)
  const filled = Math.max(done > 0 ? 1 : 0, Math.round((done / total) * width))
  return "█".repeat(Math.min(width, filled)) + "░".repeat(Math.max(0, width - filled))
}

const clip = (text: string, width: number) => (text.length > width ? text.slice(0, Math.max(0, width - 1)) + "…" : text)
const PHASES: [string, Tone][] = [["Running", "ok"], ["Pending", "warn"], ["Failed", "error"], ["Unknown", "error"], ["Succeeded", "muted"], ["Terminating", "warn"]]

// The screen as coloured segments per line, so the app only has to map tones to theme colours.
export function pulseLines(p: Pulse, history: { cpu: number[]; mem: number[] }, width: number): Seg[][] {
  const out: Seg[][] = []
  const gap = (n = 1): Seg => ({ text: " ".repeat(n) })
  const head = (text: string): Seg[] => [{ text, tone: "accent", bold: true }]
  const tone = (n: number, warnAt: number, errAt: number): Tone => (n >= errAt ? "error" : n >= warnAt ? "warn" : "ok")

  out.push(head("PODS"))
  const run = p.pods.byPhase.Running ?? 0
  out.push([gap(2), { text: bar(run - p.pods.notReady, p.pods.total, 30), tone: p.pods.notReady || p.pods.total - run ? "warn" : "ok" }, gap(2), { text: `${p.pods.total} pods`, tone: "text", bold: true }, { text: `   ${p.pods.restarts} restarts`, tone: "muted" }])
  const phases: Seg[] = [gap(2)]
  for (const [name, t] of PHASES) if (p.pods.byPhase[name]) phases.push({ text: `${name} ${p.pods.byPhase[name]}`, tone: t }, gap(3))
  if (p.pods.notReady) phases.push({ text: `Running but not ready ${p.pods.notReady}`, tone: "warn" })
  out.push(phases, [])

  out.push(head("NODES"))
  out.push([
    gap(2),
    { text: bar(p.nodes.ready, p.nodes.total, 30), tone: p.nodes.ready === p.nodes.total ? "ok" : "error" },
    gap(2),
    { text: `${p.nodes.ready}/${p.nodes.total} ready`, tone: "text", bold: true },
    ...(p.nodes.cordoned ? [{ text: `   ${p.nodes.cordoned} cordoned`, tone: "warn" as Tone }] : []),
    ...(p.nodes.notReady.length ? [{ text: `   not ready: ${p.nodes.notReady.join(", ")}`, tone: "error" as Tone }] : []),
  ])
  out.push([])

  out.push(head("WORKLOADS"))
  for (const w of p.workloads) {
    if (!w.total) continue
    out.push([gap(2), { text: w.kind.padEnd(14), tone: "muted" }, { text: bar(w.ready, w.total, 20), tone: w.ready === w.total ? "ok" : "warn" }, gap(2), { text: `${w.ready}/${w.total} ready`, tone: w.ready === w.total ? "text" : "warn" }])
  }
  out.push([
    gap(2),
    { text: "jobs".padEnd(14), tone: "muted" },
    { text: `${p.jobs.active} active   `, tone: "text" },
    { text: `${p.jobs.succeeded} done   `, tone: "muted" },
    { text: `${p.jobs.failed} failed`, tone: p.jobs.failed ? "error" : "muted" },
    { text: `      cronjobs ${p.cronjobs.total}${p.cronjobs.suspended ? ` (${p.cronjobs.suspended} suspended)` : ""}   services ${p.services}`, tone: "muted" },
  ])
  out.push([])

  out.push(head("LOAD"))
  const sparkW = Math.max(10, Math.min(60, width - 40))
  for (const [label, values] of [["CPU", history.cpu], ["MEM", history.mem]] as const) {
    const last = values.at(-1)
    out.push([gap(2), { text: label + "  ", tone: "muted" }, { text: spark(values, sparkW), tone: last === undefined ? "muted" : tone(last, 60, 85) }, gap(2), { text: last === undefined ? "-" : `${last}%`, tone: "text", bold: true }])
  }
  out.push([])

  out.push(head("RECENT WARNINGS"))
  if (!p.events.length) out.push([gap(2), { text: "none", tone: "ok" }])
  for (const e of p.events) {
    const left = `${e.age.padStart(4)}  ${clip(e.object, 44).padEnd(44)}  ${e.reason.padEnd(18)}`
    out.push([gap(2), { text: left, tone: "warn" }, { text: "  " + clip(e.message + (e.count > 1 ? `  (x${e.count})` : ""), Math.max(10, width - left.length - 8)), tone: "muted" }])
  }
  return out
}
