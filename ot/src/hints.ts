// The keys of the page you are on, as one line at the bottom, so nothing useful lives only in the help screen. What each page
// shows is what that page actually does: the key that opens the next level says where it goes.

export type Hint = { key: string; desc: string }

const ENTER: Record<string, string> = {
  deployments: "replica sets", replicasets: "pods", statefulsets: "pods", daemonsets: "pods", jobs: "pods", cronjobs: "jobs", pods: "containers",
  services: "endpoint slices", endpointslices: "pods", ingresses: "services", httproutes: "services", grpcroutes: "services", gateways: "routes",
  nodes: "its pods", configmaps: "pods that read it", secrets: "describe", networkpolicies: "pods", poddisruptionbudgets: "pods",
  horizontalpodautoscalers: "its target", persistentvolumeclaims: "volume", persistentvolumes: "claim", serviceaccounts: "role bindings",
}
const SYNTHETIC = new Set(["home", "nshome", "category", "clusterwide"])

// Every hint says what the key does in English and in Ukrainian, side by side: "scale / масштаб". A text with no entry stays English.
const UK: Record<string, string> = {
  "all keys": "усі клавіші",
  "all values (from the list)": "усі значення (зі списку)",
  "back": "назад",
  "click to reveal a value, Hide to hide it": "клік показує значення, Hide ховає",
  "container": "контейнер",
  "containers": "контейнери",
  "copy all": "копіювати все",
  "copy selection": "копіювати виділене",
  "cordon, uncordon, drain": "закрити, відкрити, злити",
  "describe": "опис",
  "diagnose": "діагноз",
  "endpoint slices": "зрізи ендпоінтів",
  "events": "події",
  "filter": "фільтр",
  "fix selector": "виправити селектор",
  "fold": "згорнути",
  "its pods": "його поди",
  "lines": "рядки",
  "logs of this container": "логи цього контейнера",
  "logs": "логи",
  "next/prev error": "наступна/попередня помилка",
  "open it": "відкрити",
  "open": "відкрити",
  "owner": "власник",
  "pick a problem": "обери проблему",
  "pods that read it": "поди, що його читають",
  "pods": "поди",
  "previous run": "попередній запуск",
  "previous": "попередній",
  "raw json": "сирий json",
  "relations": "зв'язки",
  "replica sets": "репліка-сети",
  "restart": "перезапуск",
  "reveal values": "показати значення",
  "rollout": "розгортання",
  "scale": "масштаб",
  "scroll": "прокрутка",
  "services": "сервіси",
  "sideways": "вбік",
  "top, bottom": "верх, низ",
  "traffic path": "шлях трафіку",
  "undo": "відкат",
  "use this cluster": "обрати цей кластер",
  "who changed it": "хто змінив",
  "who wrote (audit log)": "хто писав (audit log)",
  "who wrote here (24 h)": "хто писав тут (24 год)",
  "worth knowing": "варто знати",
  "wrap": "перенос",
}

