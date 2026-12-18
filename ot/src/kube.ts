import { track } from "./procs"
import { createCallGuard, createMemo } from "./calls"
import { profTime } from "./prof"
import { execFile, spawn } from "node:child_process"
import { kubeNodesTable, kubePodsTable } from "./kube-hm"
import { buildLogin, pluginOf, type Login } from "./login"
import { containersOf, defaultContainer, mergeByTime, whyNoLogs, withProbes, type ContainerInfo, type Tagged } from "./containers"

// The cluster side: everything the pages read comes from kubectl, so hm needs nothing but a kubeconfig and kubectl on
// the PATH. Every function either returns data or throws kubectl's own first stderr line.

// kubectl's stderr is a log line, not a sentence: `E1201 20:07:49.38 421 memcache.go:265] "Unhandled Error" err="couldn't
// get current server API group list: Get \"https://127.0.0.1:54018/api?timeout=32s\": dial tcp 127.0.0.1:54018: connect:
// connection refused"`. Say what it means. Unknown failures keep kubectl's own first line, minus the log prefix.
export function explain(stderr: string, context?: string): string {
  const text = stderr.trim()
  const name = context ?? "the current cluster"
  const addr = /dial tcp ([\d.:a-f\[\]]+?):?\s+(?:connect|i\/o|lookup)/i.exec(text)?.[1] ?? /dial tcp (\S+?):?(?:\s|$)/i.exec(text)?.[1] ?? /Get \\?"https?:\/\/([^\/\\"]+)/.exec(text)?.[1]
  const where = addr ? ` [${addr}]` : ""
  if (/connection refused/i.test(text)) return `Cannot reach ${name} — connection refused${where}: the cluster is not running`
  if (/i\/o timeout|deadline exceeded|timed out|Client\.Timeout/i.test(text)) return `Cannot reach ${name} — timed out${where}: the API server did not answer`
  if (/no such host|server misbehaving/i.test(text)) return `Cannot reach ${name} — host not found${where}: it may have been deleted, or you are offline`
  if (/You must be logged in|Unauthorized|provide credentials|token has expired|sso/i.test(text)) return `Not authorized on ${name} — your login expired or is missing`
  if (/Forbidden/i.test(text)) return `Not allowed on ${name} — ${text.split("\n")[0]!.replace(/^Error from server \(Forbidden\): /, "")}`
  const line = text.split("\n").find((l) => l.trim() && !/^[EWI]\d{4}\s/.test(l)) ?? text.split("\n")[0] ?? ""
  const bare = line.replace(/^[EWI]\d{4}\s+[\d:.]+\s+\d+\s+\S+\]\s*/, "").replace(/^"Unhandled Error"\s+err="?/, "").replace(/"$/, "")
  return bare.trim() || "kubectl failed"
}

// helm, read-only calls only (get manifest, list): its own first stderr line when it fails, or nothing when helm is not installed.
export function helm(args: string[], context?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("helm", context ? [`--kube-context=${context}`, ...args] : args, { timeout: 20_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr).split("\n")[0] || error.message))
      else resolve(stdout)
    })
  })
}

// the aws CLI, for the audit log: its own first stderr line when it fails, or nothing when it is not installed.
export function aws(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("aws", args, { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr).split("\n").find((l) => l.trim()) || error.message))
      else resolve(stdout)
    })
  })
}

// `context` picks one kubeconfig cluster without touching the user's current context. The `--context=<name>` form
// keeps a name that starts with "-" from being read as another flag.
const run = (command: string, args: string[], input?: string, env?: NodeJS.ProcessEnv, context?: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = execFile(command, args, { timeout: 20_000, maxBuffer: 256 * 1024 * 1024, ...(env ? { env } : {}) }, (error, stdout, stderr) => {
      if (error) reject(new Error(explain(stderr || error.message, context)))
      else resolve(stdout)
    })
    if (input !== undefined) child.stdin?.end(input)
  })

// The login of a cluster, once for all the calls (see login.ts): the plugin runs one time, not once per kubectl. It is asked for again a minute before
// the token expires, and not at all for five minutes after a cluster turned out to have no plugin to cache. HM_NO_TOKEN_CACHE=1 turns it off.
type Entry = { at: number; login: Promise<Login | null> }
const logins = new Map<string, Entry>()

