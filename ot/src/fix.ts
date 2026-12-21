// Fixing a service that selects nothing: which selector would put pods behind it again. Pure functions of the JSON
// kubectl gives, so the choice can be tested; app.tsx asks, confirms through the guard, and patches.

// related: the workload is named like the service. An unrelated one is only a choice to offer, never a "likely" fix.
export type Candidate = { selector: Record<string, string>; from: string; pods: number; ready: number; related: boolean }

const matches = (sel: Record<string, string>, labels: Record<string, string> = {}) => Object.keys(sel).length > 0 && Object.entries(sel).every(([k, v]) => labels[k] === v)
const podReady = (p: any) => !p.metadata?.deletionTimestamp && (p.status?.conditions ?? []).some((c: any) => c.type === "Ready" && c.status === "True")
const same = (a: Record<string, string>, b: Record<string, string>) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())

export const selectorText = (sel: Record<string, string>) => Object.entries(sel).map(([k, v]) => `${k}=${v}`).join(",")

// The labels of each workload in the namespace that still has pods, the ones named like the service first.
export function selectorCandidates(svc: any, pods: any[], workloads: any[]): Candidate[] {
  const ns = svc.metadata.namespace
  const current: Record<string, string> = svc.spec?.selector ?? {}
  const name: string = svc.metadata.name
  const out: (Candidate & { rank: number })[] = []
  for (const w of workloads) {
    if (w.metadata.namespace !== ns) continue
    const labels: Record<string, string> = w.spec?.selector?.matchLabels ?? {}
    if (!Object.keys(labels).length || same(labels, current)) continue
    const mine = pods.filter((p) => p.metadata.namespace === ns && matches(labels, p.metadata.labels))
    if (!mine.length) continue
    const wn: string = w.metadata.name
    const rank = wn === name ? 0 : wn.startsWith(name) || name.startsWith(wn) ? 1 : 2
    out.push({ selector: labels, from: `${(w.kind ?? "workload").toLowerCase()} ${wn}`, pods: mine.length, ready: mine.filter(podReady).length, related: rank < 2, rank })
  }
  return out.sort((a, b) => a.rank - b.rank || b.ready - a.ready).map(({ rank: _rank, ...c }) => c).slice(0, 5)
}

// The patch that replaces the selector whole: a merge patch would keep old keys.
export const selectorPatch = (selector: Record<string, string>) => JSON.stringify([{ op: "replace", path: "/spec/selector", value: selector }])
