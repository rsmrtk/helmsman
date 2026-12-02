import { VERSION } from "./shims"
import { DOCTOR_HELP, runDoctor } from "./cli/doctor"
import { INIT_HELP, runInit } from "./cli/init"

// `helmsman version` / `--version` / `help` answer and leave: scripts, brew's own test and a curious human all expect
// that without a terminal being taken over.
const arg = process.argv[2]
if (arg === "version" || arg === "--version" || arg === "-v") {
  console.log(`helmsman v${VERSION.replace(/^v/, "")}`)
  process.exit(0)
}
if (arg === "help" || arg === "--help" || arg === "-h") {
  console.log(`helmsman v${VERSION.replace(/^v/, "")} - a terminal UI for Kubernetes (hm)

usage: helmsman            open the browser on your current kubeconfig
       helmsman --context <name> -n <namespace> -c <resource>   open that place directly
       helmsman init       import your clusters (local, EKS, GKE, AKS) into the kubeconfig
       helmsman doctor     check what helmsman needs
       helmsman version    print the version

inside: ? lists every key, : goes anywhere, / filters, Enter on a pod opens its actions, esc goes back.`)
  process.exit(0)
}

// the two commands that never open the screen
if (arg === "init" || arg === "doctor") {
  const rest = process.argv.slice(3)
  if (rest.includes("--help") || rest.includes("-h")) {
    console.log(arg === "init" ? INIT_HELP : DOCTOR_HELP)
    process.exit(0)
  }
  process.exit(await (arg === "init" ? runInit(rest) : runDoctor(rest)))
}

// flags that open a place directly; anything else is an error instead of being silently ignored
try {
  const { parseLaunch } = await import("./launch")
  parseLaunch(process.argv.slice(2))
} catch (error) {
  console.error(`error: ${(error as Error).message}`)
  process.exit(2)
}

const { render } = await import("@opentui/solid")
const { App } = await import("./app")

await render(() => <App />, { exitOnCtrlC: false, targetFps: 60 })