async function fetchLogin(context?: string): Promise<Login | null> {
  try {
    const view = await run("kubectl", ["config", "view", "--minify", "--flatten", "-o", "json", ...(context ? [`--context=${context}`] : [])])
    const plugin = pluginOf(view)
    if (!plugin) return null
    const credential = await run(plugin.command, plugin.args, undefined, { ...process.env, ...plugin.env })
    return buildLogin(view, credential)
  } catch {
    return null
  }
}

async function loginFor(context?: string): Promise<Login | null> {
  if (process.env.HM_NO_TOKEN_CACHE) return null
  const key = context ?? ""
  const have = logins.get(key)
  if (have) {
    const login = await have.login
    if (login ? login.until > Date.now() : Date.now() - have.at < 5 * 60_000) return login
  }
  const entry = { at: Date.now(), login: fetchLogin(context) }
  logins.set(key, entry) // set before anything is awaited: a burst of calls shares this one fetch
  return entry.login
}

// Reads are shared, limited and held off while a cluster does not answer (calls.ts); changes pass straight through.
export const callGuard = createCallGuard()

const slowToChange = createMemo(30_000)
export function kubectl(args: string[], context?: string): Promise<string> {
  if (args[0] === "config" && args[1] !== "view") slowToChange.clear() // use-context and friends change what the cached answers describe
  if ((args[0] === "config" && args[1] === "view") || args[0] === "version") return slowToChange.get(`${context ?? ""}\0${args.join(" ")}`, () => kubectlGuarded(args, context))
  return kubectlGuarded(args, context)
}
function kubectlGuarded(args: string[], context?: string): Promise<string> {
  return callGuard.call(context, args, () => profTime(`kubectl ${args.slice(0, 3).join(" ")}`, () => kubectlRaw(args, context)))
}

async function kubectlRaw(args: string[], context?: string): Promise<string> {
  // `config` is about the kubeconfig itself: it must see the real one (the plugin and its arguments), not the token copy
  const login = args[0] === "config" ? null : await loginFor(context)
  if (login) {
    try {
      return await run("kubectl", ["--kubeconfig=/dev/stdin", ...args], login.config, undefined, context)
    } catch (error) {
      // the cached token was refused: forget it and ask the way it always was
      if (!/unauthorized|logged in|credentials|token/i.test(String((error as Error)?.message))) throw error
      logins.delete(context ?? "")
    }
  }
  return run("kubectl", context ? [`--context=${context}`, ...args] : args, undefined, undefined, context)
}

const HEADER_WORD = /^[A-Z][A-Z0-9 ()/._:-]*$/

function parseKubectlTable(output: string, maxColumns = 10): { columns: string[]; rows: { key: string; cells: string[] }[] } {
  const lines = output.split("\n").filter((line) => line.length > 0)
  if (!lines.length) return { columns: [], rows: [] }

  const headerMatches = [...lines[0]!.matchAll(/\S+(?: \S+)*/g)]
  const header = headerMatches.map((m) => m[0]!)
  if (!header.length || !header.every((name) => HEADER_WORD.test(name))) {
    // "No resources found in X namespace." and similar: not a table, not
    // an error — kubectl's own way of saying "nothing here."
    return { columns: [], rows: [] }
  }

  const offsets = headerMatches.map((m) => m.index!)
  const columns = header.slice(0, maxColumns).map((name) => name.toLowerCase())

  const rows: { key: string; cells: string[] }[] = []
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue
    const cells = header.map((_, i) => {
      const start = offsets[i]!
      const end = offsets[i + 1]
      return (end !== undefined ? line.slice(start, end) : line.slice(start)).trim()
    })
    if (!cells.length || !cells[0]) continue
    rows.push({ key: cells[0]!, cells: cells.slice(0, maxColumns) })
  }
  return { columns, rows }
}

