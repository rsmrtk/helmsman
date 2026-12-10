// Who sent what to an object, from the cluster's own audit log (EKS writes it to CloudWatch). Managed fields say who wrote a field and when; only the
// audit log has what was sent. Pure here (the query, reading its answer, saying a row in words); app.tsx runs the query with the aws CLI.

export type AuditRow = { time: string; who: string; verb: string; agent: string; uri: string; body: string; object?: string }

// the Logs Insights query: real writes to this object (not the controllers' status updates, not dry runs)
export function auditQuery(resource: string, name: string, namespace?: string): string {
  const q = (s: string) => s.replace(/[\\"]/g, "") // names are DNS labels: nothing to escape, so nothing that could end the string is let in
  return [
    "fields @timestamp, @message", // the whole event: Logs Insights does not return a nested object such as requestObject, so it is read from the message
    `| filter objectRef.resource = "${q(resource)}" and objectRef.name = "${q(name)}"${namespace ? ` and objectRef.namespace = "${q(namespace)}"` : ""}`,
    `| filter verb in ["create", "patch", "update", "delete"] and not ispresent(objectRef.subresource) and requestURI not like /dryRun=/`,
    "| sort @timestamp desc | limit 25",
  ].join("\n")
}

// every write a person or a tool sent in the window, to the whole cluster or one namespace: not the controllers (system:*, eks:*), not status updates,
// not dry runs. This is the "what happened to my cluster" feed.
export function feedQuery(namespace?: string): string {
  const q = (s: string) => s.replace(/[\\"]/g, "")
  return [
    "fields @timestamp, @message",
    `| filter verb in ["create", "patch", "update", "delete"] and not ispresent(objectRef.subresource) and requestURI not like /dryRun=/`,
    `| filter user.username not like /^system:/ and user.username not like /^eks:/ and user.username not like /^aws-node/`,
    ...(namespace ? [`| filter objectRef.namespace = "${q(namespace)}"`] : []),
    "| sort @timestamp desc | limit 60",
  ].join("\n")
}

// what the aws CLI prints for `get-query-results`: rows of {field, value}; the value of @message is the audit event, as JSON
export function parseAuditRows(json: string): AuditRow[] {
  let data: any
  try {
    data = JSON.parse(json)
  } catch {
    return []
  }
  const rows: AuditRow[] = []
  for (const r of data.results ?? []) {
    const f = Object.fromEntries((r as { field: string; value: string }[]).map((c) => [c.field, c.value]))
    let event: any
    try {
      event = JSON.parse(f["@message"] ?? "")
    } catch {
      continue
    }
    rows.push({
      time: f["@timestamp"] ?? event.requestReceivedTimestamp ?? "",
      who: event.user?.username ?? "",
      verb: event.verb ?? "",
      agent: event.userAgent ?? "",
      uri: event.requestURI ?? "",
      body: event.requestObject ? JSON.stringify(event.requestObject) : "",
      object: event.objectRef?.resource ? `${event.objectRef.resource}/${event.objectRef.namespace ? event.objectRef.namespace + "/" : ""}${event.objectRef.name ?? ""}` : undefined,
    })
  }
  return rows
}

// `arn:aws:sts::123:assumed-role/Role/session` is the role and its session; a service account is its name
const shortWho = (who: string) => (who.includes("assumed-role/") ? who.split("assumed-role/")[1]!.replace(/\/[^/]*$/, "") + "/…" : who.replace(/^system:serviceaccount:/, "sa:"))
const shortAgent = (agent: string) => agent.split(" ")[0]!.replace(/^kubectl\/v?(\d+\.\d+).*$/, "kubectl $1")
const manager = (uri: string) => /[?&]fieldManager=([^&]+)/.exec(uri)?.[1]

// the body of a patch is what was sent: shown as it is, cut when long
const shortBody = (body: string) => {
  const text = body.replace(/\s+/g, " ").trim()
  return text.length > 140 ? text.slice(0, 139) + "…" : text
}

const stamp = (time: string) => {
  const t = Date.parse(time.replace(" ", "T") + "Z") // Logs Insights times are UTC
  return Number.isNaN(t) ? time : new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })
}

export function auditReport(title: string, rows: AuditRow[], source: string, what = "this object"): string[] {
  const out = [`AUDIT LOG  ${title}`, "", `  ${source}`, ""]
  if (!rows.length) {
    out.push(`  ● nothing wrote to ${what} in that window`)
    return out
  }
  out.push(`WRITES (${rows.length}), newest first`, "")
  for (const r of rows) {
    const mgr = manager(r.uri)
    out.push(`  ${stamp(r.time)}   ${r.verb.padEnd(6)} ${r.object ? r.object + "  " : ""}${shortAgent(r.agent)} · ${shortWho(r.who)}${mgr ? ` · manager ${mgr}` : ""}`)
    if (r.body) out.push(`      ${shortBody(r.body)}`)
  }
  return out
}

// `--cluster-name` and `--region` of an EKS exec plugin, from `kubectl config view --minify -o json`: the audit log group is named after the cluster
export function eksOf(view: string): { cluster?: string; region?: string } {
  try {
    const args: string[] = JSON.parse(view)?.users?.[0]?.user?.exec?.args ?? []
    const at = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
    return { cluster: at("--cluster-name"), region: at("--region") }
  } catch {
    return {}
  }
}
