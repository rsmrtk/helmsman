import { execFile } from "node:child_process"
import { kubeNodesTable, kubePodsTable } from "./kube-hm"

// The cluster side: everything the pages read comes from kubectl, so hm needs nothing but a kubeconfig and kubectl on
// the PATH. Every function either returns data or throws kubectl's own first stderr line.

// `context` picks one kubeconfig cluster without touching the user's current context. The `--context=<name>` form
// keeps a name that starts with "-" from being read as another flag.
export function kubectl(args: string[], context?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("kubectl", context ? [`--context=${context}`, ...args] : args, { timeout: 20_000, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error((stderr || error.message).trim().split("\n")[0] || "kubectl failed"))
        return
      }
      resolve(stdout)
    })
  })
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

async function kubeContainersFor(namespace: string, pod: string, context?: string): Promise<{ name: string; image: string }[]> {
  const out = await kubectl(
    ["get", "pod", pod, "-n", namespace, "-o", "jsonpath={range .spec.containers[*]}{.name} {.image}\n{end}"],
    context,
  )
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, image] = line.split(/\s+/)
      return { name: name ?? "?", image: image ?? "?" }
    })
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
  podLogs: (q: { namespace: string; pod: string; container?: string; previous?: string; tail?: string; context?: string }) =>
    reply(async () => {
      const args = ["logs", q.pod, "-n", q.namespace, "--tail", String(q.tail ?? 200)]
      if (q.container) args.push("-c", q.container)
      if (q.previous) args.push("--previous")
      return { text: await kubectl(args, q.context) }
    }),
}
