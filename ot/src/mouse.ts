// One way to react to a click, for every clickable thing in helmsman.
//
// A real mouse moves a cell while the button is down, and then OpenTUI delivers the release twice: once to the element it
// captured and once to the element under the pointer. A handler that opens a pop-up, starts a port-forward or picks a list
// row must run once, so a click is: the left button only, once per press, and the event stops here.

type Ev = { button?: number; stopPropagation?: () => void; type?: string }

let last = 0

// A scrollbar drag ends wherever the pointer is: over a clickable crumb that release would be a click and send the page back.
// Bars call grabbed() on every press and drag, and click() ignores releases for a moment after.
let grabUntil = 0
export const grabbed = () => void (grabUntil = Date.now() + 400)

// A bar is held from the press to the release, wherever the pointer goes meanwhile (a slow drag leaves its one-cell track at once).
// The bar says what to do with the pointer; the root of the page feeds it every drag and lets go on the release.
let held: ((e: any) => void) | undefined
let patched = false
export function hold(move: (e: any) => void, e: any) {
  held = move
  drag(e)
}
export function drag(e: any): boolean {
  if (!held) return false
  grabbed()
  e.preventDefault?.()
  e.stopPropagation?.()
  held(e)
  return true
}

// While a bar is held every drag goes to it straight from the renderer. Events that travel through the page's elements are lost when the
// element under the press is replaced (a live log redraws its lines ten times a second), so the drag would stop at once.
export function captureBars(renderer: any) {
  if (patched || typeof renderer?.processSingleMouseEvent !== "function") return
  patched = true
  const original = renderer.processSingleMouseEvent.bind(renderer)
  renderer.processSingleMouseEvent = (event: any) => {
    if (held && event.type === "drag") {
      grabbed()
      held(event)
      renderer.requestRender?.()
      return true
    }
    if (held && event.type === "up") release()
    return original(event)
  }
}
// for tests: a bar test must not leave the click guard on for the next test file
export const ungrab = () => void (grabUntil = 0)
// for tests: the click guards are module state, so a test that clicks must not leave them set for the next test file
export const resetClicks = () => {
  last = 0
  grabUntil = 0
  held = undefined
}

export function release() {
  if (held) grabbed()
  held = undefined
}
export function click(run: () => void): (event: Ev) => void {
  return (event) => {
    if (event.button !== undefined && event.button !== 0) return
    event.stopPropagation?.()
    if (Date.now() < grabUntil) return
    const now = Date.now()
    if (now - last < 250) return // the second delivery of the same release
    last = now
    run()
  }
}

// a handler that must fire only once for as long as its screen lives (picking a list row)
export function once<T extends unknown[]>(run: (...args: T) => void): (...args: T) => void {
  let done = false
  return (...args) => {
    if (done) return
    done = true
    run(...args)
  }
}