function rawHintsFor(view: { type: string; kind?: string; name?: string; logCtx?: unknown }, opts: { readOnly?: boolean; selecting?: boolean; wide?: boolean } = {}): Hint[] {
  const back: Hint = { key: "esc", desc: "back" }
  const more: Hint = { key: "?", desc: "all keys" }
  if (view.type === "text") {
    const text: Hint[] = [{ key: "↑↓", desc: "scroll" }, { key: "←→", desc: "sideways" }, { key: "g G", desc: "top, bottom" }, { key: "/", desc: "filter" }, { key: "c", desc: opts.selecting ? "copy selection" : "copy all" }, { key: "w", desc: "wrap" }]
    if (view.logCtx) return [{ key: "[ ]", desc: "container" }, { key: "p", desc: "previous run" }, { key: "t", desc: "lines" }, { key: "n N", desc: "next/prev error" }, { key: "r", desc: "raw json" }, { key: "w", desc: "wrap" }, { key: "←→", desc: "sideways" }, { key: "C", desc: "containers" }, { key: "↑↓", desc: "scroll" }, { key: "/", desc: "filter" }, { key: "c", desc: opts.selecting ? "copy selection" : "copy all" }, back]
    if (view.name === "secretd") return [{ key: "Show", desc: "click to reveal a value, Hide to hide it" }, { key: "x", desc: "all values (from the list)" }, { key: "↑↓", desc: "scroll" }, back]
    if (view.name === "triage") return [{ key: "↑↓", desc: "pick a problem" }, { key: "enter", desc: "open it" }, { key: "l", desc: "logs" }, { key: "e", desc: "events" }, { key: "d", desc: "describe" }, { key: "m", desc: "worth knowing" }, back]
    return [...text, back]
  }
  if (view.type === "containers") return [{ key: "enter", desc: "logs of this container" }, { key: "L", desc: "previous run" }, { key: "/", desc: "filter" }, back]
  if (view.type === "xray") return [{ key: "enter", desc: "fold" }, { key: "d", desc: "describe" }, { key: "l", desc: "logs" }, back, more]
  if (view.type !== "table") return [back, more]
  const kind = view.kind ?? ""
  if (kind === "contexts") return [{ key: "enter", desc: "use this cluster" }, { key: "/", desc: "filter" }, more]
  if (SYNTHETIC.has(kind)) return [{ key: "enter", desc: "open" }, ...(kind === "home" || kind === "nshome" ? [{ key: "W", desc: "who wrote here (24 h)" }] : []), back, more]
  const rw = opts.readOnly ? " (:rw)" : ""
  const out: Hint[] = [{ key: "enter", desc: ENTER[kind] ?? "describe" }, { key: "space", desc: "relations" }]
  if (["deployments", "statefulsets", "daemonsets", "services", "ingresses", "horizontalpodautoscalers", "roles", "rolebindings", "serviceaccounts", "persistentvolumeclaims", "clusterroles", "clusterrolebindings"].includes(kind)) out.push({ key: "o", desc: "who changed it" }, { key: "W", desc: "who wrote (audit log)" })
  if (kind === "deployments") out.push({ key: "s", desc: "scale" + rw }, { key: "r", desc: "restart" + rw }, { key: "u", desc: "undo" + rw }, { key: "h", desc: "rollout" }, { key: "l", desc: "logs" })
  else if (kind === "statefulsets") out.push({ key: "s", desc: "scale" + rw }, { key: "r", desc: "restart" + rw })
  else if (kind === "daemonsets") out.push({ key: "r", desc: "restart" + rw })
  else if (kind === "services") out.push({ key: "t", desc: "traffic path" }, { key: "f", desc: "fix selector" + rw })
  else if (kind === "ingresses" || kind === "httproutes" || kind === "grpcroutes") out.push({ key: "t", desc: "traffic path" })
  else if (kind === "secrets") out.push({ key: "x", desc: "reveal values" })
  else if (kind === "pods") out.push({ key: "l", desc: "logs" }, { key: "L", desc: "previous" }, { key: "x", desc: "diagnose" }, { key: "J", desc: "owner" })
  else if (kind === "replicasets") out.push({ key: "J", desc: "owner" })
  else if (kind === "nodes") out.push({ key: "c u r", desc: "cordon, uncordon, drain" + rw })
  out.push({ key: "d", desc: "describe" }, { key: "e", desc: "events" }, { key: "/", desc: "filter" })
  return out.concat(more)
}

export function hintsFor(view: Parameters<typeof rawHintsFor>[0], opts: Parameters<typeof rawHintsFor>[1] = {}): Hint[] {
  return rawHintsFor(view, opts).map((h) => {
    const rw = h.desc.endsWith(" (:rw)")
    const base = rw ? h.desc.slice(0, -6) : h.desc
    const uk = UK[base]
    return uk ? { ...h, desc: `${base} / ${uk}${rw ? " (:rw)" : ""}` } : h
  })
}

// "enter replica sets · space relations · …", cut at the width on a whole hint so no key is ever shown half.
export function hintLine(hints: Hint[], width: number): { key: string; desc: string }[] {
  const out: Hint[] = []
  let used = 0
  for (const h of hints) {
    const len = h.key.length + 1 + h.desc.length + 3
    if (used + len > width && out.length) break
    out.push(h)
    used += len
  }
  return out
}
