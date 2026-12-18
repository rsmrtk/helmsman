// Child processes hm started and still owns (kubectl logs -f, port-forward). Quitting must end them: a pipe that is still open
// keeps the runtime alive, and the shell then waits for a program whose screen is already gone.
import type { ChildProcess } from "node:child_process"

const live = new Set<ChildProcess>()

export function track<T extends ChildProcess>(child: T): T {
  live.add(child)
  child.once("close", () => live.delete(child))
  return child
}

export function killAll(): number {
  const n = live.size
  for (const child of live) {
    try {
      child.kill("SIGKILL")
    } catch {}
  }
  live.clear()
  return n
}