async function kubeTableFor(query: { kind: string; namespace?: string; allNamespaces?: boolean; node?: string; context?: string }) {
  // Pods and nodes carry helmsman's metrics columns; kubectl's own table has none of them.
  if (query.kind === "nodes") return kubeNodesTable(kubectl, query)
  if (query.kind === "pods") {
    const table = await kubePodsTable(kubectl, query)
    if (query.namespace) return { ...table, rows: table.rows.filter((row) => row.cells[0] === query.namespace) }
    return table
  }
  if (query.kind === "events") {
    const scope = query.namespace ? ["-n", query.namespace] : ["-A"]
    const out = await kubectl(["get", "events", ...scope, "--sort-by=.lastTimestamp"], query.context)
    return parseKubectlTable(out)
  }
  const scope = query.namespace ? ["-n", query.namespace] : query.allNamespaces ? ["-A"] : []
  const out = await kubectl(["get", query.kind, ...scope], query.context)
  return parseKubectlTable(out)
}

function kubeDescribeFor(kind: string, name: string, namespace?: string, context?: string): Promise<string> {
  const args = ["describe", kind, name]
  if (namespace) args.push("-n", namespace)
  return kubectl(args, context)
}

function kubeTopFor(kind: "node" | "pod", name: string, namespace?: string, context?: string): Promise<string> {
  const args = ["top", kind, name]
  if (namespace) args.push("-n", namespace)
  return kubectl(args, context)
}

// Everything except secrets can be opened whole. `kubectl get secret -o
// yaml` prints the values (base64 is not encryption), and the rule here —
// same as naki's k8s_objects_level — is that a secret's existence and key
// names are visible, never its contents.
function kubeYamlFor(kind: string, name: string, namespace?: string, context?: string): Promise<string> {
  if (kind === "secrets" || kind === "secret") {
    return Promise.reject(new Error("Secret values are not shown — base64 is not encryption. Use describe to see key names and sizes."))
  }
  const args = ["get", kind, name, "-o", "yaml"]
  if (namespace) args.push("-n", namespace)
  return kubectl(args, context)
}

async function kubeContextFor(
  context?: string,
): Promise<{ context: string; cluster: string; user: string; server: string; version: string }> {
  const [view, version] = await Promise.all([
    kubectl(["config", "view", "--minify", "-o", "json"], context).catch(() => ""),
    kubectl(["version", "-o", "json"], context).catch(() => ""),
  ])
  const parse = (text: string): any => {
    try {
      return JSON.parse(text)
    } catch {
      return {}
    }
  }
  const config = parse(view)
  const current = config["current-context"] ?? ""
  const entry = config.contexts?.find((item: any) => item.name === current)?.context ?? {}
  const cluster = config.clusters?.find((item: any) => item.name === entry.cluster)?.cluster ?? {}
  return {
    context: String(current),
    cluster: String(entry.cluster ?? ""),
    user: String(entry.user ?? ""),
    server: String(cluster.server ?? ""),
    version: String(parse(version).serverVersion?.gitVersion ?? ""),
  }
}

// The cluster picker: every context in the kubeconfig. Nothing here talks to a
// cluster, so listing is instant even when some clusters are down.
async function kubeContextsFor(): Promise<
  { name: string; cluster: string; user: string; namespace: string; current: boolean }[]
> {
  const config = JSON.parse(await kubectl(["config", "view", "-o", "json"]).catch(() => "{}"))
  const current = String(config["current-context"] ?? "")
  return (config.contexts ?? []).map((item: any) => ({
    name: String(item.name),
    cluster: String(item.context?.cluster ?? ""),
    user: String(item.context?.user ?? ""),
    namespace: String(item.context?.namespace ?? ""),
    current: item.name === current,
  }))
}

async function kubePod(namespace: string, pod: string, context?: string): Promise<any> {
  return JSON.parse(await kubectl(["get", "pod", pod, "-n", namespace, "-o", "json"], context))
}

