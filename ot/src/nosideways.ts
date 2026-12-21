import { TextBufferRenderable } from "@opentui/core"

// OpenTUI lets every <text wrapMode="none"> scroll its own content sideways on a horizontal swipe (scrollX += delta), whatever the
// page does. In a log that wraps, or any page with nothing to scroll, that moved only the one row under the pointer: it slid out of line
// with the rest. hm scrolls sideways itself (the page's hscroll slices every line the same amount), so the renderable's own sideways
// scroll is turned off. Up and down are left as they were.
type Scroll = { scroll?: { direction?: string } }

export function disableSidewaysScroll(proto: { handleScroll: (event: Scroll) => void } = TextBufferRenderable.prototype as any): void {
  const original = proto.handleScroll
  proto.handleScroll = function (this: unknown, event: Scroll) {
    const direction = event?.scroll?.direction
    if (direction === "left" || direction === "right") return
    original.call(this, event)
  }
}
