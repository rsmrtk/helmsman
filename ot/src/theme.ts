import { RGBA } from "@opentui/core"
import { createSignal } from "solid-js"

// The colours every page is drawn from. A theme names a role (accent, error, ...), not a place on screen, so one
// page can wear any of them; model.ts maps k9s's own colour names onto these roles.
export type Theme = {
  background: RGBA
  text: RGBA
  textMuted: RGBA
  primary: RGBA
  secondary: RGBA
  accent: RGBA
  info: RGBA
  success: RGBA
  warning: RGBA
  error: RGBA
}

const hex = (value: string) => RGBA.fromHex(value)
const make = (c: Record<keyof Theme, string>): Theme => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, hex(v)])) as Theme

// Blend `overlay` over `base` by alpha (0 keeps base, 1 gives overlay).
export function tint(base: RGBA, overlay: RGBA, alpha: number): RGBA {
  const mix = (a: number, b: number) => a + (b - a) * alpha
  return RGBA.fromValues(mix(base.r, overlay.r), mix(base.g, overlay.g), mix(base.b, overlay.b), 1)
}

export const THEMES: Record<string, Theme> = {
  // dark with green values and violet accents, the look nami settled on
  hm: make({ background: "#0b110e", text: "#eeeeee", textMuted: "#808080", primary: "#6fbf9b", secondary: "#92b3f4", accent: "#c792ea", info: "#5fd3c4", success: "#8bd6a8", warning: "#b79df0", error: "#ff7a90" }),
  ocean: make({ background: "#0d1017", text: "#cdd6f4", textMuted: "#6c7086", primary: "#89b4fa", secondary: "#74a8fc", accent: "#cba6f7", info: "#b4befe", success: "#a6e3a1", warning: "#cba6f7", error: "#f38ba8" }),
  mono: make({ background: "#101010", text: "#e6e6e6", textMuted: "#777777", primary: "#bdbdbd", secondary: "#9ecbff", accent: "#d7a8ff", info: "#8fd3ff", success: "#9bd69b", warning: "#c9b2ff", error: "#ff8a8a" }),
}

const NAMES = Object.keys(THEMES)
const [name, setName] = createSignal("hm")

export const themeName = name
export function setTheme(next: string) {
  if (THEMES[next]) setName(next)
}
export function nextTheme() {
  setName(NAMES[(NAMES.indexOf(name()) + 1) % NAMES.length]!)
  return name()
}

// Reactive: a colour read inside JSX re-renders when the theme changes.
export const theme: Theme = new Proxy({} as Theme, { get: (_t, key: string) => THEMES[name()]![key as keyof Theme] })
