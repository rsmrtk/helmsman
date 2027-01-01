import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { animatedStage } from "./anim"
import { MARK } from "../fleet"
import { runRm } from "./rm"
import {
  PROVIDER_TITLE, c, cliOf, contextExists, currentContext, defaultKubeconfigPath, explain, identityOf, onPath, restoreContext, runCLI, truncate, whoami,
  type Provider,
} from "./util"

// `helmsman init`: make your clusters visible to helmsman, kubectl and other tools from any terminal by writing them into the
// kubeconfig. The current context is left as it was, and helmsman stores no credentials: it runs aws / gcloud / az.

export const INIT_TARGETS = ["all", "local", "aws", "gcp", "azure"]
const EVERY = ["local", "aws", "gcp", "azure"]

export const INIT_HELP = `usage: helmsman init [all | local | aws | gcp | azure]... [--region <r>] [--dry-run]
       helmsman init rm [--yes] [--dry-run]     remove every cluster from the kubeconfig and clear hm's cache (a clean slate)

Makes your clusters visible to helmsman, kubectl and other tools from any terminal, with no "export KUBECONFIG": it writes
them into your kubeconfig. Your current context is left as it was, and helmsman stores no credentials.

Targets (any number, in any order):
  all      everything below (this is also what plain "helmsman init" does)
  local    clusters on this machine or in the project you are in: kubeconfig files in the current git repository
           (build/kubeconfig-eks, kubeconfig.yaml, .kube/config ...), and kind, k3d and minikube clusters
  aws      Amazon EKS clusters, through the aws CLI you are signed in to
  gcp      Google GKE clusters, through gcloud
  azure    Azure AKS clusters, through az

Flags:
  --region <r>    AWS region to scan (repeatable; AWS only; default: your AWS CLI region)
  --dry-run       list what would be imported, change nothing

Examples:
  helmsman init                          same as: helmsman init all
  helmsman init local                    only this machine and this project
  helmsman init aws --region eu-north-1  only EKS, in that region
  helmsman init all --dry-run            show what would be imported
  helmsman init demo                     play the logo animations, contact nothing
  --no-animation  plain text (also HELMSMAN_NO_ANIM=1)`

export type InitOptions = { targets: string[]; regions: string[]; dryRun: boolean; noAnim: boolean }

// The ordered, de-duplicated targets to run. "all" and no arguments mean every target, always local, aws, gcp, azure.
export function parseInitTargets(args: string[]): string[] {
  if (!args.length) return EVERY
  const want = new Set<string>()
  for (const raw of args) {
    const a = raw.toLowerCase()
    if (a === "all") return EVERY
    if (!EVERY.includes(a)) throw new Error(`unknown target "${raw}": use ${INIT_TARGETS.join(", ")}`)
    want.add(a)
  }
  return EVERY.filter((name) => want.has(name))
}

export function parseInitArgs(argv: string[]): InitOptions {
  const regions: string[] = []
  const targets: string[] = []
  let dryRun = false
  let noAnim = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === "--dry-run") dryRun = true
    else if (arg === "--no-animation") noAnim = true
    else if (arg === "--region") {
      const value = argv[++i]
      if (!value) throw new Error("--region needs a value")
      regions.push(...value.split(","))
    } else if (arg.startsWith("--region=")) regions.push(...arg.slice(9).split(","))
    else if (arg.startsWith("-")) throw new Error(`unknown flag ${arg}`)
    else targets.push(arg)
  }
  return { targets: parseInitTargets(targets), regions: regions.filter(Boolean), dryRun, noAnim }
}

// ---- output ---------------------------------------------------------------------------------------------------------

const LABEL = 13
const label = (text: string) => (text.length < LABEL ? text + " ".repeat(LABEL - text.length) : text)

