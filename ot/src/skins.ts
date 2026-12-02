import { SKINS } from "./skins-data"

// k9s skins as hm themes. A skin is a YAML file of colours for k9s's own widgets; hm draws the same screen from a
// handful of roles (background, text, the cursor colour, the status colours...), so each role is read from the skin
// key that plays the same part and the rest falls back to the nearest one. Skins are listed as `k9s:<name>`.

// the colour names skins use (tcell / CSS names)
const NAMED: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", gray: "#808080", grey: "#808080", blue: "#0000ff", green: "#008000", yellow: "#ffff00",
  orange: "#ffa500", orangered: "#ff4500", darkorange: "#ff8c00", darkred: "#8b0000", darkgoldenrod: "#b8860b", dodgerblue: "#1e90ff",
  aqua: "#00ffff", cyan: "#00ffff", steelblue: "#4682b4", fuchsia: "#ff00ff", magenta: "#ff00ff", papayawhip: "#ffefd5", mediumpurple: "#9370db",
  greenyellow: "#adff2f", slategray: "#708090", slategrey: "#708090", lightskyblue: "#87cefa", cadetblue: "#5f9ea0", purple: "#800080",
  navy: "#000080", teal: "#008080", silver: "#c0c0c0", lime: "#00ff00", maroon: "#800000", olive: "#808000", pink: "#ffc0cb", gold: "#ffd700",
  lightgray: "#d3d3d3", lightgrey: "#d3d3d3", darkgray: "#a9a9a9", darkgrey: "#a9a9a9", skyblue: "#87ceeb", royalblue: "#4169e1",
  palegreen: "#98fb98", seagreen: "#2e8b57", khaki: "#f0e68c", salmon: "#fa8072", tomato: "#ff6347", violet: "#ee82ee", orchid: "#da70d6",
}

export function colorOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const v = value.trim().toLowerCase()
  if (!v || v === "default" || v === "-") return undefined
  if (/^#[0-9a-f]{6}$/.test(v)) return v
  if (/^#[0-9a-f]{3}$/.test(v)) return "#" + [...v.slice(1)].map((ch) => ch + ch).join("")
  return NAMED[v]
}

const at = (doc: any, path: string): unknown => path.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), doc)
const pick = (doc: any, ...paths: string[]) => paths.map((p) => colorOf(at(doc, p))).find(Boolean)

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function mix(a: string, b: string, t: number) {
  const ch = (i: number) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t)
  return "#" + [1, 3, 5].map((i) => ch(i).toString(16).padStart(2, "0")).join("")
}

// ThemeJson as theme.ts's resolveTheme reads it
export function skinToTheme(text: string): { defs: Record<string, string>; theme: Record<string, string> } | undefined {
  let doc: any
  try {
    doc = (Bun.YAML.parse(text) as any)?.k9s
  } catch {
    return undefined
  }
  if (!doc || typeof doc !== "object") return undefined

  const text0 = pick(doc, "body.fgColor", "views.table.fgColor", "info.fgColor") ?? "#d0d0d0"
  // "default" background means the terminal's own: assume dark unless the text is dark
  const background = pick(doc, "body.bgColor", "views.table.bgColor", "dialog.bgColor") ?? (luminance(text0) > 0.5 ? "#101010" : "#f4f4f4")
  const dark = luminance(background) < 0.5
  const panel = pick(doc, "dialog.bgColor", "frame.crumbs.bgColor") ?? mix(background, dark ? "#ffffff" : "#000000", 0.06)
  const element = pick(doc, "frame.crumbs.bgColor", "frame.title.bgColor") ?? mix(background, dark ? "#ffffff" : "#000000", 0.12)
  const primary = pick(doc, "views.table.cursor.bgColor", "views.table.cursorBgColor", "frame.title.counterColor", "frame.border.fgColor", "frame.menu.keyColor", "body.logoColor") ?? "#5f87ff"
  const accent = pick(doc, "body.logoColor", "frame.title.highlightColor", "info.sectionColor") ?? primary
  const muted = pick(doc, "frame.status.completedColor", "frame.status.killColor", "frame.border.fgColor") ?? mix(text0, background, 0.5)
  const border = pick(doc, "frame.border.fgColor") ?? mix(background, text0, 0.25)
  const t: Record<string, string> = {
    primary,
    secondary: pick(doc, "frame.menu.keyColor", "frame.menu.numKeyColor", "frame.title.filterColor") ?? accent,
    accent,
    error: pick(doc, "frame.status.errorColor", "views.table.status.errorColor") ?? "#ff5555",
    warning: pick(doc, "frame.status.highlightColor", "frame.status.pendingColor", "frame.title.highlightColor") ?? "#ffb86c",
    success: pick(doc, "frame.status.addColor", "frame.status.newColor") ?? "#50fa7b",
    info: pick(doc, "frame.status.newColor", "frame.title.fgColor", "info.fgColor") ?? primary,
    text: text0,
    textMuted: muted,
    selectedListItemText: pick(doc, "views.table.cursor.fgColor", "views.table.cursorFgColor") ?? background,
    background,
    backgroundPanel: panel,
    backgroundElement: element,
    border,
    borderActive: pick(doc, "frame.border.focusColor") ?? primary,
    borderSubtle: mix(background, border, 0.5),
    diffAdded: "#50fa7b",
    diffRemoved: "#ff5555",
    diffContext: muted,
  }
  return { defs: {}, theme: t }
}

export const SKIN_NAMES = Object.keys(SKINS)
export const skinTheme = (name: string) => (SKINS[name] ? skinToTheme(SKINS[name]!) : undefined)