// the containers of a pod from spec.containers, initContainers and ephemeralContainers, each with its state, and the one logs open first
async function kubeContainersFor(namespace: string, pod: string, context?: string): Promise<(ContainerInfo & { default: boolean })[]> {
  const obj = await kubePod(namespace, pod, context)
  const def = defaultContainer(obj)
  // a running container that is not ready explains itself only in the pod's events (the probe's answer): read them only then
  const stuck = containersOf(obj).some((c) => c.state === "running" && !c.ready)
  const events = stuck
    ? (JSON.parse(await kubectl(["get", "events", "-n", namespace, "--field-selector", `involvedObject.name=${pod},reason=Unhealthy`, "--sort-by=.lastTimestamp", "-o", "json"], context).catch(() => '{"items":[]}')).items as any[])
    : []
  return withProbes(containersOf(obj), events).map((c) => ({ ...c, default: c.name === def }))
}

// Nothing to read: say why (the container's state and last death, the pod's events). `error` is what kubectl said, if it failed.
async function kubeWhyNoLogs(namespace: string, pod: string, container: string | undefined, context?: string, error?: string): Promise<string> {
  const obj = await kubePod(namespace, pod, context).catch(() => undefined)
  const events = obj
    ? (JSON.parse(await kubectl(["get", "events", "-n", namespace, "--field-selector", `involvedObject.name=${pod}`, "--sort-by=.lastTimestamp", "-o", "json"], context).catch(() => '{"items":[]}')).items as any[])
    : []
  return whyNoLogs(obj, container, events, error).join("\n")
}

// One container's lines as kubectl prints them (with timestamps when they are to be merged).
function logArgs(q: { namespace: string; pod: string; container: string; previous?: boolean; tail?: number; timestamps?: boolean }) {
  const args = ["logs", q.pod, "-n", q.namespace, "-c", q.container, "--tail", String(q.tail ?? 400)]
  if (q.previous) args.push("--previous")
  if (q.timestamps) args.push("--timestamps")
  return args
}

// All containers: one request each, merged by time, every line tagged. A container that has nothing (or cannot be read) is said, not skipped.
async function kubeLogsAll(namespace: string, pod: string, containers: string[], previous: boolean, tail: number, context?: string): Promise<string> {
  const parts: Tagged[] = []
  const notes: string[] = []
  const empty: string[] = []
  await Promise.all(
    containers.map(async (container) => {
      try {
        const out = await kubectl(logArgs({ namespace, pod, container, previous, tail, timestamps: true }), context)
        for (const line of out.split("\n")) if (line) parts.push({ container, line })
        if (!out.trim()) empty.push(container)
      } catch (e) {
        notes.push(`[${container}] ${e instanceof Error ? e.message : String(e)}`)
      }
    }),
  )
  if (empty.length) notes.push(`(no log lines from: ${empty.sort().join(", ")})`)
  return [...mergeByTime(parts), ...notes.sort()].join("\n")
}

// ---- the call surface the pages use: { data } on success, { error } on failure -------------------------------

type Reply<T> = Promise<{ data?: T; error?: { message: string } }>
const reply = <T,>(run: () => Promise<T>): Reply<T> =>
  run().then(
    (data) => ({ data }),
    (error) => ({ error: { message: error instanceof Error ? error.message : String(error) } }),
  )

export const kube = {
  table: (q: { kind: string; namespace?: string; allNamespaces?: string; node?: string; context?: string }) =>
    reply(() => kubeTableFor({ ...q, allNamespaces: q.allNamespaces === "true" })),
  describe: (q: { kind: string; name: string; namespace?: string; context?: string }) => reply(async () => ({ text: await kubeDescribeFor(q.kind, q.name, q.namespace, q.context) })),
  yaml: (q: { kind: string; name: string; namespace?: string; context?: string }) => reply(async () => ({ text: await kubeYamlFor(q.kind, q.name, q.namespace, q.context) })),
  top: (q: { kind: "node" | "pod"; name: string; namespace?: string; context?: string }) => reply(async () => ({ text: await kubeTopFor(q.kind, q.name, q.namespace, q.context) })),
  context: (q: { context?: string } = {}) => reply(() => kubeContextFor(q.context)),
  contexts: () => reply(() => kubeContextsFor()),
  containers: (q: { namespace: string; pod: string; context?: string }) => reply(() => kubeContainersFor(q.namespace, q.pod, q.context)),
  diagnose: (q: { namespace: string; pod: string; context?: string }) => reply(async () => ({ text: await kubeDiagnose(q.namespace, q.pod, q.context) })),
  // logs are always asked of a container: kubectl would otherwise pick one silently (and say so on stderr)
  podLogs: (q: { namespace: string; pod: string; container: string; previous?: string; tail?: string; context?: string }) =>
    reply(async () => ({ text: await kubectl(logArgs({ namespace: q.namespace, pod: q.pod, container: q.container, previous: Boolean(q.previous), tail: Number(q.tail ?? 400) }), q.context) })),
  podLogsAll: (q: { namespace: string; pod: string; containers: string[]; previous?: string; tail?: string; context?: string }) =>
    reply(async () => ({ text: await kubeLogsAll(q.namespace, q.pod, q.containers, Boolean(q.previous), Number(q.tail ?? 400), q.context) })),
  whyNoLogs: (q: { namespace: string; pod: string; container?: string; error?: string; context?: string }) =>
    reply(async () => ({ text: await kubeWhyNoLogs(q.namespace, q.pod, q.container, q.context, q.error) })),
}