class Out {
  imported = 0
  problems = 0
  present = 0
  // while a logo animates, lines wait here and are written under it
  sink: string[] | undefined
  statusFn: (message: string) => void = () => {}
  /** inside helmsman: lines are collected with tone markers (the screen colours them) instead of written to the terminal */
  lines: string[] | undefined
  constructor(tui = false) {
    if (tui) this.lines = []
  }
  print = (line = "") => (this.lines ? void this.lines.push(line) : this.sink ? void this.sink.push(line) : void process.stdout.write(line + "\n"))
  status = (message: string) => this.statusFn(message)
  private line = (mark: string, plain: string, tui: string) => this.print(this.lines ? mark + tui : plain)
  ok = (name: string, detail: string) => this.line(MARK.ok, `   ${c.green("✓")} ${label(name)} ${detail}`, `${label(name)} ${detail}`)
  skip = (name: string, detail: string) => this.line(MARK.muted, `   ${c.amber("–")} ${label(name)} ${c.dim(detail)}`, `${label(name)} ${detail}`)
  fail = (name: string, detail: string) => this.line(MARK.error, `   ${c.red("✖")} ${label(name)} ${detail}`, `${label(name)} ${detail}`)
  added = (text: string) => this.line(MARK.ok, `   ${c.green("+")} ${text}`, `+ ${text}`)
  would = (name: string, cmd: string) => this.line(MARK.head, `   ${c.blue("→")} ${label(name)} ${c.dim("would run: " + cmd)}`, `→ ${label(name)} would run: ${cmd}`)
  wouldAdd = (name: string, text: string) => this.line(MARK.head, `   ${c.blue("→")} ${label(name)} ${c.dim(text)}`, `→ ${label(name)} ${text}`)
  hint = (text: string) => text && this.line(MARK.muted, `     ${c.dim(text)}`, `    ${text}`)
  blank = () => this.print()
}

// ---- the clouds -----------------------------------------------------------------------------------------------------

type ClusterRow = string[] // [name, state, location, version / group, ...] as in the Go helmsman

async function listClusters(p: Provider, region: string): Promise<ClusterRow[]> {
  if (p === "aws") {
    const doc = JSON.parse(await runCLI("aws", ["eks", "list-clusters", "--output", "json", "--region", region]))
    return ((doc.clusters ?? []) as string[]).map((name) => [name]).sort((a, b) => a[0]!.localeCompare(b[0]!))
  }
  if (p === "gcp") {
    const doc = JSON.parse(await runCLI("gcloud", ["container", "clusters", "list", "--format=json"])) as any[]
    return doc.map((x) => [x.name, x.status, x.location, x.currentMasterVersion ?? ""]).sort((a, b) => a[0]!.localeCompare(b[0]!))
  }
  const doc = JSON.parse(await runCLI("az", ["aks", "list", "-o", "json"])) as any[]
  return doc.map((x) => [x.name, x.provisioningState, x.kubernetesVersion ?? "", x.resourceGroup, x.location]).sort((a, b) => a[0]!.localeCompare(b[0]!))
}

async function importArgs(p: Provider, name: string, row: ClusterRow, region: string): Promise<[string, string[]]> {
  if (p === "aws") {
    if (!region) throw new Error("no default AWS region: run `aws configure set region <region>`")
    // the context is named after the cluster: the default is the full ARN, unreadable in a context list
    return ["aws", ["eks", "update-kubeconfig", "--name", name, "--region", region, "--alias", name]]
  }
  if (p === "gcp") {
    if (row.length < 3) throw new Error("cluster location unknown")
    const project = (await runCLI("gcloud", ["config", "get-value", "project"]).catch(() => "")).trim()
    return ["gcloud", ["container", "clusters", "get-credentials", name, "--location", row[2]!, ...(project ? ["--project", project] : [])]]
  }
  if (row.length < 4) throw new Error("resource group unknown")
  return ["az", ["aks", "get-credentials", "--name", name, "--resource-group", row[3]!, "--overwrite-existing"]]
}

async function awsRegions(flags: string[]): Promise<string[]> {
  if (flags.length) return flags
  const configured = (await runCLI("aws", ["configure", "get", "region"]).catch(() => "")).trim()
  if (configured) return [configured]
  for (const env of ["AWS_REGION", "AWS_DEFAULT_REGION"]) if (process.env[env]?.trim()) return [process.env[env]!.trim()]
  return []
}

