// The Data section of `kubectl describe secret`: one `key:   N bytes` line per key, never a value. The page puts a Show button
// next to each of them; this finds the lines and says what to draw when a value has been revealed.

const DATA_LINE = /^([A-Za-z0-9_.\-/]+):(\s+)(\d+) bytes$/

export type DataLine = { key: string; bytes: number }

// Only lines under "Data" and its ==== rule count, so a label such as `Type:  Opaque` is never taken for a key.
export function dataLines(text: string): Map<number, DataLine> {
  const out = new Map<number, DataLine>()
  const lines = text.split("\n")
  let inData = false
  lines.forEach((line, i) => {
    if (line.trim() === "Data" && /^=+$/.test((lines[i + 1] ?? "").trim())) inData = true
    else if (inData) {
      const m = DATA_LINE.exec(line)
      if (m) out.set(i, { key: m[1]!, bytes: Number(m[3]) })
      else if (line.trim() && !/^=+$/.test(line.trim())) inData = false
    }
  })
  return out
}

// What the line shows: the size when hidden, the value when shown (one line, with a note when it has more), cut to fit.
export function valueText(bytes: number, value: string | undefined, room: number): string {
  if (value === undefined) return `${bytes} bytes`
  const rows = value.replace(/\r/g, "").split("\n")
  const first = rows[0] ?? ""
  const note = rows.length > 1 ? `  (+${rows.length - 1} more lines: x on the list shows all)` : ""
  const text = first + note
  return text.length > room ? text.slice(0, Math.max(0, room - 1)) + "…" : text
}
