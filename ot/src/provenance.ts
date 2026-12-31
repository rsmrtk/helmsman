// Who changed what: by a release (Helm, Argo, Flux, Terraform), by hand (kubectl patch, edit, apply, scale, rollout) or by the cluster itself.
// Kubernetes keeps this in metadata.managedFields: for every manager, the exact fields it owns and when it last wrote them. A change by hand
// that a release then does not own shows as a field with a hand manager, and the chart's own value can be set next to it.
// Pure, so it is tested; app.tsx reads the objects and draws the pages.

export type Source = "release" | "hand" | "system"

// Managers that are the cluster itself (controllers, kubelet, add-ons): never a change a person made.
// "manager" is the name controller-runtime gives an operator that sets none (the CloudWatch add-on is one); "Kubernetes Java Client" is what AWS's own tooling writes with.
const SYSTEM = /controller|scheduler|kubelet|apiserver|kube-|eks|karpenter|csi|^aws-|coredns|vpc-cni|node-lifecycle|endpoint|garbage|cert-manager|external-dns|metrics-server|^before-first-apply$|^manager$|operator|java client/i
const RELEASE: [RegExp, string][] = [
  [/^helm$/i, "helm"],
  [/argocd/i, "argo"],
  [/kustomize-controller|helm-controller|flux/i, "flux"],
  [/terraform/i, "terraform"],
]

export function classify(manager: string): { source: Source; tool?: string } {
  for (const [pattern, tool] of RELEASE) if (pattern.test(manager)) return { source: "release", tool }
  if (/^kubectl|^k9s|^helmsman|^hm$|^kubernetes-dashboard|^lens|openapi|go-http-client|^python|^node|^curl|^postman/i.test(manager)) return { source: "hand" }
  if (SYSTEM.test(manager)) return { source: "system" }
  return { source: "hand" } // someone's client: what nobody can name is treated as a hand
}

