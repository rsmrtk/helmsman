import { createSignal, type JSX } from "solid-js"
import { theme } from "./theme"
import type { ColorInput } from "@opentui/core"
import { PAL } from "./model"
import { click, hold } from "./mouse"

// The drawing half of the hm browsers : the header with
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
const level = (n: number | undefined) => (n === undefined ? PAL.slate : n >= 85 ? PAL.orangeRed : n >= 60 ? PAL.darkOrange : PAL.navajo)

function bar(value: string | undefined, width = 14): JSX.Element {
  const n = pct(value)
  const filled = n === undefined ? 0 : Math.max(n > 0 ? 1 : 0, Math.round((n / 100) * width))
  return (
    <>
      <span style={{ fg: level(n) }}>{"█".repeat(filled)}</span>
      <span style={{ fg: PAL.slate }}>{"░".repeat(width - filled)}</span>
      <span style={{ fg: PAL.white, bold: true }}>{" " + (value ?? "-").padStart(4)}</span>
    </>
  )
}

// The number keys: 0, 1, 2 pick favourites (a namespace, a region), 3 is Sort on every page, and 4..9 carry on with the favourites. So
// favourite number 3 is reached with the key 4, and so on. One place decides it, so the header and the key handlers cannot disagree.
export const SORT_KEY = "3"
export const digitOf = (favourite: number) => (favourite < 3 ? favourite : favourite + 1)
export const favouriteOf = (digit: number): number | undefined => (digit === 3 ? undefined : digit < 3 ? digit : digit - 1)

