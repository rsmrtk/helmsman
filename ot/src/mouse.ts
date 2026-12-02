// One way to react to a click, for every clickable thing in helmsman.
//
// A real mouse moves a cell while the button is down, and then OpenTUI delivers the release twice: once to the element it
// captured and once to the element under the pointer. A handler that opens a pop-up, starts a port-forward or picks a list
// row must run once, so a click is: the left button only, once per press, and the event stops here.

type Ev = { button?: number; stopPropagation?: () => void; type?: string }

let last = 0
export function click(run: () => void): (event: Ev) => void {
  return (event) => {
    if (event.button !== undefined && event.button !== 0) return
    event.stopPropagation?.()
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
