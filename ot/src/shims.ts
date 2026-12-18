import { writeSync } from "node:fs"
import { useRenderer } from "@opentui/solid"
import { randomFact } from "./facts"
import { spawn } from "node:child_process"
import type { CliRenderer } from "@opentui/core"
import { kube } from "./kube"
import { cloud } from "./cloud-data"
import { theme } from "./theme"
import { killAll } from "./procs"

// The few services the pages ask their host for. hm is the host now, so these are small and local.

// The release build bakes the tag in (`bun build --define HM_VERSION=...`); a dev run reads package.json.
declare const HM_VERSION: string | undefined
export const VERSION: string = typeof HM_VERSION === "string" ? HM_VERSION : "2.0.0-dev"

export function useSDK() {
  return { client: { experimental: { kube, cloud } } }
}

export function useTheme() {
  return { theme }
}

// Leaving hm: put the terminal back, end every child that is still running, and exit. renderer.destroy() alone left the process alive
// whenever a `kubectl logs -f` or port-forward pipe, a timer or a worker still held the event loop, so esc on the first page and :q
// closed the screen but not the program. The terminal reset also runs on process exit (main.tsx).
export function quitApp(renderer: CliRenderer): void {
  try {
    renderer.destroy()
  } catch {}
  killAll()
  // After the screen is restored, so the fact stays in the scrollback. Only for a human at a terminal: never into a pipe.
  if (process.stdout.isTTY) {
    try {
      writeSync(1, `\n  ${randomFact()}\n\n`)
    } catch {}
  }
  process.exit(0)
}

// The page is the whole screen; closing it ends the program.
export function useDialog() {
  const renderer = useRenderer()
  return { setSize: (_size: string) => undefined, clear: () => quitApp(renderer) }
}

export function useToast() {
  return { error: (error: unknown) => console.error(error instanceof Error ? error.message : String(error)) }
}

export function useClipboard() {
  return {
    write: (text: string) =>
      new Promise<void>((resolve, reject) => {
        const proc = spawn(process.platform === "darwin" ? "pbcopy" : "xclip", process.platform === "darwin" ? [] : ["-selection", "clipboard"])
        proc.on("error", reject)
        proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error("clipboard failed"))))
        proc.stdin.end(text)
      }),
  }
}

// While another program owns the terminal hm must not work in the background (every refresh is a kubectl that competes with that program
// for the machine), and the keys typed in a lagging editor must not land on hm afterwards: an extra Enter used to reopen the editor.
let handedOver = 0
let inputBlockedUntil = 0
export const isHandedOver = (): boolean => handedOver > 0
export const inputBlocked = (): boolean => Date.now() < inputBlockedUntil

// Hand the terminal to another program (vim, a shell, kubectl port-forward) and take it back afterwards.
export async function runInteractive(input: { renderer: CliRenderer; command: string; args: string[]; env?: NodeJS.ProcessEnv }) {
  handedOver++
  input.renderer.suspend()
  input.renderer.currentRenderBuffer.clear()
  try {
    return await new Promise<number>((resolve, reject) => {
      const child = spawn(input.command, input.args, { stdio: "inherit", env: { ...process.env, ...input.env } })
      child.on("error", reject)
      child.on("exit", (code) => resolve(code ?? 1))
    })
  } finally {
    handedOver--
    inputBlockedUntil = Date.now() + 500
    input.renderer.currentRenderBuffer.clear()
    input.renderer.resume()
    input.renderer.requestRender()
  }
}
