import { useRenderer } from "@opentui/solid"
import { spawn } from "node:child_process"
import type { CliRenderer } from "@opentui/core"
import { kube } from "./kube"
import { cloud } from "./cloud-data"
import { theme } from "./theme"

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

// The page is the whole screen; closing it ends the program.
export function useDialog() {
  const renderer = useRenderer()
  return { setSize: (_size: string) => undefined, clear: () => renderer.destroy() }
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

// Hand the terminal to another program (vim, a shell, kubectl port-forward) and take it back afterwards.
export async function runInteractive(input: { renderer: CliRenderer; command: string; args: string[]; env?: NodeJS.ProcessEnv }) {
  input.renderer.suspend()
  input.renderer.currentRenderBuffer.clear()
  try {
    return await new Promise<number>((resolve, reject) => {
      const child = spawn(input.command, input.args, { stdio: "inherit", env: { ...process.env, ...input.env } })
      child.on("error", reject)
      child.on("exit", (code) => resolve(code ?? 1))
    })
  } finally {
    input.renderer.currentRenderBuffer.clear()
    input.renderer.resume()
    input.renderer.requestRender()
  }
}
