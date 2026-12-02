import { createSignal, type JSX } from "solid-js"
import { theme } from "./theme"
import type { ColorInput } from "@opentui/core"
import { K9S } from "./model"
import { click } from "./mouse"

// The drawing half of the k9s-style browsers : the header with
// its hotkey menu and logo, the frame, the prompt, the crumbs and the flash
// line. Pure functions of their arguments — each browser keeps its own state
// and calls these from inside its JSX so they stay reactive.

export const HEADER_ROWS = 5

export type Hotkey = { key: string; desc: string }
export type Flash = { text: string; error?: boolean }
export type Prompt = { kind: ":" | "/"; value: string }

export function clip(text: string, width: number): string {
  if (width <= 0) return ""
  return text.length > width ? text.slice(0, Math.max(0, width - 1)) + "…" : text
}

export function pad(text: string, width: number, right = false): string {
  const cut = clip(text, width)
  return right ? cut.padStart(width) : cut.padEnd(width)
}

// The header is four lines instead of a block of labels: a title line (who you are connected to), a load line with
// two bars, a line of namespace shortcuts, and a blank line to breathe. Colour carries the state: the bars go from the
// theme's success to warning to error as the cluster fills up. Commands are not listed here: Enter opens a row's
// actions, `?` lists every key.
const pct = (value: string | undefined) => (value && /^\d+%$/.test(value) ? parseInt(value) : undefined)
const level = (n: number | undefined) => (n === undefined ? K9S.slate : n >= 85 ? K9S.orangeRed : n >= 60 ? K9S.darkOrange : K9S.navajo)

function bar(value: string | undefined, width = 14): JSX.Element {
  const n = pct(value)
  const filled = n === undefined ? 0 : Math.max(n > 0 ? 1 : 0, Math.round((n / 100) * width))
  return (
    <>
      <span style={{ fg: level(n) }}>{"█".repeat(filled)}</span>
      <span style={{ fg: K9S.slate }}>{"░".repeat(width - filled)}</span>
      <span style={{ fg: K9S.white, bold: true }}>{" " + (value ?? "-").padStart(4)}</span>
    </>
  )
}

export function headerLine(input: {
  index: number
  width: number
  context: string
  readOnly: boolean
  /** what to show for the mode when it is more than read-only / read-write, e.g. "read-only (policy)" */
  modeText?: string
  /** "INC-0003  title  ·  open  ·  sev2" while an incident is being worked on */
  incident?: string
  version: string
  cpu?: string
  mem?: string
  numbers: string[]
  app: string
  canGoBack: boolean
  onBack: () => void
  onTheme: () => void
  onExit?: () => void
  /** the chip at the left of the second row; "helmsman" for clusters, "aws" for /cloud */
  name?: string
  /** second row: plain text instead of the CPU / MEM bars (used where there is no cluster load) */
  subline?: string
  /** replaces the `k8s <version>` text */
  detail?: string
}): JSX.Element {
  const centred = (text: string) => " ".repeat(Math.max(0, Math.floor((input.width - text.length) / 2)))
  // Row 0: a back arrow at the left and a theme button at the right, both clickable.
  if (input.index === 0) return <TopButtons input={input} />
  // the fifth row is free: it carries the incident being worked on, so it is never forgotten that what you do is being recorded
  if (input.index === 4)
    return input.incident ? (
      <text wrapMode="none">
        <span>{" ".repeat(Math.max(0, Math.floor((input.width - input.incident.length - 2) / 2)))}</span>
        <span style={{ fg: K9S.darkOrange, bold: true }}>{"● " + input.incident}</span>
      </text>
    ) : (
      <text wrapMode="none"> </text>
    )

  if (input.index === 1) {
    const k8s = input.detail ?? (input.version ? "k8s " + input.version.replace(/-eks.*$/, "") : "")
    const mode = input.modeText ?? (input.readOnly ? "read-only" : "read-write")
    const chip = input.name ?? "helmsman"
    const plain = ` ${chip}   ${input.context}  ${mode}   ${k8s}   v${input.app}`
    return (
      <text wrapMode="none">
        <span>{centred(plain)}</span>
        <span style={{ fg: K9S.black, bg: K9S.orange, bold: true }}>{` ${chip} `}</span>
        <span style={{ fg: K9S.white, bold: true }}>{"  " + input.context}</span>
        <span style={{ fg: input.readOnly ? K9S.darkOrange : K9S.navajo }}>{"  " + mode}</span>
        <span style={{ fg: K9S.slate }}>{"   " + k8s + "   v" + input.app}</span>
      </text>
    )
  }
  if (input.index === 2 && input.subline !== undefined)
    return (
      <text wrapMode="none">
        <span>{centred(input.subline)}</span>
        <span style={{ fg: K9S.slate }}>{input.subline}</span>
      </text>
    )
  if (input.index === 2) {
    const plain = "CPU  " + "x".repeat(14) + "  100%     MEM  " + "x".repeat(14) + "  100%"
    return (
      <text wrapMode="none">
        <span>{centred(plain)}</span>
        <span style={{ fg: K9S.slate }}>{"CPU  "}</span>
        {bar(input.cpu)}
        <span style={{ fg: K9S.slate }}>{"     MEM  "}</span>
        {bar(input.mem)}
      </text>
    )
  }
  const shown = input.numbers.slice(0, 9)
  const plain = shown.map((name, key) => `${key} ${name}   `).join("")
  return (
    <text wrapMode="none">
      <span>{centred(plain)}</span>
      {shown.map((name, key) => (
        <>
          <span style={{ fg: K9S.fuchsia, bold: true }}>{String(key)}</span>
          <span style={{ fg: K9S.white }}>{" " + name}</span>
          <span style={{ fg: K9S.slate }}>{"   "}</span>
        </>
      ))}
    </text>
  )
}