async function initProvider(out: Out, p: Provider, o: InitOptions) {
  let who: string
  out.status("checking your sign-in…")
  try {
    who = await whoami(p)
  } catch (error) {
    const { reason, hint } = explain(p, String((error as Error).message))
    out.skip("account", reason)
    out.hint(hint)
    return
  }
  const { identity, scope } = identityOf(p, who)
  out.ok("account", identity + (scope ? `  ·  ${scope}` : ""))
  const project = p === "gcp" ? (/project (\S+)/.exec(scope)?.[1] ?? "") : ""

  let regions = [""]
  if (p === "aws") {
    regions = await awsRegions(o.regions)
    if (!regions.length) {
      out.fail("region", "no AWS region configured")
      out.hint("set a default region, or pass --region: run: aws configure set region <region>")
      out.problems++
      return
    }
  }
  const service = p === "aws" ? "EKS" : p === "gcp" ? "GKE" : "AKS"
  for (const region of regions) {
    const where = region || service
    let rows: ClusterRow[]
    out.status(`listing ${service} clusters${region ? ` in ${region}` : ""}…`)
    try {
      rows = await listClusters(p, region)
    } catch (error) {
      const { reason, hint } = explain(p, String((error as Error).message), project)
      out.fail(where, reason)
      out.hint(hint)
      out.problems++
      continue
    }
    if (!rows.length) out.skip(where, "no clusters")
    for (const row of rows) {
      const name = row[0]!
      try {
        const [cli, args] = await importArgs(p, name, row, region)
        if (o.dryRun) {
          out.would(name, `${cli} ${args.join(" ")}`)
          continue
        }
        out.status(`importing ${name}…`)
        await runCLI(cli, args)
        out.added(name)
        out.imported++
      } catch (error) {
        const { reason, hint } = explain(p, String((error as Error).message), project)
        out.fail(name, reason)
        out.hint(hint)
        out.problems++
      }
    }
  }
}

// ---- this machine and this project --------------------------------------------------------------------------------

const SKIP_DIRS = new Set([".git", "node_modules", "vendor", ".terraform", "dist", ".venv", "venv", "__pycache__", "target", ".cache", ".idea"])
const MAX_DEPTH = 3
const MAX_VISITED = 20000
const MAX_KUBECONFIG = 1 << 20

function projectRoot(): { root: string; inRepo: boolean } {
  const wd = process.cwd()
  const git = spawnSync("git", ["-C", wd, "rev-parse", "--show-toplevel"], { encoding: "utf8" })
  const top = git.status === 0 ? git.stdout.trim() : ""
  return top ? { root: top, inRepo: true } : { root: wd, inRepo: false }
}

export function isKubeconfigName(name: string, dir: string): boolean {
  const n = name.toLowerCase()
  return n === "kubeconfig" || n.startsWith("kubeconfig-") || n.startsWith("kubeconfig.") || n.endsWith(".kubeconfig") || n.endsWith("-kubeconfig") || (n === "config" && dir === ".kube")
}

function loadKubeconfigFile(file: string): any | undefined {
  try {
    const doc = Bun.YAML.parse(readFileSync(file, "utf8")) as any
    return doc && typeof doc === "object" ? doc : undefined
  } catch {
    return undefined
  }
}

function findProjectKubeconfigs(root: string, inRepo: boolean): string[] {
  const levels = inRepo ? MAX_DEPTH : 0
  const self = path.resolve(defaultKubeconfigPath())
  const found: string[] = []
  let visited = 0
  const walk = (dir: string, depth: number) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (++visited > MAX_VISITED) return
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && depth < levels) walk(full, depth + 1)
        continue
      }
      if (!entry.isFile() || !isKubeconfigName(entry.name, path.basename(dir)) || path.resolve(full) === self) continue
      try {
        const size = statSync(full).size
        if (size === 0 || size > MAX_KUBECONFIG) continue
      } catch {
        continue
      }
      const doc = loadKubeconfigFile(full)
      if (Array.isArray(doc?.contexts) && doc.contexts.length) found.push(full)
    }
  }
  walk(root, 0)
  return found.sort()
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// Relative file references in a kubeconfig mean "next to that file"; once merged they must still point at the same files.
function resolvePaths(doc: any, dir: string) {
  const fix = (obj: any, keys: string[]) => {
    for (const key of keys) if (typeof obj?.[key] === "string" && obj[key] && !path.isAbsolute(obj[key])) obj[key] = path.resolve(dir, obj[key])
  }
  for (const entry of doc.clusters ?? []) fix(entry.cluster, ["certificate-authority"])
  for (const entry of doc.users ?? []) fix(entry.user, ["client-certificate", "client-key", "tokenFile"])
}