// ---- diagnose: why is this pod unhealthy ------------------------------------------------------------------------
// Reads the pod object, its events and (when it restarted) the previous container's last lines, then says what the
// evidence points to. It only reads; every claim in the verdict is backed by a line printed under EVIDENCE.

export async function kubeDiagnose(namespace: string, pod: string, context?: string): Promise<string> {
  const obj = JSON.parse(await kubectl(["get", "pod", pod, "-n", namespace, "-o", "json"], context))
  const events = JSON.parse(
    await kubectl(["get", "events", "-n", namespace, "--field-selector", `involvedObject.name=${pod}`, "--sort-by=.lastTimestamp", "-o", "json"], context).catch(() => '{"items":[]}'),
  ).items as any[]

  const evidence: string[] = []
  const verdicts: string[] = []
  const next: string[] = []
  const phase = String(obj.status?.phase ?? "Unknown")
  evidence.push(`phase: ${phase}${obj.status?.reason ? ` (${obj.status.reason})` : ""}`)
  if (obj.spec?.nodeName) evidence.push(`node: ${obj.spec.nodeName}`)

  const statuses = [...(obj.status?.initContainerStatuses ?? []), ...(obj.status?.containerStatuses ?? [])] as any[]
  let previousLogFor: string | undefined
  for (const cs of statuses) {
    const name = cs.name as string
    const waiting = cs.state?.waiting
    const terminated = cs.lastState?.terminated ?? cs.state?.terminated
    if (cs.restartCount) evidence.push(`${name}: restarted ${cs.restartCount} time(s)`)
    if (waiting) evidence.push(`${name}: waiting, ${waiting.reason}${waiting.message ? ` — ${String(waiting.message).split("\n")[0]}` : ""}`)
    if (terminated) evidence.push(`${name}: last exit ${terminated.exitCode} (${terminated.reason ?? "no reason"})${terminated.finishedAt ? ` at ${terminated.finishedAt}` : ""}`)

    if (waiting?.reason === "ImagePullBackOff" || waiting?.reason === "ErrImagePull") {
      verdicts.push(`${name} cannot pull its image`)
      next.push(`check the image name and tag, and that the node can reach the registry (pull secret in imagePullSecrets?)`)
    } else if (waiting?.reason === "CrashLoopBackOff") {
      previousLogFor = name
      verdicts.push(`${name} starts and then exits, and Kubernetes keeps restarting it`)
      next.push(`read the previous logs below, then look at the exit code`)
    } else if (waiting?.reason === "CreateContainerConfigError" || waiting?.reason === "CreateContainerError") {
      verdicts.push(`${name} cannot be created: ${waiting.message ?? waiting.reason}`)
      next.push(`a ConfigMap, Secret or key it references is probably missing`)
    }
    if (terminated?.reason === "OOMKilled" || terminated?.exitCode === 137) {
      const limit = obj.spec?.containers?.find((c: any) => c.name === name)?.resources?.limits?.memory
      verdicts.push(`${name} was killed for using more memory than its limit${limit ? ` (${limit})` : " (no limit set; the node ran out)"}`)
      next.push(`raise the memory limit or find what grows; compare with usage in the pods table`)
      previousLogFor ??= name
    } else if (terminated && terminated.exitCode !== 0) {
      previousLogFor ??= name
    }
    if (!waiting && cs.state?.running && cs.ready === false) {
      verdicts.push(`${name} is running but not Ready: its readiness probe is failing`)
      next.push(`check the probe path and port against what the app really serves`)
    }
  }

  if (phase === "Pending" && !statuses.length) {
    const sched = events.find((e) => e.reason === "FailedScheduling")
    verdicts.push(sched ? `the pod is not scheduled: ${String(sched.message).split("\n")[0]}` : "the pod is Pending and has no containers yet")
    next.push(`look at node capacity, taints and the pod's requests / nodeSelector`)
  }
  if (obj.status?.reason === "Evicted") verdicts.push(`the pod was evicted: ${obj.status.message ?? ""}`)

  const warnings = events.filter((e) => e.type === "Warning").slice(-6)
  for (const e of warnings) evidence.push(`event ${e.reason} (x${e.count ?? 1}): ${String(e.message).split("\n")[0]}`)

  let logs = ""
  if (previousLogFor) {
    logs = await kubectl(["logs", pod, "-n", namespace, "-c", previousLogFor, "--previous", "--tail", "15"], context).catch(() => "")
    if (!logs) logs = await kubectl(["logs", pod, "-n", namespace, "-c", previousLogFor, "--tail", "15"], context).catch(() => "")
  }

  const out: string[] = []
  if (phase === "Succeeded" && !verdicts.length) verdicts.push("the pod ran to completion and exited 0; nothing is wrong (a finished Job or init pod)")
  out.push("VERDICT")
  out.push(verdicts.length ? verdicts.map((v) => `  • ${v}`).join("\n") : phase === "Running" && !statuses.some((s) => s.ready === false) ? "  • nothing wrong found: the pod is Running and Ready" : "  • no clear cause in the pod object or its events; the evidence below is all there is")
  out.push("", "EVIDENCE", ...evidence.map((e) => `  ${e}`))
  if (logs.trim()) out.push("", `LAST LOG LINES (${previousLogFor})`, ...logs.trim().split("\n").map((l) => `  ${l}`))
  if (next.length) out.push("", "NEXT", ...[...new Set(next)].map((n) => `  → ${n}`))
  return out.join("\n")
}

