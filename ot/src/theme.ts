import { RGBA } from "@opentui/core"
import { createSignal } from "solid-js"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { SKINS } from "./skins-data"
import { adaptTheme } from "./adapt"
import { SKIN_NAMES, skinToTheme } from "./skins"
import { homedir } from "node:os"
import path from "node:path"
import aura from "./themes/aura.json" with { type: "json" }
import ayu from "./themes/ayu.json" with { type: "json" }
import carbonfox from "./themes/carbonfox.json" with { type: "json" }
import catppuccin from "./themes/catppuccin.json" with { type: "json" }
import catppuccinFrappe from "./themes/catppuccin-frappe.json" with { type: "json" }
import catppuccinMacchiato from "./themes/catppuccin-macchiato.json" with { type: "json" }
import cobalt2 from "./themes/cobalt2.json" with { type: "json" }
import cursor from "./themes/cursor.json" with { type: "json" }
import dracula from "./themes/dracula.json" with { type: "json" }
import everforest from "./themes/everforest.json" with { type: "json" }
import flexoki from "./themes/flexoki.json" with { type: "json" }
import github from "./themes/github.json" with { type: "json" }
import gruvbox from "./themes/gruvbox.json" with { type: "json" }
import kanagawa from "./themes/kanagawa.json" with { type: "json" }
import lucentOrng from "./themes/lucent-orng.json" with { type: "json" }
import material from "./themes/material.json" with { type: "json" }
import matrix from "./themes/matrix.json" with { type: "json" }
import mercury from "./themes/mercury.json" with { type: "json" }
import monokai from "./themes/monokai.json" with { type: "json" }
import nightowl from "./themes/nightowl.json" with { type: "json" }
import nord from "./themes/nord.json" with { type: "json" }
import oneDark from "./themes/one-dark.json" with { type: "json" }
import orng from "./themes/orng.json" with { type: "json" }
import osakaJade from "./themes/osaka-jade.json" with { type: "json" }
import palenight from "./themes/palenight.json" with { type: "json" }
import rosepine from "./themes/rosepine.json" with { type: "json" }
import rsmrtk from "./themes/rsmrtk.json" with { type: "json" }
import solarized from "./themes/solarized.json" with { type: "json" }
import synthwave84 from "./themes/synthwave84.json" with { type: "json" }
import tokyonight from "./themes/tokyonight.json" with { type: "json" }
import vercel from "./themes/vercel.json" with { type: "json" }
import vesper from "./themes/vesper.json" with { type: "json" }
import zenburn from "./themes/zenburn.json" with { type: "json" }

// The same 32 themes nami ships (the files are copies of its theme assets), resolved the same way, so a name means the
// same colours in both programs. Roles, not places: a page asks for "primary" or "error" and the theme answers.
export type Theme = {
  readonly primary: RGBA; readonly secondary: RGBA; readonly accent: RGBA; readonly error: RGBA; readonly warning: RGBA
  readonly success: RGBA; readonly info: RGBA; readonly text: RGBA; readonly textMuted: RGBA; readonly selectedListItemText: RGBA
  readonly background: RGBA; readonly backgroundPanel: RGBA; readonly backgroundElement: RGBA; readonly backgroundMenu: RGBA
  readonly border: RGBA; readonly borderActive: RGBA; readonly borderSubtle: RGBA
  _hasSelectedListItemText: boolean
}

type HexColor = `#${string}`
type ColorValue = HexColor | string | { dark: string; light: string } | RGBA | number
type ThemeJson = { defs?: Record<string, string>; theme: Record<string, ColorValue> }

export const THEME_JSON: Record<string, ThemeJson> = { "aura": aura, "ayu": ayu, "carbonfox": carbonfox, "catppuccin": catppuccin, "catppuccin-frappe": catppuccinFrappe, "catppuccin-macchiato": catppuccinMacchiato, "cobalt2": cobalt2, "cursor": cursor, "dracula": dracula, "everforest": everforest, "flexoki": flexoki, "github": github, "gruvbox": gruvbox, "kanagawa": kanagawa, "lucent-orng": lucentOrng, "material": material, "matrix": matrix, "mercury": mercury, "monokai": monokai, "nightowl": nightowl, "nord": nord, "one-dark": oneDark, "orng": orng, "osaka-jade": osakaJade, "palenight": palenight, "rosepine": rosepine, "rsmrtk": rsmrtk, "solarized": solarized, "synthwave84": synthwave84, "tokyonight": tokyonight, "vercel": vercel, "vesper": vesper, "zenburn": zenburn } as any
export const THEME_NAMES = Object.keys(THEME_JSON)