// fieldsV1 is a tree: "f:name" is a field, `k:{"name":"psp"}` a list element by key, "v:" a set value, "i:" an index. A node with no children is
// a field the manager owns. Only what a person would change is kept: spec, data and rules, not status or bookkeeping.
const KEEP = /^(spec|data|binaryData|stringData|rules|aggregationRule|subjects|roleRef|webhooks|parameters|immutable|type|secrets|imagePullSecrets|automountServiceAccountToken)(\.|\[|$)/

// A path is its keys joined by dots, list elements in brackets. A key that holds a dot, a bracket or a backslash (a ConfigMap file name, an
// annotation) has them escaped with a backslash, so `data.a\.txt` is the key `a.txt`.
export const escapeKey = (k: string) => k.replace(/[.\[\]\\]/g, "\\$&")
export function tokensOf(path: string): string[] {
  const out: string[] = []
  let cur = ""
  for (let i = 0; i < path.length; i++) {
    const c = path[i]!
    if (c === "\\" && i + 1 < path.length) cur += path[++i]
    else if (c === ".") {
      if (cur) out.push(cur)
      cur = ""
    } else if (c === "[") {
      if (cur) out.push(cur)
      cur = ""
      const j = path.indexOf("]", i)
      out.push(path.slice(i, j < 0 ? undefined : j + 1))
      i = j < 0 ? path.length : j
    } else cur += c
  }
  if (cur) out.push(cur)
  return out
}

function walk(node: any, prefix: string, out: string[]) {
  for (const [key, child] of Object.entries(node ?? {})) {
    if (key === ".") continue
    let seg: string
    if (key.startsWith("f:")) seg = (prefix ? "." : "") + escapeKey(key.slice(2))
    else if (key.startsWith("k:")) {
      try {
        seg = "[" + Object.entries(JSON.parse(key.slice(2))).map(([k, v]) => `${k}=${v}`).join(",") + "]"
      } catch {
        seg = `[${key.slice(2)}]`
      }
    } else if (key.startsWith("v:")) seg = `[=${key.slice(2)}]`
    else if (key.startsWith("i:")) seg = `[${key.slice(2)}]`
    else continue
    const path = prefix + seg
    const kids = Object.keys((child as any) ?? {}).filter((k) => k !== ".")
    if (kids.length) walk(child, path, out)
    else out.push(path)
  }
}

export function ownedPaths(fieldsV1: any): string[] {
  const all: string[] = []
  walk(fieldsV1, "", all)
  return all.filter((p) => KEEP.test(p))
}

export type Writer = { manager: string; source: Source; tool?: string; operation: string; time?: string; paths: string[]; created?: boolean } // created: written at the moment the object was made
export type Origin = {
  release?: string // the Helm release name when the object carries one
  writers: Writer[] // every manager that owns a field a person would change, newest first
  source: "release" | "release+hand" | "hand" | "system"
  hand: { path: string; manager: string; time?: string; created?: boolean }[]
  tool?: string // helm, argo, flux, terraform
}

export function originOf(obj: any): Origin {
  const writers: Writer[] = []
  for (const e of obj?.metadata?.managedFields ?? []) {
    if (e.subresource === "status") continue
    const c = classify(String(e.manager ?? ""))
    if (c.source === "system") continue
    const paths = ownedPaths(e.fieldsV1)
    if (!paths.length) continue
    // the same moment as the object's creation: this is how it came to exist, not a change of something that was there
    const created = !!e.time && !!obj?.metadata?.creationTimestamp && Math.abs(Date.parse(e.time) - Date.parse(obj.metadata.creationTimestamp)) < 10_000
    writers.push({ manager: String(e.manager), source: c.source, ...(c.tool ? { tool: c.tool } : {}), operation: String(e.operation ?? ""), time: e.time, paths, ...(created ? { created: true } : {}) })
  }
  writers.sort((a, b) => String(b.time ?? "").localeCompare(String(a.time ?? "")))
  const releaseWriter = writers.find((w) => w.source === "release")
  const hand = writers.filter((w) => w.source === "hand").flatMap((w) => w.paths.map((path) => ({ path, manager: w.manager, time: w.time, ...(w.created ? { created: true } : {}) })))
  const source = releaseWriter ? (hand.length ? "release+hand" : "release") : hand.length ? "hand" : "system"
  return {
    ...(obj?.metadata?.annotations?.["meta.helm.sh/release-name"] ? { release: String(obj.metadata.annotations["meta.helm.sh/release-name"]) } : {}),
    writers,
    source,
    hand,
    ...(releaseWriter?.tool ? { tool: releaseWriter.tool } : {}),
  }
}

// What the ORIGIN column says: the release, and whether something was changed by hand on top of it.
export function originLabel(o: Origin): string {
  const base = o.tool === "helm" ? `helm ${o.release ?? ""}`.trim() : (o.tool ?? "")
  if (o.source === "release") return base
  if (o.source === "release+hand") return `${base} + hand (${o.hand.length})`
  if (o.source === "hand") return "kubectl, no release"
  return ""
}

const hhmm = (time?: string) => (time ? new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "")
export const shortPath = (path: string) => path.replace(/^spec\.template\.spec\./, "").replace(/^spec\./, "").replace(/\[name=([^\]]+)\]/g, "[$1]").replace(/\\(.)/g, "$1")

// The problem a drifted object is: a release owns it, and someone changed fields of it on the side, so the next release will undo
// them or the change survives unseen. Rank 3: worth knowing.
export function driftProblem(o: Origin | undefined): string | undefined {
  if (!o || o.source !== "release+hand") return undefined
  const latest = [...o.hand].filter((h) => !h.created).sort((a, b) => String(b.time ?? "").localeCompare(String(a.time ?? "")))[0]
  if (!latest) return undefined
  const shown = [...new Set(o.hand.filter((h) => !h.created).map((h) => shortPath(h.path)))].slice(0, 2).join(", ")
  // only who wrote what is known here, not whether the value differs from the chart: `o` compares them
  return `hand-written ${hhmm(latest.time)} (${latest.manager}): ${shown}`
}

// Settings that are fine today and take the service down at the next update.
export function risksOf(kind: string, obj: any): string[] {
  const out: string[] = []
  if (["deployments"].includes(kind) && obj?.spec?.strategy?.type === "Recreate") out.push("strategy Recreate: the next update stops every pod first, so the service is down until the new ones are ready")
  return out
}

