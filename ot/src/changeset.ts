// The Changes session: the objects somebody or something wrote, laid out as files in three groups, so the editor's own tree shows them:
//   Drifted  a release owns the object and a hand changed fields of it (violet)
//   Hands    nobody's release owns it, a hand wrote it (red)
//   Helm     a release wrote it recently (blue)
// An object is in one group only (the first that fits, in that order), so there is one file to edit per object. Pure, so it is tested.

import { handSeverity, originOf } from "./provenance"
import { baselineFor, comparableWith } from "./ws"

export type Group = "Drifted" | "Hands" | "Since" | "Check" | "Unverified" | "Pending" | "Helm" | "History"
export const GROUPS: { dir: Group; label: string; color: string; hl: string }[] = [
  { dir: "Drifted", label: "Drifted from the release: check it", color: "red", hl: "HmHands" },
  { dir: "Hands", label: "Hands changes", color: "red", hl: "HmHands" },
  { dir: "Since", label: "Changed since hm last saw it", color: "red", hl: "HmHands" },
  { dir: "Check", label: "Changed by hand: check it (no release to compare with)", color: "red", hl: "HmHands" },
  { dir: "Unverified", label: "Changed by hand, looks harmless", color: "grey", hl: "HmUnverified" },
  { dir: "Pending", label: "Not released yet", color: "yellow", hl: "HmPending" },
  { dir: "Helm", label: "Helm changes", color: "blue", hl: "HmHelm" },
  { dir: "History", label: "History (older versions)", color: "grey", hl: "HmUnverified" },
]

// `20261221 11:10 GMT+3`: the day, the local time and the zone it is in
export function stamp(time: number, seconds = false): string {
  const d = new Date(time)
  const p = (n: number) => String(n).padStart(2, "0")
  const off = -d.getTimezoneOffset()
  const zone = `GMT${off >= 0 ? "+" : "-"}${Math.floor(Math.abs(off) / 60)}${Math.abs(off) % 60 ? ":" + p(Math.abs(off) % 60) : ""}`
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}${seconds ? ":" + p(d.getSeconds()) : ""} ${zone}`
}

const within = (time: string | undefined, now: number, windowMs: number) => !!time && now - Date.parse(time) <= windowMs

// `chart`: the object as the release's current revision renders it, when the object belongs to a release. Drift is a difference of VALUES against it:
// a field a hand wrote with the same value the chart has is not a change, and an object kubectl created and nobody touched is not a change either.
export function groupOf(obj: any, now: number, windowMs: number, chart?: any): Group | undefined {
  const o = originOf(obj)
  const changedAfterCreation = o.writers.some((w) => w.source === "hand" && !w.created)
  const handTime = Math.max(0, ...o.writers.filter((w) => w.source === "hand" && !w.created).map((w) => Date.parse(w.time ?? "") || 0))
  if (o.source === "release+hand") {
    const real = baselineFor(obj, chart)
    // however old: it is a standing difference, not an event. A harmless one (an annotation, a restart stamp, a narrower source range) is grey; one that matters is looked at
    if (real && real.count > 0) return handSeverity(obj) === "risky" ? "Drifted" : "Unverified"
    // a hand wrote in an object that something syncs (Flux, Terraform, a server-side Argo) and nothing here says what it wants: not "no difference", unknown
    if (!comparableWith(obj, chart) && o.hand.some((h) => !h.created)) return handSeverity(obj) === "risky" ? "Check" : "Unverified"
  }
  if (o.source === "hand") {
    if (!changedAfterCreation) return undefined // created by kubectl and not touched since: nothing changed
    // what the last apply sent differs from what is there: a real change, however old; otherwise only a recent write is news
    const real = baselineFor(obj)
    return (real && real.count > 0) || now - handTime <= windowMs ? "Hands" : undefined
  }
  if (o.source === "release" || o.source === "release+hand") return o.writers.some((w) => w.source === "release" && within(w.time, now, windowMs)) ? "Helm" : undefined
  return undefined
}

// Helm writes come in bursts (one sync touches hundreds of objects), so they sit in a folder per five-minute burst, named by its time: `Helm/20261221 10:50 GMT+3/service/a@t.yaml`.
// Local time, because that is the clock the person reading it has.
export function burstTime(obj: any): number {
  const t = Math.max(0, ...originOf(obj).writers.filter((w) => w.source === "release").map((w) => Date.parse(w.time ?? "") || 0))
  return Math.floor(t / 300_000) * 300_000
}
export const burstOf = (obj: any) => (burstTime(obj) ? stamp(burstTime(obj)) : "unknown time")

// how many objects the newest release burst wrote: the number beside "Helm changes" (the older bursts are in the tree, not in the count)
export function lastBurstCount(set: { group: Group; obj: any }[]): number {
  const times = set.filter((c) => c.group === "Helm").map((c) => burstTime(c.obj))
  const last = Math.max(0, ...times)
  return times.filter((t) => t === last).length
}

// `Hands/configmap/rds-ca@ticketrush.yaml`: the group, the kind in the singular, the name and the namespace (names repeat across namespaces).
export const changeFile = (group: Group, obj: any) =>
  `${group}/${group === "Helm" ? burstOf(obj) + "/" : ""}${String(obj.kind).toLowerCase()}/${obj.metadata.name}${obj.metadata.namespace ? "@" + obj.metadata.namespace : ""}.yaml`

// `changedSince`: hm kept an older version of the object and the newest differs from it (see history.ts); it files an object no release or hand explains.
export function changeSet(items: any[], now: number, windowMs: number, chartOf?: (obj: any) => any, changedSince?: (obj: any) => boolean): { group: Group; obj: any }[] {
  const out: { group: Group; obj: any }[] = []
  for (const obj of items) {
    if (obj?.kind === "Secret" || !obj?.metadata?.name) continue
    const group = groupOf(obj, now, windowMs, chartOf?.(obj)) ?? (changedSince?.(obj) ? "Since" : undefined)
    if (group) out.push({ group, obj })
  }
  const order = GROUPS.map((g) => g.dir)
  return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || changeFile(a.group, a.obj).localeCompare(changeFile(b.group, b.obj)))
}
