import { c } from "./util"

// While `helmsman init` waits for a cloud CLI, the provider's own logo is the loading indicator: it is drawn once and every
// frame only recolours it in place, so nothing scrolls. Each provider moves in its own way (a beam, flat Google colours,
// a wave). Output the work prints meanwhile is held and written under the logo when it is done, so it cannot tear the
// animation. It runs only on a terminal wide enough for the logo; everywhere else the output is plain text.

type Rgb = [number, number, number]
const mix = (a: Rgb, b: Rgb, t: number): Rgb => {
  const k = Math.max(0, Math.min(1, t))
  return [Math.trunc(a[0] + (b[0] - a[0]) * k), Math.trunc(a[1] + (b[1] - a[1]) * k), Math.trunc(a[2] + (b[2] - a[2]) * k)]
}
const fg = (x: Rgb) => `\x1b[38;2;${x[0]};${x[1]};${x[2]}m`
const RESET = "\x1b[0m"

const K8S_DEEP: Rgb = [28, 70, 190]
const K8S_LIGHT: Rgb = [150, 205, 255]
const K8S_BLUE: Rgb = [50, 108, 229]
const AWS_ORANGE: Rgb = [255, 153, 0]
const AWS_BRIGHT: Rgb = [255, 232, 180]
const AWS_DARK: Rgb = [86, 52, 8]
const G: Rgb[] = [[66, 133, 244], [234, 67, 53], [251, 188, 5], [52, 168, 83]]
const AZURE_DEEP: Rgb = [0, 70, 140]
const AZURE_BLUE: Rgb = [0, 120, 212]
const AZURE_LIGHT: Rgb = [110, 235, 255]

type Shade = (col: number, row: number, width: number, t: number, solid: boolean) => Rgb

// the AWS beam sweeps left to right and back
const shadeAws: Shade = (col, _row, w, t, solid) => {
  const span = w + 12
  let p = t % (2 * span)
  if (p >= span) p = 2 * span - p
  const d = col - (p - 6)
  const glow = Math.exp(-(d * d) / 18)
  if (!solid) return mix(AWS_DARK, AWS_ORANGE, 0.12 + 0.35 * glow)
  return mix(mix(mix(AWS_DARK, AWS_ORANGE, 0.42), AWS_ORANGE, 0.35), AWS_BRIGHT, glow)
}
// four flat Google colours as hard-edged diagonal bands that scroll: no blending
const shadeGcp: Shade = (col, row, _w, t, solid) => {
  const pos = col + row * 2 - t
  const band = (((Math.trunc(pos / 5) % 4) + 4) % 4) as 0 | 1 | 2 | 3
  const colour = G[band]!
  return solid ? colour : mix([0, 0, 0], colour, 0.5)
}
// the lettering stands still while a gradient of Kubernetes blue to light blue flows across it
const shadeLocal: Shade = (col, row, _w, t, solid) => {
  const h = 0.5 + 0.5 * Math.sin(col * 0.085 + row * 0.3 - t * 0.11)
  const colour = mix(K8S_DEEP, K8S_LIGHT, h)
  return solid ? colour : mix([0, 0, 0], colour, 0.6)
}
// a wave of light rolls through the letters
const shadeAzure: Shade = (col, row, _w, t, solid) => {
  const h = 0.5 + 0.5 * Math.sin(col * 0.3 - t * 0.34 + row * 0.45)
  return solid ? mix(AZURE_BLUE, AZURE_LIGHT, h) : mix(AZURE_DEEP, AZURE_BLUE, h * 0.7)
}

// "ANSI Shadow" lettering, every row the same width
const LOGOS: Record<string, string[]> = {
  aws: [" █████╗ ██╗    ██╗███████╗", "██╔══██╗██║    ██║██╔════╝", "███████║██║ █╗ ██║███████╗", "██╔══██║██║███╗██║╚════██║", "██║  ██║╚███╔███╔╝███████║", "╚═╝  ╚═╝ ╚══╝╚══╝ ╚══════╝"],
  gcp: [" ██████╗  ██████╗██████╗ ", "██╔════╝ ██╔════╝██╔══██╗", "██║  ███╗██║     ██████╔╝", "██║   ██║██║     ██╔═══╝ ", "╚██████╔╝╚██████╗██║     ", " ╚═════╝  ╚═════╝╚═╝     "],
  azure: [" █████╗ ███████╗██╗   ██╗██████╗ ███████╗", "██╔══██╗╚══███╔╝██║   ██║██╔══██╗██╔════╝", "███████║  ███╔╝ ██║   ██║██████╔╝█████╗  ", "██╔══██║ ███╔╝  ██║   ██║██╔══██╗██╔══╝  ", "██║  ██║███████╗╚██████╔╝██║  ██║███████╗", "╚═╝  ╚═╝╚══════╝ ╚═════╝ ╚═╝  ╚═╝╚══════╝"],
  local: ["██╗  ██╗ █████╗ ███████╗", "██║ ██╔╝██╔══██╗██╔════╝", "█████╔╝ ╚█████╔╝███████╗", "██╔═██╗ ██╔══██╗╚════██║", "██║  ██╗╚█████╔╝███████║", "╚═╝  ╚═╝ ╚════╝ ╚══════╝"],
}