// What the header says when objects of a release no longer match its chart (nothing when none do): D opens them.
export const driftChip = (n?: number) => (n && n > 0 ? `\u{270e} ${n} drifted` : "")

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
  /** the `3 sort` hint; shown unless a page has nothing to sort */
  sort?: boolean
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
  /** what is wrong right now, on every page: who feels it, what is degraded, what cleared lately */
  cachedAt?: number // the numbers come from the last run, read at this time, until the first read of this run lands
  badge?: { level: "broken" | "degraded" | "recovering" | "healthy"; users: number; degraded: number; cleared: number; clearFor: number }
  /** objects of a release whose value differs from the release's chart: a click on the line opens them */
  drifted?: number
  /** what the cluster has cost since its nodes started, by the user's own rate: an estimate, never the bill */
  cost?: string
  onDrifted?: () => void
}): JSX.Element {
  const centred = (text: string) => " ".repeat(Math.max(0, Math.floor((input.width - text.length) / 2)))
  // Row 0: a back arrow at the left and a theme button at the right, both clickable.
  if (input.index === 0) return <TopButtons input={input} />
  // the fifth row is free: it carries the incident being worked on, so it is never forgotten that what you do is being recorded
  if (input.index === 4)
    return input.incident ? (
      <text wrapMode="none">
        <span>{" ".repeat(Math.max(0, Math.floor((input.width - input.incident.length - 2) / 2)))}</span>
        <span style={{ fg: PAL.darkOrange, bold: true }}>{"● " + input.incident}</span>
      </text>
    ) : (
      <text wrapMode="none"> </text>
    )

  if (input.index === 1) {
    const k8s = input.detail ?? (input.version ? "k8s " + input.version.replace(/-eks.*$/, "") : "")
    const mode = input.modeText ?? (input.readOnly ? "read-only" : "read-write")
    // no logo chip for hm itself; a chip only names a different screen (aws)
    const chip = input.name && input.name !== "helmsman" ? input.name : ""
    const b = input.badge
    // always there once the cluster has been read, so "is something wrong?" never depends on the absence of a mark
    const badge = !b ? "" : b.level === "broken" ? `✖ ${b.users} broken${b.degraded ? `  ▲ ${b.degraded}` : ""}` : b.level === "degraded" ? `▲ ${b.degraded} degraded` : b.level === "recovering" ? `↻ recovering ${Math.round(b.clearFor / 1000)}s` : "● ok"
    const drift = driftChip(input.drifted)
    const cached = input.cachedAt ? `◌ from ${new Date(input.cachedAt).toTimeString().slice(0, 5)}, refreshing` : ""
    const plain = `${chip ? ` ${chip}   ` : ""}${input.context}  ${mode}   ${k8s}   v${input.app}${badge ? "   " + badge : ""}${drift ? "   " + drift : ""}${input.cost ? "   " + input.cost : ""}${cached ? "   " + cached : ""}`
    // Only the drifted chip is clickable: the handler used to sit on the whole row, so a release anywhere on it (the second delivery of a
    // click that started elsewhere, the end of a drag) opened the editor.
    return (
      <box flexDirection="row" flexShrink={0}>
        <text wrapMode="none" flexShrink={0}>
          <span>{centred(plain)}</span>
          {chip ? <span style={{ fg: PAL.black, bg: PAL.orange, bold: true }}>{` ${chip} `}</span> : null}
          <span style={{ fg: PAL.white, bold: true }}>{(chip ? "  " : "") + input.context}</span>
          <span style={{ fg: input.readOnly ? PAL.darkOrange : PAL.navajo }}>{"  " + mode}</span>
          <span style={{ fg: PAL.slate }}>{"   " + k8s + "   v" + input.app}</span>
          {badge ? <span style={{ fg: b!.level === "broken" ? PAL.orangeRed : b!.level === "healthy" ? PAL.navajo : PAL.darkOrange, bold: true }}>{"   " + badge}</span> : null}
          {drift ? <span>{"   "}</span> : null}
        </text>
        {drift ? (
          <text wrapMode="none" flexShrink={0} onMouseUp={input.onDrifted ? click(input.onDrifted) : undefined}>
            <span style={{ fg: PAL.purple, bold: true }}>{drift}</span>
          </text>
        ) : null}
        <text wrapMode="none" flexShrink={0}>
          {input.cost ? <span style={{ fg: PAL.darkOrange }}>{"   " + input.cost}</span> : null}
          {cached ? <span style={{ fg: PAL.slate }}>{"   " + cached}</span> : null}
        </text>
      </box>
    )
  }
  if (input.index === 2 && input.subline !== undefined)
    return (
      <text wrapMode="none">
        <span>{centred(input.subline)}</span>
        <span style={{ fg: PAL.slate }}>{input.subline}</span>
      </text>
    )
  if (input.index === 2) {
    const plain = "CPU  " + "x".repeat(14) + "  100%     MEM  " + "x".repeat(14) + "  100%"
    return (
      <text wrapMode="none">
        <span>{centred(plain)}</span>
        <span style={{ fg: PAL.slate }}>{"CPU  "}</span>
        {bar(input.cpu)}
        <span style={{ fg: PAL.slate }}>{"     MEM  "}</span>
        {bar(input.mem)}
      </text>
    )
  }
  const shown = input.numbers.slice(0, 8).map((name, favourite) => ({ digit: digitOf(favourite), name }))
  if (input.sort !== false) shown.splice(3, 0, { digit: 3, name: "sort" })
  shown.sort((a, b) => a.digit - b.digit)
  const plain = shown.map(({ digit, name }) => `${digit} ${name}   `).join("")
  return (
    <text wrapMode="none">
      <span>{centred(plain)}</span>
      {shown.map(({ digit, name }) => (
        <>
          <span style={{ fg: digit === 3 ? PAL.sky : PAL.fuchsia, bold: true }}>{String(digit)}</span>
          <span style={{ fg: digit === 3 ? PAL.sky : PAL.white }}>{" " + name}</span>
          <span style={{ fg: PAL.slate }}>{"   "}</span>
        </>
      ))}
    </text>
  )
}

