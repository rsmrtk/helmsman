// The Changes session: the objects somebody or something wrote, laid out as files in three groups, so the editor's own tree shows them:
//   Drifted  a release owns the object and a hand changed fields of it (violet)
//   Hands    nobody's release owns it, a hand wrote it (red)
//   Helm     a release wrote it recently (blue)
// An object is in one group only (the first that fits, in that order), so there is one file to edit per object. Pure, so it is tested.

import { originOf } from "./provenance"
import { baselineFor, comparableWith } from "./ws"

export type Group = "Drifted" | "Hands" | "Unverified" | "Pending" | "Helm"
export const GROUPS: { dir: Group; label: string; color: string; hl: string }[] = [
  { dir: "Drifted", label: "Drifted changes", color: "violet", hl: "HmDrifted" },
  { dir: "Hands", label: "Hands changes", color: "red", hl: "HmHands" },
  { dir: "Unverified", label: "Cannot compare", color: "grey", hl: "HmUnverified" },
  { dir: "Pending", label: "Not released yet", color: "yellow", hl: "HmPending" },
  { dir: "Helm", label: "Helm changes", color: "blue", hl: "HmHelm" },
]

const within = (time: string | undefined, now: number, windowMs: number) => !!time && now - Date.parse(time) <= windowMs

// `chart`: the object as the release's current revision renders it, when the object belongs to a release. Drift is a difference of VALUES against it:
// a field a hand wrote with the same value the chart has is not a change, and an object kubectl created and nobody touched is not a change either.
export function groupOf(obj: any, now: number, windowMs: number, chart?: any): Group | undefined {
  const o = originOf(obj)
  const changedAfterCreation = o.writers.some((w) => w.source === "hand" && !w.created)
  const handTime = Math.max(0, ...o.writers.filter((w) => w.source === "hand" && !w.created).map((w) => Date.parse(w.time ?? "") || 0))
  if (o.source === "release+hand") {
    const real = baselineFor(obj, chart)
    if (real && real.count > 0) return "Drifted" // however old: it is a standing difference, not an event
    // a hand wrote in an object that something syncs (Flux, Terraform, a server-side Argo) and nothing here says what it wants: not "no difference", unknown
    if (!comparableWith(obj, chart) && o.hand.some((h) => !h.created)) return "Unverified"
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

// `Hands/configmap/rds-ca@ticketrush.yaml`: the group, the kind in the singular, the name and the namespace (names repeat across namespaces).
export const changeFile = (group: Group, obj: any) => `${group}/${String(obj.kind).toLowerCase()}/${obj.metadata.name}${obj.metadata.namespace ? "@" + obj.metadata.namespace : ""}.yaml`

export function changeSet(items: any[], now: number, windowMs: number, chartOf?: (obj: any) => any): { group: Group; obj: any }[] {
  const out: { group: Group; obj: any }[] = []
  for (const obj of items) {
    if (obj?.kind === "Secret" || !obj?.metadata?.name) continue
    const group = groupOf(obj, now, windowMs, chartOf?.(obj))
    if (group) out.push({ group, obj })
  }
  const order = GROUPS.map((g) => g.dir)
  return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || changeFile(a.group, a.obj).localeCompare(changeFile(b.group, b.obj)))
}