// The table sits on its own panel instead of inside a drawn box: a title bar, rows, and a closing line, all on the
// panel colour, so the page reads as one surface rather than ASCII lines.
export function topBorder(input: { width: number; color: ColorInput; title: JSX.Element; titleLength: number }): JSX.Element {
  return (
    <text wrapMode="none" bg={K9S.panel}>
      <span>{"  "}</span>
      {input.title}
      <span>{" ".repeat(Math.max(0, input.width - 2 - input.titleLength))}</span>
    </text>
  )
}

export function bottomBorder(input: { width: number; color: ColorInput }): JSX.Element {
  return <text wrapMode="none" bg={K9S.panel}>{" ".repeat(input.width)}</text>
}

export function sideLine(input: { color: ColorInput; children: JSX.Element; background?: ColorInput }): JSX.Element {
  return (
    <text wrapMode="none" bg={K9S.panel}>
      <span> </span>
      <span style={{ bg: input.background }}>{input.children}</span>
      <span> </span>
    </text>
  )
}

// The frame title k9s draws: `name(scope)[count]`, then the active filter.
export function frameTitle(input: { name: string; scope: string; count: number; filter?: string }): JSX.Element {
  return (
    <>
      <span style={{ fg: K9S.sky, bold: true }}>{input.name.toUpperCase()}</span>
      <span style={{ fg: K9S.slate }}>{"  "}</span>
      <span style={{ fg: K9S.white }}>{input.scope}</span>
      <span style={{ fg: K9S.slate }}>{"  "}</span>
      <span style={{ fg: K9S.aqua, bold: true }}>{input.count}</span>
      <span style={{ fg: K9S.sea }}>{input.filter ? `  /${input.filter}` : ""}</span>
    </>
  )
}

export function frameTitleLength(input: { name: string; scope: string; count: number; filter?: string }): number {
  return input.name.length + 2 + input.scope.length + 2 + String(input.count).length + (input.filter ? input.filter.length + 3 : 0)
}