// The table sits on its own panel instead of inside a drawn box: a title bar, rows, and a closing line, all on the
// panel colour, so the page reads as one surface rather than ASCII lines.
export function topBorder(input: { width: number; color: ColorInput; title: JSX.Element; titleLength: number }): JSX.Element {
  return (
    <text wrapMode="none" bg={PAL.panel}>
      <span>{"  "}</span>
      {input.title}
      <span>{" ".repeat(Math.max(0, input.width - 2 - input.titleLength))}</span>
    </text>
  )
}

// The line under the page. When a text is wider than the screen it carries the horizontal scrollbar: a thin track and a heavier
// thumb that says how much of the width shows and where. It cannot be selected, and it stays held while the pointer is down.
export function bottomBorder(input: { width: number; color: ColorInput; bar?: { start: number; size: number; onPick?: (cell: number) => void } }): JSX.Element {
  if (!input.bar) return <text wrapMode="none" bg={PAL.panel}>{" ".repeat(input.width)}</text>
  const track = Math.max(0, input.width - 2)
  const { start, size } = input.bar
  const pick = input.bar.onPick
  return (
    <text wrapMode="none" bg={PAL.panel} selectable={false} onMouseDown={(e: any) => pick && hold((m) => pick(m.x - 1), e)}>
      <span> </span>
      <span style={{ fg: PAL.border }}>{"─".repeat(start)}</span>
      <span style={{ fg: PAL.sky, bold: true }}>{"█".repeat(size)}</span>
      <span style={{ fg: PAL.border }}>{"─".repeat(Math.max(0, track - start - size))}</span>
      <span> </span>
    </text>
  )
}

// One line of the page. `bar` puts a cell of the vertical scrollbar in the right margin (a thumb or a piece of track), and
// `onBar` hears a press or a drag in that margin, so the bar can be clicked and dragged.
export function sideLine(input: { color: ColorInput; children: JSX.Element; background?: ColorInput; bar?: { thumb: boolean }; onBar?: (e: any) => void }): JSX.Element {
  if (!input.bar) {
    return (
      <text wrapMode="none" bg={PAL.panel}>
        <span> </span>
        <span style={{ bg: input.background }}>{input.children}</span>
        <span> </span>
      </text>
    )
  }
  // The bar is its own text that cannot be selected: a press on a selectable text starts a selection, and then the drag never reaches the bar.
  // It is three cells wide (the thumb two), and the line gives up the same two cells, so the bar is easy to hit.
  const onBar = input.onBar
  return (
    <box flexDirection="row" height={1} backgroundColor={PAL.panel}>
      <text wrapMode="none" flexGrow={1} flexShrink={1} flexBasis={0} overflow="hidden" bg={PAL.panel}>
        <span> </span>
        <span style={{ bg: input.background }}>{input.children}</span>
      </text>
      <text wrapMode="none" width={4} flexShrink={0} selectable={false} bg={PAL.panel} onMouseDown={(e: any) => onBar && hold(onBar, e)}>
        <span style={{ fg: input.bar.thumb ? PAL.sky : PAL.border, bold: input.bar.thumb }}>{input.bar.thumb ? "  ██" : "   │"}</span>
      </text>
    </box>
  )
}

