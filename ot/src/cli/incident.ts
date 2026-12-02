import { openStore, incidentsFile, type Severity, type Status } from "../incidents"
import { incidentId, incidentLines, incidentsLines, duration } from "../incident-view"
import { toneOf } from "../fleet"
import { c } from "./util"
import { embedConfig, httpEmbedder } from "../embed"

// `helmsman incident ...` in a terminal: the same record the screens inside helmsman and nami read and write.

export const INCIDENT_HELP = `usage: helmsman incident <command>

  list [--all]                   incidents (open ones by default) and the numbers
  show <n>                       one incident: cause, to-do, look-alikes, timeline
  new <title> [sev1..sev4]       open one and make it the current incident
  note <text>                    add what you saw to the current incident
  todo <text>                    add a follow-up to the current incident
  resolve [cause]                close the current incident
  export <n>                     the post-mortem draft, as Markdown on stdout
  stats                          counts, mean time to resolve, causes that come back
  search <text>                  find earlier incidents by words and by meaning
  index                          embed new or changed incidents (only those; the text is redacted first)
  embed-check                    is the embeddings endpoint reachable with your key, and what does it send

The record is ${"~/.local/share/hm/incidents.db"} (HM_INCIDENTS_DB overrides it).`

const paint = (lines: string[]) =>
  lines
    .map((l) => {
      const { tone, text } = toneOf(l)
      return tone === "ok" ? c.green(text) : tone === "warn" ? c.amber(text) : tone === "error" ? c.red(text) : tone === "muted" ? c.dim(text) : tone === "head" ? c.blue(text) : text
    })
    .join("\n")

export async function runIncident(argv: string[]): Promise<number> {
  const [cmd = "list", ...rest] = argv
  let st
  try {
    st = openStore()
  } catch (error) {
    console.error(`error: cannot open ${incidentsFile()}: ${(error as Error).message}`)
    return 1
  }
  const out = (text: string) => console.log(text)
  const fail = (text: string) => (console.error(`error: ${text}`), 2)
  try {
    switch (cmd) {
      case "list":
      case "ls":
        out(paint(incidentsLines(st, st.active())))
        return 0
      case "show": {
        const i = st.get((rest[0] ?? "").replace(/^inc-?/i, "") || (st.active()?.id ?? ""))
        if (!i) return fail("no such incident")
        out(paint(incidentLines(i, st.timeline(i.id), st.todos(i.id), st.similar(`${i.title} ${i.root_cause}`, { exclude: i.id, limit: 4 }))))
        return 0
      }
      case "new": {
        const sev = rest.find((a) => /^sev[1-4]$/i.test(a))
        const inc = st.open({ title: rest.filter((a) => a !== sev).join(" "), severity: sev?.toLowerCase() as Severity | undefined })
        st.setActive(inc.id)
        out(`${incidentId(inc)} opened and current: ${inc.title}`)
        const hits = st.similar(inc.title, { exclude: inc.id, limit: 3 })
        for (const h of hits) out(c.amber(`  seen before: ${incidentId(h.incident)}  ${h.incident.title}${h.incident.root_cause ? `  (cause: ${h.incident.root_cause})` : ""}`))
        return 0
      }
      case "note":
      case "todo":
      case "resolve":
      case "mitigate": {
        const cur = st.active()
        if (!cur) return fail("no current incident: helmsman incident new <title>")
        if (cmd === "note") {
          if (!rest.length) return fail("write the note: helmsman incident note <text>")
          st.event(cur.id, { kind: "note", text: rest.join(" ") })
        } else if (cmd === "todo") {
          st.addTodo(cur.id, rest.join(" "))
        } else {
          if (rest.length) st.update(cur.id, { root_cause: rest.join(" ") })
          st.setStatus(cur.id, (cmd === "resolve" ? "resolved" : "mitigated") as Status)
          if (cmd === "resolve") st.setActive(undefined)
        }
        out(`${incidentId(cur)}: ${cmd} done`)
        return 0
      }
      case "export": {
        const i = st.get((rest[0] ?? "").replace(/^inc-?/i, "") || (st.active()?.id ?? st.list({ limit: 1 })[0]?.id ?? ""))
        if (!i) return fail("no such incident")
        out(st.postmortem(i.id))
        return 0
      }
      case "stats": {
        const s = st.stats(Number(rest[0]) || 90)
        out(`${s.total} incidents in ${s.days} days: ${s.open} open, ${s.mitigated} mitigated, ${s.resolved} resolved`)
        out(`mean time to resolve: ${s.mttrMs === undefined ? "-" : duration(s.mttrMs)}`)
        out(`recorded actions: ${s.actions}`)
        for (const [cause, n] of s.recurring) out(`coming back: "${cause}" x${n}`)
        return 0
      }
      case "embed-check": {
        const cfg = embedConfig()
        if (!cfg) return fail("no embeddings configured: set HM_EMBED_URL and a key (HM_EMBED_KEY, or DASHSCOPE_API_KEY), or ~/.config/hm/embeddings.yaml")
        const e = httpEmbedder(cfg)
        const t0 = Date.now()
        const [v] = await e.embed(["OOMKilled: memory limit too low"])
        out(`${c.green("✓")} ${cfg.url}  model ${cfg.model}  ${v!.length} dimensions  ${Date.now() - t0} ms`)
        out(c.dim(`text sent to ${cfg.url} is redacted first (keys, tokens, passwords, addresses, long blobs).`))
        return 0
      }
      case "index": {
        const cfg = embedConfig()
        if (!cfg) return fail("no embeddings configured (see helmsman incident embed-check)")
        const r = await st.indexAll(httpEmbedder(cfg), (process.env.HM_EMBED_ENC as "f32" | "i8") ?? "f32", (done, total) => process.stdout.isTTY && process.stdout.write(`\r  ${done}/${total}`))
        const v = st.vectorStats()
        out(`\n${r.incidents} incidents, ${r.sent} texts sent; ${v.vectors} vectors, ${(v.bytes / 1e6).toFixed(2)} MB`)
        return 0
      }
      case "search": {
        const text = rest.join(" ")
        if (!text) return fail("what to look for: helmsman incident search <text>")
        const cfg = embedConfig()
        const r = await st.recall(text, cfg ? httpEmbedder(cfg) : undefined, { limit: 6 })
        out(c.dim(`${r.mode === "hybrid" ? "words and meaning" : `words only (${r.why})`}`))
        if (!r.hits.length) out("nothing like it yet")
        for (const h of r.hits) out(`${incidentId(h.incident)}  ${h.incident.title}  [${h.incident.status}]${h.incident.root_cause ? `  cause: ${h.incident.root_cause}` : ""}`)
        return 0
      }
      default:
        return fail(`unknown command "${cmd}": try helmsman incident --help`)
    }
  } catch (error) {
    return fail((error as Error).message)
  } finally {
    st.close()
  }
}