// ---- live logs ---------------------------------------------------------------------------------------------------
// `kubectl logs -f` as a stream: the last `tail` lines first, then every new line as the container writes it. Chunks
// are cut into whole lines (a partial line waits for its newline). Returns a stop function; `onEnd` fires once when
// kubectl exits, with kubectl's own first stderr line when it failed.
export function streamLogs(
  q: { namespace: string; pod: string; container?: string; tail?: number; context?: string; timestamps?: boolean },
  onLines: (lines: string[]) => void,
  onEnd: (error?: string) => void,
): () => void {
  const args = ["logs", "-f", q.pod, "-n", q.namespace, "--tail", String(q.tail ?? 400)]
  if (q.container) args.push("-c", q.container)
  if (q.timestamps) args.push("--timestamps")
  const child = track(spawn("kubectl", q.context ? [`--context=${q.context}`, ...args] : args, { stdio: ["ignore", "pipe", "pipe"] }))
  let rest = ""
  let err = ""
  let stopped = false
  let ended = false
  child.stdout.setEncoding("utf8")
  child.stderr.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    const parts = (rest + chunk).split("\n")
    rest = parts.pop() ?? ""
    if (parts.length) onLines(parts)
  })
  child.stderr.on("data", (chunk: string) => {
    err += chunk
  })
  const finish = (error?: string) => {
    if (ended) return
    ended = true
    if (rest && !stopped) onLines([rest])
    rest = ""
    if (!stopped) onEnd(error)
  }
  child.on("error", (e) => finish(e.message))
  child.on("close", (code) => finish(code ? explain(err, q.context) : undefined))
  return () => {
    stopped = true
    child.kill()
  }
}