export type MergeResult = { added: string[]; present: string[] }

// Copies the contexts of `src` into the kubeconfig at `dstPath`. A context name already taken by another cluster is
// added as `<label>-<name>`; one that points at the same server is left alone and reported as present.
export function mergeKubeconfig(src: string, dstPath: string, labelText: string, dry: boolean): MergeResult {
  const res: MergeResult = { added: [], present: [] }
  const input = loadKubeconfigFile(src)
  if (!input) throw new Error("not a readable kubeconfig")
  if (!Array.isArray(input.contexts) || !input.contexts.length) throw new Error("it has no contexts")
  resolvePaths(input, path.dirname(path.resolve(src)))

  const dst: any = existsSync(dstPath) ? (loadKubeconfigFile(dstPath) ?? (() => { throw new Error(`cannot read ${dstPath}`) })()) : {}
  for (const key of ["clusters", "users", "contexts"]) dst[key] ??= []
  dst.apiVersion ??= "v1"
  dst.kind ??= "Config"
  dst.preferences ??= {}
  const byName = (list: any[], name: string) => list.find((x) => x.name === name)

  const inContexts = [...input.contexts].sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)))
  for (const ctx of inContexts) {
    const name: string = ctx.name
    const cluster = byName(input.clusters ?? [], ctx.context?.cluster)
    const user = byName(input.users ?? [], ctx.context?.user)
    if (!cluster) continue
    let target = name
    const existing = byName(dst.contexts, name)
    if (existing) {
      const existingCluster = byName(dst.clusters, existing.context?.cluster)
      if (existingCluster && existingCluster.cluster?.server === cluster.cluster?.server) {
        res.present.push(name)
        continue
      }
      target = `${labelText}-${name}`
      const again = byName(dst.contexts, target)
      if (again) {
        const againCluster = byName(dst.clusters, again.context?.cluster)
        if (againCluster && againCluster.cluster?.server === cluster.cluster?.server) res.present.push(target)
        continue
      }
    }
    let cname: string = ctx.context.cluster
    let uname: string | undefined = ctx.context.user
    const oldCluster = byName(dst.clusters, cname)
    if (oldCluster && !sameJson(oldCluster.cluster, cluster.cluster)) cname = target
    dst.clusters = dst.clusters.filter((x: any) => x.name !== cname)
    dst.clusters.push({ name: cname, cluster: cluster.cluster })
    if (user) {
      const oldUser = byName(dst.users, uname!)
      if (oldUser && !sameJson(oldUser.user, user.user)) uname = target
      dst.users = dst.users.filter((x: any) => x.name !== uname)
      dst.users.push({ name: uname, user: user.user })
    } else uname = undefined
    dst.contexts.push({ name: target, context: { cluster: cname, ...(uname ? { user: uname } : {}), ...(ctx.context.namespace ? { namespace: ctx.context.namespace } : {}) } })
    res.added.push(target)
  }
  if (dry || !res.added.length) return res
  mkdirSync(path.dirname(dstPath), { recursive: true, mode: 0o750 })
  // write beside, then rename: a crash never leaves a half-written kubeconfig
  const tmp = `${dstPath}.helmsman-${process.pid}`
  writeFileSync(tmp, Bun.YAML.stringify(dst, null, 2) + "\n", { mode: 0o600 })
  renameSync(tmp, dstPath)
  return res
}

type LocalTool = {
  cli: string
  list: () => Promise<string[]>
  context: (name: string) => string
  importCmd: (name: string) => string[]
  merge?: (text: string, name: string, dstPath: string, dry: boolean) => MergeResult // for a tool whose importCmd only prints the kubeconfig
}