// How much a hand-written field matters when nothing can say what it was: "risky" reaches who may do what, what runs, or how many, so it is looked at;
// everything else (annotations, labels, a restart stamp) is "harmless". A source range is risky only when it opens the address space to everybody.
const RISKY_FIELD = /(^|\.)(securityContext|privileged|hostNetwork|hostPID|hostIPC|hostPath|serviceAccountName|image|command|args|env|envFrom|volumes|replicas|strategy|selector|rules|subjects|roleRef|externalTrafficPolicy|ports|type)(\.|\[|$)/
const RBAC = /^(Cluster)?Role(Binding)?$/
export function handSeverity(obj: any): "risky" | "harmless" {
  const o = originOf(obj)
  const changed = o.hand.filter((h) => !h.created)
  if (changed.length && RBAC.test(String(obj?.kind))) return "risky"
  for (const h of changed) {
    if (/loadBalancerSourceRanges/.test(h.path)) {
      const v = JSON.stringify(getPath(obj, h.path) ?? [])
      if (/0\.0\.0\.0\/0|::\/0/.test(v)) return "risky"
      continue
    }
    if (/^metadata\./.test(h.path)) continue
    if (RISKY_FIELD.test(h.path)) return "risky"
  }
  return "harmless"
}

// ---- a value at a path, for the chart next to the live one ------------------------------------------------------------------

export function getPath(obj: any, path: string): unknown {
  let cur: any = obj
  for (const t of tokensOf(path)) {
    if (cur === undefined || cur === null) return undefined
    if (t.startsWith("[")) {
      const inner = t.slice(1, -1)
      if (/^\d+$/.test(inner)) cur = cur[Number(inner)]
      else {
        const [k, v] = inner.split("=")
        cur = Array.isArray(cur) ? cur.find((x: any) => String(x?.[k!]) === v) : undefined
      }
    } else cur = cur[t]
  }
  return cur
}

const show = (v: unknown) => (v === undefined ? "(not set)" : typeof v === "string" ? v : JSON.stringify(v))

// `helm get manifest` is several YAML documents: the one for this object.
// A release manifest is parsed once per text: every object of a release asks for its own document, and splitting and parsing the whole
// manifest for each of them froze the screen for ~1 s after every read of the cluster (190 lookups in a 2 MB argocd manifest). The first
// document of a kind/name wins, as before. shortcut: kept by total manifest text (24 MB, about 5x that in memory), oldest dropped first: a count
// limit thrashed when a cluster had one more release than the limit. Raise it if a cluster has more live releases than fit.
const MANIFEST_TEXT_KEPT = 24 * 1024 * 1024
const manifestDocs = new Map<string, Map<string, any>>()
let manifestTextKept = 0
export function manifestObject(manifest: string, kind: string, name: string): any {
  let docs = manifestDocs.get(manifest)
  if (!docs) {
    docs = new Map()
    for (const doc of manifest.split(/^---\s*$/m)) {
      if (!doc.trim()) continue
      let parsed: any
      try {
        parsed = (globalThis as any).Bun?.YAML?.parse(doc)
      } catch {
        continue
      }
      if (parsed?.kind && parsed?.metadata?.name) {
        const key = `${parsed.kind}/${parsed.metadata.name}`
        if (!docs.has(key)) docs.set(key, parsed)
      }
    }
    while (manifestDocs.size && manifestTextKept + manifest.length > MANIFEST_TEXT_KEPT) {
      const oldest = manifestDocs.keys().next().value as string
      manifestTextKept -= oldest.length
      manifestDocs.delete(oldest)
    }
    manifestDocs.set(manifest, docs)
    manifestTextKept += manifest.length
  }
  return docs.get(`${kind}/${name}`)
}

export type Release = { name: string; revision?: string; status?: string; updated?: string }

// The page of one object: who manages it, what was changed by hand against the chart, what is risky, and how to put it back through the release.
export function originReport(kindName: string, kind: string, ns: string | undefined, live: any, chart: any, release: Release | undefined, cluster?: string): string[] {
  const o = originOf(live)
  const out: string[] = []
  out.push(`ORIGIN  ${kindName}${ns ? ` (${ns})` : ""}`, "")
  const who = o.writers.filter((w) => w.source !== "system")
  out.push(
    o.source === "release+hand"
      ? `  ✖ managed by ${originLabel({ ...o, source: "release" })}, and changed by hand since: the cluster no longer matches the release`
      : o.source === "release"
        ? `  ● managed by ${originLabel(o)}, nothing changed by hand`
        : o.source === "hand"
          ? "  ▲ no release owns this: it was applied by hand (kubectl)"
          : "  · only the cluster itself wrote this object",
  )
  if (release) out.push(`  release ${release.name}: revision ${release.revision ?? "?"}, ${release.status ?? "?"}${release.updated ? `, ${release.updated}` : ""}`)
  out.push("", "WHO WROTE WHAT, newest first")
  for (const w of who) {
    const label = w.source === "release" ? "release" : "hand   "
    out.push(`  ${hhmm(w.time).padEnd(5)}  ${label}  ${w.manager.padEnd(24)} ${w.paths.length} field${w.paths.length === 1 ? "" : "s"}: ${w.paths.slice(0, 3).map(shortPath).join(", ")}${w.paths.length > 3 ? ", …" : ""}`)
  }
  if (!who.length) out.push("  (nobody but the cluster)")
  if (o.hand.length) {
    out.push("", `CHANGED BY HAND (${o.hand.length}): the cluster says one thing, ${chart ? "the chart another" : "no chart was found to compare"}`)
    for (const h of o.hand.slice(0, 20)) {
      const now = getPath(live, h.path)
      const was = chart ? getPath(chart, h.path) : undefined
      const differs = chart ? JSON.stringify(now) !== JSON.stringify(was) : true
      out.push(`  ${shortPath(h.path)}`, `      now    ${show(now)}`, ...(chart ? [`      chart  ${show(was)}${differs ? "" : "  (same value, written by hand)"}`] : []), `      by     ${h.manager} at ${hhmm(h.time)}`)
    }
  }
  const changed = o.hand.filter((h) => !h.created)
  if (o.hand.length && !changed.length) out.push("", "NOT A CHANGE: it was written when the object was created, so there is no earlier value")
  if (changed.length) {
    const resource = kind.replace(/^.*\//, "")
    out.push(
      "",
      "WHAT IT WAS BEFORE",
      "  The cluster keeps only who wrote a field and when, not the value it had. Where the earlier value is:",
      "  · the last `kubectl apply`: the annotation kubectl.kubernetes.io/last-applied-configuration (shown on the line when it differs)",
      ...(release ? [`  · the release: helm get manifest ${release.name} -n ${ns ?? "<ns>"} --revision <N>  (helm history shows the revisions)`] : []),
      `  · the control-plane audit log, if it is on: A on the row asks it for you (CloudWatch Logs Insights, group /aws/eks/${cluster ?? "<cluster>"}/cluster):`,
      `      fields @timestamp, user.username, verb, requestObject`,
      `      | filter objectRef.resource = "${resource}" and objectRef.name = "${live.metadata?.name}" and verb in ["patch", "update"]`,
      "      | sort @timestamp desc",
    )
  }
  const risks = risksOf(kind, live)
  if (risks.length) out.push("", "RISKS", ...risks.map((r) => `  ! ${r}`))
  if (o.source === "release+hand" && release) {
    out.push(
      "",
      "PUT IT BACK THROUGH THE RELEASE (not another hand edit)",
      `  helm rollback ${release.name} ${release.revision ?? "<revision>"} -n ${ns ?? "<ns>"} --server-side=false --force-replace`,
      "  Helm 4 refuses to take fields a hand owns unless it replaces the object; every failed attempt still adds a revision, so do not repeat it.",
      "  Then check: helm get manifest | kubectl diff -f -  (empty means no drift).",
    )
  }
  return out
}

// The cluster writes dozens of roles and bindings of its own (system:*, eks:*): they are not changes, and keeping them would fill the memory and the
// list for nothing. An RBAC object stays only when a release or a hand wrote something in it; everything else is kept as it was.
export function withoutClusterRbac(items: any[]): any[] {
  return items.filter((o) => !/^(Cluster)?Role(Binding)?$/.test(String(o?.kind)) || originOf(o).source !== "system")
}
