// What an Argo CD application wants, from its own source: the git repo (or helm repo) and the values the Application names, rendered the way Argo does.
// Argo applies with server-side apply and leaves no copy of what it wanted, so this is the only place the "was" of a field a hand changed can come from.
// Read-only: git clone of the source (sparse, shallow), helm template, no write to the cluster. Slow, so it runs in the background and is cached.

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, posix } from "node:path"
import { manifestObjects } from "./charts"
import { cacheRoot } from "./indexdisk"
import { originOf } from "./provenance"

export type ArgoSource = {
  repoURL: string
  targetRevision?: string
  path?: string
  chart?: string
  helm?: { releaseName?: string; valuesObject?: any; values?: string; valueFiles?: string[]; parameters?: { name: string; value: string }[] }
  directory?: { recurse?: boolean }
}

// `istio-ingress:/Service:istio-ingress/istio-ingress` -> `istio-ingress`
export const trackingApp = (o: any): string | undefined => {
  const t = o?.metadata?.annotations?.["argocd.argoproj.io/tracking-id"]
  return typeof t === "string" && t.includes(":") ? t.split(":")[0] : undefined
}

// an ssh url of GitHub is read over https: the key in the cluster is Argo's, the person's git has their own https credentials
export const cloneURL = (url: string) => url.replace(/^git@github\.com:/, "https://github.com/").replace(/^ssh:\/\/git@github\.com\//, "https://github.com/")

const run = (cmd: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 180_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (error, stdout, stderr) =>
      error ? reject(new Error(String(stderr || error.message).trim().slice(0, 240))) : resolve(stdout),
    ),
  )

// a sparse, shallow checkout of some paths at one revision (a tag, a branch or a commit), kept under hm's cache: a tag or a commit does not change, so it is fetched once
async function checkout(url: string, revision: string | undefined, paths: string[]): Promise<string> {
  const clone = cloneURL(url)
  const dir = join(cacheRoot(), "argo", createHash("sha1").update(`${clone}@${revision ?? ""}:${paths.join(",")}`).digest("hex").slice(0, 16))
  if (existsSync(join(dir, paths[0]!))) return dir
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  if (revision && /^[0-9a-f]{40}$/.test(revision)) {
    await run("git", ["-C", dir, "init", "--quiet"])
    await run("git", ["-C", dir, "remote", "add", "origin", clone])
    await run("git", ["-C", dir, "sparse-checkout", "set", ...paths])
    await run("git", ["-C", dir, "fetch", "--quiet", "--depth", "1", "--filter=blob:none", "origin", revision])
    await run("git", ["-C", dir, "checkout", "--quiet", "FETCH_HEAD"])
  } else {
    const branch = revision && revision !== "HEAD" ? ["--branch", revision] : []
    await run("git", ["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse", ...branch, clone, dir])
    await run("git", ["-C", dir, "sparse-checkout", "set", ...paths])
  }
  return dir
}

// the `helm template` arguments for the values an Application carries (written to files only this user reads, removed after the render)
export function valueFiles(helm: ArgoSource["helm"], scratch: string, chartRoot?: string): string[] {
  const args: string[] = []
  for (const f of helm?.valueFiles ?? []) if (chartRoot) args.push("-f", join(chartRoot, f))
  if (helm?.values) {
    const f = join(scratch, "values.yaml")
    writeFileSync(f, helm.values, { mode: 0o600 })
    args.push("-f", f)
  }
  if (helm?.valuesObject) {
    const f = join(scratch, "values-object.json")
    writeFileSync(f, JSON.stringify(helm.valuesObject), { mode: 0o600 })
    args.push("-f", f)
  }
  for (const p of helm?.parameters ?? []) args.push("--set", `${p.name}=${p.value}`)
  return args
}

const yamlFiles = (dir: string, recurse: boolean): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return recurse ? yamlFiles(p, true) : []
    return /\.ya?ml$/.test(f) ? [p] : []
  })

