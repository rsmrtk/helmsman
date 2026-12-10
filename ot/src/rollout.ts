// The rollout of one deployment as a page: how far it is, the replica sets it has made in order (each with its image and how many pods are ready),
// what changed between the one in force and the one before it, and what Kubernetes itself says about progress. Built from two kubectl reads.

import { MARK } from "./fleet"

const BAR = 20
const bar = (done: number, of: number) => {
  const filled = of > 0 ? Math.min(BAR, Math.round((done / of) * BAR)) : 0
  return "▇".repeat(filled) + "░".repeat(BAR - filled)
}

const imagesOf = (o: any): string[] => (o?.spec?.template?.spec?.containers ?? []).map((c: any) => `${c.name}=${c.image}`)
const revisionOf = (rs: any) => Number(rs.metadata?.annotations?.["deployment.kubernetes.io/revision"] ?? 0)
const ago = (iso: string | undefined, now: number) => {
  if (!iso) return ""
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : s < 172800 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`
}

export function rolloutReport(dep: any, sets: any[], now = Date.now()): string[] {
  const name = dep.metadata?.name
  const want = dep.spec?.replicas ?? 1
  const st = dep.status ?? {}
  const updated = st.updatedReplicas ?? 0
  const ready = st.readyReplicas ?? 0
  const out: string[] = [`${MARK.head}ROLLOUT  deployment/${name}`, ""]
  const stuck = (st.conditions ?? []).find((c: any) => c.type === "Progressing" && c.status === "False")
  const done = updated === want && ready === want && (st.replicas ?? want) === want
  const line = `${bar(ready, want)}  ${ready}/${want} ready, ${updated}/${want} on the newest version`
  out.push(`${stuck ? MARK.error : done ? MARK.ok : MARK.warn}${line}`)
  if (stuck) out.push(`${MARK.error}stuck: ${stuck.reason}${stuck.message ? ", " + stuck.message : ""}`)
  else if (!done) out.push(`${MARK.warn}still rolling out: Kubernetes has not finished replacing the pods`)
  const strategy = dep.spec?.strategy
  out.push(`${MARK.muted}strategy ${strategy?.type ?? "RollingUpdate"}${strategy?.rollingUpdate ? `, max unavailable ${strategy.rollingUpdate.maxUnavailable}, max surge ${strategy.rollingUpdate.maxSurge}` : ""}`, "")

  const ordered = [...sets].sort((a, b) => revisionOf(b) - revisionOf(a))
  out.push(`${MARK.head}REVISIONS  newest first`)
  if (!ordered.length) out.push(`${MARK.muted}no replica sets found`)
  ordered.forEach((rs, i) => {
    const r = rs.status ?? {}
    const live = (rs.spec?.replicas ?? 0) > 0
    const tag = i === 0 ? "in force" : live ? "still running" : "kept for undo"
    const tone = i === 0 ? (done ? MARK.ok : MARK.warn) : live ? MARK.warn : MARK.muted
    out.push(`${tone}revision ${revisionOf(rs)}  ${tag.padEnd(13)} ${String(r.readyReplicas ?? 0)}/${rs.spec?.replicas ?? 0} ready  ${ago(rs.metadata?.creationTimestamp, now).padStart(4)} ago  ${imagesOf(rs).join("  ")}`)
  })
  out.push("")

  const [now1, before] = ordered
  if (now1 && before) {
    out.push(`${MARK.head}WHAT CHANGED  revision ${revisionOf(before)} to ${revisionOf(now1)}`)
    const a = new Map(imagesOf(before).map((x) => x.split("=") as [string, string]))
    const b = new Map(imagesOf(now1).map((x) => x.split("=") as [string, string]))
    let any = false
    for (const [c, image] of b) {
      if (a.get(c) !== image) {
        any = true
        out.push(`${MARK.warn}${c}: ${a.get(c) ?? "(new container)"}  to  ${image}`)
      }
    }
    for (const c of a.keys()) if (!b.has(c)) {
      any = true
      out.push(`${MARK.warn}${c}: removed`)
    }
    if (!any) out.push(`${MARK.muted}the images are the same: the pod template changed in another field (env, resources, probes, a label)`)
    out.push("")
  }
  out.push(`${MARK.muted}u undoes to the previous revision, r restarts the pods, o shows who changed the deployment`)
  return out
}
