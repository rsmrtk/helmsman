import { VERSION } from "./shims"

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
       helmsman version    print the version

inside: ? lists every key, : goes anywhere, / filters, Enter on a pod opens its actions, esc goes back.`)
  process.exit(0)
}

const { render } = await import("@opentui/solid")
const { App } = await import("./app")

await render(() => <App />, { exitOnCtrlC: false, targetFps: 60 })
