import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline/promises"
import { cacheRoot } from "../indexdisk"
import { c, defaultKubeconfigPath } from "./util"

// `helmsman init rm`: a clean slate. Removes every cluster, user and context from the kubeconfig (after copying it aside) and
// everything hm cached. Your hm settings (~/.config/hm) and the incident record are not touched. `helmsman init` brings clusters back.

export const RM_HELP = `usage: helmsman init rm [--yes] [--dry-run]

Removes every cluster, user and context from your kubeconfig and clears hm's cache, so the next "helmsman init" starts from nothing.
The kubeconfig is copied to <file>.hm-backup-<time> first. Settings in ~/.config/hm and the incident record are kept.

  --yes, -y    do not ask
  --dry-run    show what would be removed, change nothing`

export type RmOptions = { yes: boolean; dryRun: boolean }

export function parseRmArgs(argv: string[]): RmOptions {
  const o: RmOptions = { yes: false, dryRun: false }
  for (const arg of argv) {
    if (arg === "--yes" || arg === "-y") o.yes = true
    else if (arg === "--dry-run") o.dryRun = true
    else throw new Error(`unknown argument ${arg}`)
  }
  return o
}

/** The same kubeconfig with no clusters, users or contexts. Preferences and extensions survive; so does the file's shape. */
export function emptyKubeconfig(doc: any): any {
  return { ...doc, apiVersion: doc?.apiVersion ?? "v1", kind: doc?.kind ?? "Config", clusters: [], users: [], contexts: [], "current-context": "" }
}

export const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-")

export type RmReport = { kubeconfig: string; contexts: string[]; backup?: string; cacheCleared: boolean }

/** Does the work. `now` and the paths are parameters so a test can run it on a temp folder. */
export function clearClusters(opts: { dryRun: boolean; kubeconfig: string; cacheDir: string; now?: Date }): RmReport {
  const report: RmReport = { kubeconfig: opts.kubeconfig, contexts: [], cacheCleared: false }
  if (existsSync(opts.kubeconfig)) {
    const doc = Bun.YAML.parse(readFileSync(opts.kubeconfig, "utf8")) as any
    if (!doc || typeof doc !== "object") throw new Error(`${opts.kubeconfig} is not a kubeconfig, left alone`)
    report.contexts = (doc.contexts ?? []).map((x: any) => String(x.name))
    if (!opts.dryRun && (doc.contexts?.length || doc.clusters?.length || doc.users?.length)) {
      report.backup = `${opts.kubeconfig}.hm-backup-${stamp(opts.now)}`
      copyFileSync(opts.kubeconfig, report.backup)
      const tmp = `${opts.kubeconfig}.helmsman-${process.pid}`
      writeFileSync(tmp, Bun.YAML.stringify(emptyKubeconfig(doc), null, 2) + "\n", { mode: 0o600 })
      renameSync(tmp, opts.kubeconfig) // a crash never leaves a half-written kubeconfig
    }
  }
  if (existsSync(opts.cacheDir)) {
    report.cacheCleared = true
    if (!opts.dryRun) rmSync(opts.cacheDir, { recursive: true, force: true })
  }
  return report
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim())
  } finally {
    rl.close()
  }
}

export async function runRm(argv: string[]): Promise<number> {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(RM_HELP)
    return 0
  }
  let o: RmOptions
  try {
    o = parseRmArgs(argv)
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 2
  }
  const kubeconfig = defaultKubeconfigPath()
  const cacheDir = cacheRoot()
  const preview = clearClusters({ dryRun: true, kubeconfig, cacheDir })

  console.log(`\n ${c.blue("helmsman init rm")}  ${c.dim(o.dryRun ? "dry run: nothing is changed" : "a clean slate")}\n`)
  console.log(`   kubeconfig  ${kubeconfig}`)
  console.log(`   contexts    ${preview.contexts.length ? preview.contexts.join(", ") : c.dim("none")}`)
  console.log(`   hm cache    ${cacheDir}${preview.cacheCleared ? "" : c.dim("  (empty)")}\n`)
  if (o.dryRun) return 0
  if (!preview.contexts.length && !preview.cacheCleared) {
    console.log(`   ${c.dim("nothing to remove")}\n`)
    return 0
  }
  if (!o.yes && !(await confirm(`   Remove all ${preview.contexts.length} cluster(s) from the kubeconfig and clear the cache? [y/N] `))) {
    console.error(o.yes === false && !process.stdin.isTTY ? "   not a terminal: pass --yes to confirm\n" : "   cancelled, nothing changed\n")
    return 1
  }
  let done: RmReport
  try {
    done = clearClusters({ dryRun: false, kubeconfig, cacheDir })
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 1
  }
  if (done.backup) console.log(`   ${c.green("✓")} kubeconfig emptied, a copy is in ${path.basename(done.backup)}`)
  if (done.cacheCleared) console.log(`   ${c.green("✓")} hm cache cleared`)
  console.log(`\n   ${c.dim('Bring clusters back with "helmsman init", or restore the copy.')}\n`)
  return 0
}
