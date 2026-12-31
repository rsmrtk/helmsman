import { VERSION } from "./shims"
import { DOCTOR_HELP, runDoctor } from "./cli/doctor"
import { INIT_HELP, runInit } from "./cli/init"
import { INCIDENT_HELP, runIncident } from "./cli/incident"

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
       helmsman init rm    remove every cluster from the kubeconfig and clear hm's cache
       helmsman doctor     check what helmsman needs
       helmsman incident   the incident record: list, show, new, note, todo, resolve, export, stats
       helmsman version    print the version

inside: ? lists every key, : goes anywhere, / filters, Enter on a pod opens its actions, esc goes back.`)
  process.exit(0)
}

if (arg === "incident") {
  const rest = process.argv.slice(3)
  if (rest.includes("--help") || rest.includes("-h")) {
    console.log(INCIDENT_HELP)
    process.exit(0)
  }
  process.exit(await runIncident(rest))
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

// A crash, a kill or a closed window must not leave the terminal in mouse mode: the shell would then print every mouse move as text
// (^[[<35;97;15M). Written on every way out; harmless when the screen was already restored.
if (process.stdout.isTTY) {
  const { writeSync } = await import("node:fs")
  const reset = "\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25h\x1b[?1049l"
  // Mouse moves already queued on the terminal's input when hm leaves are read by the shell afterwards and printed as text, so after the reset
  // the input is thrown away: a short wait for the moves still in flight, then tcflush(TCIFLUSH). shortcut: 40 ms fixed wait, raise it over a slow ssh link.
  let flushInput: (() => void) | undefined
  try {
    const { dlopen } = await import("bun:ffi")
    const { tcflush } = dlopen(process.platform === "darwin" ? "libSystem.B.dylib" : "libc.so.6", { tcflush: { args: ["i32", "i32"], returns: "i32" } }).symbols
    flushInput = () => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40)
      tcflush(0, 1)
    }
  } catch {} // no FFI here: the reset alone, as before
  process.on("exit", () => {
    try {
      writeSync(1, reset)
      if (process.stdin.isTTY) flushInput?.()
    } catch {}
  })
  // The same on the way IN: a terminal a crashed program left in mouse mode would print every mouse move as text while hm is still loading, so mouse
  // reporting is turned off first (the screen turns it on again when it starts) and the tty stops echoing meanwhile.
  try {
    writeSync(1, "\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l")
    if (process.stdin.isTTY) process.stdin.setRawMode(true)
  } catch {}
  for (const sig of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.on(sig, () => process.exit(0))
}
;(await import("./prof")).startLoopMonitor()

;(await import("./nosideways")).disableSidewaysScroll()
const { render } = await import("@opentui/solid")
const { App } = await import("./app")

await render(() => <App />, { exitOnCtrlC: false, targetFps: 60 })
