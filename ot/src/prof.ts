// HM_PROF=1 hm: writes what blocks the screen to ~/.cache/hm/prof.log, so a lag can be pinned to a cause instead of guessed.
//   "loop blocked N ms": nothing else could run for N ms (a big parse, a heavy render)
//   "kubectl ...  N ms": one call to the cluster
//   "index N ms": one whole read of the cluster for the pages
import { appendFileSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export const PROF = !!process.env.HM_PROF
const dir = join(homedir(), ".cache", "hm")
const file = join(dir, "prof.log")

// Lines are collected and written once a second: a synchronous append per event cost the profiler 4% of hm's own time and skewed what it measured.
let pending: string[] = []
let flushing: ReturnType<typeof setTimeout> | undefined
function flush(): void {
  flushing = undefined
  if (!pending.length) return
  const text = pending.join("")
  pending = []
  try {
    mkdirSync(dir, { recursive: true })
    appendFileSync(file, text)
  } catch {} // measuring must never break the app
}
process.on("exit", flush)

export function profLog(line: string): void {
  if (!PROF) return
  pending.push(`${new Date().toISOString().slice(11, 23)} ${line}\n`)
  if (!flushing) flushing = setTimeout(flush, 1000)
}

export async function profTime<T>(label: string, fn: () => Promise<T>): Promise<T> {
  if (!PROF) return fn()
  const t = performance.now()
  try {
    return await fn()
  } finally {
    profLog(`${label}  ${(performance.now() - t).toFixed(0)} ms`)
  }
}

export function startLoopMonitor(): void {
  if (!PROF) return
  let last = performance.now()
  setInterval(() => {
    const now = performance.now()
    const lag = now - last - 100
    last = now
    if (lag > 40) profLog(`loop blocked ${lag.toFixed(0)} ms`)
  }, 100)
  profLog(`profiling on, log ${file}`)
}