// The command / filter line: a slim rounded bar inset from the edges. Half-block rows above and below make the ends
// look rounded and keep it short; a chip names the mode, the suggestion is ghosted after what you typed, and the
// keys that matter sit at the right.
export function promptBox(input: { width: number; prompt: Prompt; hint: string }): JSX.Element {
  const margin = 2
  const width = Math.max(10, input.width - margin * 2)
  const color = input.prompt.kind === ":" ? K9S.aqua : K9S.sea
  const chip = input.prompt.kind === ":" ? " command " : " filter "
  const right = input.prompt.kind === ":" ? "enter run   tab complete   esc cancel " : "enter keep   esc clear "
  const used = 1 + chip.length + 2 + input.prompt.value.length + input.hint.length
  const gap = Math.max(1, width - used - right.length)
  const edge = (glyph: string) => (
    <text wrapMode="none">
      <span>{" ".repeat(margin)}</span>
      <span style={{ fg: K9S.raised, bg: K9S.bg }}>{glyph.repeat(width)}</span>
    </text>
  )
  return (
    <box flexDirection="column" height={3}>
      {edge("▄")}
      <text wrapMode="none">
        <span>{" ".repeat(margin)}</span>
        <span style={{ bg: K9S.raised }}> </span>
        <span style={{ fg: K9S.black, bg: color, bold: true }}>{chip}</span>
        <span style={{ bg: K9S.raised }}>{"  "}</span>
        <span style={{ fg: K9S.white, bg: K9S.raised, bold: true }}>{input.prompt.value}</span>
        <span style={{ fg: K9S.slate, bg: K9S.raised }}>{input.hint}</span>
        <span style={{ bg: K9S.raised }}>{" ".repeat(gap)}</span>
        <span style={{ fg: K9S.slate, bg: K9S.raised }}>{right.slice(0, Math.max(0, width - used - 1))}</span>
      </text>
      {edge("▀")}
    </box>
  )
}

// The trail of screens. With `onPick`, every earlier crumb is clickable and takes you back to that screen.
export function crumbsLine(labels: string[], onPick?: (index: number) => void): JSX.Element {
  if (!onPick)
    return (
      <text wrapMode="none">
        <span> </span>
        {labels.map((label, index) => (
          <>
            <span style={{ fg: index === labels.length - 1 ? K9S.orange : K9S.slate, bold: index === labels.length - 1 }}>{label}</span>
            <span style={{ fg: K9S.slate }}>{index === labels.length - 1 ? "" : "  ›  "}</span>
          </>
        ))}
      </text>
    )
  return (
    <box flexDirection="row" height={1} flexShrink={0}>
      <text wrapMode="none" flexShrink={0}>{" "}</text>
      {labels.map((label, index) => {
        const last = index === labels.length - 1
        return (
          <>
            <text wrapMode="none" flexShrink={0} fg={last ? K9S.orange : K9S.white} attributes={last ? 1 : 0} onMouseUp={last ? undefined : click(() => onPick(index))}>
              {label}
            </text>
            <text wrapMode="none" flexShrink={0} fg={K9S.slate}>{last ? "" : "  ›  "}</text>
          </>
        )
      })}
    </box>
  )
}

export function flashLine(input: { width: number; flash: Flash | undefined }): JSX.Element {
  if (!input.flash) return <text> </text>
  const left = Math.max(0, Math.floor((input.width - input.flash.text.length) / 2))
  return (
    <text wrapMode="none">
      <span>{" ".repeat(left)}</span>
      <span style={{ fg: input.flash.error ? K9S.orangeRed : K9S.navajo, bold: input.flash.error }}>{input.flash.text}</span>
    </text>
  )
}

// back / theme / exit: the one under the pointer is filled with the theme's own selection colours, like a picker row
function TopButtons(props: { input: { width: number; canGoBack: boolean; onBack: () => void; onTheme: () => void; onExit?: () => void } }): JSX.Element {
  const [hot, setHot] = createSignal("")
  const btn = (id: string, label: string, enabled: boolean, run: () => void) => (
    <box
      flexShrink={0}
      backgroundColor={hot() === id && enabled ? theme.primary : undefined}
      onMouseMove={() => hot() !== id && setHot(id)}
      onMouseOver={() => setHot(id)}
      onMouseOut={() => hot() === id && setHot("")}
      onMouseUp={click(() => enabled && run())}>
      <text wrapMode="none" fg={hot() === id && enabled ? theme.selectedListItemText : enabled ? K9S.white : K9S.slate}>
        {label}
      </text>
    </box>
  )
  return (
    <box flexDirection="row" justifyContent="space-between" width={props.input.width} paddingLeft={1} paddingRight={1}>
      {btn("back", " ‹ back ", props.input.canGoBack, props.input.onBack)}
      <box flexDirection="row">
        {btn("theme", " ◐ theme ", true, props.input.onTheme)}
        {props.input.onExit ? btn("exit", " ✕ exit ", true, props.input.onExit) : null}
      </box>
    </box>
  )
}