// k3d calls everything k3d-<name>; the kubeconfig gets the cluster's own name. Only when that name belongs to another
// cluster does the merge fall back to k3d-<name>.
export function mergeK3d(text: string, name: string, dstPath: string, dry: boolean): MergeResult {
  const doc = Bun.YAML.parse(text) as any
  const cluster = doc?.clusters?.[0]?.cluster
  const user = doc?.users?.[0]?.user
  if (!cluster || !user) throw new Error("k3d returned no kubeconfig")
  const dir = mkdtempSync(path.join(tmpdir(), "helmsman-k3d-"))
  try {
    const file = path.join(dir, "kubeconfig")
    const renamed = { clusters: [{ name, cluster }], users: [{ name, user }], contexts: [{ name, context: { cluster: name, user: name } }] }
    writeFileSync(file, Bun.YAML.stringify(renamed, null, 2), { mode: 0o600 })
    return mergeKubeconfig(file, dstPath, "k3d", dry)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean)

const LOCAL_TOOLS: LocalTool[] = [
  { cli: "kind", list: async () => lines(await runCLI("kind", ["get", "clusters"])), context: (n) => `kind-${n}`, importCmd: (n) => ["export", "kubeconfig", "--name", n] },
  {
    cli: "k3d",
    list: async () => (JSON.parse(await runCLI("k3d", ["cluster", "list", "-o", "json"])) as any[]).map((x) => x.name).filter(Boolean),
    context: (n) => `k3d-${n}`,
    importCmd: (n) => ["kubeconfig", "get", n],
    merge: mergeK3d,
  },
  {
    cli: "minikube",
    list: async () => ((JSON.parse(await runCLI("minikube", ["profile", "list", "-o", "json"])).valid ?? []) as any[]).map((x) => x.Name),
    context: (n) => n,
    importCmd: (n) => ["update-context", "-p", n],
  },
]

async function initLocal(out: Out, o: InitOptions) {
  const dst = defaultKubeconfigPath()
  let found = false
  const { root, inRepo } = projectRoot()
  out.status(`looking for kubeconfig files in ${path.basename(root)}…`)
  for (const file of findProjectKubeconfigs(root, inRepo)) {
    found = true
    const rel = path.relative(root, file) || file
    try {
      const res = mergeKubeconfig(file, dst, path.basename(root), o.dryRun)
      if (!res.added.length && res.present.length) {
        out.ok(rel, `already in your kubeconfig (${res.present.join(", ")})`)
        out.present += res.present.length
      } else if (o.dryRun) out.wouldAdd(rel, `add context ${res.added.join(", ")}`)
      else {
        out.added(`${rel} → ${res.added.join(", ")}`)
        out.imported += res.added.length
      }
    } catch (error) {
      out.fail(rel, truncate((error as Error).message, 90))
      out.problems++
    }
  }
  for (const tool of LOCAL_TOOLS) {
    if (!onPath(tool.cli)) continue
    let names: string[]
    out.status(`listing ${tool.cli} clusters…`)
    try {
      names = await tool.list()
    } catch (error) {
      out.skip(tool.cli, truncate((error as Error).message, 90))
      continue
    }
    for (const name of names) {
      found = true
      const cname = tool.context(name)
      if (await contextExists(cname)) {
        out.ok(`${tool.cli} ${name}`, `already in your kubeconfig (${cname})`)
        out.present++
        continue
      }
      const args = tool.importCmd(name)
      if (tool.merge) {
        try {
          const res = tool.merge(await runCLI(tool.cli, args), name, dst, o.dryRun)
          if (!res.added.length) {
            out.ok(`${tool.cli} ${name}`, `already in your kubeconfig (${res.present.join(", ")})`)
            out.present++
          } else if (o.dryRun) out.wouldAdd(`${tool.cli} ${name}`, `add context ${res.added.join(", ")}`)
          else {
            out.added(`${tool.cli} ${name} → ${res.added.join(", ")}`)
            out.imported++
          }
        } catch (error) {
          out.fail(`${tool.cli} ${name}`, truncate((error as Error).message, 90))
          out.problems++
        }
        continue
      }
      if (o.dryRun) {
        out.would(`${tool.cli} ${name}`, `${tool.cli} ${args.join(" ")}`)
        continue
      }
      try {
        await runCLI(tool.cli, args)
        out.added(`${tool.cli} ${name} → ${cname}`)
        out.imported++
      } catch (error) {
        out.fail(`${tool.cli} ${name}`, truncate((error as Error).message, 90))
        out.problems++
      }
    }
  }
  if (!found) {
    out.skip("local", "no kubeconfig files in this project and no kind, k3d or minikube clusters")
    out.hint("start one (for example: run: kind create cluster) or cd into a project that has a kubeconfig")
  }
}

// ---- the command ------------------------------------------------------------------------------------------------------

// `helmsman init demo`: every logo moves for a moment, nothing is contacted
async function runDemo(argv: string[]): Promise<number> {
  const noAnim = argv.includes("--no-animation")
  for (const target of EVERY) {
    await animatedStage(target, noAnim, (line) => console.log(line), async (stage) => {
      stage.status("this is only a demo: nothing is contacted")
      await new Promise((resolve) => setTimeout(resolve, noAnim ? 0 : 1500))
    })
    console.log()
  }
  return 0
}

// The work of `init`, once for the terminal and once for the screen inside helmsman: the same code, only the way the
// lines come out differs.
async function initCore(o: InitOptions, out: Out, stage: (target: string, work: () => Promise<void>) => Promise<void>) {
  const prev = await currentContext()
  for (const target of o.targets) {
    out.print(out.lines ? MARK.head + (target === "local" ? "Kubernetes (this machine)" : PROVIDER_TITLE[target]!) : "")
    await stage(target, async () => {
      if (target === "local") await initLocal(out, o)
      else await initProvider(out, target as Provider, o)
    })
    out.blank()
  }
  if (!o.dryRun) {
    try {
      await restoreContext(prev)
    } catch (error) {
      out.fail("context", `could not restore your current context ${prev}: ${(error as Error).message}`)
    }
  }
  const word = o.dryRun ? "would import" : "imported"
  const n = out.imported
  const summary = `${word} ${n} ${n === 1 ? "cluster" : "clusters"}${out.present ? `, ${out.present} already there` : ""}${out.problems ? `, ${out.problems} ${out.problems === 1 ? "problem" : "problems"}` : ""}`
  out.print(out.lines ? (out.problems ? MARK.warn : MARK.ok) + summary : ` ${out.problems ? c.amber("!") : c.green("✓")} ${c.bold(summary)}`)
  if (prev && !o.dryRun) out.print(out.lines ? MARK.muted + `your current context is still ${prev}` : `   ${c.dim(`your current context is still ${prev}`)}`)
  out.blank()
}

// `:init` inside helmsman: the report as text lines (with tone markers). `onStatus` says what is being asked right now.
export async function initScreen(targets: string[], dryRun: boolean, regions: string[] = [], onStatus?: (message: string) => void): Promise<string[]> {
  const out = new Out(true)
  if (onStatus) out.statusFn = onStatus
  const o: InitOptions = { targets: parseInitTargets(targets), regions, dryRun, noAnim: true }
  out.print(MARK.head + (dryRun ? "helmsman init: dry run, nothing is changed" : "helmsman init: your clusters, in one kubeconfig"))
  out.blank()
  await initCore(o, out, (_target, work) => work())
  return out.lines!
}

export async function runInit(argv: string[]): Promise<number> {
  if (argv[0] === "demo") return runDemo(argv.slice(1))
  if (argv[0] === "rm") return runRm(argv.slice(1))
  let o: InitOptions
  try {
    o = parseInitArgs(argv)
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 2
  }
  const out = new Out()
  out.blank()
  out.print(` ${c.blue("helmsman init")}  ${c.dim(o.dryRun ? "dry run: nothing is changed" : "your clusters, in one kubeconfig")}`)
  out.blank()
  await initCore(o, out, async (target, work) => {
    await animatedStage(target, o.noAnim, (line) => out.print(line), async (stage) => {
      if (stage.animated) {
        out.sink = stage.held
        out.statusFn = stage.status
      }
      await work()
    })
    // written only now: the logo has stopped, so the lines cannot be drawn over
    const held = out.sink
    out.sink = undefined
    out.statusFn = () => {}
    held?.forEach((line) => out.print(line))
  })
  return 0
}