// The frame title k9s draws: `name(scope)[count]`, then the active filter.
export function frameTitle(input: { name: string; scope: string; count: number; filter?: string }): JSX.Element {
  return (
    <>
      <span style={{ fg: PAL.sky, bold: true }}>{input.name.toUpperCase()}</span>
      <span style={{ fg: PAL.slate }}>{"  "}</span>
      <span style={{ fg: PAL.white }}>{input.scope}</span>
      <span style={{ fg: PAL.slate }}>{"  "}</span>
      <span style={{ fg: PAL.aqua, bold: true }}>{input.count}</span>
      <span style={{ fg: PAL.sea }}>{input.filter ? `  /${input.filter}` : ""}</span>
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
  const color = input.prompt.kind === ":" ? PAL.aqua : PAL.sea
  const chip = input.prompt.kind === ":" ? " command " : " filter "
  const right = input.prompt.kind === ":" ? "enter run   tab complete   esc cancel " : "enter keep   esc clear "
  const used = 1 + chip.length + 2 + input.prompt.value.length + input.hint.length
  const gap = Math.max(1, width - used - right.length)
  const edge = (glyph: string) => (
    <text wrapMode="none">
      <span>{" ".repeat(margin)}</span>
      <span style={{ fg: PAL.raised, bg: PAL.bg }}>{glyph.repeat(width)}</span>
    </text>
  )
  return (
    <box flexDirection="column" height={3}>
      {edge("▄")}
      <text wrapMode="none">
        <span>{" ".repeat(margin)}</span>
        <span style={{ bg: PAL.raised }}> </span>
        <span style={{ fg: PAL.black, bg: color, bold: true }}>{chip}</span>
        <span style={{ bg: PAL.raised }}>{"  "}</span>
        <span style={{ fg: PAL.white, bg: PAL.raised, bold: true }}>{input.prompt.value}</span>
        <span style={{ fg: PAL.slate, bg: PAL.raised }}>{input.hint}</span>
        <span style={{ bg: PAL.raised }}>{" ".repeat(gap)}</span>
        <span style={{ fg: PAL.slate, bg: PAL.raised }}>{right.slice(0, Math.max(0, width - used - 1))}</span>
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
            <span style={{ fg: index === labels.length - 1 ? PAL.orange : PAL.slate, bold: index === labels.length - 1 }}>{label}</span>
            <span style={{ fg: PAL.slate }}>{index === labels.length - 1 ? "" : "  ›  "}</span>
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
            <text wrapMode="none" flexShrink={0} fg={last ? PAL.orange : PAL.white} attributes={last ? 1 : 0} onMouseUp={last ? undefined : click(() => onPick(index))}>
              {label}
            </text>
            <text wrapMode="none" flexShrink={0} fg={PAL.slate}>{last ? "" : "  ›  "}</text>
          </>
        )
      })}
    </box>
  )
}

export function flashLine(input: { width: number; flash: Flash | undefined; hints?: { key: string; desc: string }[] }): JSX.Element {
  // with nothing to say, the line shows the keys of this page
  if (!input.flash && input.hints?.length) {
    const plain = input.hints.map((h) => `${h.key} ${h.desc}`).join("   ")
    const left = Math.max(0, Math.floor((input.width - plain.length) / 2))
    return (
      <text wrapMode="none">
        <span>{" ".repeat(left)}</span>
        {input.hints.map((h, i) => (
          <>
            <span style={{ fg: PAL.dodger, bold: true }}>{h.key}</span>
            <span style={{ fg: PAL.slate }}>{" " + h.desc + (i < input.hints!.length - 1 ? "   " : "")}</span>
          </>
        ))}
      </text>
    )
  }
  if (!input.flash) return <text> </text>
  const left = Math.max(0, Math.floor((input.width - input.flash.text.length) / 2))
  return (
    <text wrapMode="none">
      <span>{" ".repeat(left)}</span>
      <span style={{ fg: input.flash.error ? PAL.orangeRed : PAL.navajo, bold: input.flash.error }}>{input.flash.text}</span>
    </text>
  )
}

// A button like back and theme: filled with the theme's selection colours while the pointer is over it, and it answers a click.
export function ChipButton(props: { label: string; onClick: () => void }): JSX.Element {
  const [hot, setHot] = createSignal(false)
  return (
    <box
      flexShrink={0}
      backgroundColor={hot() ? theme.primary : undefined}
      onMouseMove={() => !hot() && setHot(true)}
      onMouseOver={() => setHot(true)}
      onMouseOut={() => setHot(false)}
      onMouseUp={click(props.onClick)}>
      <text wrapMode="none" fg={hot() ? theme.selectedListItemText : PAL.white}>
        {` ${props.label} `}
      </text>
    </box>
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
      <text wrapMode="none" fg={hot() === id && enabled ? theme.selectedListItemText : enabled ? PAL.white : PAL.slate}>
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
