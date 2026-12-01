import type { JSX } from "solid-js"
import type { ColorInput } from "@opentui/core"
import { hm } from "./logo"
import { K9S } from "./model"

// The drawing half of the k9s-style browsers : the header with
// its hotkey menu and logo, the frame, the prompt, the crumbs and the flash
// line. Pure functions of their arguments — each browser keeps its own state
// and calls these from inside its JSX so they stay reactive.

export const HEADER_ROWS = 7
export const MENU_ROWS = 6

export type Hotkey = { key: string; desc: string }
export type Flash = { text: string; error?: boolean }
export type Prompt = { kind: ":" | "/"; value: string }

// The header logo is the HM art; the shadow strokes
// are drawn a shade darker than the solid blocks.
const LOGO = hm

function logoRuns(line: string): JSX.Element[] {
  return (line.match(/█+|[^█]+/g) ?? []).map((run) => <span style={{ fg: run.includes("█") ? K9S.orange : K9S.logoShadow, bold: true }}>{run}</span>)
}

export function clip(text: string, width: number): string {
  if (width <= 0) return ""
  return text.length > width ? text.slice(0, Math.max(0, width - 1)) + "…" : text
}

export function pad(text: string, width: number, right = false): string {
  const cut = clip(text, width)
  return right ? cut.padStart(width) : cut.padEnd(width)
}

// One of the seven header lines: info labels on the left, namespace-style
// number keys, the hotkey menu in columns of six, the logo when there is room.
// One of the seven header lines: what you are connected to on the left, the namespace number keys beside it, the logo
// when there is room. No command list here: Enter on a row opens an actions menu, `?` lists every key.
export function headerLine(input: {
  index: number
  width: number
  labels: [string, string][]
  numbers: string[]
  numberWidth?: number
  menu?: Hotkey[]
}): JSX.Element {
  const left = input.labels[input.index]
  const leftWidth = 42
  const numberWidth = input.numberWidth ?? 14
  const number = input.numbers.map((name, key) => ({ name, key })).slice(0, MENU_ROWS)[input.index]
  const logoWidth = LOGO[0]!.length
  const showLogo = input.width >= leftWidth + 5 + numberWidth + logoWidth + 4
  const fill = input.width - leftWidth - 5 - numberWidth - (showLogo ? logoWidth + 1 : 0)
  return (
    <text wrapMode="none">
      <span style={{ fg: K9S.slate }}>{pad(left?.[0] ?? "", 10)}</span>
      <span style={{ fg: K9S.white, bold: true }}>{pad(left?.[1] ?? "", leftWidth - 10)}</span>
      <span style={{ fg: K9S.fuchsia, bold: true }}>{pad(number ? `<${number.key}>` : "", 5)}</span>
      <span style={{ fg: K9S.white }}>{pad(number ? number.name : "", numberWidth)}</span>
      <span>{" ".repeat(Math.max(0, fill))}</span>
      {showLogo ? logoRuns(LOGO[input.index] ?? "") : ""}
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

export function promptBox(input: { width: number; prompt: Prompt; hint: string }): JSX.Element {
  const inner = input.width - 2
  const color = input.prompt.kind === ":" ? K9S.aqua : K9S.sea
  return (
    <box flexDirection="column" height={3}>
      <text wrapMode="none" bg={K9S.raised}>{" ".repeat(input.width)}</text>
      <text wrapMode="none" bg={K9S.raised}>
        <span style={{ fg: color, bold: true }}>{input.prompt.kind === ":" ? "  ❯ " : "  ⌕ "}</span>
        <span style={{ fg: K9S.white, bold: true }}>{input.prompt.value}</span>
        <span style={{ fg: K9S.slate }}>{input.hint}</span>
        <span>{" ".repeat(Math.max(0, inner - 2 - input.prompt.value.length - input.hint.length))}</span>
      </text>
      <text wrapMode="none" bg={K9S.raised}>{" ".repeat(input.width)}</text>
    </box>
  )
}

export function crumbsLine(labels: string[]): JSX.Element {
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