export type Theme = { key: string; title: string; subtitle: string; accent: Rgb; shade: Shade }
export const THEMES: Record<string, Theme> = {
  aws: { key: "aws", title: "AWS", subtitle: "Amazon Web Services · EKS", accent: AWS_ORANGE, shade: shadeAws },
  gcp: { key: "gcp", title: "Google Cloud", subtitle: "Google Cloud · GKE", accent: G[0]!, shade: shadeGcp },
  azure: { key: "azure", title: "Azure", subtitle: "Microsoft Azure · AKS", accent: AZURE_BLUE, shade: shadeAzure },
  local: { key: "local", title: "Kubernetes", subtitle: "this project · kind · k3d · minikube", accent: K8S_BLUE, shade: shadeLocal },
}

const INDENT = "  "
export const logoWidth = (target: string) => Math.max(...LOGOS[target]!.map((row) => [...row].length))

// One frame of a logo as coloured lines. `final` is the resting look: flat accent letters, shadow strokes dimmed.
export function renderLogo(target: string, t: number, final: boolean, color = true): string[] {
  const th = THEMES[target]!
  return LOGOS[target]!.map((row, r) => {
    const chars = [...row]
    let out = INDENT
    chars.forEach((ch, col) => {
      if (ch === " ") return void (out += ch)
      const shade = final ? (ch === "█" ? th.accent : mix([40, 40, 40], th.accent, 0.55)) : th.shade(col, r, chars.length, t, ch === "█")
      out += (color ? fg(shade) : "") + ch
    })
    return out + (color ? RESET : "")
  })
}

export function animationAllowed(noAnimFlag = false): boolean {
  return !!process.stdout.isTTY && !noAnimFlag && !process.env.HELMSMAN_NO_ANIM && process.env.TERM !== "dumb" && !process.env.NO_COLOR
}

export type Stage = { status: (message: string) => void; held: string[]; animated: boolean }

// Runs `work` under the provider's logo. `emit` writes a line; while the logo moves the lines are held in `held`, and
// written after it stops. Falls back to a plain heading where the terminal cannot show the logo.
export async function animatedStage(target: string, noAnimFlag: boolean, emit: (line: string) => void, work: (stage: Stage) => Promise<void>): Promise<void> {
  const th = THEMES[target]!
  const height = LOGOS[target]!.length
  const columns = process.stdout.columns ?? 80
  const stage: Stage = { status: () => {}, held: [], animated: false }
  if (!animationAllowed(noAnimFlag) || columns < logoWidth(target) + INDENT.length + 2) {
    emit(` ${c.blue(th.title)}  ${c.dim(th.subtitle)}`)
    await work(stage)
    return
  }
  stage.animated = true
  let message = ""
  stage.status = (text) => (message = text)
  const start = Date.now()
  const write = (s: string) => process.stdout.write(s)
  const status = () => {
    const elapsed = Date.now() - start
    const tail = elapsed >= 1500 ? `  ${(elapsed / 1000).toFixed(1)}s` : ""
    const room = columns - INDENT.length - 4 - tail.length
    const shown = message.length > room && room > 1 ? message.slice(0, room - 1) + "…" : message
    return `${INDENT}${fg(th.accent)}●${RESET} ${c.dim(shown + tail)}\x1b[K`
  }
  const frame = (t: number, final: boolean) => {
    write(`\x1b[${height + 1}A\r` + renderLogo(target, t, final).map((l) => l + "\x1b[K").join("\n") + "\n" + (final ? `${INDENT}\x1b[K` : status()) + "\n")
  }
  emit(` ${fg(th.accent)}${c.bold(th.title)}${RESET}  ${c.dim(th.subtitle)}`)
  write("\x1b[?25l" + "\n".repeat(height + 1))
  const restore = () => write("\x1b[?25h")
  process.once("exit", restore)
  let t = 0
  frame(t, false)
  const timer = setInterval(() => frame(++t, false), 80)
  try {
    await work(stage)
  } finally {
    clearInterval(timer)
    frame(t, true)
    restore()
    process.off("exit", restore)
  }
}
