import { MacOSScrollAccel, type ScrollBoxRenderable } from "@opentui/core"

// A terminal can only move whole lines, so "smooth" means many small steps: the wheel sets a target and an
// ease-out animation walks the view there at ~60fps instead of jumping a few lines per notch. Fast flicks
// accelerate (macOS-style curve) and the glide continues after the wheel stops.
const FRAME_MS = 16
const EASE = 0.08
const LINES_PER_NOTCH = 1.5

export function smoothWheel(box: ScrollBoxRenderable) {
  const accel = new MacOSScrollAccel()
  const original = (box as any).onMouseEvent.bind(box) as (event: any) => void
  let target = 0
  let carry = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let height = 0

  const max = () => Math.max(0, box.scrollHeight - box.height)
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = undefined
  }

  const frame = () => {
    if (box.isDestroyed) return stop()
    // The content grew or shrank while we glided (a streaming answer, a tool result). The target was computed for the old
    // height; chasing it fights the sticky-bottom logic and the view jumps up and down. Finish at the nearest valid line and
    // let the box's own sticky scroll take over.
    if (box.scrollHeight !== height) {
      target = Math.max(0, Math.min(max(), target))
      stop()
      return
    }
    const remaining = target - box.scrollTop
    if (Math.abs(remaining) < 1.5) {
      if (remaining !== 0) box.scrollTop = target
      return stop()
    }
    carry += remaining * EASE
    const whole = Math.trunc(carry)
    if (whole === 0) {
      // Too slow to move a whole line this frame: nudge so the glide never stalls half a line short.
      carry = Math.sign(remaining) * 1
    }
    const step = Math.trunc(carry)
    carry -= step
    if (step !== 0) box.scrollTop = Math.max(0, Math.min(max(), box.scrollTop + step))
    ;(box as any).syncManualScrollState?.()
  }

  ;(box as any).onMouseEvent = (event: any) => {
    const dir = event?.type === "scroll" ? event.scroll?.direction : undefined
    if (dir !== "up" && dir !== "down") return original(event)
    if (!timer) {
      target = box.scrollTop
      carry = 0
    }
    height = box.scrollHeight
    const notch = (event.scroll?.delta ?? 1) * LINES_PER_NOTCH * accel.tick(Date.now())
    target = Math.max(0, Math.min(max(), target + (dir === "down" ? notch : -notch)))
    timer ??= setInterval(frame, FRAME_MS)
  }
}

// Same glide for the k9s-style pages (/clusters, /cloud), where the wheel moves a cursor instead of a scrollbox:
// the wheel adds to a pending line count and every frame spends a share of it, so a flick keeps coasting.
export function smoothCursor(move: (delta: number) => void) {
  const accel = new MacOSScrollAccel()
  let pending = 0
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = undefined
    pending = 0
    carry = 0
  }
  let carry = 0
  const frame = () => {
    if (Math.abs(pending) < 0.05) {
      const rest = Math.round(carry)
      stop()
      if (rest !== 0) move(rest)
      return
    }
    // Spend a fraction of what is left; sub-line remainders accumulate so slow tails stay fluid.
    const share = pending * EASE
    pending -= share
    carry += share
    const step = Math.trunc(carry)
    if (step !== 0) {
      carry -= step
      move(step)
    }
  }
  return (event: any) => {
    const direction = event?.scroll?.direction
    if (direction !== "up" && direction !== "down") return
    event.stopPropagation?.()
    const notch = Math.max(1, event.scroll?.delta ?? 1) * 2 * accel.tick(Date.now())
    pending += direction === "down" ? notch : -notch
    timer ??= setInterval(frame, FRAME_MS)
  }
}
