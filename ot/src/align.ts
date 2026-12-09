// kubectl describe lines up each block of `Key:   value` lines on its own, so one page has the values at three different
// columns. This puts every top-level key and its value on one column for the whole page, and moves the continuation lines
// of a value (the second label under Labels:) along with it, so nothing that belonged together comes apart.

const KEY = /^([A-Za-z][^:\n]*?):(\s+)(\S.*)$/

export function alignDescribe(text: string): string {
  const lines = text.split("\n")
  const keys = lines.map((l) => KEY.exec(l))
  const widths = keys.filter((m): m is RegExpExecArray => !!m).map((m) => m[1]!.length + 1)
  if (widths.length < 2) return text
  const col = Math.min(Math.max(...widths) + 2, 32)
  const out: string[] = []
  let delta = 0 // how far the value of the key line above moved; its continuation lines move with it
  let oldCol = 0
  for (let i = 0; i < lines.length; i++) {
    const m = keys[i]
    const line = lines[i]!
    if (m) {
      const key = m[1]!
      oldCol = key.length + 1 + m[2]!.length
      const valueCol = key.length + 1 + Math.max(2, col - key.length - 1)
      delta = valueCol - oldCol
      out.push(`${key}:${" ".repeat(Math.max(2, col - key.length - 1))}${m[3]}`)
      continue
    }
    const indent = /^ */.exec(line)![0].length
    if (line.trim() && indent >= oldCol && indent > 0 && delta !== 0) out.push(" ".repeat(Math.max(0, indent + delta)) + line.trimStart())
    else {
      if (!line.trim() || indent === 0) delta = 0
      out.push(line)
    }
  }
  return out.join("\n")
}
