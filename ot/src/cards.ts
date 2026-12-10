// The cards across the top of the cluster page: six things to know before reading anything, each a glyph, a caption, one number that is coloured by
// how well it is, and a few words under it. Pure, so it is tested; app.tsx only draws them.

import type { Stats } from "./pages"

export type Tone = "ok" | "warn" | "error" | "drift" | "muted"
export type Card = { icon: string; caption: string; value: string; sub: string; tone: Tone }
type Health = { level: "broken" | "degraded" | "recovering" | "healthy"; users: number; degraded: number; clearFor?: number }

const G = (code: number) => String.fromCodePoint(code)
// of a total, how many are well: all is ok, none is an error, some is a warning, and nothing there says nothing
const ratio = (ready: number, total: number): Tone => (total === 0 ? "muted" : ready === total ? "ok" : ready === 0 ? "error" : "warn")

export function cardsOf(stats: Stats | undefined, health: Health | undefined, drifted: number): Card[] {
  const h: Card = !health
    ? { icon: G(0xf21e), caption: "HEALTH", value: "…", sub: "reading the cluster", tone: "muted" }
    : health.level === "broken"
      ? { icon: G(0xf21e), caption: "HEALTH", value: `✖ ${health.users} broken`, sub: health.degraded ? `${health.users} users feel it, ${health.degraded} degraded` : "users feel it", tone: "error" }
      : health.level === "degraded"
        ? { icon: G(0xf21e), caption: "HEALTH", value: `▲ ${health.degraded} degraded`, sub: "nobody is down yet", tone: "warn" }
        : health.level === "recovering"
          ? { icon: G(0xf21e), caption: "HEALTH", value: "↻ recovering", sub: `clear for ${Math.round((health.clearFor ?? 0) / 1000)}s, confirming`, tone: "warn" }
          : { icon: G(0xf21e), caption: "HEALTH", value: "● ok", sub: "nothing is failing", tone: "ok" }
  if (!stats) return [h]
  return [
    h,
    { icon: G(0xf233), caption: "NODES", value: `${stats.nodes.ready}/${stats.nodes.total}`, sub: "nodes ready", tone: ratio(stats.nodes.ready, stats.nodes.total) },
    { icon: G(0xf1b3), caption: "PODS", value: `${stats.pods.ready}/${stats.pods.total}`, sub: "pods running and ready", tone: ratio(stats.pods.ready, stats.pods.total) },
    { icon: G(0xf1b2), caption: "DEPLOYMENTS", value: `${stats.deployments.ready}/${stats.deployments.total}`, sub: "at their replicas", tone: ratio(stats.deployments.ready, stats.deployments.total) },
    drifted > 0
      ? { icon: G(0xf040), caption: "RELEASES", value: `✎ ${drifted} drifted`, sub: "D opens them", tone: "drift" }
      : { icon: G(0xf040), caption: "RELEASES", value: "● in sync", sub: "with their charts", tone: "ok" },
    stats.warnings > 0
      ? { icon: G(0xf071), caption: "EVENTS", value: `▲ ${stats.warnings} warnings`, sub: "in the last 30 min", tone: "warn" }
      : { icon: G(0xf071), caption: "EVENTS", value: "● quiet", sub: "no recent warnings", tone: "ok" },
  ]
}

export const CARD_MIN = 19 // narrower than this and the words do not fit
export const CARD_ROWS = 4 // three lines and a blank one

// the width of one card for a page of `inner` columns, or 0 when the cards do not fit (a narrow or a short terminal draws none)
export const cardWidth = (inner: number, count: number, height: number) => {
  if (height < 28) return 0
  const w = Math.floor((inner - 2) / count)
  return w >= CARD_MIN ? w : 0
}

const fit = (text: string, width: number) => (text.length > width ? text.slice(0, Math.max(0, width - 1)) + "…" : text.padEnd(width))

// the three lines of a card, each as the text after its accent bar
export const cardLines = (c: Card, width: number): [string, string, string] => [fit(`${c.icon}  ${c.caption}`, width - 2), fit(c.value, width - 2), fit(c.sub, width - 2)]