// every object the source renders to
export async function renderSource(app: string, destNamespace: string, src: ArgoSource, revision?: string): Promise<any[]> {
  const scratch = mkdtempSync(join(tmpdir(), "hm-argo-"))
  try {
    const release = src.helm?.releaseName || app
    if (src.chart) {
      const out = await run("helm", ["template", release, src.chart, "--repo", src.repoURL, ...(src.targetRevision ? ["--version", src.targetRevision] : []), "-n", destNamespace, ...valueFiles(src.helm, scratch)])
      return manifestObjects(out)
    }
    const path = src.path ?? "."
    // the files a helm source names (`../../workloads/api.yaml`) live beside the chart in the same repo: they are checked out too
    const extra = (src.helm?.valueFiles ?? []).map((f) => posix.dirname(posix.normalize(posix.join(path, f)))).filter((d) => !d.startsWith(".."))
    const dir = await checkout(src.repoURL, revision ?? src.targetRevision, [...new Set([path, ...extra])])
    const root = join(dir, path)
    if (existsSync(join(root, "Chart.yaml"))) {
      const out = await run("helm", ["template", release, root, "-n", destNamespace, ...valueFiles(src.helm, scratch, root)])
      return manifestObjects(out)
    }
    return yamlFiles(root, !!src.directory?.recurse).flatMap((f) => manifestObjects(readFileSync(f, "utf8")))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const keyOf = (kind: string, ns: string | undefined, name: string) => `${kind}/${ns ?? ""}/${name}`

type Entry = { state: "pending" | "ready" | "failed"; chart: Map<string, any>; previous: Map<string, any>; revision: { current?: string; previous?: string }; error?: string }
const cache = new Map<string, Entry>()
let queue: Promise<unknown> = Promise.resolve() // one render at a time: each may clone a repo

const short = (rev?: string) => (rev && /^[0-9a-f]{40}$/.test(rev) ? rev.slice(0, 7) : rev)

// the release in force and the one before it, as the application's own history says (each entry has the revision it deployed and the source it used)
export function releasesOf(app: any): { current?: { revision?: string; source: ArgoSource }; previous?: { revision?: string; source: ArgoSource } } {
  const spec: ArgoSource | undefined = app?.spec?.source ?? app?.spec?.sources?.[0]
  const history: any[] = [...(app?.status?.history ?? [])].sort((x, y) => Number(x.id) - Number(y.id))
  const pick = (h: any) => (h && (h.source ?? spec) ? { revision: h.revision as string | undefined, source: (h.source ?? spec) as ArgoSource } : undefined)
  const last = pick(history[history.length - 1])
  return { current: last ?? (spec ? { revision: undefined, source: spec } : undefined), previous: pick(history[history.length - 2]) }
}

// `getApp` reads the Application from the cluster. Only the applications of objects a hand changed, or a release wrote lately, are rendered.
// A render still running answers later: the next read of the session has it.
export function argoCharts(items: any[], getApp: (name: string) => Promise<any | undefined>, context: string, warn?: (message: string) => void, now = Date.now()) {
  const apps = new Set<string>()
  for (const o of items) {
    const app = trackingApp(o)
    if (!app) continue
    const w = originOf(o).writers
    if (w.some((x) => x.source === "hand" && !x.created) || w.some((x) => x.source === "release" && now - Date.parse(x.time ?? "") < 24 * 3600_000)) apps.add(app)
  }
  for (const app of apps) {
    const id = `${context}/${app}`
    if (cache.has(id)) continue
    const entry: Entry = { state: "pending", chart: new Map(), previous: new Map(), revision: {} }
    cache.set(id, entry)
    queue = queue.then(async () => {
      try {
        const a = await getApp(app)
        const { current, previous } = releasesOf(a)
        if (!current?.source?.repoURL) throw new Error("the application has no source")
        const ns = a?.spec?.destination?.namespace ?? "default"
        const fill = async (into: Map<string, any>, r: { revision?: string; source: ArgoSource }) => {
          for (const o of await renderSource(app, ns, r.source, r.revision)) into.set(keyOf(o.kind, o.metadata?.namespace ?? ns, o.metadata.name), o)
        }
        await fill(entry.chart, current)
        entry.revision.current = short(current.revision)
        if (previous) {
          try {
            await fill(entry.previous, previous)
            entry.revision.previous = short(previous.revision)
          } catch (error) {
            warn?.(`Argo app ${app}: could not render the previous release: ${String((error as Error)?.message ?? error).slice(0, 100)}`)
          }
        }
        entry.state = "ready"
      } catch (error) {
        entry.state = "failed"
        entry.error = String((error as Error)?.message ?? error)
        warn?.(`Argo app ${app}: could not render its source: ${entry.error.slice(0, 120)}`)
      }
    })
  }
  const find = (o: any, pick: (e: Entry) => Map<string, any>) => {
    const app = trackingApp(o)
    return app ? pick(cache.get(`${context}/${app}`) ?? { chart: new Map(), previous: new Map() } as any).get(keyOf(o.kind, o.metadata?.namespace, o.metadata?.name)) : undefined
  }
  return {
    chartOf: (o: any) => find(o, (e) => e.chart),
    previousOf: (o: any) => {
      const app = trackingApp(o)
      const e = app ? cache.get(`${context}/${app}`) : undefined
      return { previous: find(o, (x) => x.previous), revision: e?.revision }
    },
  }
}
