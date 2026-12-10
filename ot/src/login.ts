// One login for many calls. On a cluster that authenticates with an exec plugin (EKS: `aws eks get-token`), every `kubectl` process runs that plugin
// again, about half a second each time, and hm starts a dozen of them for one read of the cluster. Here the plugin runs once, the token it returns is
// put into a kubeconfig that is handed to each kubectl through its standard input, and it is asked for again only when it is about to expire. The token
// lives in memory only: not in a file, not on a command line. Anything unexpected (no exec plugin, a plugin that needs cluster info, an answer that is
// not a token) means no cache, and kubectl is run the way it always was.

export type Login = { config: string; until: number }

const MARGIN_MS = 60_000 // a token is dropped a minute before it expires, so a call never starts with one that dies on the way

// `kubectl config view --minify --flatten -o json` and the plugin's ExecCredential answer, to a kubeconfig with the token in place of the plugin
export function buildLogin(view: string, credential: string, now = Date.now()): Login | null {
  let cfg: any
  let cred: any
  try {
    cfg = JSON.parse(view)
    cred = JSON.parse(credential)
  } catch {
    return null
  }
  const user = cfg?.users?.[0]
  const token = cred?.status?.token
  if (!user?.user?.exec || !token || typeof token !== "string") return null
  const expires = cred.status.expirationTimestamp ? Date.parse(cred.status.expirationTimestamp) : now + 10 * 60_000
  const until = expires - MARGIN_MS
  if (!(until > now)) return null
  return { config: JSON.stringify({ ...cfg, users: [{ name: user.name, user: { token } }] }), until }
}

// the plugin to run, or nothing when the cache must not be used
export function pluginOf(view: string): { command: string; args: string[]; env: Record<string, string> } | null {
  try {
    const exec = JSON.parse(view)?.users?.[0]?.user?.exec
    if (!exec?.command || exec.provideClusterInfo || exec.interactiveMode === "Always") return null
    return { command: exec.command, args: exec.args ?? [], env: Object.fromEntries((exec.env ?? []).map((e: { name: string; value: string }) => [e.name, e.value])) }
  } catch {
    return null
  }
}
