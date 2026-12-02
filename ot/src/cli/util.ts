import { execFile, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

// What `helmsman init` and `helmsman doctor` share: running the provider CLIs, reading the kubeconfig through kubectl,
// and plain coloured output. helmsman stores no credentials: everything goes through aws / gcloud / az / kubectl.

export const truncate = (text: string, width: number) => (text.length <= width ? text : text.slice(0, Math.max(0, width - 1)) + "…")

const color = (process.stdout.isTTY && !process.env.NO_COLOR) || !!process.env.FORCE_COLOR
const paint = (code: string) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
export const c = { bold: paint("1"), dim: paint("2"), red: paint("31"), green: paint("32"), amber: paint("33"), blue: paint("34;1") }

export function onPath(cli: string): boolean {
  return spawnSync(process.platform === "win32" ? "where" : "which", [cli], { stdio: "ignore" }).status === 0
}

// The line of a CLI's stderr that says what went wrong: the first one mentioning an error, else the last non-empty one.
export function cliError(stderr: string, fallback: string): string {
  let last = ""
  for (const raw of stderr.split("\n")) {
    const line = raw.trim()
    if (!line) continue
    last = line
    if (line.toLowerCase().includes("error")) return truncate(line, 200)
  }
  return truncate(last || fallback, 200)
}

export function runCLI(cli: string, args: string[], timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!onPath(cli)) return reject(new Error(`${cli} is not installed`))
    execFile(cli, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(cliError(String(stderr), error.message)))
      resolve(String(stdout))
    })
  })
}

// ---- the kubeconfig, as kubectl sees it ---------------------------------------------------------------------------

export type KubeConfig = {
  "current-context"?: string
  contexts?: { name: string; context: { cluster: string; user?: string; namespace?: string } }[]
  clusters?: { name: string; cluster: { server?: string } & Record<string, unknown> }[]
  users?: { name: string; user: Record<string, unknown> }[]
}

// The merged kubeconfig (KUBECONFIG or ~/.kube/config). Empty when kubectl has nothing to show.
export async function kubeView(): Promise<KubeConfig> {
  return JSON.parse(await runCLI("kubectl", ["config", "view", "-o", "json"], 15_000))
}

// Where kubectl writes: the first KUBECONFIG entry, else ~/.kube/config.
export function defaultKubeconfigPath(): string {
  const env = process.env.KUBECONFIG
  if (env) {
    const first = env.split(path.delimiter).find(Boolean)
    if (first) return first
  }
  return path.join(homedir(), ".kube", "config")
}

export const currentContext = () => kubeView().then((v) => v["current-context"] ?? "", () => "")
export const contextExists = (name: string) => kubeView().then((v) => (v.contexts ?? []).some((x) => x.name === name), () => false)

// importing a cluster must not silently redirect the next `kubectl` command at it
export async function restoreContext(prev: string): Promise<void> {
  if (!prev) return
  const now = await kubeView()
  if (now["current-context"] === prev) return
  if (!(now.contexts ?? []).some((x) => x.name === prev)) throw new Error("it no longer exists in the kubeconfig")
  await runCLI("kubectl", ["config", "use-context", prev], 15_000)
}

export const fileExists = existsSync

// ---- the three clouds ---------------------------------------------------------------------------------------------

export type Provider = "aws" | "gcp" | "azure"
export const PROVIDER_TITLE: Record<string, string> = { local: "Kubernetes", aws: "AWS", gcp: "Google Cloud", azure: "Azure" }
export const cliOf = (p: Provider) => (p === "aws" ? "aws" : p === "gcp" ? "gcloud" : "az")
const firstNonEmpty = (...s: (string | undefined)[]) => s.find((x) => x && x.trim()) ?? ""

// "<identity>  <scope>" for the signed-in account of one provider; throws what the CLI said when not signed in.
export async function whoami(p: Provider): Promise<string> {
  if (p === "aws") {
    const doc = JSON.parse(await runCLI("aws", ["sts", "get-caller-identity", "--output", "json"]))
    const region = await runCLI("aws", ["configure", "get", "region"]).catch(() => "")
    return `${doc.Arn}  region ${firstNonEmpty(region.trim())}`
  }
  if (p === "gcp") {
    const account = (await runCLI("gcloud", ["config", "get-value", "account"])).trim()
    if (!account) throw new Error("not signed in")
    const project = await runCLI("gcloud", ["config", "get-value", "project"]).catch(() => "")
    return `${account}  project ${firstNonEmpty(project.trim())}`
  }
  const doc = JSON.parse(await runCLI("az", ["account", "show", "-o", "json"]))
  return `${doc.user?.name ?? ""}  subscription ${doc.name ?? ""}`
}

const ARN_ROLE = /arn:aws:sts::(\d+):assumed-role\/([^/]+)\//
const ARN_USER = /arn:aws:(?:iam|sts)::(\d+):(?:user|root)(?:\/(\S+))?/

export function identityOf(p: Provider, who: string): { identity: string; scope: string } {
  const at = who.indexOf("  ")
  let main = at < 0 ? who : who.slice(0, at)
  let rest = at < 0 ? "" : who.slice(at + 2)
  if (p === "aws") {
    const role = ARN_ROLE.exec(main)
    const user = ARN_USER.exec(main)
    if (role) main = `${role[2]} @ ${role[1]}`
    else if (user) main = `${user[2] || "root"} @ ${user[1]}`
    const region = /region (\S+)/.exec(rest)
    if (region) rest = `region ${region[1]}`
  }
  return { identity: main, scope: rest.trim() }
}

// A CLI failure, said in a way a person can act on: what is wrong, and the command that fixes it.
export function explain(p: Provider, raw: string, project = ""): { reason: string; hint: string } {
  const low = raw.toLowerCase()
  if (low.includes("is not installed"))
    return {
      reason: `${cliOf(p)} CLI is not installed`,
      hint: { aws: "install it: brew install awscli", gcp: "install it: brew install --cask gcloud-cli", azure: "install it: brew install azure-cli" }[p],
    }
  if (p === "aws" && (low.includes("accessdenied") || low.includes("unauthorizedoperation")))
    return {
      reason: "access denied: cannot list EKS clusters",
      hint: "this region may be blocked for your account, or the role lacks eks:ListClusters. Try another region: run: helmsman init aws --region <region>",
    }
  if (p === "aws" && (low.includes("expired") || low.includes("unable to locate credentials") || low.includes("aws login")))
    return { reason: "AWS session expired or missing", hint: "sign in again, then run init again: run: aws login" }
  if (p === "aws" && low.includes("could not connect")) return { reason: "cannot reach AWS", hint: "check your network or VPN and try again" }
  if (p === "gcp" && (low.includes("has not been used") || low.includes("is disabled") || low.includes("service_disabled"))) {
    const proj = project || "<project>"
    return {
      reason: `Kubernetes Engine API is disabled in project ${proj}`,
      hint: `enable it (takes about a minute), then run init again: run: gcloud services enable container.googleapis.com --project ${proj}`,
    }
  }
  if (p === "gcp" && (low.includes("reauth") || low.includes("gcloud auth login") || low.includes("not signed in")))
    return { reason: "not signed in to Google Cloud", hint: "sign in, then run init again: run: gcloud auth login" }
  if (p === "azure" && (low.includes("az login") || low.includes("not signed in")))
    return { reason: "not signed in to Azure", hint: "sign in, then run init again: run: az login" }
  if (low.includes("403") || low.includes("permission")) return { reason: "permission denied", hint: "ask for a role that can list Kubernetes clusters" }
  return { reason: truncate(raw.trim(), 110), hint: "" }
}
