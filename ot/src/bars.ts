// A number that is a share of something (CPU against what a pod requested) drawn as a short bar before the number, so a list is read by its lengths.
// Pure and tested; app.tsx colours the parts.

export const BAR_COLUMNS = new Set(["%CPU/R", "%MEM/R", "%CPU/L", "%MEM/L", "%CPU", "%MEM"])
export const BAR_CELLS = 6
export const BAR_WIDTH = BAR_CELLS + 1 + 4 + 2 // the bar, a space, "100%", and the gap every column has

export type Bar = { fill: string; empty: string; label: string; level: "ok" | "warn" | "error" }

// undefined for a cell that is not a share ("-", "n/a", empty), which the table then draws as the text it is
export function barOf(cell: string | undefined): Bar | undefined {
  const n = /^(\d+)%?$/.exec((cell ?? "").trim())
  if (!n) return undefined
  const value = parseInt(n[1]!, 10)
  const filled = Math.min(BAR_CELLS, Math.max(value > 0 ? 1 : 0, Math.round((Math.min(value, 100) / 100) * BAR_CELLS)))
  return { fill: "▇".repeat(filled), empty: "░".repeat(BAR_CELLS - filled), label: `${value}%`, level: value >= 85 ? "error" : value >= 60 ? "warn" : "ok" }
}
