// A theme is a set of colours somebody liked on their own background. hm asks things of them that they never promised:
// a problem row has to be readable, red must not look like amber, and the muted grey of a hint must not sink into the
// background. This takes every theme as it is and moves only the colours that fail those rules, as little as it can,
// keeping their hue (except that red and amber are pulled apart). A theme that already passes comes back unchanged.

import { RGBA } from "@opentui/core"
import type { Theme } from "./theme"

export const MIN_TEXT = 4.5 // body text on the background
export const MIN_MUTED = 3.5 // hints and dim text
export const MIN_COLOUR = 3.0 // a colour used for a row or a mark
export const MIN_ALERT = 3.5 // error and warning: they are what you must not miss
export const MIN_APART = 90 // distance in RGB between error and warning

const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
export const luminance = (c: RGBA) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
export function contrast(a: RGBA, b: RGBA): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}
export const apart = (a: RGBA, b: RGBA) => Math.round(Math.hypot((a.r - b.r) * 255, (a.g - b.g) * 255, (a.b - b.b) * 255))

const mix = (a: RGBA, b: RGBA, t: number) => RGBA.fromInts(Math.round((a.r + (b.r - a.r) * t) * 255), Math.round((a.g + (b.g - a.g) * t) * 255), Math.round((a.b + (b.b - a.b) * t) * 255))
const WHITE = RGBA.fromInts(255, 255, 255)
const BLACK = RGBA.fromInts(0, 0, 0)

// Moves a colour toward white (on a dark background) or black (on a light one) until it reads, and no further.
export function lift(c: RGBA, bg: RGBA, min: number): RGBA {
  if (contrast(c, bg) >= min) return c
  const toward = luminance(bg) > 0.5 ? BLACK : WHITE
  for (let t = 0.04; t <= 1; t += 0.04) {
    const next = mix(c, toward, t)
    if (contrast(next, bg) >= min) return next
  }
  return toward
}

function toHsl(c: RGBA): [number, number, number] {
  const max = Math.max(c.r, c.g, c.b)
  const min = Math.min(c.r, c.g, c.b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === c.r ? (c.g - c.b) / d + (c.g < c.b ? 6 : 0) : max === c.g ? (c.b - c.r) / d + 2 : (c.r - c.g) / d + 4
  return [h / 6, s, l]
}
function fromHsl(h: number, s: number, l: number): RGBA {
  const f = (p: number, q: number, t: number) => {
    t = (t + 1) % 1
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return RGBA.fromInts(Math.round(f(p, q, h + 1 / 3) * 255), Math.round(f(p, q, h) * 255), Math.round(f(p, q, h - 1 / 3) * 255))
}

const RED = 4 / 360 // what error becomes when it has to be told from amber
const AMBER = 42 / 360

// Red and amber: when a theme's error and warning are neighbours (orange and a slightly different orange), put error back
// on red and warning on amber, keeping the lightness and the saturation the theme chose.
function apartPair(error: RGBA, warning: RGBA, bg: RGBA): [RGBA, RGBA] {
  if (apart(error, warning) >= MIN_APART) return [error, warning]
  const [, es, el] = toHsl(error)
  const [, ws, wl] = toHsl(warning)
  const dark = luminance(bg) < 0.5
  let pair: [RGBA, RGBA] = [error, warning]
  // red and amber at the same lightness can still be close in RGB: push red deeper and amber brighter until they are apart
  for (let k = 0; k <= 12; k++) {
    const e = lift(fromHsl(RED, Math.min(1, Math.max(es, 0.6) + 0.04 * k), Math.max(0.2, Math.min(0.8, el + (dark ? -0.015 : 0.015) * k))), bg, MIN_ALERT)
    const w = lift(fromHsl(AMBER, Math.min(1, Math.max(ws, 0.6) + 0.04 * k), Math.max(0.2, Math.min(0.85, wl + (dark ? 0.025 : -0.025) * k))), bg, MIN_ALERT)
    pair = [e, w]
    if (apart(e, w) >= MIN_APART) break
  }
  return pair
}

export function adaptTheme(t: Theme): Theme {
  const bg = t.background
  const [error0, warning0] = apartPair(lift(t.error, bg, MIN_ALERT), lift(t.warning, bg, MIN_ALERT), bg)
  const out: Record<string, unknown> = {
    ...t,
    text: lift(t.text, bg, MIN_TEXT),
    textMuted: lift(t.textMuted, bg, MIN_MUTED),
    primary: lift(t.primary, bg, MIN_COLOUR),
    secondary: lift(t.secondary, bg, MIN_COLOUR),
    accent: lift(t.accent, bg, MIN_COLOUR),
    success: lift(t.success, bg, MIN_COLOUR),
    info: lift(t.info, bg, MIN_COLOUR),
    error: error0,
    warning: warning0,
  }
  // the text on the cursor (a filled bar of primary, error or warning) must read on each of them
  const onBar = (bar: RGBA) => (contrast(t.selectedListItemText, bar) >= MIN_MUTED ? t.selectedListItemText : contrast(BLACK, bar) >= contrast(WHITE, bar) ? BLACK : WHITE)
  out.selectedListItemText = [out.primary, out.error, out.warning].every((bar) => contrast(t.selectedListItemText, bar as RGBA) >= MIN_MUTED) ? t.selectedListItemText : onBar(out.primary as RGBA)
  return out as Theme
}

// What a row of the problem colour has to satisfy, for the tests and for anyone auditing a theme.
export function audit(t: Theme): string[] {
  const bg = t.background
  const issues: string[] = []
  const need: [keyof Theme, number][] = [["text", MIN_TEXT], ["textMuted", MIN_MUTED], ["primary", MIN_COLOUR], ["secondary", MIN_COLOUR], ["accent", MIN_COLOUR], ["success", MIN_COLOUR], ["info", MIN_COLOUR], ["error", MIN_ALERT], ["warning", MIN_ALERT]]
  for (const [role, min] of need) {
    const ratio = contrast(t[role] as RGBA, bg)
    if (ratio < min - 0.05) issues.push(`${String(role)} ${ratio.toFixed(1)}:1 (needs ${min})`)
  }
  if (apart(t.error, t.warning) < MIN_APART) issues.push(`error and warning are ${apart(t.error, t.warning)} apart (needs ${MIN_APART})`)
  for (const [role, bar] of [["primary", t.primary], ["error", t.error], ["warning", t.warning]] as const)
    if (contrast(t.selectedListItemText, bar) < MIN_MUTED - 0.05) issues.push(`cursor text on ${role} ${contrast(t.selectedListItemText, bar).toFixed(1)}:1`)
  return issues
}