export function resolveTheme(theme: ThemeJson, mode: "dark" | "light") {
  const defs = theme.defs ?? {}
  function resolveColor(c: ColorValue, chain: string[] = []): RGBA {
    if (c instanceof RGBA) return c
    if (typeof c === "string") {
      if (c === "transparent" || c === "none") return RGBA.fromInts(0, 0, 0, 0)

      if (c.startsWith("#")) return RGBA.fromHex(c)

      if (chain.includes(c)) {
        throw new Error(`Circular color reference: ${[...chain, c].join(" -> ")}`)
      }

      const next = defs[c] ?? theme.theme[c as string]
      if (next === undefined) {
        throw new Error(`Color reference "${c}" not found in defs or theme`)
      }
      return resolveColor(next, [...chain, c])
    }
    if (typeof c === "number") {
      return ansiToRgba(c)
    }
    return resolveColor(c[mode], chain)
  }

  const resolved = Object.fromEntries(
    Object.entries(theme.theme)
      .filter(([key]) => key !== "selectedListItemText" && key !== "backgroundMenu" && key !== "thinkingOpacity")
      .map(([key, value]) => {
        return [key, resolveColor(value as ColorValue)]
      }),
  ) as Record<string, RGBA>

  // Handle selectedListItemText separately since it's optional
  const hasSelectedListItemText = theme.theme.selectedListItemText !== undefined
  if (hasSelectedListItemText) {
    resolved.selectedListItemText = resolveColor(theme.theme.selectedListItemText!)
  } else {
    // Backward compatibility: if selectedListItemText is not defined, use background color
    // This preserves the current behavior for all existing themes
    resolved.selectedListItemText = resolved.background
  }

  // Handle backgroundMenu - optional with fallback to backgroundElement
  if (theme.theme.backgroundMenu !== undefined) {
    resolved.backgroundMenu = resolveColor(theme.theme.backgroundMenu)
  } else {
    resolved.backgroundMenu = resolved.backgroundElement
  }

  

  return {
    ...resolved,
    _hasSelectedListItemText: hasSelectedListItemText,
  } as Theme
}

function ansiToRgba(code: number): RGBA {
  // Standard ANSI colors (0-15)
  if (code < 16) {
    const ansiColors = [
      "#000000", // Black
      "#800000", // Red
      "#008000", // Green
      "#808000", // Yellow
      "#000080", // Blue
      "#800080", // Magenta
      "#008080", // Cyan
      "#c0c0c0", // White
      "#808080", // Bright Black
      "#ff0000", // Bright Red
      "#00ff00", // Bright Green
      "#ffff00", // Bright Yellow
      "#0000ff", // Bright Blue
      "#ff00ff", // Bright Magenta
      "#00ffff", // Bright Cyan
      "#ffffff", // Bright White
    ]
    return RGBA.fromHex(ansiColors[code] ?? "#000000")
  }

  // 6x6x6 Color Cube (16-231)
  if (code < 232) {
    const index = code - 16
    const b = index % 6
    const g = Math.floor(index / 6) % 6
    const r = Math.floor(index / 36)

    const val = (x: number) => (x === 0 ? 0 : x * 40 + 55)
    return RGBA.fromInts(val(r), val(g), val(b))
  }

  // Grayscale Ramp (232-255)
  if (code < 256) {
    const gray = (code - 232) * 10 + 8
    return RGBA.fromInts(gray, gray, gray)
  }

  // Fallback for invalid codes
  return RGBA.fromInts(0, 0, 0)
}



export function tint(base: RGBA, overlay: RGBA, alpha: number): RGBA {
  const mix = (a: number, b: number) => a + (b - a) * alpha
  return RGBA.fromInts(Math.round(mix(base.r, overlay.r) * 255), Math.round(mix(base.g, overlay.g) * 255), Math.round(mix(base.b, overlay.b) * 255))
}

// ---- the active theme, remembered between runs -------------------------------------------------------------------

const file = path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "hm", "theme")
const saved = (() => {
  try {
    return readFileSync(file, "utf8").trim()
  } catch {
    return ""
  }
})()

// k9s skins are themes too: the bundled ones as `k9s:<name>`, and any *.yaml in ~/.config/hm/skins (or k9s's own
// skins folder), by file name. A skin that cannot be read is simply not listed.
const userSkins = (() => {
  const found: Record<string, string> = {}
  const base = process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config")
  for (const dir of [path.join(base, "k9s", "skins"), path.join(base, "hm", "skins")]) {
    try {
      for (const entry of readdirSync(dir)) if (/\.ya?ml$/.test(entry)) found[`skin:${entry.replace(/\.ya?ml$/, "")}`] = readFileSync(path.join(dir, entry), "utf8")
    } catch {}
  }
  return found
})()
const skinSource = (n: string) => (n.startsWith("k9s:") ? SKINS[n.slice(4)] : userSkins[n])
export const skinNames = () => [...SKIN_NAMES.map((n) => `k9s:${n}`), ...Object.keys(userSkins)]
export const themeNames = () => [...THEME_NAMES, ...skinNames()]
const known = (n: string) => !!THEME_JSON[n] || !!skinSource(n)

const [name, setName] = createSignal(known(saved) ? saved : "rsmrtk")
const cache = new Map<string, Theme>()
const resolved = (n: string) => {
  if (!cache.has(n)) {
    const json = THEME_JSON[n] ?? skinToTheme(skinSource(n) ?? "") ?? THEME_JSON.rsmrtk!
    cache.set(n, adaptTheme(resolveTheme(json as any, "dark")))
  }
  return cache.get(n)!
}

export const themeName = name
export function setTheme(next: string, persist = true): boolean {
  if (!known(next)) return false
  setName(next)
  if (!persist) return true
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, next)
  } catch {}
  return true
}
export function nextTheme(): string {
  const all = themeNames()
  const next = all[(all.indexOf(name()) + 1) % all.length]!
  setTheme(next)
  return next
}

// Reactive: a colour read inside JSX re-renders when the theme changes.
export const theme: Theme = new Proxy({} as Theme, { get: (_t, key: string) => (resolved(name()) as any)[key] })
void existsSync
