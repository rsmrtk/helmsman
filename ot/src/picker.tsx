import { createMemo, createSignal, For, Show, type JSX } from "solid-js"
import { RGBA, TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import { theme } from "./theme"
import { click, once } from "./mouse"
import { smoothCursor } from "./smooth-scroll"

// A pop-up list over whatever is on screen: dimmed backdrop, a panel with the title and "esc", a search field, grouped
// rows with the highlighted one filled, and a footer of hints. It is the one shape every picker in hm takes (the
// commands window behind `?`, the theme list), so they all look and behave alike.

export type PickerItem<T> = {
  title: string
  value: T
  category?: string
  /** right-hand text, usually the key that does the same thing */
  footer?: string
  /** marks the current choice with a dot and starts the highlight there */
  current?: boolean
}

function _unused_subsequence(query: string, text: string): boolean {
  let at = 0
  for (const ch of query) {
    at = text.indexOf(ch, at)
    if (at < 0) return false
    at++
  }
  return true
}

export function Picker<T>(props: {
  title: string
  items: PickerItem<T>[]
  placeholder?: string
  footer?: JSX.Element
  onSelect: (item: PickerItem<T>) => void
  onClose: () => void
  /** Enter with text nothing matches, or text with arguments: hand the raw query back */
  onRaw?: (query: string) => void
  /** a typed word that must run as typed even when the list has a looser match (an alias of your own) */
  preferRaw?: (query: string) => boolean
  /** called as the highlight moves (a live preview) */
  onMove?: (item: PickerItem<T>) => void
}) {
  const dimensions = useTerminalDimensions()
  // a list row picked by a mouse whose release arrives twice must still pick once
  const select = once((item: PickerItem<T>) => props.onSelect(item))
  const close = once(() => props.onClose())
  const [escHot, setEscHot] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [index, setIndex] = createSignal(Math.max(0, props.items.findIndex((item) => item.current)))
  let scroll: ScrollBoxRenderable | undefined

  // Typing narrows to what contains the text (the title, or the key / alias shown on the right), best matches first:
  // starts-with, then word starts, then anywhere. The group headings drop away while searching.
  const filtered = createMemo(() => {
    const q = query().toLowerCase().replace(/^:/, "")
    if (!q) return props.items
    const rank = (item: PickerItem<T>) => {
      const title = item.title.toLowerCase()
      const key = (item.footer ?? "").toLowerCase().replace(/^:/, "")
      if (key === q || title === q) return 0
      if (title.startsWith(q) || key.startsWith(q)) return 1
      if (title.split(/[\s-]+/).some((word) => word.startsWith(q))) return 2
      if (title.includes(q) || key.includes(q)) return 3
      return 99
    }
    return props.items
      .map((item) => ({ item: { ...item, category: undefined }, score: rank(item) }))
      .filter((entry) => entry.score < 99)
      .sort((a, b) => a.score - b.score)
      .map((entry) => entry.item)
  })
  const move = (next: number) => {
    const at = Math.max(0, Math.min(next, filtered().length - 1))
    setIndex(at)
    const item = filtered()[at]
    if (item) props.onMove?.(item)
    // keep the highlighted row inside the visible window: its line counts the rows and group headings above it
    if (scroll) {
      const upto = filtered().slice(0, at + 1)
      const line = upto.length - 1 + new Set(upto.map((i) => i.category)).size + (upto.length > 0 && upto[0]!.category ? 0 : 0)
      if (line < scroll.scrollTop) scroll.scrollTo(Math.max(0, line - 1))
      else if (line >= scroll.scrollTop + scroll.height) scroll.scrollTo(line - scroll.height + 1)
    }
  }

  useKeyboard((evt) => {
    evt.preventDefault()
    evt.stopPropagation()
    if (evt.name === "escape") return close()
    if (evt.name === "return") {
      const q = query().trim()
      const item = filtered()[index()]
      if (props.onRaw && q && (!item || /\s/.test(q) || props.preferRaw?.(q))) return props.onRaw(q)
      return item && select(item)
    }
    if (evt.name === "down" || (evt.ctrl && evt.name === "n") || (evt.name === "tab" && !evt.shift)) return move(index() + 1)
    if (evt.name === "up" || (evt.ctrl && evt.name === "p") || (evt.name === "tab" && evt.shift)) return move(index() - 1)
    if (evt.name === "pagedown") return move(index() + 8)
    if (evt.name === "pageup") return move(index() - 8)
    if (evt.name === "backspace") {
      setQuery((value) => value.slice(0, -1))
      return setIndex(0)
    }
    if (evt.ctrl && evt.name === "u") {
      setQuery("")
      return setIndex(0)
    }
    const typed = evt.sequence
    if (!evt.ctrl && !evt.meta && typed && typed.length === 1 && typed >= " ") {
      setQuery((value) => value + typed)
      setIndex(0)
    }
  })

  const groups = createMemo(() => {
    const out: [string | undefined, PickerItem<T>[]][] = []
    for (const item of filtered()) {
      const last = out.at(-1)
      if (last && last[0] === item.category) last[1].push(item)
      else out.push([item.category, [item]])
    }
    return out
  })
  const height = () => Math.max(4, Math.min(Math.floor(dimensions().height / 2), 18))
  const width = () => Math.min(64, dimensions().width - 4)

  // the wheel scrolls THIS list (with the same glide as everywhere); nothing behind the pop-up hears it
  const wheel = smoothCursor((delta: number) => move(index() + delta))
  return (
    <box
      position="absolute"
      zIndex={3000}
      onMouseScroll={(e: { stopPropagation?: () => void }) => {
        e.stopPropagation?.()
        wheel(e as never)
      }}
      left={0}
      top={0}
      width={dimensions().width}
      height={dimensions().height}
      alignItems="center"
      paddingTop={Math.floor(dimensions().height / 4)}
      backgroundColor={RGBA.fromInts(0, 0, 0, 150)}
      onMouseUp={click(() => close())}
    >
      <box width={width()} backgroundColor={theme.backgroundPanel} paddingTop={1} onMouseUp={(event: { stopPropagation?: () => void }) => event.stopPropagation?.()}>
        <box paddingLeft={4} paddingRight={4} paddingBottom={1}>
          <box flexDirection="row" justifyContent="space-between">
            <text fg={theme.text} attributes={TextAttributes.BOLD}>
              {props.title}
            </text>
            <box
              flexShrink={0}
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={escHot() ? theme.primary : undefined}
              onMouseMove={() => !escHot() && setEscHot(true)}
              onMouseOver={() => setEscHot(true)}
              onMouseOut={() => setEscHot(false)}
              onMouseUp={click(() => close())}
            >
              <text wrapMode="none" fg={escHot() ? theme.selectedListItemText : theme.textMuted}>
                esc
              </text>
            </box>
          </box>
          <box paddingTop={1} flexDirection="row">
            <text fg={query() ? theme.text : theme.textMuted}>{query() || props.placeholder || "Search"}</text>
            <text fg={theme.primary}>▏</text>
          </box>
        </box>
        <box flexGrow={1} flexShrink={1}>
          <Show
            when={filtered().length}
            fallback={
              <box paddingLeft={4} paddingRight={4} paddingTop={1}>
                <text fg={theme.textMuted}>No results found</text>
              </box>
            }
          >
            <scrollbox paddingLeft={1} paddingRight={1} scrollbarOptions={{ visible: false }} height={Math.min(height(), filtered().length + groups().filter(([c]) => c).length * 2 - (groups()[0]?.[0] ? 1 : 0))} ref={(r: ScrollBoxRenderable) => {
                scroll = r
                // start with the current choice in view, not the top of a long list
                setTimeout(() => !r.isDestroyed && index() > 0 && move(index()), 1)
              }}>
              <For each={groups()}>
                {([category, options], groupIndex) => (
                  <>
                    <Show when={category}>
                      <box paddingTop={groupIndex() > 0 ? 1 : 0} paddingLeft={3}>
                        <text fg={theme.accent} attributes={TextAttributes.BOLD}>
                          {category}
                        </text>
                      </box>
                    </Show>
                    <For each={options}>
                      {(item) => {
                        const active = () => filtered()[index()] === item
                        return (
                          <box
                            flexDirection="row"
                            paddingLeft={item.current ? 1 : 3}
                            paddingRight={3}
                            gap={1}
                            onMouseMove={() => index() !== filtered().indexOf(item) && move(filtered().indexOf(item))}
                            onMouseUp={click(() => select(item))}
                            backgroundColor={active() ? theme.primary : RGBA.fromInts(0, 0, 0, 0)}>
                            <Show when={item.current}>
                              <text fg={active() ? theme.selectedListItemText : theme.primary}>●</text>
                            </Show>
                            <text flexGrow={1} flexShrink={1} wrapMode="none" fg={active() ? theme.selectedListItemText : theme.text} attributes={active() ? TextAttributes.BOLD : undefined}>
                              {item.title}
                            </text>
                            <Show when={item.footer}>
                              <text flexShrink={0} fg={active() ? theme.selectedListItemText : theme.textMuted}>
                                {item.footer}
                              </text>
                            </Show>
                          </box>
                        )
                      }}
                    </For>
                  </>
                )}
              </For>
            </scrollbox>
          </Show>
        </box>
        <box paddingRight={2} paddingLeft={4} paddingBottom={1} flexDirection="row" gap={2} flexShrink={0}>
          {props.footer ?? (
            <>
              <text fg={theme.text}>
                ↑↓ <span style={{ fg: theme.textMuted }}>move</span>
              </text>
              <text fg={theme.text}>
                enter <span style={{ fg: theme.textMuted }}>select</span>
              </text>
            </>
          )}
        </box>
      </box>
    </box>
  )
}
