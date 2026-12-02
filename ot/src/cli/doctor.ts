import { c, cliOf, explain, kubeView, onPath, runCLI, truncate, whoami, identityOf, type Provider } from "./util"

// `helmsman doctor`: everything helmsman depends on, and what to do about what is missing. It changes nothing, and
// exits with a non-zero code when a check fails.

export const DOCTOR_HELP = `usage: helmsman doctor [--no-cloud]

Looks at everything helmsman depends on and says what to fix: kubectl, the kubeconfig and the cluster behind the
current context, your terminal (colors, size), and the cloud CLIs that "helmsman init" uses. It changes nothing; a
failed check makes it exit with a non-zero code.

  --no-cloud   skip the cloud sign-in checks`

type Check = { status: "ok" | "warn" | "fail"; name: string; detail: string; hint?: string }

async function kubeChecks(): Promise<Check[]> {
  const out: Check[] = []
  if (!onPath("kubectl")) {
    return [{ status: "fail", name: "Kubernetes/kubectl", detail: "kubectl is not installed", hint: "helmsman reads everything through it: run: brew install kubectl" }]
  }
  const version = await runCLI("kubectl", ["version", "--client", "-o", "json"], 10_000).then((t) => JSON.parse(t).clientVersion?.gitVersion as string, () => "")
  out.push({ status: "ok", name: "Kubernetes/kubectl", detail: version || "installed" })

  let view
  try {
    view = await kubeView()
  } catch (error) {
    return [...out, { status: "fail", name: "Kubernetes/kubeconfig", detail: `cannot read it: ${truncate((error as Error).message, 100)}`, hint: "check KUBECONFIG and ~/.kube/config" }]
  }
  const contexts = view.contexts ?? []
  if (!contexts.length) {
    return [...out, { status: "fail", name: "Kubernetes/contexts", detail: "none in your kubeconfig", hint: "import your clusters: run: helmsman init" }]
  }
  out.push({ status: "ok", name: "Kubernetes/contexts", detail: `${contexts.length} in ${process.env.KUBECONFIG || "~/.kube/config"}` })
  const current = view["current-context"]
  if (!current) {
    return [...out, { status: "warn", name: "Kubernetes/current", detail: "no current context", hint: "helmsman starts on the cluster picker, so that is fine; kubectl needs one: run: kubectl config use-context <name>" }]
  }
  out.push({ status: "ok", name: "Kubernetes/current", detail: current })
  const reach = await runCLI("kubectl", ["--context", current, "get", "--raw", "/version", "--request-timeout=5s"], 8_000).then(
    (text) => ({ ok: true, text }),
    (error: Error) => ({ ok: false, text: error.message }),
  )
  if (reach.ok) out.push({ status: "ok", name: "Kubernetes/cluster", detail: `reachable, server ${JSON.parse(reach.text).gitVersion}` })
  else
    out.push({
      status: "warn",
      name: "Kubernetes/cluster",
      detail: `not reachable: ${truncate(reach.text, 90)}`,
      hint: "is the cluster up, your IP allowed and your cloud session valid? (aws login / gcloud auth login / az login)",
    })
  return out
}

function terminalChecks(): Check[] {
  const out: Check[] = []
  if (!process.stdout.isTTY) {
    out.push({ status: "warn", name: "Terminal/tty", detail: "output is not a terminal", hint: "helmsman needs an interactive terminal to open its screens" })
    return out
  }
  const size = `${process.stdout.columns}×${process.stdout.rows}`
  out.push({ status: "ok", name: "Terminal/tty", detail: `${process.env.TERM || "unknown TERM"}${termProgram()}, ${size}` })
  if (process.stdout.columns < 100 || process.stdout.rows < 24)
    out.push({ status: "warn", name: "Terminal/size", detail: `${size} is small`, hint: "some tables drop columns below about 100 columns; make the window larger" })
  const truecolor = /truecolor|24bit/i.test(process.env.COLORTERM ?? "")
  out.push(
    truecolor
      ? { status: "ok", name: "Terminal/colors", detail: "true colour" }
      : { status: "warn", name: "Terminal/colors", detail: `not announced (COLORTERM="${process.env.COLORTERM ?? ""}")`, hint: "themes look best in a true-colour terminal; most modern ones support it: run: export COLORTERM=truecolor" },
  )
  if (process.env.NO_COLOR) out.push({ status: "warn", name: "Terminal/NO_COLOR", detail: "set, so colours are reduced" })
  return out
}

function termProgram() {
  const p = process.env.TERM_PROGRAM
  if (p) return ` (${p})`
  if (process.env.KITTY_WINDOW_ID) return " (kitty)"
  if (process.env.WEZTERM_PANE) return " (WezTerm)"
  return ""
}

const INSTALL: Record<Provider, string> = { aws: "Amazon EKS", gcp: "Google GKE", azure: "Azure AKS" }

async function cloudChecks(): Promise<Check[]> {
  const providers: Provider[] = ["aws", "gcp", "azure"]
  return Promise.all(
    providers.map(async (p): Promise<Check> => {
      const cli = cliOf(p)
      const name = `Cloud/${cli}`
      if (!onPath(cli)) return { status: "warn", name, detail: `${cli} not installed`, hint: `only needed to import ${INSTALL[p]} clusters` }
      try {
        const { identity } = identityOf(p, await whoami(p))
        return { status: "ok", name, detail: `signed in as ${identity}` }
      } catch (error) {
        const { reason, hint } = explain(p, String((error as Error).message))
        return { status: "warn", name, detail: reason, hint }
      }
    }),
  )
}

export async function runDoctor(argv: string[]): Promise<number> {
  const noCloud = argv.includes("--no-cloud")
  const bad = argv.find((a) => a !== "--no-cloud")
  if (bad) {
    console.error(`error: unexpected argument ${bad}`)
    return 2
  }
  const print = (line = "") => process.stdout.write(line + "\n")
  print()
  print(` ${c.blue("helmsman doctor")}  ${c.dim("what helmsman needs, and what is missing")}`)
  print()
  const checks = [...(await kubeChecks()), ...terminalChecks(), ...(noCloud ? [] : await cloudChecks())]
  let fails = 0
  let warns = 0
  let group = ""
  for (const check of checks) {
    const [g, ...rest] = check.name.split("/")
    if (g !== group) {
      if (group) print()
      group = g!
      print(` ${c.blue(group)}`)
    }
    const label = rest.join("/").padEnd(13)
    if (check.status === "ok") print(`   ${c.green("✓")} ${label} ${check.detail}`)
    else if (check.status === "warn") {
      warns++
      print(`   ${c.amber("–")} ${label} ${c.dim(check.detail)}`)
    } else {
      fails++
      print(`   ${c.red("✖")} ${label} ${check.detail}`)
    }
    if (check.hint && check.status !== "ok") print(`     ${c.dim(check.hint)}`)
  }
  print()
  if (fails) print(` ${c.red("✖")} ${c.bold(`${fails} ${fails === 1 ? "check" : "checks"} failed`)}${warns ? c.dim(`, ${warns} to look at`) : ""}`)
  else if (warns) print(` ${c.amber("!")} ${c.bold("working, with " + warns + (warns === 1 ? " thing" : " things") + " to look at")}`)
  else print(` ${c.green("✓")} ${c.bold("everything helmsman needs is in place")}`)
  print()
  return fails ? 1 : 0
}
