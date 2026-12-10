// What a cluster that costs money has cost since its nodes started, as a chip in the header. The rate per hour is the user's own number in
// ~/.config/hm/cost.yaml (a map of kubectl context to dollars per hour): hm does not know a price, so it multiplies the time the oldest node has
// been up by that rate and says it is an estimate. It is not the bill.
//
//   ticketrush-stage: 0.30

import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export function loadCostRates(home = homedir()): Record<string, number> {
  const file = join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "hm", "cost.yaml")
  if (!existsSync(file)) return {}
  try {
    const doc = (globalThis as any).Bun.YAML.parse(readFileSync(file, "utf8"))
    const out: Record<string, number> = {}
    for (const [context, rate] of Object.entries(doc && typeof doc === "object" ? doc : {})) if (typeof rate === "number" && rate > 0) out[context] = rate
    return out
  } catch {
    return {}
  }
}

// when the oldest node of the list started (ms), or undefined when none says
export const upSince = (nodes: any[]): number | undefined => {
  const times = nodes.map((n) => Date.parse(n?.metadata?.creationTimestamp ?? "")).filter((t) => !Number.isNaN(t))
  return times.length ? Math.min(...times) : undefined
}

const hours = (ms: number) => {
  const h = ms / 3_600_000
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${h.toFixed(h < 10 ? 1 : 0)} h` : `${Math.round(h / 24)} d`
}

// "up 21 h, about $6.30 at your $0.30/h"; nothing when there is no rate or no start time
export function costChip(rate: number | undefined, since: number | undefined, now = Date.now()): string {
  if (!rate || since === undefined || now < since) return ""
  const spent = ((now - since) / 3_600_000) * rate
  return `⏱ up ${hours(now - since)}, about $${spent < 10 ? spent.toFixed(2) : spent.toFixed(0)} at your $${rate.toFixed(2)}/h`
}
