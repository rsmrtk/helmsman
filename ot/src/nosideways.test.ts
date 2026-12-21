import { expect, test } from "bun:test"
import { disableSidewaysScroll } from "./nosideways"

// a stand-in for a text renderable: handleScroll as OpenTUI writes it
const proto = {
  handleScroll(this: any, event: any) {
    const { direction, delta } = event.scroll
    if (direction === "up") this.scrollY -= delta
    else if (direction === "down") this.scrollY += delta
    if (this._wrapMode === "none") {
      if (direction === "left") this.scrollX -= delta
      else if (direction === "right") this.scrollX += delta
    }
  },
}

test("a horizontal swipe no longer moves a non-wrapping text; vertical scrolling still does", () => {
  disableSidewaysScroll(proto)
  const text: any = Object.create(proto)
  Object.assign(text, { _wrapMode: "none", scrollX: 5, scrollY: 2 })
  text.handleScroll({ scroll: { direction: "right", delta: 3 } })
  text.handleScroll({ scroll: { direction: "left", delta: 9 } })
  expect(text.scrollX).toBe(5)
  text.handleScroll({ scroll: { direction: "down", delta: 4 } })
  text.handleScroll({ scroll: { direction: "up", delta: 1 } })
  expect(text.scrollY).toBe(5)
})
