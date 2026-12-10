// The position of a scroll thumb in a track, for the vertical bar on the right of a text page and the horizontal one under it.
// Pure, so the arithmetic is tested; app.tsx only draws it.

export type Thumb = { start: number; size: number }

// `track` cells for a content of `total` units of which `visible` show, starting at `offset`. No thumb when everything fits.
export function thumb(total: number, visible: number, offset: number, track: number, maxSize = Infinity): Thumb | undefined {
  if (track <= 0 || total <= visible || visible <= 0) return undefined
  const size = Math.max(1, Math.min(track, maxSize, Math.round((visible / total) * track)))
  const room = track - size
  const max = total - visible
  const start = room <= 0 ? 0 : Math.max(0, Math.min(room, Math.round((Math.min(Math.max(0, offset), max) / max) * room)))
  return { start, size }
}

// Where a click or drag on the track (cell `cell` of `track`) should put the view: the thumb centres on the pointer.
export function offsetAt(total: number, visible: number, track: number, cell: number, maxSize = Infinity): number {
  const t = thumb(total, visible, 0, track, maxSize)
  if (!t) return 0
  const room = track - t.size
  if (room <= 0) return 0
  const start = Math.max(0, Math.min(room, cell - Math.floor(t.size / 2)))
  return Math.round((start / room) * (total - visible))
}

// The title's "first-last/total" for what is on screen, 1-based.
export function position(total: number, visible: number, offset: number): string {
  if (total <= 0) return ""
  const first = Math.min(total, Math.max(0, offset) + 1)
  return `${first}-${Math.min(total, first + visible - 1)}/${total}`
}
