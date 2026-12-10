// A structured log line (pino, bunyan, zap, logrus: one JSON object per line) is half a screen of keys. This reads the few that matter, in the order
// the eye wants them: time, level, what happened, then the rest as key=value. Anything that is not such a JSON line passes through untouched.
// Pure, so it is tested; app.tsx only maps the lines of a logs page and colours them by level.

const LEVELS: Record<number, string> = { 10: "TRACE", 20: "DEBUG", 30: "INFO", 40: "WARN", 50: "ERROR", 60: "FATAL" }
const NOISE = new Set(["time", "timestamp", "ts", "level", "severity", "lvl", "msg", "message", "pid", "hostname", "v", "trace_flags", "span_id", "name", "service"])
const SHORT = new Set(["reqId", "request_id", "trace_id", "span_id"])

export type Level = "ERROR" | "WARN" | "DEBUG" | "INFO"

function levelName(raw: unknown): string | undefined {
  if (typeof raw === "number") return LEVELS[raw] ?? (raw >= 50 ? "ERROR" : raw >= 40 ? "WARN" : "INFO")
  if (typeof raw !== "string") return undefined
  const up = raw.toUpperCase()
  return up === "WARNING" ? "WARN" : up === "CRITICAL" || up === "PANIC" ? "FATAL" : up
}

function clock(raw: unknown): string {
  const date = typeof raw === "number" ? new Date(raw > 1e12 ? raw : raw * 1000) : typeof raw === "string" ? new Date(raw) : undefined
  if (!date || Number.isNaN(date.getTime())) return ""
  return date.toISOString().slice(11, 23)
}

const show = (key: string, value: unknown): string => {
  if (value === null || value === undefined) return ""
  let text = typeof value === "string" ? value : JSON.stringify(value)
  if (SHORT.has(key) && text.length > 12) text = text.slice(0, 8) // ids: the start finds the request, the rest is noise on screen
  return `${key}=${/\s/.test(text) ? JSON.stringify(text) : text}`
}

// `{"level":50,...}` becomes `18:12:44.928 ERROR checkout POST /api/reservations status=400 ...`. A line from `--timestamps` or `[container]`
// keeps its prefix, so a merged page still reads left to right.
export function formatLogLine(line: string): string {
  const prefix = /^((?:\[[^\]]+\] )?)(.*)$/s.exec(line)!
  const body = prefix[2]!
  if (!body.startsWith("{") || !body.endsWith("}")) return line
  let o: any
  try {
    o = JSON.parse(body)
  } catch {
    return line
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return line
  const level = levelName(o.level ?? o.severity ?? o.lvl)
  const time = clock(o.time ?? o.timestamp ?? o.ts)
  if (!level && !time && o.msg === undefined && o.message === undefined) return line // some other JSON: leave it
  const what = String(o.msg ?? o.message ?? o.operation ?? "")
  const err = o.err ?? o.error
  const errText = err && typeof err === "object" ? [err.type ?? err.name, err.message].filter(Boolean).join(": ") : typeof err === "string" ? err : ""
  const rest = Object.entries(o)
    .filter(([key]) => !NOISE.has(key) && key !== "err" && key !== "error" && !(o.msg === undefined && o.message === undefined && key === "operation"))
    .map(([key, value]) => show(key, value))
    .filter(Boolean)
  const head = [time, (level ?? "").padEnd(5), o.service ? String(o.service) : ""].filter((part, i) => part || i === 1).join(" ")
  return `${prefix[1]}${[head, what, errText ? `err: ${errText}` : "", ...rest].filter(Boolean).join(" ")}`.replace(/ {2,}/g, " ")
}

// the level a formatted (or plain) line carries, for its colour
export function levelOf(line: string): Level | undefined {
  const m = /^(?:\[[^\]]+\] )?(?:[\d:.]+ )?(FATAL|ERROR|WARN|WARNING|DEBUG|TRACE)\b/.exec(line)
  if (!m) return /\b(level=error|\[error\]|ERROR:)/i.test(line) ? "ERROR" : undefined
  return m[1] === "FATAL" || m[1] === "ERROR" ? "ERROR" : m[1] === "WARN" || m[1] === "WARNING" ? "WARN" : "DEBUG"
}

export type Strip = "error" | "warn" | "ok"

// The whole log squeezed into `width` cells, each the worst level among the lines it stands for, so where the trouble is shows at a glance.
// It is a map of position in the log, not of time: a log line carries no clock the lines can be sorted by.
export function levelStrip(lines: string[], width: number): Strip[] {
  if (width <= 0) return []
  const out: Strip[] = []
  for (let cell = 0; cell < width; cell++) {
    const from = Math.floor((cell * lines.length) / width)
    const to = Math.max(from + 1, Math.floor(((cell + 1) * lines.length) / width))
    let worst: Strip = "ok"
    for (let i = from; i < to && i < lines.length; i++) {
      const level = levelOf(lines[i]!)
      if (level === "ERROR") {
        worst = "error"
        break
      }
      if (level === "WARN") worst = "warn"
    }
    out.push(worst)
  }
  return out
}

// the index of the next (or previous) line of a level, after (or before) `from`; undefined when there is none
export function findLevel(lines: string[], from: number, direction: 1 | -1, level: "ERROR" | "WARN" = "ERROR"): number | undefined {
  for (let i = from + direction; i >= 0 && i < lines.length; i += direction) if (levelOf(lines[i]!) === level) return i
  return undefined
}
