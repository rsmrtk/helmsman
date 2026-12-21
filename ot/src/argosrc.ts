// What an Argo CD application wants, from its own source: the git repo (or helm repo) and the values the Application names, rendered the way Argo does.
// Argo applies with server-side apply and leaves no copy of what it wanted, so this is the only place the "was" of a field a hand changed can come from.
// Read-only: git clone of the source (sparse, shallow), helm template, no write to the cluster. Slow, so it runs in the background and is cached.

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { manifestObjects } from "./charts"
import { cacheRoot } from "./indexdisk"
import { originOf } from "./provenance"

export type ArgoSource = {
  repoURL: string
  targetRevision?: string
  path?: string
  chart?: string
  helm?: { releaseName?: string; valuesObject?: any; values?: string; parameters?: { name: string; value: string }[] }
  directory?: { recurse?: boolean }
}

// `istio-ingress:/Service:istio-ingress/istio-ingress` -> `istio-ingress`
export const trackingApp = (o: any): string | undefined => {
  const t = o?.metadata?.annotations?.["argocd.argoproj.io/tracking-id"]
  return typeof t === "string" && t.includes(":") ? t.split(":")[0] : undefined
}

const run = (cmd: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 180_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (error, stdout, stderr) =>
      error ? reject(new Error(String(stderr || error.message).trim().slice(0, 240))) : resolve(stdout),
    ),
  )

// a sparse, shallow checkout of one path at one revision, kept under hm's cache: a tag does not change, so it is fetched once
async function checkout(url: string, revision: string | undefined, path: string): Promise<string> {
  const dir = join(cacheRoot(), "argo", createHash("sha1").update(`${url}@${revision ?? ""}:${path}`).digest("hex").slice(0, 16))
  if (existsSync(join(dir, path))) return dir
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const branch = revision && revision !== "HEAD" ? ["--branch", revision] : []
  await run("git", ["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse", ...branch, url, dir])
  await run("git", ["-C", dir, "sparse-checkout", "set", path])
  return dir
}

// the `helm template` arguments for the values an Application carries (written to files only this user reads, removed after the render)
export function valueFiles(helm: ArgoSource["helm"], scratch: string): string[] {
  const args: string[] = []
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
export async function renderSource(app: string, destNamespace: string, src: ArgoSource): Promise<any[]> {
  const scratch = mkdtempSync(join(tmpdir(), "hm-argo-"))
  try {
    const release = src.helm?.releaseName || app
    if (src.chart) {
      const out = await run("helm", ["template", release, src.chart, "--repo", src.repoURL, ...(src.targetRevision ? ["--version", src.targetRevision] : []), "-n", destNamespace, ...valueFiles(src.helm, scratch)])
      return manifestObjects(out)
    }
    const path = src.path ?? "."
    const dir = await checkout(src.repoURL, src.targetRevision, path)
    const root = join(dir, path)
    if (existsSync(join(root, "Chart.yaml"))) {
      const out = await run("helm", ["template", release, root, "-n", destNamespace, ...valueFiles(src.helm, scratch)])
      return manifestObjects(out)
    }
    return yamlFiles(root, !!src.directory?.recurse).flatMap((f) => manifestObjects(readFileSync(f, "utf8")))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const keyOf = (kind: string, ns: string | undefined, name: string) => `${kind}/${ns ?? ""}/${name}`

type Entry = { state: "pending" | "ready" | "failed"; objects: Map<string, any>; error?: string }
const cache = new Map<string, Entry>()

// `getApp` reads the Application from the cluster. Only the applications of objects a hand changed are rendered (the rest need no "was").
// Returns the chart of an object as it is known now; a render still running answers later, the next read of the session has it.
export function argoChartOf(items: any[], getApp: (name: string) => Promise<any | undefined>, context: string, warn?: (message: string) => void): (o: any) => any {
  const apps = new Set<string>()
  for (const o of items) {
    const app = trackingApp(o)
    if (app && originOf(o).hand.some((h) => !h.created)) apps.add(app)
  }
  for (const app of apps) {
    const id = `${context}/${app}`
    if (cache.has(id)) continue
    const entry: Entry = { state: "pending", objects: new Map() }
    cache.set(id, entry)
    void (async () => {
      try {
        const a = await getApp(app)
        const src: ArgoSource | undefined = a?.spec?.source ?? a?.spec?.sources?.[0]
        if (!src?.repoURL) throw new Error("the application has no source")
        const ns = a?.spec?.destination?.namespace ?? "default"
        for (const o of await renderSource(app, ns, src)) entry.objects.set(keyOf(o.kind, o.metadata?.namespace ?? ns, o.metadata.name), o)
        entry.state = "ready"
      } catch (error) {
        entry.state = "failed"
        entry.error = String((error as Error)?.message ?? error)
        warn?.(`Argo app ${app}: could not render its source: ${entry.error.slice(0, 120)}`)
      }
    })()
  }
  return (o) => {
    const app = trackingApp(o)
    return app ? cache.get(`${context}/${app}`)?.objects.get(keyOf(o.kind, o.metadata?.namespace, o.metadata?.name)) : undefined
  }
}
