import { createSignal, For, type JSX } from "solid-js"
import { RGBA, TextAttributes } from "@opentui/core"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import { theme } from "./theme"
import { click, once } from "./mouse"
import { toneOf } from "./fleet"
import type { Level } from "./blast"

// "Are you sure?" with what the change will touch. The same panel as the other pop-ups; Enter, y / n, the arrow keys and the
// mouse all do the same thing. When the impact is high the answer starts on Cancel, so a reflex Enter cannot confirm it.

export type ConfirmProps = {
  title: string
  subtitle?: string
  lines: string[]
  level: Level
  yes: string
  onYes: () => void
  onNo: () => void
}

export function Confirm(props: ConfirmProps): JSX.Element {
  const dimensions = useTerminalDimensions()
  const [choice, setChoice] = createSignal<"yes" | "no">(props.level === "high" ? "no" : "yes")
  const yes = once(() => props.onYes())
  const no = once(() => props.onNo())
  const accent = () => (props.level === "high" ? theme.error : props.level === "medium" ? theme.warning : theme.success)
  const tone = (t: string) => (t === "ok" ? theme.success : t === "warn" ? theme.warning : t === "error" ? theme.error : theme.textMuted)

  useKeyboard((evt) => {
    evt.preventDefault()
    evt.stopPropagation()
    if (evt.name === "escape" || evt.sequence === "n" || evt.sequence === "N") return no()
    if (evt.sequence === "y" || evt.sequence === "Y") return yes()
    if (evt.name === "left" || evt.name === "right" || evt.name === "tab" || evt.name === "h" || evt.name === "l") return setChoice((c) => (c === "yes" ? "no" : "yes"))
    if (evt.name === "return") return choice() === "yes" ? yes() : no()
  })

  const width = () => Math.min(76, dimensions().width - 4)
  const button = (which: "yes" | "no", label: string, run: () => void) => {
    const active = () => choice() === which
    return (
      <box
        paddingLeft={2}
        paddingRight={2}
        backgroundColor={active() ? (which === "yes" ? accent() : theme.primary) : theme.backgroundElement}
        onMouseMove={() => setChoice(which)}
        onMouseUp={click(run)}
      >
        <text fg={active() ? theme.selectedListItemText : theme.text} attributes={active() ? TextAttributes.BOLD : undefined}>
          {label}
        </text>
      </box>
    )
  }

  return (
    <box
      position="absolute"
      zIndex={3500}
      left={0}
      top={0}
      width={dimensions().width}
      height={dimensions().height}
      alignItems="center"
      paddingTop={Math.max(1, Math.floor(dimensions().height / 5))}
      backgroundColor={RGBA.fromInts(0, 0, 0, 150)}
      onMouseUp={click(() => no())}
    >
      <box width={width()} backgroundColor={theme.backgroundPanel} paddingTop={1} paddingBottom={1} paddingLeft={4} paddingRight={4} onMouseUp={(e: { stopPropagation?: () => void }) => e.stopPropagation?.()}>
        <box flexDirection="row" justifyContent="space-between">
          <text fg={accent()} attributes={TextAttributes.BOLD}>
            {props.title}
          </text>
          <text fg={theme.textMuted}>{props.level} impact</text>
        </box>
        {props.subtitle ? (
          <box paddingTop={1}>
            <text fg={theme.text} wrapMode="word">
              {props.subtitle}
            </text>
          </box>
        ) : null}
        <box paddingTop={1} flexDirection="column">
          <For each={props.lines}>
            {(line) => {
              const { tone: t, text } = toneOf(line)
              return (
                <text fg={tone(t)} wrapMode="word">
                  {text}
                </text>
              )
            }}
          </For>
        </box>
        <box paddingTop={1} flexDirection="row" gap={2}>
          {button("yes", props.yes, yes)}
          {button("no", "Cancel", no)}
          <text fg={theme.textMuted}>{"   y / n · ←→ · enter"}</text>
        </box>
      </box>
    </box>
  )
}
