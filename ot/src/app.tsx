import { profLog } from "./prof"
import { createEffect, createMemo, createSignal, Match, on, onCleanup, onMount, Show, Switch, untrack, type JSX } from "solid-js"
import { smoothCursor } from "./smooth-scroll"
import { createStore } from "solid-js/store"
import { TextAttributes } from "@opentui/core"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid"
import { execFile } from "node:child_process"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { inputBlocked, isHandedOver, runInteractive } from "./shims"
import { spawn } from "node:child_process"
import { track } from "./procs"
import { aws, callGuard, explain, helm, kubectl, streamLogs } from "./kube"
import { buildXray, flatten, initialCollapsed, rollup, XRAY_KINDS, type XLine, type XNode } from "./xray"
import { pulseLines, summarize, type Pulse, type Tone } from "./pulse"
import { popeyeReport } from "./popeye"
import { drainTransitions, triageCounts, triageModel, type Target } from "./triage"
import { secretLines } from "./secrets"
import { offsetAt, position, thumb } from "./scrollbar"
import { hintLine, hintsFor } from "./hints"
import { dataLines, valueText } from "./secret-lines"
import { DB_HELP, DB_SQL, absent, dbReport, parseSections } from "./db"
import { restFor } from "./calls"
import { loadIndexFile, saveIndex } from "./indexdisk"
import { alignDescribe } from "./align"
import { selectorCandidates, selectorPatch, selectorText, type Candidate } from "./fix"
import { CloudHm } from "./cloud"
import { initScreen, INIT_TARGETS } from "./cli/init"
import { launch } from "./launch"
import { ACTION_CLASS, audit, auditFile, effectiveMode, evaluate, loadPolicy, readAudit, verifyAudit, type Action, type Mode, type Outcome } from "./safety"
import { assess, type Assessment } from "./blast"
import { embedConfig, httpEmbedder } from "./embed"
import { Brain } from "./brain"
import { Confirm, type ConfirmProps } from "./confirm"
import { openStore, type Incident, type Severity, type Status, type Store } from "./incidents"
import { headerChip, incidentLines, incidentsLines, incidentId } from "./incident-view"
import { captureBars, click, drag, release } from "./mouse"
import { ALL, containersTable, mergeByTime, tagOf, type Tagged } from "./containers"
import { findLevel, formatLogLine, levelOf, levelStrip } from "./logfmt"
import { manifestObject, originOf, originReport, withoutClusterRbac, type Release } from "./provenance"
import { changeFile, changeSet, GROUPS, lastBurstCount } from "./changeset"
import { changedIn, historyFile, historyRoot, linesChanged, forget, isLeaderLease, previousVersion, record as recordSeen, versionsOf } from "./history"
import { baseDir, origDir, changedFiles, diffText, EDIT_KINDS, EDIT_KINDS_CLUSTER, historyEntries, markSyncError, metaPath, pendingEntries, sessionDir, type Entry, syncSession, withoutVersion, withVersion, writeSession, type GroupMeta, type Revision } from "./editws"
import { argoCharts } from "./argosrc"
import { chartFingerprint, loadChartConfig, manifestObjects, pendingBetween, type Pending } from "./charts"
import { auditQuery, feedQuery, auditReport, eksOf, parseAuditRows } from "./audit"
import { cachedManifest, parseReleaseRows, parseReleaseTable, parseSecretNames, revisionsOf, type ReleaseRow } from "./helmcache"
import { editorCommand, ensureNvimConfig, kittyBinary, NVIM_APPNAME, nvimAvailable } from "./nvimconfig"
import { exportObject, restoredPaths, type FileInfo } from "./ws"
import { groupItems, nodeSummary, pluralOf, primaryOf, ref, relations, scoped, trace, type Items, type Rel } from "./graph"
import { type DbState, categoryTable, CATEGORIES, clusterWideTable, contextsTable, groupEvents, decorate, DECORATED, homeTable, nsHomeTable, ORIGIN_KINDS, statsOf, SYNTHETIC, titleOfKind, type Stats } from "./pages"
import { CARD_ROWS, cardLines, cardsOf, cardWidth, contextCards, listCards, namespaceCards, type Ctx, type Tone as CardTone } from "./cards"
import { clusterIcon, clusterPlace } from "./icons"
import { rolloutReport } from "./rollout"
import { costChip, loadCostRates, upSince } from "./cost"
import { BAR_CELLS, BAR_COLUMNS, BAR_WIDTH, barOf } from "./bars"
import { applyColumns, kindOfGvr, loadAliases, loadHotkeys, loadViews, viewFor } from "./userconfig"
import { providerOf, type Provider } from "./cloud-data"
import { MARK, diffReport, diffWorkloads, driftReport, fetchOverview, fetchWorkloads, gpuReport, overviewReport, toneOf, warningsReport } from "./fleet"
import { bookmarkLabel, loadBookmarks, toggleBookmark, type Bookmark } from "./bookmarks"
import { expandVars, inScope, loadPlugins, parseShortcut, type Plugin } from "./plugins"
import {
  HEADER_ROWS,
  bottomBorder as chromeBottomBorder,
  crumbsLine,
  flashLine as chromeFlashLine,
  frameTitle as chromeFrameTitle,
  frameTitleLength,
  headerLine as chromeHeaderLine,
  ChipButton,
  pad,
  sideLine as chromeSideLine,
  topBorder as chromeTopBorder,
  type Flash,
  type Hotkey,
  SORT_KEY,
  favouriteOf,
} from "./chrome"
import { Picker, type PickerItem } from "./picker"
import { themeNames, nextTheme, setTheme, themeName } from "./theme"
import { VERSION, useClipboard, useDialog, useSDK, useTheme, useToast } from "./shims"
import {
  CLUSTER_SCOPED,
  PAL,
  NAMESPACED_KINDS,
  KINDS,
  defaultSort,
  filterRows,
  DROP_ORDER,
  didYouMean,
  shortenValue,
  knownCommands,
  isRightAligned,
  resolveKind,
  ageSeconds,
  rowColor,
  rowTone,
  problemSeverity,
  sortRows,
  suggest,
  toTable,
  yamlSegments,
  type Row,
  type Sort,
  type Table,
} from "./model"

// hm's cluster browser: header, frame, command line, filter and hotkeys. hm is an add-on to nami: nami draws the same
// screens with the same look and the same code. Every change goes through the safety mode (read-only until `:rw`).

type View =
  | { type: "resources"; ns?: string; selKey?: string }
  | {
      type: "table"
      kind: string
      ns?: string // overrides the global namespace (drill-downs stay in the owner's namespace)
      node?: string // pods on one node
      prefix?: string // pods named after an owner
      owner?: string
      only?: string[] // show just these objects (`ns/name`, or `name` for cluster-wide kinds): the children or relatives of the object you came from
      via?: string // what the list belongs to, shown in the title
      cat?: string // the namespace category of a category page
      label?: string // the name shown in the title and the crumbs when it is not the kind
      filter: string
      sort?: Sort
      selKey?: string
    }
  | { type: "containers"; ns: string; pod: string; selKey?: string; filter: string }
  | {
      type: "text"
      name: string // logs | describe | yaml
      title: string
      fetch: () => Promise<string>
      follow: boolean
      /** live logs: `kubectl logs -f` feeds the text as it arrives */
      stream?: { namespace: string; pod: string; container?: string; containers?: string[]; tail?: number; context?: string }
      /** a logs page: which container (or ALL), the names that can be switched to, previous run or live, how many lines */
      logCtx?: { ns: string; pod: string; names: string[]; current: string; previous: boolean; tail: number }
      filter: string
    }
  | { type: "xray"; kind: string; ns?: string; filter: string; selKey?: string }
  | { type: "pulse" }
  | { type: "help" }

export function App(props: { start?: string } = {}) {
  const dialog = useDialog()
  const toast = useToast()
  const renderer = useRenderer()
  const sdk = useSDK()
  const clipboard = useClipboard()
  const dimensions = useTerminalDimensions()

  onMount(() => dialog.setSize("full"))

  const [ns, setNsSignal] = createSignal(launch.namespace ?? "all")
  // Node picked on the way contexts → nodes → namespaces → pods (as in helmsman); narrows the pods step.
  // kubeconfig context this screen talks to; undefined = kubectl's current one.
  const [cluster, setCluster] = createSignal<string | undefined>(launch.context)
  const [favorites, setFavorites] = createSignal<string[]>(["all", "default"])
  const [store, setStore] = createStore<{ stack: View[] }>({
    // `helmsman --context prod -n web -c pods` starts in that place; with none of them it starts on the cluster picker
    // a cluster alone opens its home page, a namespace alone that namespace's page; a resource opens its list
    stack: launch.command
      ? [{ type: "table", kind: resolveKind(launch.command).kind, filter: "" }]
      : launch.namespace
        ? [{ type: "table", kind: "nshome", ns: launch.namespace, label: "namespace", filter: "" }]
        : launch.context
          ? [{ type: "table", kind: "home", label: "cluster", filter: "" }]
          : [{ type: "table", kind: "contexts", filter: "" }],
  })
  // Whole-cluster CPU and MEM for the header, summed from the nodes table like helmsman's.
  const [load, setLoad] = createSignal<{ cpu: string; mem: string }>()
  const [info, setInfo] = createSignal<{ context: string; cluster: string; user: string; version: string }>()
  const [table, setTable] = createSignal<Table>()
  // the last table seen for each screen: a page opens at once with what it showed before, and refreshes under it
  const tableCache = new Map<string, Table>()
  const tableKey = (v: View) => (v.type === "table" ? JSON.stringify([cluster(), v.kind, v.ns ?? ns(), v.node, v.prefix, v.only?.join(","), v.cat]) : "")
  const [text, setText] = createSignal<string>()
  const [counts, setCounts] = createSignal<{ name: string; alias: string; count: number }[]>([])
  const [loadError, setLoadError] = createSignal<string>()
  const [flash, setFlash] = createSignal<Flash | undefined>()
  const [prompt, setPrompt] = createSignal<{ kind: ":" | "/"; value: string }>()
  const [selected, setSelected] = createSignal(0)
  const [top, setTop] = createSignal(0)
  const [scroll, setScroll] = createSignal(0)
  // The triage page has a cursor on the findings: which line names which object, and which one the cursor is on.
  const [triageTargets, setTriageTargets] = createSignal<Record<number, Target>>({})
  const [triageCursor, setTriageCursor] = createSignal("")
  // The secret page: which secret it is, and the values the buttons have revealed (kept only while the page is open).
  const [secretPage, setSecretPage] = createSignal<{ ns: string; name: string } | undefined>()
  const [shown, setShown] = createSignal<Record<string, string>>({})
  let secretData: Record<string, string> | undefined
  const [rawLogs, setRawLogs] = createSignal(false) // logs as the container wrote them, not as read
  const [hscroll, setHscroll] = createSignal(0) // columns a text page is scrolled to the right
  // Long lines: logs wrap by default (a log line is rarely read cut off at the screen edge), other text pages scroll sideways. `w` flips either.
  const [wrapChoice, setWrapChoice] = createSignal<boolean | undefined>(undefined)
  const wrap = () => {
    const v = view()
    return wrapChoice() ?? (v.type === "text" && !!v.logCtx)
  }
  // xray: the tree, which nodes are folded, and whether the next load is the first (it picks the initial folds)
  const [xrayRoots, setXrayRoots] = createSignal<XNode[]>([])
  const [folded, setFolded] = createSignal<Set<string>>(new Set())
  let xrayFresh = true
  // pulse: the cluster summary, and the CPU / MEM history behind its charts
  const [pulseData, setPulseData] = createSignal<Pulse>()
  const [history, setHistory] = createSignal<{ cpu: number[]; mem: number[] }>({ cpu: [], mem: [] })
  const plugins = loadPlugins()
  // ---- safety: mode, policy, audit ----------------------------------------------------------------------------------
  const policy = loadPolicy()
  const [chosenMode, setChosenMode] = createSignal<Mode | undefined>(launch.write || policy.sources.length === 0 ? "readwrite" : undefined)
  const [confirmReq, setConfirmReq] = createSignal<ConfirmProps>()
  // ---- incidents: the record of what happened and what was done about it -------------------------------------------
  let incStore: Store | undefined
  let storeError: string | undefined
  const incidentStore = (): Store | undefined => {
    if (incStore) return incStore
    try {
      return (incStore = openStore())
    } catch (error) {
      storeError = error instanceof Error ? error.message : String(error)
      return undefined
    }
  }
  const [active, setActive] = createSignal<Incident | undefined>()
  const refreshActive = () => setActive(incidentStore()?.active())
  onCleanup(() => incStore?.close())
  // your own aliases, hotkeys and column views (aliases.yaml, hotkeys.yaml, views.yaml: the k9s files)
  const userAliases = loadAliases()
  const userHotkeys = loadHotkeys().filter((h) => parseShortcut(h.shortCut))
  const userViews = loadViews()
  // `:cloud`: the AWS / Google Cloud / Azure browser, drawn over this screen so nothing here is lost
  const [cloudOpen, setCloudOpen] = createSignal<Provider | undefined>()
  // running port-forwards, declared here because the pod list marks the pods they belong to
  type Forward = { id: number; ns: string; pod: string; local: string; remote: string; stop: () => void }
  const [forwards, setForwards] = createSignal<Forward[]>([])

  const view = createMemo(() => store.stack.at(-1)!)
  const tableView = () => {
    const v = view()
    return v.type === "table" ? v : undefined
  }
  const effNs = () => {
    const v = view()
    return (v.type === "table" || v.type === "resources" || v.type === "containers" || v.type === "xray" ? v.ns : undefined) ?? ns()
  }

  let flashTimer: ReturnType<typeof setTimeout> | undefined
  // An error is one line in the flash bar so the table stays visible; when there is more to read (kubectl stderr),
  // Shift-E opens the whole text.
  let lastError = ""
  // The pop-up pickers: `?` lists every command, `:themes` the colour themes.
  const [selectorFor, setSelectorFor] = createSignal<{ row: Row; candidates: Candidate[] } | undefined>()
  const [scaleFor, setScaleFor] = createSignal<{ kind: string; row: Row } | undefined>()
  const [picker, setPicker] = createSignal<"commands" | "sort" | "themes" | "scale" | "selector" | "relations" | "actions" | "command" | "ports" | "forwards" | "bookmarks" | "init" | "incident" | "todos" | "brain" | "lessons" | undefined>()
  // port-forward: the pod being forwarded and the ports it declares (every container, TCP only)
  const [forwardTo, setForwardTo] = createSignal<{ ns: string; pod: string; ports: PickerItem<string>[] }>()
  const say = (message: string, error = false) => {
    if (flashTimer) clearTimeout(flashTimer)
    if (error) {
      lastError = message.trim()
      const [first = "", ...rest] = lastError.split("\n")
      const cut = first.length > 110
      message = (cut ? first.slice(0, 109) + "…" : first) + (cut || rest.some((line) => line.trim()) ? " [Shift-E: details]" : "")
    }
    setFlash({ text: message, error })
    flashTimer = setTimeout(() => setFlash(undefined), error ? 6000 : 3000)
  }
  onCleanup(() => flashTimer && clearTimeout(flashTimer))

  // A pop-up in the corner for things that happen off-screen (a port-forward came up, text was copied), as in nami:
  // it fades by itself and never takes the keyboard.
  const [popup, setPopup] = createSignal<{ text: string; kind: "success" | "error" | "info" }>()
  let popupTimer: ReturnType<typeof setTimeout> | undefined
  const notify = (text: string, kind: "success" | "error" | "info" = "info", ms = kind === "error" ? 7000 : 3500) => {
    if (popupTimer) clearTimeout(popupTimer)
    setPopup({ text, kind })
    popupTimer = setTimeout(() => setPopup(undefined), ms)
  }
  onCleanup(() => popupTimer && clearTimeout(popupTimer))

  const patchView = (patch: Record<string, unknown>) => {
    const index = store.stack.length - 1
    setStore("stack", index, patch as any)
  }

  const push = (next: View) => {
    setStore("stack", (stack) => [...stack, next])
    setSelected(0)
    setTop(0)
    setScroll(0)
    setHscroll(0)
    setSecretPage(undefined)
    setShown({})
    secretData = undefined
    setTable(tableCache.get(tableKey(view())))
    setText(undefined)
    setLoadError(undefined)
    setFolded(new Set<string>())
    setXrayRoots([])
    setPulseData(undefined)
    xrayFresh = true
  }

  const back = () => {
    if (store.stack.length <= 1) return dialog.clear()
    setStore("stack", (stack) => stack.slice(0, -1))
    setSelected(0)
    setTop(0)
    setScroll(0)
    setHscroll(0)
    setSecretPage(undefined)
    setShown({})
    secretData = undefined
    setTable(tableCache.get(tableKey(view())))
    setText(undefined)
    setLoadError(undefined)
    setFolded(new Set<string>())
    setXrayRoots([])
    setPulseData(undefined)
    xrayFresh = true
  }

  const useNamespace = (name: string) => {
    setNsSignal(name)
    setFavorites((list) => (list.includes(name) ? list : [...list, name].slice(0, 10)))
    // Drill-downs carry their own namespace; picking one from the keyboard
    // means "this namespace now", so drop the override.
    const v = view()
    if (v.type === "table" || v.type === "resources") patchView({ ns: undefined })
    say(name === "all" ? "Viewing all namespaces" : `Viewing namespace ${name}`)
  }

  // ---------------------------------------------------------------- data

  const withCluster = () => (cluster() ? { context: cluster()! } : {})

  createEffect(
    on(cluster, () => {
      setInfo(undefined)
      void sdk.client.experimental.kube.context(withCluster()).then(
        (result) => result.data && setInfo(result.data),
        () => undefined,
      )
    }),
  )

  const refreshLoad = () => {
    if (view().type === "table" && (view() as any).kind === "contexts") return
    void sdk.client.experimental.kube.table({ kind: "nodes", ...withCluster() }).then(
      (result) => {
        const rows = (result.data?.rows ?? []).filter((row) => row.key !== "all")
        const total = (index: number) => rows.reduce((sum, row) => sum + (Number(row.cells[index]) || 0), 0)
        const pct = (used: number, of: number) => (of > 0 ? `${Math.round((used / of) * 100)}%` : "-")
        setLoad(result.data ? { cpu: pct(total(6), total(7)), mem: pct(total(9), total(10)) } : undefined)
        if (result.data && total(7) > 0 && total(10) > 0) {
          const cpuNow = Math.round((total(6) / total(7)) * 100)
          const memNow = Math.round((total(9) / total(10)) * 100)
          setHistory((h) => ({ cpu: [...h.cpu, cpuNow].slice(-120), mem: [...h.mem, memNow].slice(-120) }))
        }
      },
      () => setLoad(undefined),
    )
  }
  createEffect(on(cluster, () => { setLoad(undefined); refreshLoad() }))

  const scopeFor = (kind: string, forNs: string | undefined) => {
    if (CLUSTER_SCOPED.has(kind)) return {}
    if (!forNs || forNs === "all") return { allNamespaces: "true" as const }
    return { namespace: forNs }
  }

  const fetchTable = async (v: View, key: string): Promise<void> => {
    try {
      if (v.type === "resources") {
        const forNs = v.ns ?? ns()
        const rows = await Promise.all(
          NAMESPACED_KINDS.map(async (kind) => {
            const result = await sdk.client.experimental.kube
              .table({ kind: kind.kind, ...scopeFor(kind.kind, forNs), ...withCluster() })
              .then((r) => r.data?.rows.length ?? 0, () => 0)
            return { name: kind.kind, alias: kind.aliases[0]!, count: result }
          }),
        )
        if (key !== loadKey()) return
        setCounts(rows)
        setLoadError(undefined)
        return
      }
      if (v.type === "xray" || v.type === "pulse") {
        const ctx = cluster() || undefined
        if (v.type === "xray") {
          const forNs = v.ns ?? ns()
          const raw = await kubectl(["get", "pods,deployments,statefulsets,daemonsets,replicasets,jobs,cronjobs,services", ...(forNs === "all" ? ["-A"] : ["-n", forNs]), "-o", "json"], ctx)
          if (key !== loadKey()) return
          const roots = buildXray(v.kind, groupByKind(JSON.parse(raw).items ?? []), forNs)
          setXrayRoots(roots)
          if (xrayFresh) {
            xrayFresh = false
            setFolded(initialCollapsed(roots))
          }
        } else {
          const [raw, events] = await Promise.all([
            kubectl(["get", "pods,deployments,statefulsets,daemonsets,jobs,cronjobs,services,nodes", "-A", "-o", "json"], ctx),
            kubectl(["get", "events", "-A", "--field-selector", "type=Warning", "-o", "json"], ctx).catch(() => '{"items":[]}'),
          ])
          if (key !== loadKey()) return
          setPulseData(summarize(groupByKind(JSON.parse(raw).items ?? []), JSON.parse(events).items ?? []))
        }
        setLoadError(undefined)
        return
      }
      if (v.type === "containers") {
        const list = await sdk.client.experimental.kube.containers({ namespace: v.ns, pod: v.pod, ...withCluster() })
        if (key !== loadKey()) return
        if (!list.data) throw new Error(String((list.error as any)?.message ?? "could not list containers"))
        setTable(containersTable(list.data))
        setLoadError(undefined)
        return
      }
      if (v.type === "table" && SYNTHETIC.has(v.kind)) {
        // the pages above the lists are built from the relation index, so their counts and warning signs agree with what the next page shows
        if (v.kind === "home" && !indexCache) {
          setTable(homeTable({}, undefined, -1)) // draw the page now; the counts arrive with the first read
          setLoadError(undefined)
        }
        const all = await loadIndex()
        if (key !== loadKey()) return
        if (v.kind === "home") {
          probeDb()
          setTable(homeTable(all, triageCounts(all), (all.namespaces ?? []).length, drifted(), dbState()))
        } else if (v.kind === "clusterwide") {
          const counts = await loadWideCounts()
          if (key !== loadKey()) return
          setTable(clusterWideTable({ ...all, ...counts }, hasGateway()))
        } else {
          const here = scoped(all, v.ns)
          setNsStats({ ns: v.ns ?? "", stats: statsOf(here) })
          setTable(v.kind === "nshome" ? nsHomeTable(here, hasGateway()) : categoryTable(here, v.cat ?? "", hasGateway()))
        }
        setLoadError(undefined)
        return
      }
      if (v.type === "table" && v.kind === "contexts") {
        const list = await sdk.client.experimental.kube.contexts()
        if (key !== loadKey()) return
        if (!list.data) throw new Error(String((list.error as any)?.message ?? "could not read kubeconfig"))
        setCtxList(list.data)
        setTable(contextsTable(list.data, (c) => clusterIcon(c.cluster), (c) => clusterPlace(c.cluster).label, shortenValue))
        // First visit: put the cursor on the cluster kubectl already uses.
        const current = list.data.find((item) => item.current)
        if (current && !v.selKey) patchView({ selKey: `/${current.name}` })
        setLoadError(undefined)
        return
      }
      if (v.type === "table") {
        const forNs = v.ns ?? ns()
        const [result, all] = await Promise.all([
          sdk.client.experimental.kube.table({
            kind: v.kind,
            ...(v.node ? { node: v.node } : scopeFor(v.kind, forNs)),
            ...withCluster(),
          }),
          DECORATED.has(v.kind) ? loadIndex().catch(() => undefined) : Promise.resolve(undefined),
        ])
        if (key !== loadKey()) return
        if (!result.data) throw new Error(String((result.error as any)?.message ?? "kubectl failed"))
        let next = toTable(result.data)
        if (v.prefix) next = { ...next, rows: next.rows.filter((row) => row.name.startsWith(`${v.prefix}-`)) }
        // children and relatives: exactly the objects the relation index named, not a guess from names
        if (v.only) {
          const keep = new Set(v.only)
          next = { ...next, rows: next.rows.filter((row) => keep.has(CLUSTER_SCOPED.has(v.kind) ? row.name : `${row.ns ?? forNs}/${row.name}`)) }
        }
        if (all) next = decorate(v.kind, next, all, v.ns ?? (forNs === "all" ? undefined : forNs))
        if (v.kind === "events") next = groupEvents(next, ageSeconds)
        // An `all` row first, so every namespace's pods are one Enter away.
        if (v.kind === "namespaces") next = { ...next, rows: [{ name: "all", cells: ["[all]", "", ""] }, ...next.rows] }
        const shown = applyColumns(next, viewFor(userViews, v.kind))
        tableCache.set(tableKey(v), shown)
        setTable(shown)
        setLoadError(undefined)
        return
      }
      if (v.type === "text") {
        if (v.stream) return // the live stream below owns this text
        const body = await v.fetch().catch((err: unknown) => `(error: ${err instanceof Error ? err.message : String(err)})`)
        if (key !== loadKey()) return
        const first = text() === undefined
        setText(body)
        if (v.follow && first) setScroll(Number.MAX_SAFE_INTEGER)
        return
      }
    } catch (error) {
      if (key !== loadKey()) return
      const message = error instanceof Error ? error.message : String(error)
      setLoadError(message)
      lastError = message
    }
  }

  // kubectl's mixed list, sorted into one list per kind
  const PLURAL: Record<string, string> = {
    Pod: "pods", Deployment: "deployments", StatefulSet: "statefulsets", DaemonSet: "daemonsets", ReplicaSet: "replicasets", Job: "jobs", CronJob: "cronjobs",
    Service: "services", Node: "nodes", ConfigMap: "configmaps", Secret: "secrets", PersistentVolumeClaim: "persistentvolumeclaims", Namespace: "namespaces", Ingress: "ingresses", HorizontalPodAutoscaler: "horizontalpodautoscalers",
  }
  const groupByKind = (list: any[]) => {
    const out: Record<string, any[]> = {}
    for (const item of list) {
      const key = PLURAL[item.kind]
      if (!key) continue
      if (item.kind === "Secret") delete item.data // only the names and types matter here: the values are never kept
      ;(out[key] ??= []).push(item)
    }
    return out
  }

  // kubectl takes ~1 s per call on a remote cluster, so a page opened for the first time would always wait. Warm the common ones in
  // the background, one at a time (never a burst against the API server), so the first visit is as quick as the second.
  const PREFETCH = ["pods", "deployments", "services", "nodes", "namespaces", "configmaps", "events"]
  let warming = false
  const warm = async () => {
    if (warming) return
    warming = true
    try {
      for (const kind of PREFETCH) {
        const v: View = { type: "table", kind, ns: undefined } as View
        const k = tableKey(v)
        if (tableCache.has(k) && Date.now() - (warmedAt.get(k) ?? 0) < 60_000) continue
        const r = await sdk.client.experimental.kube.table({ kind, ...scopeFor(kind, ns()), ...withCluster() }).catch(() => undefined)
        if (r?.data) {
          tableCache.set(k, applyColumns(toTable(r.data), viewFor(userViews, kind)))
          warmedAt.set(k, Date.now())
        }
        await new Promise((res) => setTimeout(res, 300))
      }
    } finally {
      warming = false
    }
  }
  const warmedAt = new Map<string, number>()
  setTimeout(() => void warm(), 1500)

  // One key per (view, namespace) so a slow response for the screen we have
  // already left can never paint over the one we are on.
  const loadKey = createMemo(() => {
    const v = view()
    const parts: unknown[] = [store.stack.length, v.type, effNs(), cluster()]
    if (v.type === "table") parts.push(v.kind, v.node, v.prefix, v.only?.join(","), v.cat)
    if (v.type === "containers") parts.push(v.pod)
    if (v.type === "xray") parts.push(v.kind)
    if (v.type === "text") parts.push(v.name, v.title)
    return JSON.stringify(parts)
  })

  createEffect(
    on(loadKey, (key) => {
      void fetchTable(view(), key)
    }),
  )

  // Live logs: one `kubectl logs -f` per open logs screen, stopped when the screen goes away. Lines are batched and
  // painted a few times a second; the buffer keeps the last 5000 lines. While the view is scrolled to the end it
  // follows the new lines; scroll up and it holds still, press G (or scroll back down) and it follows again.
  const [live, setLive] = createSignal<"live" | "ended">()
  createEffect(
    on(loadKey, () => {
      const v = view()
      setLive(undefined)
      if (v.type !== "text" || !v.stream) return
      const MAX = 5000
      let buffer: string[] = []
      let pending: string[] = []
      let tagged: (Tagged & { at: number })[] = [] // all containers: lines wait here to be merged by their time
      let firstFlush = true
      let ended: string | undefined
      let why = "" // nothing to read: the container's state and the pod's events say why
      let timer: ReturnType<typeof setTimeout> | undefined
      setText("")
      setScroll(Number.MAX_SAFE_INTEGER)
      setLive("live")
      const paint = () => {
        timer = undefined
        if (tagged.length) {
          // the first lines (the tail of every container) go out together; after that a line waits a second for the others' lines of the
          // same moment, so the containers interleave by their own time and not by who was read first
          const cut = firstFlush ? Infinity : Date.now() - 1000
          const ready = tagged.filter((t) => t.at <= cut)
          tagged = tagged.filter((t) => t.at > cut)
          if (ready.length) {
            pending.push(...mergeByTime(ready))
            firstFlush = false
          }
          if (tagged.length) later()
        }
        if (pending.length) {
          buffer = buffer.concat(pending)
          if (buffer.length > MAX) buffer = buffer.slice(buffer.length - MAX)
          pending = []
        }
        setText(buffer.length ? buffer.join("\n") : [ended ? "(no log lines)" : "(waiting for log lines…)", ...(why ? ["", why] : [])].join("\n"))
      }
      const later = () => timer ?? (timer = setTimeout(paint, 100))
      const explainEmpty = (error?: string) => {
        if (buffer.length || pending.length || tagged.length || why) return
        void sdk.client.experimental.kube
          .whyNoLogs({ namespace: v.stream!.namespace, pod: v.stream!.pod, ...(v.stream!.container ? { container: v.stream!.container } : {}), ...(error ? { error } : {}), ...withCluster() })
          .then((r) => {
            if (r.data?.text && !buffer.length) {
              why = r.data.text
              later()
            }
          })
      }
      const quiet = setTimeout(() => explainEmpty(), 2500) // a container that waits or never started says nothing: say why
      const names = v.stream.containers
      const onEnd = (container?: string) => (error?: string) => {
        if (!names || container === names[names.length - 1]) setLive("ended")
        if (error) {
          ended = error
          pending.push(`— ${container ? container + ": " : ""}${error}`)
        } else if (!names) pending.push("— stream ended (the container stopped or the pod was deleted)")
        explainEmpty(error)
        later()
      }
      const stops = names
        ? names.map((container) =>
            streamLogs(
              { ...v.stream!, container, timestamps: true },
              (more) => {
                tagged.push(...more.map((line) => ({ container, line, at: Date.now() })))
                later()
              },
              onEnd(container),
            ),
          )
        : [
            streamLogs(
              v.stream,
              (more) => {
                pending.push(...more)
                later()
              },
              onEnd(),
            ),
          ]
      const stop = () => stops.forEach((fn) => fn())
      onCleanup(() => {
        stop()
        clearTimeout(quiet)
        if (timer) clearTimeout(timer)
      })
    }),
  )

  // The view redraws every couple of seconds; logs follow the same beat.
  // The resource list costs fourteen kubectl calls, so it only reloads on
  // entry, on a namespace change or on ctrl-r.
  let beat = 0
  // problems with the rules, or a record that cannot be kept, are said once at the start rather than found out at the worst moment
  onMount(() => {
    captureBars(renderer)
    refreshActive()
    if (props.start) queueMicrotask(() => runCommand(props.start!))
    const problems = (policy as unknown as { problems?: string[] }).problems ?? []
    if (problems.length) notify(`Policy: ${problems.length} problem(s), those rules are skipped. See :policy`, "error", 9000)
    else if (policy.auditRequired) {
      try {
        const file = auditFile(policy)
        void file
        audit(file, { context: "-", action: "mode", detail: "session started", outcome: "ok", mode: modeNow().mode })
      } catch {
        notify(`The audit trail cannot be written (${auditFile(policy)}): changes will be refused until it can.`, "error", 9000)
      }
    }
  })

  const timer = setInterval(() => {
    if (isHandedOver()) return // an editor or a shell has the terminal: nothing is refreshed behind it
    beat++
    const heavy = view().type === "xray" || view().type === "pulse"
    // text screens are read once: logs stream by themselves, and a report (or an import) must not run again every 3 s
    const liveText = (() => {
      const v = view()
      return v.type === "text" && v.name === "triage"
    })()
    if (view().type !== "resources" && (view().type !== "text" || liveText) && (!heavy || beat % 3 === 0)) void fetchTable(view(), loadKey())
    if (beat % 2 === 0) refreshLoad() // the CPU and memory bars at a 6 s beat: nodes and metrics were asked every 3 s, the busiest repeated reads in the profile
    // keep what is wrong current in the header and on the incident timeline, whatever page you are on: every ~6 s while an incident is
    // open, every ~12 s otherwise
    if (cluster() && beat % (active() ? 2 : 4) === 0 && indexRested()) void refreshIndex(cluster() ?? "").catch(() => undefined)
    if (beat % 20 === 0) void warm()
  }, 3000)
  onCleanup(() => clearInterval(timer))

  // ---------------------------------------------------------------- derived

  const sort = createMemo<Sort | undefined>(() => {
    const t = table()
    const v = tableView()
    if (!t) return undefined
    const own = v ? viewFor(userViews, v.kind)?.sort : undefined
    // events: newest first, so the latest warning is at the top instead of somewhere in alphabetical order
    const events = v?.kind === "events" && t.columns.includes("LAST SEEN") ? { column: "LAST SEEN", desc: false } : undefined
    return v?.sort ?? (own && t.columns.includes(own.column) ? own : undefined) ?? events ?? defaultSort(t.columns)
  })

  // ctrl-z: only rows whose status is not healthy, as in helmsman.
  const [problemsOnly, setProblemsOnly] = createSignal(false)
  const [armed, setArmed] = createSignal<{ what: string; at: number }>()

  const baseRows = createMemo<Row[]>(() => {
    const t = table()
    const v = view()
    if (!t) return []
    const sorted = v.type === "table" && !SYNTHETIC.has(v.kind) ? sortRows(t, sort()!) : t.rows
    const filtered = filterRows(sorted, v.type === "table" || v.type === "containers" ? v.filter : "")
    if (!problemsOnly() || v.type !== "table") return filtered
    const status = t.columns.indexOf("STATUS")
    if (status < 0) return filtered
    return filtered.filter((row) => row.name !== "all" && !/^(Running|Completed|Succeeded|Active|Ready|Bound|Available)$/i.test(row.cells[status] ?? ""))
  })

  // The PF column says what a pod's ports are: `*` it declares some, `F` a port-forward to it is running right now.
  const rows = createMemo<Row[]>(() => {
    const list = baseRows()
    const t = table()
    const running = forwards()
    if (!t || !running.length) return list
    const pf = t.columns.indexOf("PF")
    if (pf < 0 || view().type !== "table" || (view() as { kind?: string }).kind !== "pods") return list
    return list.map((row) => {
      const ns = row.ns ?? (effNs() === "all" ? undefined : effNs())
      return running.some((f) => f.pod === row.name && f.ns === ns) ? { ...row, cells: row.cells.map((cell, i) => (i === pf ? "F" : cell)) } : row
    })
  })
  const pickerRows = createMemo<Row[]>(() =>
    counts().map((item) => ({ name: item.name, cells: [item.name, item.alias, String(item.count)] })),
  )

  // Data rows that fit between the frame's column header and its bottom edge.
  // Views without a column header (text, help) get that one line back.
  const onHome = () => view().type === "table" && (view() as { kind: string }).kind === "home"
  const onContexts = () => view().type === "table" && (view() as { kind: string }).kind === "contexts"
  const [ctxList, setCtxList] = createSignal<Ctx[]>([])
  // every other list of the table kind gets cards made from its own rows
  const onList = () => {
    const v = view()
    return v.type === "table" && !!table() && !loadError() && !["home", "contexts"].includes((v as { kind: string }).kind)
  }
  const listPageCards = () => {
    const full = table()!
    const kind = (view() as { kind: string }).kind
    // "[all]" is the row that means every namespace or node, not one of them
    const t = { ...full, rows: full.rows.filter((row) => row.cells[0] !== "[all]") }
    const tones = t.rows.map((row) => rowTone(t, row, kind) as CardTone)
    const at = t.columns.indexOf("RESTARTS")
    const restarts = at >= 0 ? t.rows.reduce((sum, row) => sum + (parseInt(row.cells[at] ?? "0", 10) || 0), 0) : undefined
    const nsAt = t.columns.indexOf("NAMESPACE")
    const namespaces = nsAt >= 0 ? new Set(t.rows.map((row) => row.cells[nsAt])).size : undefined
    const noun = ["nshome", "category", "clusterwide"].includes(kind) ? "sections" : titleOfKind(kind).replace(/ \(all\)/i, "")
    return listCards(noun, tones, restarts, namespaces)
  }
  // kept with its namespace, so the numbers of one namespace are never shown under the name of another while the next one loads
  const [nsStats, setNsStats] = createSignal<{ ns: string; stats: Stats } | undefined>()
  const onNsPage = () => view().type === "table" && ["nshome", "category"].includes((view() as { kind: string }).kind)
  const pageCards = () => (onNsPage() ? namespaceCards((view() as { ns?: string }).ns ?? "", nsStats()?.ns === ((view() as { ns?: string }).ns ?? "") ? nsStats()!.stats : undefined) : onContexts() ? contextCards(ctxList(), (c) => clusterPlace(c.cluster)) : onList() ? listPageCards() : cardsOf(stats(), badge(), drifted()))
  const cardW = () => (onHome() || onContexts() || onList() ? cardWidth(inner(), pageCards().length, dimensions().height) : 0)
  const NAV_KINDS = new Set(["home", "contexts", "nshome", "category", "clusterwide", "namespaces"])
  const dotColor = (tone: string) => (tone === "ok" ? PAL.navajo : tone === "warn" ? PAL.darkOrange : tone === "error" ? PAL.orangeRed : tone === "drift" ? PAL.purple : PAL.slate)
  const cardColor = (tone: CardTone) => (tone === "ok" ? PAL.navajo : tone === "warn" ? PAL.darkOrange : tone === "error" ? PAL.orangeRed : tone === "drift" ? PAL.purple : PAL.slate)

  // Six cards across the cluster page: a glyph, a caption, one number coloured by how well it is, and a few words. A card has an accent bar of its colour.
  const homeCards = (): JSX.Element => {
    const w = cardW()
    if (w <= 0) return <></>
    const list = pageCards()
    const rows = [0, 1, 2].map((line) => (
      <text wrapMode="none" bg={PAL.panel}>
        <span>{"  "}</span>
        {list.map((card) => (
          <>
            <span style={{ fg: cardColor(card.tone) }}>{"\u258c "}</span>
            <span style={{ fg: line === 1 ? cardColor(card.tone) : line === 0 ? PAL.slate : PAL.slate, bold: line === 1 }}>{cardLines(card, w)[line as 0 | 1 | 2] + " "}</span>
          </>
        ))}
      </text>
    ))
    return (
      <>
        {rows}
        <text wrapMode="none" bg={PAL.panel}>{" "}</text>
      </>
    )
  }

  const bodyRows = () => {
    const v = view().type
    // the cards of the cluster page take their rows from the list under them
    // a log keeps one row for the map of where its errors are
    const base = dimensions().height - 12 - (cardW() > 0 ? CARD_ROWS : 0) - (isLog() ? 1 : 0)
    // a text page keeps one empty row under its scrollbar, so a press on the bar cannot land on the path below it
    return Math.max(1, v === "help" || v === "xray" || v === "pulse" ? base + 1 : base)
  }

  const lines = createMemo(() => {
    const body = text() ?? ""
    let all = body.replace(/\n+$/, "").split("\n")
    const v = view()
    // a structured log line reads as time, level, what happened and the rest; j shows the raw JSON again
    if (v.type === "text" && v.logCtx && !rawLogs()) all = all.map(formatLogLine)
    if (v.type === "text" && v.filter) {
      const needle = v.filter.toLowerCase()
      all = all.filter((line) => line.toLowerCase().includes(needle))
    }
    if (!wrap()) return all
    // Soft wrap, as `w`: long log lines continue on the next row.
    const width = Math.max(10, inner() - 4) // what a row really holds beside the scrollbar: a wider chunk overflows and slides sideways under a horizontal swipe
    return all.flatMap((line) => {
      if (line.length <= width) return [line]
      const parts: string[] = []
      for (let i = 0; i < line.length; i += width) parts.push(line.slice(i, i + width))
      return parts
    })
  })

  const xrayLines = createMemo<XLine[]>(() => {
    const v = view()
    if (v.type !== "xray") return []
    const all = flatten(xrayRoots(), v.filter ? new Set<string>() : folded())
    if (!v.filter) return all
    const needle = v.filter.toLowerCase()
    return all.filter((l) => l.node.name.toLowerCase().includes(needle)).map((l) => ({ ...l, guide: "", depth: 0 }))
  })
  const xrayNode = () => xrayLines()[selected()]?.node

  const listLength = () => {
    const v = view()
    if (v.type === "xray") return xrayLines().length
    if (v.type === "pulse") return 0
    if (v.type === "resources") return pickerRows().length
    if (v.type === "text") return lines().length
    return rows().length
  }

  const clampSelection = (index: number) => {
    const max = Math.max(0, listLength() - 1)
    const next = Math.min(max, Math.max(0, index))
    setSelected(next)
    const visible = bodyRows()
    if (next < top()) setTop(next)
    else if (next >= top() + visible) setTop(next - visible + 1)
    const current = currentRow()
    if (current) patchView({ selKey: `${current.ns ?? ""}/${current.name}` })
  }

  const currentRow = (): Row | undefined => {
    const v = view()
    if (v.type === "resources") return pickerRows()[selected()]
    if (v.type === "table" || v.type === "containers") return rows()[selected()]
    if (v.type === "xray") {
      // a tree node answers as a row, so describe, logs and the pod actions work on it like on a table row
      const n = xrayNode()
      return n && !n.ref ? { ns: n.ns, name: n.kind === "container" ? (n.owner ?? n.name) : n.name, cells: [] } : undefined
    }
    return undefined
  }

  // The row under the mouse becomes the selected one, and is remembered like a row chosen with the arrows: a refresh puts the cursor
  // back on the remembered object, so a hover that was not remembered snapped back to the old row a few seconds later.
  const hoverRow = (index: number) => {
    if (picker() || cloudOpen() || selected() === index) return
    setSelected(index)
    const row = currentRow()
    if (row) patchView({ selKey: `${row.ns ?? ""}/${row.name}` })
  }

  // After a refresh the cursor stays on the same object, not the same index.
  createEffect(
    // selKey is a dependency too: the first visit to the contexts list sets it after the rows have arrived.
    on([rows, pickerRows, () => (view() as { selKey?: string }).selKey], () => {
      const v = view()
      if (v.type !== "table" && v.type !== "containers") return
      const key = v.selKey
      if (!key) return
      const list = rows()
      const found = list.findIndex((row) => `${row.ns ?? ""}/${row.name}` === key)
      if (found >= 0 && found !== selected()) setSelected(found)
      else if (found < 0 && selected() >= list.length) setSelected(Math.max(0, list.length - 1))
    }),
  )

  // ---------------------------------------------------------------- actions

  const rowNs = (row: Row) => row.ns ?? (effNs() === "all" ? undefined : effNs())

  const openText = (name: string, title: string, fetch: () => Promise<string>, follow = false, stream?: Extract<View, { type: "text" }>["stream"], logCtx?: Extract<View, { type: "text" }>["logCtx"]) =>
    push({ type: "text", name, title, fetch, follow, ...(stream ? { stream } : {}), ...(logCtx ? { logCtx } : {}), filter: "" })

  const describe = (kind: string, row: Row) => {
    const forNs = rowNs(row)
    openText("describe", `describe(${forNs ? forNs + "/" : ""}${row.name})`, () =>
      sdk.client.experimental.kube
        .describe({ kind, name: row.name, ...(forNs ? { namespace: forNs } : {}), ...withCluster() })
        .then((r) => alignDescribe(r.data?.text ?? String((r.error as any)?.message ?? ""))),
    )
  }

  // The describe page of a secret: the same lines as kubectl prints (sizes, never values), with a Show button beside each key.
  const describeSecret = (row: Row) => {
    const forNs = rowNs(row)
    if (!forNs) return say("Pick a secret in a namespace first.", true)
    openText("secretd", `secret(${forNs}/${row.name})`, () =>
      sdk.client.experimental.kube.describe({ kind: "secrets", name: row.name, namespace: forNs, ...withCluster() }).then((r) => alignDescribe(r.data?.text ?? String((r.error as any)?.message ?? ""))),
    )
    setSecretPage({ ns: forNs, name: row.name })
  }

  // One key's value, on a click: through the guard like `x` (the cluster decides if you may, the policy can refuse, the audit
  // records the secret and the key, never the value). The secret is read once per page and kept only until the page closes.
  const showKey = (key: string) => {
    const page = secretPage()
    if (!page) return
    if (shown()[key] !== undefined) return setShown((s) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== key)))
    void guard({ action: "reveal", kind: "secrets", name: page.name, namespace: page.ns, detail: `value of key ${key} of ${page.name} shown on screen` }, undefined, async () => {
      try {
        if (!secretData) {
          const raw = JSON.parse(await kubectl(["get", "secret", page.name, "-n", page.ns, "-o", "json"], cluster() || undefined))
          secretData = Object.fromEntries(Object.entries<string>(raw.data ?? {}).map(([k, v]) => [k, Buffer.from(v, "base64").toString("utf8")]))
        }
        const value = secretData[key]
        if (value === undefined) return { ok: false, error: "the key is gone" }
        setShown((s) => ({ ...s, [key]: value }))
        return { ok: true }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        say(message, true)
        return { ok: false, error: message.slice(0, 200) }
      }
    })
  }

  // The values of one secret, when you ask: the cluster decides whether you may (a forbidden answer is shown as it is), the
  // policy can refuse (action `reveal`), and the audit trail records the name of the secret, never a value.
  const revealSecret = (row: Row) => {
    const forNs = rowNs(row)
    if (!forNs) return say("Pick a secret in a namespace first.", true)
    void guard({ action: "reveal", kind: "secrets", name: row.name, namespace: forNs, detail: `values of ${row.name} shown on screen` }, undefined, async () => {
      try {
        const raw = await kubectl(["get", "secret", row.name, "-n", forNs, "-o", "json"], cluster() || undefined)
        const lines = secretLines(JSON.parse(raw))
        openText("secret", `secret(${forNs}/${row.name})`, async () => lines.join("\n"))
        return { ok: true }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        say(message, true)
        return { ok: false, error: message.slice(0, 200) }
      }
    })
  }

  // ---- changes that fix a workload: every one goes through the guard (mode, policy, audit) ---------------------------

  const scaleTo = (kind: string, row: Row, replicas: number) => {
    const forNs = rowNs(row)
    if (!forNs) return say("Pick a workload in a namespace first.", true)
    const args = ["scale", `${kind}/${row.name}`, `--replicas=${replicas}`, "-n", forNs]
    const impact: Assessment =
      replicas === 0
        ? { level: "high", lines: [`${MARK.warn}nothing will serve ${row.name}: every caller of it fails until you scale it back`] }
        : { level: "low", lines: [`${MARK.muted}${row.name} runs ${replicas} ${replicas === 1 ? "replica" : "replicas"} afterwards`] }
    guard({ action: "scale", kind, name: row.name, namespace: forNs, detail: `kubectl ${args.join(" ")}` }, impact, async () => {
      const done = await kubectlDone(args)
      if (done.ok) say(`Scaled ${row.name} to ${replicas}`)
      else say(done.error ?? "kubectl failed", true)
      indexCache = undefined // the next read must see the change
      void fetchTable(view(), loadKey())
      return done
    }, { yes: replicas === 0 ? "Yes, stop it" : "Yes, scale" })
  }

  // A service that selects no pod: offer the labels of the workloads that do have pods, then patch after the guard.
  const fixSelector = async (row: Row) => {
    const forNs = rowNs(row)
    if (!forNs) return say("Pick a service in a namespace first.", true)
    try {
      const [svc, pods, workloads] = await Promise.all([
        kget(["get", "service", row.name, "-n", forNs, "-o", "json"]),
        kget(["get", "pods", "-n", forNs, "-o", "json"]),
        kget(["get", "deployments,statefulsets,daemonsets", "-n", forNs, "-o", "json"]),
      ])
      if (!svc.spec?.selector) return say(`${row.name} has no selector: nothing to fix here.`, true)
      const candidates = selectorCandidates(svc, pods.items ?? [], workloads.items ?? [])
      if (!candidates.length) return say(`No workload in ${forNs} has pods with other labels than ${selectorText(svc.spec.selector)}: the problem is not the selector.`, true)
      setSelectorFor({ row, candidates })
      setPicker("selector")
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true)
    }
  }

  const applySelector = (row: Row, selector: Record<string, string>, pods: number, ready: number) => {
    const forNs = rowNs(row)!
    const args = ["patch", `service/${row.name}`, "-n", forNs, "--type=json", "-p", selectorPatch(selector)]
    const impact: Assessment = {
      level: ready === 0 ? "high" : "medium",
      lines: [
        `${MARK.warn}the selector becomes ${selectorText(selector)}: ${pods} pod(s) match, ${ready} ready`,
        ...(ready === 0 ? [`${MARK.warn}none of them is ready, so the service stays without endpoints`] : [`${MARK.muted}endpoints, and the load balancer targets that follow them, return within seconds`]),
      ],
    }
    guard({ action: "edit", kind: "services", name: row.name, namespace: forNs, detail: `kubectl patch service/${row.name} selector -> ${selectorText(selector)}` }, impact, async () => {
      const done = await kubectlDone(args)
      if (done.ok) say(`${row.name} selects ${selectorText(selector)}`)
      else say(done.error ?? "kubectl failed", true)
      indexCache = undefined // the next read must see the change
      void fetchTable(view(), loadKey())
      return done
    }, { yes: "Yes, patch the selector" })
  }

  const rollout = (kind: string, row: Row, verb: "restart" | "undo") => {
    const forNs = rowNs(row)
    if (!forNs) return say("Pick a workload in a namespace first.", true)
    const args = ["rollout", verb, `${kind}/${row.name}`, "-n", forNs]
    const impact: Assessment =
      verb === "restart"
        ? { level: "medium", lines: [`${MARK.warn}pods are replaced one by one; with a single replica the service blinks`] }
        : { level: "medium", lines: [`${MARK.warn}the previous revision comes back; the current one stays in the history`] }
    guard({ action: verb === "restart" ? "restart" : "rollback", kind, name: row.name, namespace: forNs, detail: `kubectl ${args.join(" ")}` }, impact, async () => {
      const done = await kubectlDone(args)
      if (done.ok) say(verb === "restart" ? `Restarting ${row.name}` : `Rolled back ${row.name}`)
      else say(done.error ?? "kubectl failed", true)
      indexCache = undefined // the next read must see the change
      void fetchTable(view(), loadKey())
      return done
    }, { yes: verb === "restart" ? "Yes, restart" : "Yes, roll back" })
  }

  const kubectlArgs = (args: string[]) => [...(cluster() ? [`--context=${cluster()}`] : []), ...args]

  // ---- the guard every change to a cluster goes through ----------------------------------------------------------------

  const ctxName = () => cluster() ?? info()?.context ?? ""
  const modeNow = () => effectiveMode(policy, ctxName(), chosenMode())
  const readOnlyNow = () => modeNow().mode === "readonly"
  const kget = (args: string[]) => kubectl([...args], cluster() || undefined).then((t) => JSON.parse(t))

  type Ask = { action: Action; kind?: string; name?: string; namespace?: string; detail?: string; mutating?: boolean }
  type Done = { ok: boolean; error?: string } | void

  // Writes one line of the audit trail. False means it could not be written.
  const record = (q: Ask, outcome: Outcome, reason?: string, ms?: number) => {
    let entry
    try {
      entry = audit(auditFile(policy), { context: ctxName(), namespace: q.namespace, action: q.action, kind: q.kind, name: q.name, detail: q.detail, outcome, reason, mode: modeNow().mode, ms })
    } catch {
      return false
    }
    // while an incident is being worked on, what was tried (and how it went) goes on its timeline, pointing at the audit line.
    // "approved" goes on it at once, and the end follows: a long action (a drain, a delete that waits for the pod) is on the
    // timeline from the moment it began, even if hm is closed before it finishes. Writing here must never stop the action.
    const inc = active()
    if (inc && q.action !== "mode") {
      try {
        incidentStore()?.event(inc.id, { kind: "action", target: [q.namespace, q.kind, q.name].filter(Boolean).join("/"), text: `${q.action}: ${outcome}${reason ? ` (${reason})` : ""}`, audit_hash: entry.hash, session_id: entry.session, detail: { detail: q.detail, ms, context: ctxName() } })
      } catch {}
    }
    return true
  }

  // The one road to a change: policy, then mode, then (for changes) a look at what it touches and a yes, and every step on
  // the record. If the record cannot be kept, a change does not happen.
  const guard = (q: Ask, impact: (() => Promise<Assessment>) | Assessment | undefined, run: () => Promise<Done> | Done, opts: { confirm?: boolean; yes?: string } = {}) =>
    new Promise<void>((resolve) => {
      const mutating = q.mutating ?? ACTION_CLASS[q.action] === "mutate"
      const v = evaluate(policy, { ...q, context: ctxName(), mutating }, chosenMode())
      if (v.verdict === "deny" || v.verdict === "readonly") {
        record(q, v.verdict === "deny" ? "denied" : "blocked", v.reason)
        notify(v.verdict === "deny" ? `Refused by policy: ${v.reason}` : v.reason, "error")
        return resolve()
      }
      let started = false // a double press on "Yes" must not run a delete twice
      const execute = async () => {
        if (started) return
        started = true
        if (!record(q, "approved", v.reason) && policy.auditRequired && mutating) {
          notify(`The audit trail cannot be written (${auditFile(policy)}): the change was not made.`, "error")
          return resolve()
        }
        const t0 = Date.now()
        try {
          const done = (await run()) ?? { ok: true }
          // the change has happened by now: if its result cannot be written down, say so instead of leaving a line that ends at "approved"
          if (!record(q, done.ok ? "ok" : "error", done.error, Date.now() - t0) && policy.auditRequired && mutating) notify(`The change ran, but its result could not be written to the audit trail (${auditFile(policy)}).`, "error")
        } catch (error) {
          record(q, "error", error instanceof Error ? error.message : String(error), Date.now() - t0)
          notify(error instanceof Error ? error.message : String(error), "error")
        }
        resolve()
      }
      const needsYes = mutating ? v.verdict !== "allow" : v.verdict === "confirm" || opts.confirm
      if (!needsYes) return void execute()
      void (async () => {
        const a = typeof impact === "function" ? await impact().catch((): Assessment => ({ level: "medium", lines: [`${MARK.warn}the impact check failed: decide with care`] })) : (impact ?? { level: "medium" as const, lines: [] })
        setConfirmReq({
          title: `${q.action} ${q.kind ? q.kind + " " : ""}${q.namespace ? q.namespace + "/" : ""}${q.name ?? ""}`.trim(),
          subtitle: q.detail ? `${ctxName()}  ·  ${q.detail}` : ctxName(),
          lines: [...a.lines, ...(v.verdict === "confirm" && v.rule?.reason ? [`${MARK.warn}policy: ${v.reason}`] : [])],
          level: a.level,
          yes: opts.yes ?? "Yes, do it",
          onYes: () => {
            setConfirmReq(undefined)
            void execute()
          },
          onNo: () => {
            setConfirmReq(undefined)
            record(q, "cancelled")
            resolve()
          },
        })
      })()
    })

  const kubectlDone = (args: string[]) =>
    new Promise<{ ok: boolean; error?: string }>((resolve) =>
      execFile("kubectl", kubectlArgs(args), { timeout: 120_000 }, (error, _out, stderr) => resolve(error ? { ok: false, error: (stderr || error.message).trim().split("\n")[0] } : { ok: true })),
    )

  const setMode = (next: Mode) => {
    const q: Ask = { action: "mode", detail: `to ${next}` }
    const lock = effectiveMode(policy, ctxName(), "readwrite")
    if (next === "readwrite" && lock.locked) {
      record(q, "denied", "pinned to read-only by policy")
      return notify(`${ctxName()} is pinned to read-only by policy: it cannot be switched.`, "error")
    }
    if (next === "readwrite" && policy.auditRequired && !record(q, "ok", "switched to read-write")) return notify(`The audit trail cannot be written (${auditFile(policy)}): staying read-only.`, "error")
    if (next === "readonly") record(q, "ok", "switched to read-only")
    setChosenMode(next)
    notify(next === "readwrite" ? "Read-write: every change asks first and is recorded. :ro goes back." : "Read-only: nothing here changes a cluster.", next === "readwrite" ? "info" : "success")
  }

  // Destructive keys need a second press within five seconds: the flash line says what will happen.
  const confirmed = (what: string): boolean => {
    const pending = armed()
    if (pending && pending.what === what && Date.now() - pending.at < 5000) {
      setArmed(undefined)
      return true
    }
    setArmed({ what, at: Date.now() })
    say(`Press again within 5s to confirm: ${what}`)
    return false
  }

  const node = (row: Row, action: "cordon" | "uncordon" | "drain") => {
    if (row.name === "all") return say("Pick a node first.", true)
    const args = action === "drain" ? ["drain", row.name, "--ignore-daemonsets", "--delete-emptydir-data", "--timeout=60s"] : [action, row.name]
    const impact =
      action === "drain"
        ? () => assess("nodes", row.name, undefined, kget)
        : { level: "low" as const, lines: [action === "cordon" ? `${MARK.muted}new pods stop being scheduled onto it; the ones running stay` : `${MARK.muted}the node accepts new pods again`] }
    guard({ action, kind: "nodes", name: row.name, detail: `kubectl ${args.join(" ")}` }, impact, async () => {
      const done = await kubectlDone(args)
      if (done.ok) {
        say(`${action === "drain" ? "Drained" : action === "cordon" ? "Cordoned" : "Uncordoned"} ${row.name}`)
        void fetchTable(view(), loadKey())
      } else say(done.error ?? "kubectl failed", true)
      return done
    }, { yes: action === "drain" ? "Yes, drain it" : "Yes" })
  }

  const remove = (kind: string, row: Row) => {
    const forNs = rowNs(row)
    if (kind === "secrets" || row.name === "all") return say("Not deleting that here.", true)
    const args = ["delete", kind, row.name, ...(forNs ? ["-n", forNs] : [])]
    guard({ action: "delete", kind, name: row.name, namespace: forNs, detail: `kubectl ${args.join(" ")}` }, () => assess(kind, row.name, forNs, kget), async () => {
      const done = await kubectlDone(args)
      if (done.ok) {
        say(`Deleted ${row.name}`)
        void fetchTable(view(), loadKey())
      } else say(done.error ?? "kubectl failed", true)
      return done
    }, { yes: "Yes, delete" })
  }

  const diagnose = (row: Row) => {
    const forNs = rowNs(row)
    if (!forNs) return say("Select a pod in a namespace first.", true)
    openText("diagnose", `diagnose(${forNs}/${row.name})`, () => sdk.client.experimental.kube.diagnose({ namespace: forNs, pod: row.name, ...withCluster() }).then((r) => r.data?.text ?? String((r.error as any)?.message ?? "")))
  }

  // Port-forward needs a port. A pod can declare them on any of its containers (Grafana's are on the third, behind two
  // sidecars), so all containers are read; one port is forwarded straight away, several (or none) open a list where a
  // port can also be typed: `8080` or `local:remote`.
  let reading = false
  const forwardPorts = async (row: Row) => {
    const forNs = rowNs(row)
    if (!forNs) return say("Select a pod in a namespace first.", true)
    if (reading) return
    reading = true
    // reading the pod takes a moment on a remote cluster: say so, or it looks as if nothing happened
    notify(`Reading the ports of ${row.name}…`, "info", 6000)
    let ports: PickerItem<string>[] = []
    try {
      const raw = await kubectl(["get", "pod", row.name, "-n", forNs, "-o", "json"], cluster() || undefined)
      const pod = JSON.parse(raw)
      const seen = new Set<number>()
      for (const container of [...(pod.spec?.containers ?? []), ...(pod.spec?.initContainers ?? []).filter((c: any) => c.restartPolicy === "Always")]) // a sidecar serves ports too
        for (const port of container.ports ?? []) {
          if ((port.protocol ?? "TCP") !== "TCP" || seen.has(port.containerPort)) continue
          seen.add(port.containerPort)
          ports.push({ title: `${port.containerPort}`, footer: `${container.name}${port.name ? " · " + port.name : ""}`, value: String(port.containerPort) })
        }
    } catch (error) {
      reading = false
      return notify(error instanceof Error ? error.message : String(error), "error")
    }
    reading = false
    if (ports.length === 1) return runForward(forNs, row.name, ports[0]!.value)
    setPopup(undefined)
    if (!ports.length) notify(`${row.name} declares no ports: type one (8080, or local:remote)`, "info")
    setForwardTo({ ns: forNs, pod: row.name, ports })
    setPicker("ports")
  }

  // Port-forwards run in the background: hm stays on screen, a pop-up says when the tunnel is up (or why it is not),
  // and `:pf` lists the running ones and stops them. They all end when hm does.
  let forwardId = 0
  const stopAllForwards = () => forwards().forEach((f) => f.stop())
  onCleanup(stopAllForwards)
  process.once("exit", stopAllForwards)

  // kubectl's own words for why it stopped: its last `error:` line, else the explained first line
  const forwardError = (stderr: string) => {
    const line = stderr.split("\n").map((l) => l.trim()).filter((l) => /^error:/i.test(l)).at(-1)
    return (line ?? explain(stderr, cluster() || undefined)).replace(/^error:\s*/i, "")
  }

  const runForward = (forNs: string, pod: string, spec: string) => {
    if (!/^\d{1,5}(:\d{1,5})?$/.test(spec)) return notify(`"${spec}" is not a port: use 8080 or local:remote (8080:80)`, "error")
    const [local, remote = local] = spec.split(":") as [string, string?]
    const remotePort = remote ?? local
    if (forwards().some((f) => f.local === local)) return notify(`localhost:${local} is already forwarded here: stop it with :pf first`, "error")
    const args = [...(cluster() ? [`--context=${cluster()}`] : []), "-n", forNs, "port-forward", pod, `${local}:${remotePort}`]
    guard({ action: "portforward", kind: "pods", name: pod, namespace: forNs, detail: `localhost:${local} to ${pod}:${remotePort}` }, undefined, () => {
    const child = track(spawn("kubectl", args, { stdio: ["ignore", "pipe", "pipe"] }))
    let stderr = ""
    let up = false
    let stopped = false
    const entry: Forward = {
      id: ++forwardId,
      ns: forNs,
      pod,
      local,
      remote: remotePort,
      stop: () => {
        stopped = true
        child.kill()
      },
    }
    setForwards((list) => [...list, entry])
    child.stdout.on("data", (chunk) => {
      if (up || !/Forwarding from/.test(String(chunk))) return
      up = true
      notify(`Forwarded  localhost:${local} → ${pod}:${remotePort}`, "success")
    })
    child.stderr.on("data", (chunk) => (stderr += String(chunk)))
    child.on("error", (error) => notify(error.message.includes("ENOENT") ? "kubectl is not installed" : error.message, "error"))
    child.on("close", () => {
      setForwards((list) => list.filter((f) => f.id !== entry.id))
      if (stopped) return
      notify(up ? `Port-forward localhost:${local} stopped: ${forwardError(stderr)}` : `Port-forward to ${pod}:${remotePort} failed: ${forwardError(stderr)}`, "error")
    })
    })
  }

  const forwardsPicker = (): JSX.Element => (
    <Picker
      title="Port-forwards"
      placeholder="Pick one to stop it"
      items={forwards().map((f) => ({ title: `localhost:${f.local} → ${f.pod}:${f.remote}`, footer: f.ns, value: String(f.id) }))}
      onClose={() => setPicker(undefined)}
      onSelect={(item) => {
        setPicker(undefined)
        const found = forwards().find((f) => String(f.id) === item.value)
        if (!found) return
        found.stop()
        notify(`Stopped  localhost:${found.local} → ${found.pod}:${found.remote}`, "info")
      }}
    />
  )

  const podShell = (row: Row, mode: "shell" | "attach" | "forward") => {
    if (mode === "forward") return void forwardPorts(row)
    const forNs = rowNs(row)
    if (!forNs) return say("Select a pod in a namespace first.", true)
    const ctx = cluster() ? `--context=${cluster()} ` : ""
    const target = `${ctx}-n ${forNs}`
    const script =
      mode === "shell"
        ? `kubectl ${target} exec -it ${row.name} -- sh -c 'command -v bash >/dev/null && exec bash || exec sh'`
        : `kubectl ${target} attach -it ${row.name}`
    guard(
      { action: "exec", kind: "pods", name: row.name, namespace: forNs, detail: mode === "shell" ? "an interactive shell in the container" : "attach to the container's console" },
      { level: "medium", lines: [`${MARK.warn}you get the same access the container has: anything it can reach, you can change`, `${MARK.muted}what you type inside is not recorded here; the start and end of the session are`] },
      async () => {
        try {
          const code = await runInteractive({ renderer, command: "sh", args: ["-c", script] })
          return { ok: code === 0, error: code === 0 ? undefined : `exit ${code}` }
        } catch (error) {
          say(error instanceof Error ? error.message : String(error), true)
          return { ok: false, error: String((error as Error)?.message ?? error) }
        }
      },
      { yes: mode === "shell" ? "Yes, open a shell" : "Yes, attach" },
    )
  }

  // Opens the live object in $KUBE_EDITOR / $VISUAL / $EDITOR (nvim) via
  // `kubectl edit`: :wq applies the change, :q! discards it. kubectl itself
  // validates and re-opens on error, so nothing is applied half-way.
  // Who sent what to an object: the cluster's audit log (EKS keeps it in CloudWatch), asked with Logs Insights for the last day. It is the one place that has
  // the body of a change, not only who wrote a field and when. A query takes a few seconds and scans a fraction of a cent of log.
  // Runs a Logs Insights query on the cluster's audit log and says the answer in words; one place for the object's history and the cluster's feed.
  const auditPage = (name: string, title: string, query: string, what: string) =>
    openText(name, title, async () => {
      const ctx = cluster() || undefined
      const eks = eksOf(await kubectl(["config", "view", "--minify", "-o", "json"], ctx).catch(() => "{}"))
      const group = `/aws/eks/${eks.cluster ?? ctx ?? "cluster"}/cluster`
      const region = eks.region ? ["--region", eks.region] : []
      const now = Math.floor(Date.now() / 1000)
      const label = title.replace(/^audit\(|\)$/g, "")
      try {
        const id = (await aws(["logs", "start-query", ...region, "--log-group-name", group, "--start-time", String(now - 86400), "--end-time", String(now), "--query-string", query, "--query", "queryId", "--output", "text"])).trim()
        for (let i = 0; i < 30; i++) {
          const out = await aws(["logs", "get-query-results", ...region, "--query-id", id, "--output", "json"])
          const status = JSON.parse(out).status
          if (status === "Complete") return toned(auditReport(label, parseAuditRows(out), `CloudWatch Logs Insights, ${group}, the last 24 hours`, what)).join("\n")
          if (status === "Failed" || status === "Cancelled" || status === "Timeout") throw new Error(`the query ${status.toLowerCase()}`)
          await new Promise((r) => setTimeout(r, 1500))
        }
        throw new Error("the query took longer than 45 s")
      } catch (error) {
        return toned([`AUDIT LOG  ${label}`, "", `  ✖ could not read ${group}: ${String((error as Error)?.message ?? error)}`, "", "  The audit log needs the aws CLI, access to CloudWatch Logs, and the cluster's audit logging turned on."]).join("\n")
      }
    })

  const objectAudit = (kind: string, row: Row) => {
    const forNs = rowNs(row)
    auditPage("objaudit", `audit(${kind}/${forNs ? forNs + "/" : ""}${row.name})`, auditQuery(kind, row.name, forNs), "this object")
  }

  // everything a person or a tool wrote to the cluster (or one namespace) in the last day
  const clusterAudit = (forNs?: string) => auditPage("objaudit", `audit(${forNs ? "namespace " + forNs : "cluster"})`, feedQuery(forNs), forNs ? "this namespace" : "this cluster")

  // The editor: the manifests of the namespace as files (a tree on the left, tabs on top), every line marked by who wrote it. Nothing is
  // applied while it is open: after it closes hm shows what changed and asks, then replaces the objects (the resource version makes a change
  // somebody else made meanwhile fail instead of being overwritten).
  const EDITABLE = new Set(EDIT_KINDS.split(","))

  // The history of every Helm release the objects belong to, for the REVISIONS panel.
  const releaseHistory = async (items: any[], forNs: string | undefined, ctx: string | undefined) => {
    const found = new Map<string, string>()
    for (const o of items) {
      const name = o.metadata?.annotations?.["meta.helm.sh/release-name"]
      if (name) found.set(`${o.metadata.namespace}/${name}`, name)
    }
    const history: Revision[] = []
    // the revision in force and the one before it, for each release: the left side of what the last release changed
    const revs = new Map<string, { current?: string; previous?: string }>()
    for (const [key, name] of found) {
      const releaseNs = key.split("/")[0]!
      const list = await helm(["history", name, "-n", releaseNs, "-o", "json", "--max", "8"], ctx).then((t) => JSON.parse(t) as any[], () => [])
      for (const h of [...list].reverse()) history.push({ release: forNs ? name : `${name} (${releaseNs})`, revision: h.revision, status: h.status, updated: h.updated, description: h.description })
      const current = list.find((h) => h.status === "deployed")
      const previous = current ? [...list].filter((h) => h.revision < current.revision && h.status === "superseded").sort((a, b) => b.revision - a.revision)[0] : undefined
      if (current) revs.set(key, { current: String(current.revision), ...(previous ? { previous: String(previous.revision) } : {}) })
    }
    return { history, revs }
  }

  // What the releases say about these objects: their history, the chart of the revision in force and of the one before it. Read once per release.
  type ReleaseData = { history: Revision[]; chartOf: (o: any) => any; previousOf: (o: any) => { previous?: any; revision?: { current?: string; previous?: string } } }
  // When each revision was made. The table the index reads has only ages, so the exact times are asked once (this one does read the secrets' contents,
  // which is why it is not part of the background read) and kept for five minutes.
  let helmTimes: { key: string; at: number; map: Map<string, string> } | undefined
  const releaseTimes = async (ctx: string | undefined) => {
    const key = cluster() ?? ""
    if (helmTimes && helmTimes.key === key && Date.now() - helmTimes.at < 5 * 60_000) return helmTimes.map
    const rows = await kubectl(["get", "secrets", "-A", "-l", "owner=helm", "--no-headers", "-o", "custom-columns=NS:.metadata.namespace,NAME:.metadata.labels.name,VER:.metadata.labels.version,STATUS:.metadata.labels.status,AT:.metadata.creationTimestamp"], ctx).then(parseReleaseRows, () => [])
    helmTimes = { key, at: Date.now(), map: new Map(rows.map((r) => [`${r.ns}/${r.name}/${r.revision}`, r.at])) }
    return helmTimes.map
  }

  const loadReleaseData = async (items: any[], forNs: string | undefined, ctx: string | undefined): Promise<ReleaseData> => {
    const key0 = cluster() ?? ""
    const rows = helmRows && helmRows.key === key0 ? helmRows.rows : undefined
    const found = new Map<string, { ns: string; name: string }>()
    for (const o of items) {
      const name = o.metadata?.annotations?.["meta.helm.sh/release-name"]
      if (name) found.set(`${o.metadata.namespace}/${name}`, { ns: o.metadata.namespace, name })
    }
    // the revisions come from the release secrets the index already read; helm history is asked only when they are not there
    let history: Revision[] = []
    const revs = new Map<string, { current?: string; previous?: string }>()
    if (rows) {
      // the times are never waited for: what was read before is used, and a stale or missing set is asked for in the background (the next sync has it)
      const timed = rows.some((r) => !r.at)
      const times = timed && helmTimes?.key === key0 ? helmTimes.map : undefined
      if (timed) void releaseTimes(ctx)
      for (const [key, r] of found) {
        revs.set(key, revisionsOf(rows, r.ns, r.name))
        for (const row of rows.filter((x) => x.ns === r.ns && x.name === r.name).sort((a, b) => b.revision - a.revision).slice(0, 8)) {
          history.push({ release: forNs ? r.name : `${r.name} (${r.ns})`, revision: row.revision, status: row.status, updated: row.at || times?.get(`${row.ns}/${row.name}/${row.revision}`) || "" })
        }
      }
    } else {
      const got = await releaseHistory(items, forNs, ctx)
      history = got.history
      for (const [k, v] of got.revs) revs.set(k, v)
    }
    // the manifests of the revision in force and of the one before it: from disk when they were read before, from helm (all at once) when not
    const manifests = new Map<string, string>()
    const before = new Map<string, string>()
    await Promise.all(
      [...found].flatMap(([key, r]) => {
        const rev = revs.get(key)
        const ask = (revision?: string) => () => helm(["get", "manifest", r.name, "-n", r.ns, ...(revision ? ["--revision", revision] : [])], ctx).catch(() => "")
        return [
          cachedManifest(ctx ?? "", r.ns, r.name, rev?.current, ask(rev?.current)).then((t) => void manifests.set(key, t)),
          ...(rev?.previous ? [cachedManifest(ctx ?? "", r.ns, r.name, rev.previous, ask(rev.previous)).then((t) => void before.set(key, t))] : []),
        ]
      }),
    )
    const object = (maps: Map<string, string>, o: any) => {
      const rel = o.metadata?.annotations?.["meta.helm.sh/release-name"]
      const text = rel ? maps.get(`${o.metadata?.namespace}/${rel}`) : undefined
      return text ? manifestObject(text, o.kind, o.metadata.name) : undefined
    }
    // an Argo application has no helm release: its "chart" is what its source renders to (in the background; the next read of the session has it)
    const argo = argoCharts(items, async (name) => JSON.parse(await kubectl(["-n", "argocd", "get", "application", name, "-o", "json"], ctx)), ctx ?? "", (m) => say(m, true))
    return {
      history,
      chartOf: (o) => object(manifests, o) ?? argo.chartOf(o),
      previousOf: (o) => (o.metadata?.annotations?.["meta.helm.sh/release-name"] ? { previous: object(before, o), revision: revs.get(`${o.metadata?.namespace}/${o.metadata?.annotations?.["meta.helm.sh/release-name"]}`) } : argo.previousOf(o)),
    }
  }

  // What is not released yet: the charts listed in ~/.config/hm/charts.yaml, rendered with the values their releases already have and compared with what
  // is deployed. A render costs a helm call, so it is kept until the revision, or a file of the chart, changes.
  const pendingCache = new Map<string, Pending[]>()
  const pendingWarned = new Set<string>()
  const pendingFor = async (ctx: string | undefined): Promise<Entry[]> => {
    const confs = loadChartConfig()
    const rows = helmRows && helmRows.key === (cluster() ?? "") ? helmRows.rows : []
    const out: Entry[] = []
    for (const conf of confs) {
      const revision = revisionsOf(rows, conf.namespace, conf.release).current
      if (!revision) continue // the release is not deployed (here): nothing to compare the chart with
      const key = `${ctx ?? ""}/${conf.namespace}/${conf.release}@${revision}:${chartFingerprint(conf.path)}`
      let list = pendingCache.get(key)
      if (!list) {
        const scratch = mkdtempSync(path.join(tmpdir(), "hm-chart-"))
        try {
          const deployed = await cachedManifest(ctx ?? "", conf.namespace, conf.release, revision, () => helm(["get", "manifest", conf.release, "-n", conf.namespace], ctx).catch(() => ""))
          const values = await helm(["get", "values", conf.release, "-n", conf.namespace, "-o", "json"], ctx)
          const file = path.join(scratch, "values.json")
          writeFileSync(file, values, { mode: 0o600 }) // the values of a release may hold something private: a file only this user reads, gone at once
          const rendered = await helm(["template", conf.release, conf.path, "-n", conf.namespace, "-f", file], ctx)
          list = pendingBetween(manifestObjects(deployed), manifestObjects(rendered), conf.namespace)
        } catch (error) {
          if (!pendingWarned.has(key)) say(`Not released yet: could not render ${conf.path}: ${String((error as Error)?.message ?? error).slice(0, 120)}`, true)
          pendingWarned.add(key)
          list = []
        } finally {
          rmSync(scratch, { recursive: true, force: true })
        }
        pendingCache.set(key, list)
      }
      out.push(...pendingEntries(list, conf, revision))
    }
    return out
  }

  type Plan = { items: any[]; place?: (o: any) => string; groups?: GroupMeta[]; release?: ReleaseData; extra?: Entry[]; target: (infos: FileInfo[]) => string | undefined }

  // Opens the editor on a session, and when it closes shows what was changed and asks before it applies it.
  // `ask`: say what is about to open and wait for a yes, for the entries a stray click or Enter can reach (the header chip, a restored cursor on a home row).
  const runEditor = async (what: { kind: string; name: string; ns?: string; label: string; dir: string; intro: string }, load: (fresh?: boolean) => Promise<Plan>, ask = false) => {
    const ctx = cluster() || undefined
    let session: ReturnType<typeof writeSession> | undefined
    let releaseData: ReleaseData | undefined // what the releases say, kept for the apply: it hands restored fields back to them
    // opening only reads (it is allowed in read-only mode and asks nothing): the apply after it is what asks
    await guard(
      { action: "edit", kind: what.kind, name: what.name, namespace: what.ns, detail: `open ${what.label} in the editor (nothing is applied until the diff is confirmed)`, mutating: false },
      ask ? { level: "low" as const, lines: [`${MARK.muted}opens nvim; nothing is applied until you confirm a diff`] } : undefined,
      async () => {
        try {
          const plan = await load(false)
          const release = plan.release ?? (await loadReleaseData(plan.items, what.ns, ctx))
          releaseData = release
          session = writeSession(what.dir, ctx ?? "current", what.ns ?? "all namespaces", plan.items, release.history, plan.place, plan.groups, release.chartOf, release.previousOf, plan.extra)
          const target = plan.target(session.infos)
          if (!target) {
            say("Nothing to edit", true)
            return { ok: false, error: "nothing to edit" }
          }
          ensureNvimConfig()
          const run = editorCommand(process.env, path.join(what.dir, target), kittyBinary())
          // live: while the editor is open the cluster is read again every few seconds and the session follows it (see syncSession)
          let busy = false
          const tick = async () => {
            if (busy || !session || callGuard.heldOff(ctx)) return // a cluster that is not answering is left alone until it does
            busy = true
            try {
              const again = await load(true)
              const rel = again.release ?? (await loadReleaseData(again.items, what.ns, ctx))
              syncSession(session, again.items, rel.history, again.place, again.groups, rel.chartOf, rel.previousOf, again.extra)
            } catch (error) {
              markSyncError(session, String((error as Error)?.message ?? error))
            } finally {
              busy = false
            }
          }
          const first = setTimeout(tick, 700) // what it opened with may be minutes old: bring it up to date at once
          const poll = setInterval(tick, 5000)
          try {
            const code = await runInteractive({ renderer, command: run.command, args: run.args, env: { NVIM_APPNAME, HM_WS: what.dir, HM_META: metaPath(what.dir), HM_BASE: baseDir(what.dir), HM_ORIG: origDir(what.dir) } })
            return { ok: code === 0, error: code === 0 ? undefined : `nvim exited with code ${code}` }
          } finally {
            clearTimeout(first)
            clearInterval(poll)
          }
        } catch (error) {
          say(String((error as Error)?.message ?? error), true)
          return { ok: false, error: String((error as Error)?.message ?? error) }
        }
      },
      { confirm: ask, yes: "Yes, open the editor" },
    )
    if (!session) return
    const changed = changedFiles(what.dir, session.infos)
    if (!changed.length) return say("Editor closed: nothing changed, nothing applied")
    const lines: string[] = []
    for (const { info, edited } of changed) {
      lines.push(`${MARK.head}${info.kind}/${info.name}`)
      for (const l of (await diffText(info.text, edited)).slice(0, 24)) lines.push(l.startsWith("+") ? `${MARK.ok}${l}` : l.startsWith("-") ? `${MARK.error}${l}` : `${MARK.muted}${l}`)
    }
    if (changed.some((c) => c.info.release)) lines.push("", `${MARK.muted}Fields put back to the release's values return to the release with their ownership (its whole chart object is applied, as its own field manager, forced), so its next upgrade does not conflict; anything else you edited is replaced on top.`)
    await guard(
      { action: "edit", kind: what.kind, name: changed.map((c) => c.info.name).join(","), namespace: what.ns, detail: `apply ${changed.length} edited manifest(s): ${changed.map((c) => `${c.info.kind}/${c.info.name}`).join(", ")}` },
      { level: "high", lines },
      async () => {
        const failed: string[] = []
        for (const { info, edited } of changed) {
          try {
            // the object is read once more: if only its version moved (a status update is a new version) the edit goes in with the current one;
            // if its content changed in the cluster since the editor loaded it, nothing is overwritten
            const nowObj = JSON.parse(await kubectl(["get", info.kind, info.name, ...(info.ns ? ["-n", info.ns] : []), "-o", "json", "--show-managed-fields"], ctx))
            if (withoutVersion(exportObject(info.kind, nowObj).text) !== withoutVersion(info.text)) throw new Error("it changed in the cluster after the editor loaded it: close the editor and open it again")
            const scratch = mkdtempSync(path.join(tmpdir(), "hm-apply-")) // not in the session folder: the editor's tree shows that
            try {
              const replace = async (text: string, version: string) => {
                const target = path.join(scratch, "object.yaml")
                writeFileSync(target, withVersion(text, version))
                await kubectl(["replace", "-f", target], ctx)
              }
              // Putting a field back to the release's value with a replace would make the replacer its owner, and the release's next upgrade would conflict
              // with it. A field changes owner only when an apply is forced over a different value, and an apply as the release's field manager must say
              // everything that manager owns (it deletes what it leaves out). So when fields are put back, the WHOLE chart object is applied first, as the
              // release's own manager and forced: they return to the release with their owner. What else was edited is replaced on top.
              const before = originOf(nowObj)
              const chart = releaseData?.chartOf(nowObj)
              const manager = before.writers.find((w) => w.source === "release")?.manager
              const editedObj = (globalThis as any).Bun.YAML.parse(edited)
              const restores = before.source === "release+hand" && !!chart && !!manager && restoredPaths(nowObj, editedObj, chart).length > 0
              if (restores) {
                const object = JSON.parse(JSON.stringify(chart))
                object.metadata.namespace ??= nowObj.metadata.namespace
                delete object.status
                const file = path.join(scratch, "chart.json")
                writeFileSync(file, JSON.stringify(object))
                await kubectl(["apply", "--server-side", `--field-manager=${manager}`, "--force-conflicts", "-f", file], ctx)
                const fresh = JSON.parse(await kubectl(["get", info.kind, info.name, ...(info.ns ? ["-n", info.ns] : []), "-o", "json"], ctx))
                if (withoutVersion(exportObject(info.kind, fresh).text) !== withoutVersion(edited)) await replace(edited, fresh.metadata.resourceVersion)
              } else await replace(edited, nowObj.metadata.resourceVersion)
            } finally {
              rmSync(scratch, { recursive: true, force: true })
            }
          } catch (error) {
            failed.push(`${info.kind}/${info.name}: ${String((error as Error)?.message ?? error)}`)
          }
        }
        if (failed.length) {
          say(failed.join("; "), true)
          return { ok: false, error: failed.join("; ") }
        }
        say(`Applied ${changed.length} manifest(s)`)
        void loadIndex(true).catch(() => undefined)
        return { ok: true }
      },
      { yes: `Yes, apply ${changed.length}` },
    )
  }

  // `y` on a manifest: the manifests of its namespace, a folder per kind.
  const editSession = (kind: string, row: Row, forNs: string) => {
    const ctx = cluster() || undefined
    return runEditor(
      { kind, name: row.name, ns: forNs, label: `${kind}/${row.name} (the manifests of ${forNs})`, dir: sessionDir(ctx ?? "current", forNs), intro: `opens the manifests of ${forNs} in nvim` },
      async (fresh) => {
        const seen = !fresh && trackedRaw && trackedRaw.key === (cluster() ?? "") && Date.now() - trackedRaw.at < FRESH_MS ? trackedRaw.items.filter((o) => o.metadata?.namespace === forNs) : undefined
        const items = seen ?? ((JSON.parse(await kubectl(["get", EDIT_KINDS, "-n", forNs, "-o", "json", "--show-managed-fields"], ctx)).items ?? []) as any[])
        return { items, target: (infos) => infos.find((i) => i.kind === kind && i.name === row.name)?.file }
      },
    )
  }

  // `rollouts.argoproj.io,scaledobjects.keda.sh`: those of them the cluster has (read once per cluster)
  const customKindsCache = new Map<string, string>()
  const customKinds = async (ctx: string | undefined) => {
    const key = ctx ?? ""
    if (customKindsCache.has(key)) return customKindsCache.get(key)!
    const names = (await kubectl(["api-resources", "-o", "name", "--verbs=list"], ctx).catch(() => "")).split("\n")
    const have = ["rollouts.argoproj.io", "scaledobjects.keda.sh"].filter((n) => names.includes(n)).join(",")
    customKindsCache.set(key, have)
    return have
  }

  // Changes: straight into the editor, with what was written by a person or a release as the tree: Drifted (violet), Hands (red), Helm (blue).
  const changesSession = (ask = false) => {
    const ctx = cluster() || undefined
    return runEditor(
      { kind: "changes", name: "changes", label: "the changes of the cluster", dir: sessionDir(ctx ?? "current", "_changes"), intro: "opens what changed in the cluster (by a release, by a hand, drifted from a release) in nvim" },
      async (fresh) => {
        // what the last read of the cluster saw, when it was a few seconds ago: no call to the cluster at all
        const seen = !fresh && trackedRaw && trackedRaw.key === (cluster() ?? "") && Date.now() - trackedRaw.at < FRESH_MS ? trackedRaw.items : undefined
        const base = seen ?? ((JSON.parse(await kubectl(["get", `${EDIT_KINDS},${EDIT_KINDS_CLUSTER}`, "-A", "-o", "json", "--show-managed-fields"], ctx)).items ?? []) as any[])
        // the kinds of the rollout controller and of KEDA, when the cluster has them: a release changes a rollout's strategy, not a deployment's
        const custom = await customKinds(ctx)
        const more = custom ? (((JSON.parse(await kubectl(["get", custom, "-A", "-o", "json", "--show-managed-fields"], ctx).catch(() => '{"items":[]}')).items ?? []) as any[])) : []
        const all = [...base, ...more]
        // the releases first: what is "drifted" is decided by comparing values with the chart, not by who wrote a field
        const release = await loadReleaseData(all, undefined, ctx)
        // what hm saw of each object before: the older version of a changed one is its "was" and its History
        const now = Date.now()
        const root = historyRoot(ctx ?? "current")
        const changedOnes: { obj: any; versions: { time: number; text: string }[] }[] = []
        for (const o of all) {
          if (o.kind === "Secret" || !o.metadata?.name) continue
          if (isLeaderLease(o)) {
            forget(root, o)
            continue
          }
          const times = recordSeen(root, o, now)
          if (!changedIn(times, now, 24 * 3600_000)) continue
          const versions = versionsOf(root, o, times)
          if (versions.length < 2) continue
          previousVersion.set(o, { ...versions[1], count: linesChanged(versions[1].text, versions[0].text) })
          changedOnes.push({ obj: o, versions })
        }
        const set = changeSet(all, now, 24 * 3600_000, release.chartOf, (o) => previousVersion.has(o))
        const group = new Map(set.map((c) => [c.obj, c.group]))
        const inSet = new Set(set.map((c) => c.obj))
        const past = historyEntries(changedOnes.filter((c) => inSet.has(c.obj)), historyFile)
        const extra = [...(await pendingFor(ctx)), ...past]
        const groups = GROUPS.map((g) => ({ dir: g.dir, label: g.label, hl: g.hl, count: (g.dir === "Helm" ? lastBurstCount(set) : set.filter((c) => c.group === g.dir).length) + (g.dir === "Pending" ? extra.filter((e) => e.info.source === "pending").length : 0) + (g.dir === "History" ? past.length : 0) })).filter((g) => g.count > 0)
        return {
          items: set.map((c) => c.obj),
          extra,
          place: (o) => changeFile(group.get(o)!, o),
          groups,
          release,
          target: (infos) => infos[0]?.file,
        }
      },
      ask,
    )
  }

  const yaml = (kind: string, row: Row) => {
    if (kind === "secrets") return say("Secret values are never shown — use describe for key names and sizes.", true)
    const forNs = rowNs(row)
    // the manifests of a namespace open in the IDE-style editor; anything else (a node, a pod) opens kubectl edit as before
    if (forNs && EDITABLE.has(kind) && nvimAvailable() && !process.env.HM_PLAIN_EDITOR) return void editSession(kind, row, forNs)
    const editor = process.env.KUBE_EDITOR || process.env.VISUAL || process.env.EDITOR || "nvim"
    guard(
      { action: "edit", kind, name: row.name, namespace: forNs, detail: `kubectl edit ${kind} ${row.name}` },
      { level: "medium", lines: [`${MARK.warn}opens the live object in ${editor}: whatever you save is applied to the cluster at once`, `${MARK.muted}:q! leaves it unchanged`] },
      async () => {
        try {
          const code = await runInteractive({
            renderer,
            // kubectl's own "Edit cancelled, no changes made." goes to stderr and would stay in the terminal after hm exits;
            // the editor only needs stdin and stdout.
            command: "sh",
            args: ["-c", 'exec kubectl "$@" 2>/dev/null', "sh", ...(cluster() ? [`--context=${cluster()}`] : []), "edit", kind, row.name, ...(forNs ? ["-n", forNs] : [])],
            env: { KUBE_EDITOR: editor },
          })
          if (code === 0) say(`${kind}/${row.name}: editor closed: changes (if any) applied`)
          else say(`kubectl edit exited with code ${code}`, true)
          return { ok: code === 0, error: code === 0 ? undefined : `exit ${code}` }
        } catch (error) {
          say(String((error as Error)?.message ?? error), true)
          return { ok: false, error: String((error as Error)?.message ?? error) }
        }
      },
      { yes: "Yes, open the editor" },
    )
  }

  // Logs belong to a container: the one asked for, else the pod's default (the default-container annotation, else the first of spec.containers).
  // ALL merges every container by time. The request always names the container, so kubectl never picks one silently.
  const LOG_TAILS = [100, 400, 2000]
  const logs = async (forNs: string, pod: string, container: string | undefined, previous: boolean, tail = 400) => {
    const list = await sdk.client.experimental.kube.containers({ namespace: forNs, pod, ...withCluster() }).then((r) => r.data ?? [], () => [])
    const names = list.map((c) => c.name)
    const current = container ?? list.find((c) => c.default)?.name ?? names[0]
    if (!current) return say(`No container found in ${pod}`, true)
    const merged = current === ALL
    // the lines of init containers that are done and of ephemeral ones are readable too, so all of them are offered
    const explainWhy = async (error?: string, c?: string) => {
      const why = await sdk.client.experimental.kube.whyNoLogs({ namespace: forNs, pod, ...(c ? { container: c } : {}), ...(error ? { error } : {}), ...withCluster() }).then((r) => r.data?.text ?? "", () => "")
      return why
    }
    openText(
      previous ? "logs previous" : "logs",
      `logs(${forNs}/${pod}${merged ? ", all containers" : ":" + current}${previous ? ", previous" : ""})`,
      async () => {
        const r = merged
          ? await sdk.client.experimental.kube.podLogsAll({ namespace: forNs, pod, containers: names, tail: String(tail), ...(previous ? { previous: "true" } : {}), ...withCluster() } as any)
          : await sdk.client.experimental.kube.podLogs({ namespace: forNs, pod, container: current, tail: String(tail), ...(previous ? { previous: "true" } : {}), ...withCluster() } as any)
        const text = r.data?.text ?? ""
        const useful = merged ? text.split("\n").some((l) => /^\[[^\]]+\] \d\d:\d\d:\d\d/.test(l)) : Boolean(text.trim())
        if (useful) return text
        const error = r.error ? String((r.error as any).message ?? r.error) : undefined
        return [text.trim(), await explainWhy(error, merged ? undefined : current)].filter(Boolean).join("\n\n") || "(no log lines)"
      },
      !previous,
      previous ? undefined : { namespace: forNs, pod, ...(merged ? { containers: names } : { container: current }), tail, ...withCluster() },
      { ns: forNs, pod, names, current, previous, tail },
    )
  }

  // [ and ] go to the next and the previous container (ALL last), p toggles the run before the last restart, t cycles how many lines.
  const switchLogs = (change: { step?: number; previous?: boolean; tail?: boolean }) => {
    const v = view()
    if (v.type !== "text" || !v.logCtx) return
    const c = v.logCtx
    const order = c.names.length > 1 ? [...c.names, ALL] : c.names
    const at = Math.max(0, order.indexOf(c.current))
    const next = change.step ? order[(at + change.step + order.length) % order.length]! : c.current
    const previous = change.previous ? !c.previous : c.previous
    const tail = change.tail ? LOG_TAILS[(LOG_TAILS.indexOf(c.tail) + 1) % LOG_TAILS.length]! : c.tail
    back()
    void logs(c.ns, c.pod, next, previous, tail)
  }

  // A pod has no logs of its own: its containers do. One container opens at once (the default one); the pod's page of containers is one key away.
  const podLogs = async (row: Row, previous: boolean) => {
    const forNs = rowNs(row)
    if (!forNs) return say("Select a pod in a namespace first.", true)
    void logs(forNs, row.name, undefined, previous)
  }

  // Points the screen at one cluster. Namespace goes back to "all": a namespace
  // from the previous cluster means nothing here.
  const useCluster = (name: string) => {
    setCluster(name)
    setNsSignal("all")
    say(`Cluster ${name}`)
  }

  // ---- the relation index and what Enter does -------------------------------------------------------------------------
  // One read of the objects and what they say about each other (owners, selectors, backends). Every page above a list,
  // every ⚠, and every jump to a child or a relative comes from it, so they cannot disagree.

  // Read in parallel groups (kubectl fetches the kinds of one call one after another, so 21 kinds in one call took ~2.8 s;
  // ten calls at once take ~1.1 s). The big cluster-wide kinds (CRDs, cluster roles: ~3 MB) are not part of it: only their
  // counts are read, and only for the cluster-wide page.
  const CORE_GROUPS = ["pods", "deployments,replicasets,statefulsets", "daemonsets,jobs,cronjobs", "services,endpointslices,ingresses", "networkpolicies,configmaps", "persistentvolumeclaims,serviceaccounts,roles", "rolebindings,horizontalpodautoscalers,poddisruptionbudgets,resourcequotas,limitranges"]
  const TRACKED = `${EDIT_KINDS},${EDIT_KINDS_CLUSTER}` // the objects the editor shows: read with who wrote each field, and kept for it
  const SMALL_WIDE = "nodes,namespaces,persistentvolumes,storageclasses,ingressclasses"
  const HEAVY_WIDE = ["clusterroles", "clusterrolebindings", "priorityclasses", "runtimeclasses", "validatingwebhookconfigurations", "mutatingwebhookconfigurations", "customresourcedefinitions"]
  const GATEWAY_API = "gateways.gateway.networking.k8s.io,httproutes.gateway.networking.k8s.io,grpcroutes.gateway.networking.k8s.io,referencegrants.gateway.networking.k8s.io,gatewayclasses.gateway.networking.k8s.io"
  const [hasGateway, setHasGateway] = createSignal(false)
  const gatewayKnown = new Map<string, boolean>() // per cluster: asked once, and not again when the cluster has none
  const [badge, setBadge] = createSignal<ReturnType<typeof triageCounts> | undefined>()
  const [drifted, setDrifted] = createSignal(0) // objects of a release whose value differs from its chart, for the header
  const [upFrom, setUpSince] = createSignal<number | undefined>()
  const [stats, setStats] = createSignal<Stats | undefined>() // the numbers of the cards on the cluster page
  const [triageMore, setTriageMore] = createSignal(false) // the things only worth knowing, listed on the problems page when you ask
  let indexCache: { key: string; at: number; items: Items } | undefined
  let indexBusy: { key: string; run: Promise<Items> } | undefined

  // While an incident is being worked on, what hm sees appear and clear goes on its timeline with the time, next to what you did:
  // that is what gives the time to detect and the time to recover without anyone writing them down.
  const noteTransitions = () => {
    const events = drainTransitions()
    const inc = active()
    if (!inc || !events.length) return
    try {
      for (const e of events) {
        const f = e.finding
        incidentStore()?.event(inc.id, {
          kind: "note",
          target: f.ref ? `${f.kind}/${f.ref}` : undefined,
          text: e.type === "detected" ? `hm saw: ${f.who}   ${f.why}${e.returns ? `   (back, ${e.returns}x)` : ""}` : `hm saw it clear: ${f.who}   ${f.why}`,
        } as any)
      }
    } catch {} // a timeline that cannot be written must never stop the page
  }

  // what the last read of the cluster saw, kept whole for the editor: opening it then asks the cluster for nothing (it reads again in the background)
  let trackedRaw: { key: string; at: number; items: any[] } | undefined
  let helmRows: { key: string; at: number; rows: ReleaseRow[] } | undefined
  // the editor opens from what hm last read, however old (up to this), and its first sync a moment later brings it up to date: nothing waits for the cluster
  const FRESH_MS = 5 * 60_000
  const TRACKED_EVERY_MS = 30_000

  // How many objects differ from their release's chart: the same test the Changes editor uses, run after each read of the cluster, so the header
  // knows without anyone opening anything. The charts come from the disk cache; only a revision seen for the first time asks helm.
  let driftBusy = false
  const updateDrift = async (key: string) => {
    const seen = trackedRaw
    if (driftBusy || !seen || seen.key !== key) return
    driftBusy = true
    try {
      const release = await loadReleaseData(seen.items.filter((o) => o.metadata?.annotations?.["meta.helm.sh/release-name"]), undefined, cluster() || undefined)
      setDrifted(changeSet(seen.items, Date.now(), 24 * 3600_000, release.chartOf).filter((c) => c.group === "Drifted").length)
    } catch {
      // the badge stays as it was: no answer is not "nothing drifted"
    } finally {
      driftBusy = false
    }
  }

  // What was read last time, from disk, shown at once with its age until the first real read of this run lands.
  const [staleAt, setStaleAt] = createSignal<number | undefined>()
  let savedAt = 0
  const seedFromDisk = (key: string) => {
    if (indexCache?.key === key) return
    const old = loadIndexFile(key)
    if (!old) return
    indexCache = { key, at: old.at, items: old.items }
    setStaleAt(old.at)
    setBadge(triageCounts(old.items))
    setStats(statsOf(old.items))
  }
  let indexTook = 0
  let indexEnd = 0
  const indexRested = () => Date.now() - indexEnd >= restFor(indexTook)
  const refreshIndex = (key: string): Promise<Items> => {
    if (indexBusy && indexBusy.key === key) return indexBusy.run
    const ctx = cluster() || undefined
    const read = (kinds: string, extra: string[] = ["-A"]) => kubectl(["get", kinds, ...extra, "-o", "json"], ctx).then((t) => (JSON.parse(t).items ?? []) as any[])
    const t0 = performance.now()
    const run = (async () => {
      // who wrote each object people change is slow to move and the heaviest thing read (every object with its managed fields): it is read again at most every 30 s
      const reuse = trackedRaw && trackedRaw.key === key && Date.now() - trackedRaw.at < TRACKED_EVERY_MS ? trackedRaw.items : undefined
      // The slowest read (every editable object with its managed fields, ~3 s) is not waited for: the pages above the lists need only
      // the rest. It lands a moment later and fills in who wrote each object; until then the last known answer stands.
      const trackedRead = reuse ? Promise.resolve(reuse) : read(TRACKED, ["-A", "--show-managed-fields"]).then(withoutClusterRbac).catch(() => [] as any[])
      const [core, small, events, gateway, eventNames, rows, secretNames] = await Promise.all([
        Promise.all(CORE_GROUPS.map((g) => read(g))),
        read(SMALL_WIDE, []).catch(() => [] as any[]),
        read("events", ["-A", "--field-selector", "type=Warning"]).catch(() => [] as any[]),
        gatewayKnown.get(key) === false ? Promise.resolve(undefined) : read(GATEWAY_API).catch(() => undefined),
        // only how many events each namespace has (its list shows them all); the warnings are read in full above
        kubectl(["get", "events", "-A", "--no-headers", "-o", "custom-columns=NS:.metadata.namespace"], ctx).catch(() => ""),
        // one secret per release revision, labelled with release, revision and status: what is deployed, without calling helm. The server-side table is
        // asked for, so the secrets' contents (a whole packed release each) stay in the cluster.
        kubectl(["get", "secrets", "-A", "-l", "owner=helm", "-L", "name,version,status", "--no-headers"], ctx).then(parseReleaseTable, () => undefined),
        // the secrets themselves are only names to the index: the table, not the objects, so no secret value is read at all
        kubectl(["get", "secrets", "-A", "--no-headers"], ctx).then(parseSecretNames, () => [] as any[]),
      ])
      if (rows) helmRows = { key, at: Date.now(), rows }
      gatewayKnown.set(key, gateway !== undefined)
      setHasGateway(gateway !== undefined)
      const items = groupItems([...core.flat(), ...small, ...secretNames, ...(gateway ?? []), ...events])
      const originsOf = (tracked: any[]) => tracked.map((o: any) => ({ okind: pluralOf(o.kind), metadata: { name: o.metadata?.name, namespace: o.metadata?.namespace }, origin: originOf(o) }))
      items.origins = reuse ? originsOf(reuse) : indexCache?.key === key ? (indexCache.items.origins ?? []) : []
      items.events_total = eventNames.split("\n").map((l) => l.trim()).filter(Boolean).map((ns) => ({ metadata: { namespace: ns } }))
      indexCache = { key, at: Date.now(), items }
      setStaleAt(undefined)
      if (Date.now() - savedAt > 30_000) { savedAt = Date.now(); setTimeout(() => saveIndex(key, savedAt, items), 0) } // not on the beat of the read, and not more than every 30 s
      setBadge(triageCounts(items)) // what is wrong is in the header of every page
      setStats(statsOf(items))
      setUpSince(upSince(items.nodes ?? []))
      noteTransitions()
      if (!reuse) {
        void trackedRead.then((tracked) => {
          trackedRaw = { key, at: Date.now(), items: tracked }
          void updateDrift(key)
          if (tracked.length || !items.origins) items.origins = originsOf(tracked)
          if (indexCache?.items === items) {
            setBadge(triageCounts(items))
            setStats(statsOf(items))
          }
        })
      }
      return items
    })().finally(() => {
      indexTook = performance.now() - t0
      indexEnd = Date.now()
      profLog(`index ${indexTook.toFixed(0)} ms`)
      if (indexBusy?.run === run) indexBusy = undefined
    })
    indexBusy = { key, run }
    return run
  }

  // The index is shown at once from what was read last, and read again in the background when that is a few seconds old, so a
  // page never waits for kubectl twice. `fresh` waits for a new read: for the screens that must show the cluster as it is now.
  const loadIndex = (fresh = false): Promise<Items> => {
    const key = cluster() ?? ""
    const c = indexCache
    if (!fresh && c && c.key === key) {
      if (Date.now() - c.at > 4000 && indexRested()) void refreshIndex(key).catch(() => undefined)
      return Promise.resolve(c.items)
    }
    return refreshIndex(key)
  }

  // only the counts of the big cluster-wide kinds, for the cluster-wide page
  const loadWideCounts = async (): Promise<Items> => {
    const ctx = cluster() || undefined
    const out: Items = {}
    await Promise.all(HEAVY_WIDE.map(async (kind) => {
      const names = await kubectl(["get", kind, "-o", "name"], ctx).catch(() => "")
      out[kind] = names.split("\n").filter(Boolean).map((n) => ({ kind: "", metadata: { name: n } }))
    }))
    return out
  }

  // warm it as soon as there is a cluster, so the first page is instant
  if (cluster()) { seedFromDisk(cluster()!); void loadIndex().catch(() => undefined) }
  createEffect(on(cluster, (c) => { if (c) { seedFromDisk(c); void loadIndex().catch(() => undefined) } }, { defer: true }))

  const findObject = (it: Items, kind: string, row: Row) => (it[kind] ?? []).find((o) => o.metadata?.name === row.name && (CLUSTER_SCOPED.has(kind) || o.metadata?.namespace === rowNs(row)))

  // The page of the objects a relation names. One namespace keeps that scope; several (a route in another namespace) widen it.
  const openRel = (rel: Rel, via: string) => {
    if (rel.kind === "containers") {
      const [podNs, pod] = rel.refs[0]!.split("/")
      return push({ type: "containers", ns: podNs!, pod: pod!, filter: "" })
    }
    const spaces = new Set(rel.refs.map((r) => (r.includes("/") ? r.split("/")[0]! : "")))
    const scope = CLUSTER_SCOPED.has(rel.kind) ? undefined : spaces.size === 1 && !spaces.has("") ? [...spaces][0] : "all"
    push({ type: "table", kind: rel.kind, ns: scope, only: rel.refs, via, filter: "" })
  }

  // Enter on an object: its first child (deployment to replica sets, service to endpoint slices, ingress to its services, pod to containers).
  const drill = async (kind: string, row: Row) => {
    try {
      const it = await loadIndex()
      const o = findObject(it, kind, row)
      if (!o) return say(`${row.name} is not in the index yet: press ctrl-r and try again.`, true)
      const first = primaryOf(relations(it, kind, o), kind)
      if (!first) return say(`Nothing under ${row.name}: space shows what it relates to, d describes it.`)
      openRel(first, row.name)
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true)
    }
  }

  // A named relation of the selected object, for the keys that go straight there (J owner, p pods).
  const goRelation = async (kind: string, row: Row, key: string) => {
    try {
      const it = await loadIndex()
      const o = findObject(it, kind, row)
      const rel = o ? relations(it, kind, o).find((r) => r.key === key) : undefined
      if (!rel) return say(key === "owner" ? `${row.name} has no owner: nothing manages it.` : `${row.name} has no ${key}.`, true)
      openRel(rel, row.name)
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true)
    }
  }

  const [relFor, setRelFor] = createSignal<{ kind: string; row: Row; rels: Rel[] } | undefined>()
  const showRelations = async (kind: string, row: Row) => {
    try {
      const it = await loadIndex()
      const o = findObject(it, kind, row)
      if (!o) return say(`${row.name} is not in the index yet: press ctrl-r and try again.`, true)
      setRelFor({ kind, row, rels: relations(it, kind, o) })
      setPicker("relations")
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true)
    }
  }

  // The path traffic takes to a service, from the outside in, with the first broken step marked.
  const traceScreen = (kind: string, row: Row) => {
    const forNs = rowNs(row)
    openText("trace", `traffic(${forNs ? forNs + "/" : ""}${row.name})`, async () => {
      const it = await loadIndex()
      const o = findObject(it, kind, row)
      if (!o) return "Not found in the cluster any more."
      if (kind === "services") return trace(it, o).join("\n")
      const names = relations(it, kind, o).find((r) => r.key === "services")?.refs ?? []
      const svcs = names.map((n) => (it.services ?? []).find((x) => ref(x) === n)).filter(Boolean)
      return svcs.length ? svcs.map((x) => trace(it, x).join("\n")).join("\n\n") : "No backend service found for it."
    })
  }

  const nodeScreen = (row: Row) =>
    openText("node", `node(${row.name})`, async () => {
      const it = await loadIndex()
      const o = (it.nodes ?? []).find((n) => n.metadata?.name === row.name)
      return o ? nodeSummary(it, o).join("\n") : "Node not found."
    })

  const enter = () => {
    const v = view()
    if (v.type === "xray") return xrayEnter()
    const row = currentRow()
    if (!row) return
    // remember what was chosen on this page: the crumbs show it, so the path reads "namespaces (ticketrush) › namespace (network) › ..."
    patchView({ selKey: `${row.ns ?? ""}/${row.name}` })
    if (v.type === "table" && v.kind === "contexts") {
      useCluster(row.name)
      return push({ type: "table", kind: "home", label: "cluster", filter: "" })
    }
    if (v.type === "resources") return openKind(row.name)
    if (v.type === "containers") return void logs(v.ns, v.pod, row.name, false)
    if (v.type !== "table") return
    // The pages above the lists: cluster, namespace, category. The namespace comes before the node: a node is a separate branch.
    switch (v.kind) {
      case "home":
        if (row.name === "problems") return triageScreen()
        if (row.name === "changes") return void changesSession(true)
        if (row.name === "namespaces") return push({ type: "table", kind: "namespaces", filter: "" })
        if (row.name === "nodes") return push({ type: "table", kind: "nodes", filter: "" })
        if (row.name === "database") return dbScreen()
        return push({ type: "table", kind: "clusterwide", label: "cluster-wide", filter: "" })
      case "namespaces":
        useNamespace(row.name)
        return push({ type: "table", kind: "nshome", ns: row.name, label: "namespace", filter: "" })
      case "nshome":
        return push({ type: "table", kind: "category", ns: v.ns, cat: row.name, label: CATEGORIES.find((c) => c.id === row.name)?.title.toLowerCase() ?? row.name, filter: "" })
      case "category":
        return push({ type: "table", kind: row.name, ns: v.ns, filter: "" })
      case "clusterwide":
        return push({ type: "table", kind: row.name, filter: "" })
      case "nodes":
        // a node shows its pods; they are not its children, only what runs on it
        return push({ type: "table", kind: "pods", ...(row.name === "all" ? {} : { node: row.name, owner: row.name }), filter: "" })
      case "pods": {
        const podNs = rowNs(row)
        return podNs ? push({ type: "containers", ns: podNs, pod: row.name, filter: "" }) : undefined
      }
      case "events":
        return
      case "secrets":
        return describeSecret(row)
    }
    return void drill(v.kind, row)
  }

  // ---- sanitizer, bookmarks, plugins ------------------------------------------------------------------------------

  // `:init`: import clusters (this machine, EKS, GKE, AKS) into the kubeconfig and show what happened. It changes your
  // kubeconfig, so it runs once, and the contexts list is read again when it finishes.
  const runInit = (targets: string[], dry: boolean) =>
    openText("init", `init(${targets.length ? targets.join(" ") : "all"}${dry ? " · dry run" : ""})`, async () => {
      if (dry) return (await initScreen(targets, true)).join("\n")
      let text = ""
      await guard({ action: "import", name: targets.join(" ") || "all", detail: "clusters into the kubeconfig" }, undefined, async () => {
        text = (await initScreen(targets, false)).join("\n")
        void sdk.client.experimental.kube.contexts()
        return { ok: true }
      })
      return text || `${MARK.warn}nothing was imported: see the message in the corner, and :audit`
    })

  // ---- incident commands -------------------------------------------------------------------------------------------

  const requireStore = (): Store => {
    const st = incidentStore()
    if (!st) throw new Error(`The incident store cannot be opened: ${storeError ?? "unknown error"}`)
    return st
  }
  const withStore = (run: (st: Store) => void) => {
    try {
      run(requireStore())
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error")
    }
  }
  const showIncident = (inc: Incident) =>
    openText("incident", `${incidentId(inc)}`, async () => {
      const st = requireStore()
      const fresh = st.get(inc.id) ?? inc
      // by words and by meaning when an embeddings key is configured, by words alone otherwise
      const cfg = embedConfig()
      const recalled = await st.recall([fresh.title, fresh.root_cause].join(" "), cfg ? httpEmbedder(cfg) : undefined, { exclude: inc.id, limit: 4 })
      return incidentLines(fresh, st.timeline(inc.id), st.todos(inc.id), recalled.hits).join("\n")
    })

  const incidentCommand = (args: string[]) =>
    withStore((st) => {
      const sub = (args[0] ?? "").toLowerCase()
      if (!sub) return setPicker("incident")
      if (sub === "new" || sub === "open") {
        let rest = args.slice(1)
        let severity: Severity | undefined
        const sev = rest.find((a) => /^sev[1-4]$/i.test(a))
        if (sev) {
          severity = sev.toLowerCase() as Severity
          rest = rest.filter((a) => a !== sev)
        }
        const inc = st.open({ title: rest.join(" "), context: ctxName(), namespace: effNs() === "all" ? "" : effNs(), severity })
        st.setActive(inc.id)
        refreshActive()
        const hits = st.similar(inc.title, { exclude: inc.id, limit: 3 })
        notify(`${incidentId(inc)} opened and now being worked on: what you do here goes on its timeline.${hits.length ? ` ${hits.length} similar before: :incident show` : ""}`, "success", 6000)
        return showIncident(inc)
      }
      if (sub === "show" || sub === "timeline") {
        const cur = st.active()
        return cur ? showIncident(cur) : notify("No incident is being worked on: :incident new <title>", "info")
      }
      if (sub === "leave" || sub === "pause") {
        st.setActive(undefined)
        refreshActive()
        return notify("Left the incident (it stays open). :incident to come back.", "info")
      }
      const target = st.get(sub.replace(/^inc-?/i, ""))
      if (!target) return notify(`No incident "${args[0]}": :incidents lists them`, "error")
      st.setActive(target.status === "resolved" ? undefined : target.id)
      refreshActive()
      showIncident(target)
    })

  const addNote = (text: string) =>
    withStore((st) => {
      const cur = st.active()
      if (!cur) return notify("No incident is being worked on: :incident new <title>", "info")
      if (!text.trim()) return notify("Write what you saw: :note <text>", "info")
      st.event(cur.id, { kind: "note", text: text.trim() })
      notify(`Noted on ${incidentId(cur)}`, "success", 2500)
    })

  const todoCommand = (text: string) =>
    withStore((st) => {
      const cur = st.active()
      if (!cur) return notify("No incident is being worked on: :incident new <title>", "info")
      if (text.trim()) {
        st.addTodo(cur.id, text)
        return notify(`Added to the to-do of ${incidentId(cur)}`, "success", 2500)
      }
      if (!st.todos(cur.id).length) return notify("Nothing to do yet: :todo <text> adds one", "info")
      setPicker("todos")
    })

  const setIncidentStatus = (status: Status, cause: string) =>
    withStore((st) => {
      const cur = st.active()
      if (!cur) return notify("No incident is being worked on: :incident new <title>", "info")
      if (cause.trim()) st.update(cur.id, { root_cause: cause.trim() })
      st.setStatus(cur.id, status)
      if (status === "resolved") st.setActive(undefined)
      refreshActive()
      notify(`${incidentId(cur)} ${status}${status === "resolved" && !cause.trim() && !cur.root_cause ? ". Add the cause with :resolve <cause> next time: it is what finds look-alikes later" : ""}`, "success", 6000)
      showIncident(st.get(cur.id)!)
    })

  const postmortem = (num?: string) =>
    withStore((st) => {
      const inc = num ? st.get(num.replace(/^inc-?/i, "")) : (st.active() ?? st.list({ limit: 1 })[0])
      if (!inc) return notify("No incident to write up", "info")
      openText("postmortem", `post-mortem ${incidentId(inc)}`, async () => st.postmortem(inc.id))
    })

  // ---- the brain: what nami remembers, read straight from the same store the agents write to ------------------------------

  const tierMark = (t: string) => (t === "gold" ? MARK.ok : t === "silver" ? MARK.warn : MARK.muted)
  const lastScreen = () =>
    withStore((st) => {
      const b = new Brain(st)
      const l = b.last()
      const o = b.overview()
      openText("brain", "brain · last entry", async () =>
        [
          MARK.head + "LAST ENTRY",
          l ? `${l.when.slice(0, 19).replace("T", " ")}   ${l.what}` : MARK.muted + "the memory is empty: :incident new <title>",
          "",
          MARK.head + "WHAT IS REMEMBERED",
          `${o.incidents} incidents   ${o.open} open   ${o.confirmed} confirmed (gold)`,
          `${o.todosOpen} open to-dos   knowledge: ${o.gold} gold   ${o.silver} silver (unconfirmed)   ${o.bronze} waiting to be distilled`,
        ].join("\n"),
      )
    })
  const backlogScreen = () =>
    withStore((st) => {
      const items = new Brain(st).openTodos(40)
      openText("brain", "brain · open to-dos", async () =>
        [MARK.head + `OPEN TO-DOS   ${items.length}`, ...(items.length ? items.map((t) => `${MARK.warn}${incidentId(t.incident).padEnd(10)}${t.text}   (${t.incident.title.slice(0, 40)})`) : [MARK.ok + "nothing open"])].join("\n"),
      )
    })
  const recallScreen = (text: string) => {
    if (!text.trim()) return notify("What to look for: :recall <symptom or keywords>", "info")
    withStore((st) => {
      const cfg = embedConfig()
      openText("brain", `brain · recall "${text.slice(0, 40)}"`, async () => {
        const r = await new Brain(st).recall(text, cfg ? httpEmbedder(cfg) : undefined, { limit: 10 })
        return [
          MARK.head + `${r.hits.length} match(es)   ${r.mode === "hybrid" ? "words and meaning" : `words only (${r.why})`}   gold = confirmed, silver = not`,
          "",
          ...(r.hits.length ? r.hits.flatMap((h) => [`${tierMark(h.tier)}[${h.tier.toUpperCase()}] ${h.ref}${h.status ? ` (${h.status})` : ""}  ${h.title}`, `${MARK.muted}    ${h.text.slice(0, 200)}`]) : [MARK.muted + "nothing like it yet: treat it as new"]),
        ].join("\n")
      })
    })
  }
  const lessonsCommand = () =>
    withStore((st) => {
      if (!st.db.query("SELECT 1 FROM knowledge WHERE tier = 'silver' LIMIT 1").get()) return notify("No unconfirmed lessons waiting.", "info")
      setPicker("lessons")
    })
  const confirmCurrent = () =>
    withStore((st) => {
      const cur = st.active()
      if (!cur) return notify("No incident is being worked on.", "info")
      if (!cur.root_cause.trim()) return notify(`${incidentId(cur)} has no cause yet: :resolve <cause> or :incident, then confirm`, "error")
      new Brain(st).confirmIncident(cur.id)
      notify(`${incidentId(cur)} confirmed: its cause is now gold, a source answers may rest on`, "success", 5000)
    })
  const brainPicker = (): JSX.Element => {
    const st = incidentStore()
    const o = st ? new Brain(st).overview() : undefined
    const cur = st?.active()
    return (
      <Picker
        title="Brain"
        placeholder={o ? `${o.incidents} incidents · ${o.open} open · ${o.todosOpen} to-dos · ${o.gold} gold · ${o.silver} silver` : "the memory cannot be opened"}
        items={[
          { title: "Incident history", footer: `${o?.incidents ?? 0}`, value: "incidents", category: "Memory" },
          { title: cur ? `Current incident: ${incidentId(cur)} ${cur.title.slice(0, 30)}` : "Current incident", footer: cur ? "now" : "none", value: "show", category: "Memory" },
          { title: "Last entry", footer: ":last", value: "last", category: "Memory" },
          { title: "To-do across incidents", footer: `${o?.todosOpen ?? 0} open`, value: "backlog", category: "Memory" },
          { title: "Search the memory…", footer: ":recall <text>", value: "recall", category: "Ask" },
          { title: "Lessons waiting for a person to confirm", footer: `${o?.silver ?? 0} silver`, value: "lessons", category: "Curate" },
          { title: "Confirm the current incident's cause", footer: ":confirm", value: "confirm", category: "Curate" },
          { title: "Post-mortem draft", footer: ":pm", value: "pm", category: "Write" },
          { title: "Open a new incident", footer: ":incident new", value: "new", category: "Write" },
        ]}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          queueMicrotask(() => {
            if (item.value === "show") return incidentCommand(["show"])
            if (item.value === "recall") return setPrompt({ kind: ":", value: "recall " })
            if (item.value === "new") return setPrompt({ kind: ":", value: "incident new " })
            runCommand(item.value)
          })
        }}
      />
    )
  }
  const lessonsPicker = (): JSX.Element => {
    const st = incidentStore()
    const rows = (st?.db.query("SELECT id, title FROM knowledge WHERE tier = 'silver' ORDER BY ts DESC LIMIT 40").all() ?? []) as { id: string; title: string }[]
    return (
      <Picker
        title="Confirm a lesson"
        placeholder="Pick one to make it gold: a source answers may rest on"
        items={rows.map((r) => ({ title: r.title, value: r.id, category: "Silver (unconfirmed)" }))}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          withStore((s2) => {
            new Brain(s2).promote(item.value)
            notify("Confirmed: the lesson is now gold", "success", 3000)
          })
        }}
      />
    )
  }

  const incidentPicker = (): JSX.Element => {
    const st = incidentStore()
    const live = st?.list({ status: "active", limit: 30 }) ?? []
    const cur = st?.active()
    return (
      <Picker
        title="Incidents"
        placeholder="Open one, or start a new one: :incident new <title>"
        items={[
          ...(cur ? [{ title: `Show ${incidentId(cur)}: ${cur.title}`, footer: "now", value: "show", category: "Now" }, { title: "Resolve it", footer: ":resolve <cause>", value: "resolve", category: "Now" }, { title: "Leave it open and step away", footer: ":incident leave", value: "leave", category: "Now" }] : []),
          ...live.filter((i) => i.id !== cur?.id).map((i) => ({ title: `${incidentId(i)}  ${i.title}`, footer: `${i.status} · ${i.severity}`, value: `open:${i.num}`, category: "Open incidents" })),
          { title: "All incidents and the numbers", footer: ":incidents", value: "all", category: "More" },
          { title: "Post-mortem draft", footer: ":pm", value: "pm", category: "More" },
        ]}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          queueMicrotask(() => {
            if (item.value === "show") return incidentCommand(["show"])
            if (item.value === "resolve") return setIncidentStatus("resolved", "")
            if (item.value === "leave") return incidentCommand(["leave"])
            if (item.value === "all") return runCommand("incidents")
            if (item.value === "pm") return postmortem()
            if (item.value.startsWith("open:")) return incidentCommand([item.value.slice(5)])
          })
        }}
      />
    )
  }
  const todosPicker = (): JSX.Element => {
    const st = incidentStore()
    const cur = st?.active()
    const list = cur && st ? st.todos(cur.id) : []
    return (
      <Picker
        title="To-do"
        placeholder="Tick or untick one"
        items={list.map((t) => ({ title: `${t.done ? "[x]" : "[ ]"} ${t.text}`, value: t.id }))}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          st?.toggleTodo(item.value)
        }}
      />
    )
  }

  // ---- :audit and :policy --------------------------------------------------------------------------------------------

  const auditScreen = () =>
    openText("audit", "audit", async () => {
      const file = auditFile(policy)
      const check = verifyAudit(file)
      const entries = readAudit(file, 300).reverse()
      const head = check.ok ? `${MARK.ok}${check.entries} entries, the chain is intact   ${file}` : `${MARK.error}THE TRAIL WAS ALTERED at line ${check.brokenAt}: ${check.reason}   ${file}`
      if (!entries.length) return [head, "", `${MARK.muted}nothing recorded yet`].join("\n")
      const tone = (o: string) => (o === "ok" ? MARK.ok : o === "error" || o === "denied" ? MARK.error : o === "blocked" || o === "cancelled" ? MARK.warn : MARK.muted)
      return [
        head,
        "",
        `${MARK.head}${"TIME".padEnd(20)}${"OUTCOME".padEnd(11)}${"ACTION".padEnd(13)}${"CONTEXT".padEnd(18)}TARGET`,
        ...entries.map((e) => `${tone(e.outcome)}${e.ts.slice(5, 19).replace("T", " ").padEnd(20)}${e.outcome.padEnd(11)}${e.action.padEnd(13)}${e.context.slice(0, 16).padEnd(18)}${[e.namespace, e.kind, e.name].filter(Boolean).join("/")}${e.reason ? `   ${e.reason}` : ""}`),
      ].join("\n")
    })
  const policyScreen = () =>
    openText("policy", "policy", async () => {
      const problems = (policy as unknown as { problems?: string[] }).problems ?? []
      const out = [
        `${MARK.head}mode now: ${modeNow().mode}${modeNow().locked ? " (pinned by policy)" : ""}   default: ${policy.defaultMode}   audit required: ${policy.auditRequired ? "yes" : "no"}`,
        `${MARK.muted}audit trail: ${auditFile(policy)}`,
        `${MARK.muted}policy files: ${policy.sources.length ? policy.sources.join(", ") : "none (built-in defaults: read-only, every change asks)"}`,
        "",
      ]
      for (const m of policy.modes) out.push(`${MARK.head}mode      ${m.context.join(",") || "*"} → ${m.mode}${m.locked ? " (locked)" : ""}   ${m.source}`)
      for (const r of policy.rules) {
        const m = r.match
        const what = Object.entries(m).filter(([, v]) => v && (v as string[]).length).map(([k, v]) => `${k}=${(v as string[]).join("|")}`).join(" ")
        out.push(`${r.effect === "deny" ? MARK.error : r.effect === "confirm" ? MARK.warn : MARK.ok}${r.effect.padEnd(8)}  ${what || "everything"}${r.reason ? `   (${r.reason})` : ""}   ${r.source}`)
      }
      for (const problem of problems) out.push("", `${MARK.warn}${problem}`)
      return out.join("\n")
    })

  // ---- whole-cluster and multi-cluster reports (text screens) -----------------------------------------------------

  const who = () => cluster() ?? info()?.context ?? "current cluster"
  const overview = () =>
    openText("overview", "overview(all clusters)", async () => {
      const list = await sdk.client.experimental.kube.contexts()
      const names = (list.data ?? []).map((c) => c.name).sort()
      if (!names.length) return MARK.muted + "no clusters in the kubeconfig: run helmsman init"
      const current = (list.data ?? []).find((c) => c.current)?.name ?? ""
      return overviewReport(await fetchOverview(names), cluster() ?? current).join("\n")
    })
  const gpuScreen = () =>
    openText("gpu", `gpu(${who()})`, async () => {
      const ctx = cluster() || undefined
      const [nodes, pods] = await Promise.all([kubectl(["get", "nodes", "-o", "json"], ctx), kubectl(["get", "pods", "-A", "-o", "json"], ctx)])
      return gpuReport(JSON.parse(nodes).items ?? [], JSON.parse(pods).items ?? []).join("\n")
    })
  const warningsScreen = () => {
    const forNs = effNs()
    openText("warnings", `warnings(${who()} · ${forNs === "all" ? "all namespaces" : forNs})`, async () => {
      const raw = await kubectl(["get", "events", ...(forNs === "all" ? ["-A"] : ["-n", forNs]), "--field-selector", "type=Warning", "-o", "json"], cluster() || undefined)
      return warningsReport(JSON.parse(raw).items ?? []).join("\n")
    })
  }
  const diffScreen = (a: string, b: string, forNs: string) =>
    openText("diff", `diff(${a} vs ${b})`, async () => {
      const [wa, wb] = await Promise.all([fetchWorkloads(a, forNs), fetchWorkloads(b, forNs)])
      return diffReport(a, b, forNs || "all", diffWorkloads(wa, wb)).join("\n")
    })
  const driftScreen = (app: string, forNs: string) =>
    openText("drift", `drift(${forNs}/${app})`, async () => {
      const raw = await kubectl(["get", "applications.argoproj.io", app, "-n", forNs, "-o", "json"], cluster() || undefined)
      return driftReport(JSON.parse(raw)).join("\n")
    })

  // The database, through the command you configure (~/.config/hm/db.yaml): hm holds no credentials of its own. Its answer is turned
  // into connections, open transactions, who waits for whom, and which pod each client is. A database that is full refuses even the
  // admin ("Too many connections"), so that answer is retried and, if it stays, shown as the finding it is.
  // The markers colour a line (the tone of a report); a section heading in capitals is a head, a line with a cross is an error, and so on.
  const toned = (lines: string[]) =>
    lines.map((l) => (/^[A-Z][A-Z0-9 ().,:'/-]{3,}/.test(l) ? "# " + l : l.includes("✖") ? "✖ " + l : l.includes("▲") || l.trimStart().startsWith("! ") ? "▲ " + l : l.includes("●") ? "● " + l : l))

  // The page of one object: who manages it, what was changed by hand against the chart, what is risky, and how to put it back through the release.
  const originScreen = (kind: string, row: Row) => {
    const forNs = rowNs(row)
    openText("origin", `origin(${kind}/${forNs ? forNs + "/" : ""}${row.name})`, async () => {
      const ctx = cluster() || undefined
      const live = JSON.parse(await kubectl(["get", kind, row.name, ...(forNs ? ["-n", forNs] : []), "-o", "json", "--show-managed-fields"], ctx))
      const name = live.metadata?.annotations?.["meta.helm.sh/release-name"] as string | undefined
      let chart: any
      let release: Release | undefined
      if (name && forNs) {
        const manifest = await helm(["get", "manifest", name, "-n", forNs], ctx).catch(() => "")
        if (manifest) chart = manifestObject(manifest, live.kind, row.name)
        const found = await helm(["list", "-n", forNs, "-o", "json", "--filter", `^${name}$`], ctx).then((t) => JSON.parse(t)[0], () => undefined)
        release = { name, revision: found?.revision, status: found?.status, updated: found?.updated }
      }
      return toned(originReport(`${live.kind.toLowerCase()}/${row.name}`, kind, forNs, live, chart, release, ctx)).join("\n")
    })
  }

  const rolloutScreen = (row: Row) => {
    const forNs = rowNs(row)
    openText("rollout", `rollout(${forNs ? forNs + "/" : ""}${row.name})`, async () => {
      const ctx = cluster() || undefined
      const dep = JSON.parse(await kubectl(["get", "deployment", row.name, ...(forNs ? ["-n", forNs] : []), "-o", "json"], ctx))
      const all = JSON.parse(await kubectl(["get", "replicasets", ...(forNs ? ["-n", forNs] : []), "-o", "json"], ctx))
      const sets = (all.items ?? []).filter((rs: any) => (rs.metadata?.ownerReferences ?? []).some((o: any) => o.uid === dep.metadata.uid))
      return toned(rolloutReport(dep, sets)).join("\n")
    })
  }

  // A short probe for the home page, at most once a minute: is the database there, and does it answer?
  const [dbState, setDbState] = createSignal<DbState | undefined>()
  let dbProbeAt = 0
  let dbProbeKey = ""
  const dbCommand = (): string[] => {
    const dir = process.env.HM_CONFIG_DIR ?? path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "hm")
    try {
      const doc = Bun.YAML.parse(readFileSync(path.join(dir, "db.yaml"), "utf8")) as { command?: unknown }
      return Array.isArray(doc?.command) ? doc.command.map(String) : []
    } catch {
      return []
    }
  }
  const probeDb = () => {
    const key = cluster() ?? ""
    if (key === dbProbeKey && Date.now() - dbProbeAt < 60_000) return
    const command = dbCommand()
    if (!command.length) return
    dbProbeKey = key
    dbProbeAt = Date.now()
    execFile(command[0]!, command.slice(1), { env: { ...process.env, ARGS: `-B -e "SELECT 1"` }, timeout: 15_000 }, (error, stdout, stderr) => {
      if (dbProbeKey !== key) return
      const text = (stderr || error?.message || "").trim()
      if (!error) setDbState({ state: "ok" })
      else if (absent(text)) setDbState({ state: "absent" })
      else setDbState({ state: "error", text: "✖ " + (text.split("\n").filter(Boolean).slice(-1)[0] ?? "does not answer").slice(0, 160) })
    })
  }
  createEffect(on(cluster, () => setDbState(undefined), { defer: true }))

  const dbScreen = () =>
    openText("db", "database", async () => {
      const dir = process.env.HM_CONFIG_DIR ?? path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "hm")
      let command: string[] = []
      try {
        const doc = Bun.YAML.parse(readFileSync(path.join(dir, "db.yaml"), "utf8")) as { command?: unknown }
        command = Array.isArray(doc?.command) ? doc.command.map(String) : []
      } catch {}
      if (!command.length) return DB_HELP.join("\n")
      const run = () =>
        new Promise<{ out: string; err: string }>((resolve) =>
          execFile(command[0]!, command.slice(1), { env: { ...process.env, ARGS: `-B -e "${DB_SQL}"` }, timeout: 90_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ out: stdout, err: error ? (stderr || error.message) : stderr })),
        )
      let result = await run()
      for (let i = 0; i < 3 && /Too many connections/.test(result.out + result.err); i++) result = await run()
      const sections = parseSections(result.out)
      if (!Object.keys(sections).length) {
        if (absent(result.err + result.out)) return [`${MARK.head}DATABASE`, `${MARK.muted}no database in this environment right now (not created or already deleted)`, `${MARK.muted}${result.err.trim().split("\n").slice(-1)[0]?.slice(0, 200) ?? ""}`].join("\n")
        const full = /Too many connections/.test(result.err + result.out)
        return [`${MARK.head}DATABASE`, `${MARK.error}${full ? "the database refuses even this connection: Too many connections. It is full; the connections are held by something." : "the command returned no result"}`, `${MARK.muted}${result.err.trim().split("\n").slice(-3).join(" ").slice(0, 240)}`].join("\n")
      }
      return dbReport(sections, await loadIndex()).join("\n")
    })

  // Triage: what is failing for users right now, ranked, across the whole cluster. ctrl-r reads the cluster again.
  const triageScreen = () => {
    const who = cluster() ?? info()?.context ?? "current cluster"
    openText("triage", `triage(${who})`, async () => {
      const model = triageModel(await loadIndex(), who, new Date(), { showWatch: triageMore() })
      setTriageTargets(model.targets)
      return model.lines.join("\n")
    })
  }

  // The events of one object: why it is the way it is. Warnings first would hide the order, so they stay in time order.
  const objectEvents = (kind: string, row: Row) => {
    const forNs = rowNs(row)
    openText("events", `events(${forNs ? forNs + "/" : ""}${row.name})`, async () => {
      const out = await kubectl(["get", "events", ...(forNs ? ["-n", forNs] : ["-A"]), "--field-selector", `involvedObject.name=${row.name}`, "--sort-by=.lastTimestamp"], cluster() || undefined)
      return out.trim() ? out : `No events for ${kind} ${row.name}. Events expire after about an hour: an empty list does not mean nothing happened.`
    })
  }

  // The logs of every pod of a workload at once, each line prefixed with its pod: one command instead of one pod at a time.
  const workloadLogs = (kind: string, row: Row) => {
    const forNs = rowNs(row)
    if (!forNs) return say("Pick a workload in a namespace first.", true)
    openText("logs", `logs(${kind}/${row.name}, all pods)`, async () => {
      const obj = await kget(["get", kind, row.name, "-n", forNs, "-o", "json"])
      const labels: Record<string, string> = obj.spec?.selector?.matchLabels ?? {}
      const selector = Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(",")
      if (!selector) return "This workload has no label selector, so its pods cannot be found."
      const out = await kubectl(["logs", "-l", selector, "-n", forNs, "--all-containers", "--prefix", "--tail=100", "--max-log-requests=10"], cluster() || undefined)
      return out.trim() || "No log lines yet."
    })
  }

  const sanitizer = () => {
    const forNs = effNs()
    const who = cluster() ?? info()?.context ?? "current cluster"
    openText("popeye", `popeye(${who})`, async () => {
      const raw = await kubectl(
        ["get", "pods,deployments,statefulsets,daemonsets,services,persistentvolumeclaims,configmaps,secrets,nodes,namespaces", ...(forNs === "all" ? ["-A"] : ["-n", forNs]), "-o", "json"],
        cluster() || undefined,
      )
      return popeyeReport(groupByKind(JSON.parse(raw).items ?? []), who)
    })
  }

  const currentPlace = (): Bookmark | undefined => {
    const v = view()
    const context = cluster() ?? info()?.context
    if (!context) return undefined
    if (v.type === "table" && v.kind !== "contexts") return { context, namespace: CLUSTER_SCOPED.has(v.kind) ? "all" : effNs(), view: v.kind }
    if (v.type === "xray") return { context, namespace: effNs(), view: `xray ${v.kind}` }
    return undefined
  }
  const bookmarkHere = () => {
    const place = currentPlace()
    if (!place) return notify("Nothing to bookmark here: open a resource list first.", "info")
    const { added } = toggleBookmark(place)
    notify(`${added ? "Bookmarked" : "Bookmark removed"}  ${bookmarkLabel(place).replace("★ ", "")}`, added ? "success" : "info")
  }
  const openBookmark = (b: Bookmark) => {
    if (b.context !== (cluster() ?? info()?.context)) useCluster(b.context)
    setNsSignal(b.namespace)
    if (b.view.startsWith("xray ")) return push({ type: "xray", kind: b.view.slice(5), filter: "" })
    push({ type: "table", kind: b.view, filter: "" })
  }
  const initPicker = (): JSX.Element => (
    <Picker
      title="Import clusters"
      placeholder="Where should helmsman look for clusters?"
      items={[
        { title: "Everything", footer: "all", value: "all", category: "Import into the kubeconfig" },
        { title: "This machine and this project", footer: "kind · k3d · minikube · kubeconfig files", value: "local", category: "Import into the kubeconfig" },
        { title: "Amazon EKS", footer: "aws", value: "aws", category: "Import into the kubeconfig" },
        { title: "Google GKE", footer: "gcp", value: "gcp", category: "Import into the kubeconfig" },
        { title: "Azure AKS", footer: "azure", value: "azure", category: "Import into the kubeconfig" },
        { title: "Everything, as a dry run", footer: "changes nothing", value: "dry", category: "Look first" },
      ]}
      onClose={() => setPicker(undefined)}
      onSelect={(item) => {
        setPicker(undefined)
        queueMicrotask(() => (item.value === "dry" ? runInit(["all"], true) : runInit([item.value], false)))
      }}
    />
  )
  const bookmarksPicker = (): JSX.Element => {
    const saved = loadBookmarks()
    return (
      <Picker
        title="Bookmarks"
        placeholder="Pick a saved place (ctrl-b on a screen saves it)"
        items={saved.map((b, i) => ({ title: `${b.context} › ${b.namespace} › ${b.view}`, value: String(i) }))}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          const b = saved[Number(item.value)]
          if (b) queueMicrotask(() => openBookmark(b))
        }}
      />
    )
  }

  const kindOfScreen = (): string | undefined => {
    const v = view()
    if (v.type === "table") return v.kind
    if (v.type === "containers") return "containers"
    if (v.type === "xray") return xrayNode()?.kind
    return undefined
  }
  const pluginsFor = (kind: string | undefined) => (kind ? plugins.filter((p) => parseShortcut(p.shortCut) && inScope(p, kind, (t) => resolveKind(t).kind)) : [])

  const runPlugin = (p: Plugin, row: Row, kind: string) => {
    const v = view()
    const columns: Record<string, string> = {}
    const t = table()
    if (t && v.type !== "xray") t.columns.forEach((name, i) => (columns[name] = row.cells[i] ?? ""))
    const vars: Record<string, string> = {
      NAMESPACE: rowNs(row) ?? "",
      NAME: row.name,
      CONTEXT: cluster() ?? info()?.context ?? "",
      CLUSTER: info()?.cluster ?? "",
      RESOURCE_NAME: kind,
      RESOURCE_GROUP: "",
      RESOURCE_VERSION: "v1",
      FILTER: (v as { filter?: string }).filter ?? "",
      KUBECONFIG: process.env.KUBECONFIG ?? `${process.env.HOME}/.kube/config`,
      USER: info()?.user ?? "",
    }
    const command = expandVars(p.command, vars, columns)
    const args = p.args.map((a) => expandVars(a, vars, columns))
    // a plugin marked dangerous is a change (hidden in read-only); any plugin is recorded with its command line
    guard(
      { action: "plugin", kind, name: row.name, namespace: rowNs(row), detail: `${p.name}: ${command} ${args.join(" ")}`.slice(0, 300), mutating: p.dangerous },
      { level: p.dangerous ? "high" : "medium", lines: [`${MARK.warn}runs: ${command} ${args.join(" ")}`, ...(p.dangerous ? [`${MARK.error}the plugin says it is dangerous`] : [])] },
      () => {
        if (p.background) {
          const child = spawn(command, args, { stdio: "ignore", detached: true })
          child.on("error", (error) => notify(`${p.description}: ${error.message}`, "error"))
          child.unref()
          notify(`Started  ${p.description}  ${row.name}`, "success")
          return { ok: true }
        }
        return runInteractive({ renderer, command, args }).then(
          (code) => {
            if (code) notify(`${p.description} exited with code ${code}`, "error")
            return { ok: !code, error: code ? `exit ${code}` : undefined }
          },
          (error: unknown) => {
            notify(`${p.description}: ${error instanceof Error ? error.message : String(error)}`, "error")
            return { ok: false, error: String((error as Error)?.message ?? error) }
          },
        )
      },
      { confirm: p.confirm, yes: "Yes, run it" },
    )
  }
  const showPlugins = () => {
    if (!plugins.length) return notify("No plugins found. Put plugin files in ~/.config/hm/plugins.yaml.", "info")
    openText("plugins", "plugins", async () =>
      [
        `${"SHORTCUT".padEnd(12)}${"NAME".padEnd(24)}${"SCOPES".padEnd(28)}DESCRIPTION`,
        ...plugins.map((p) => `${p.shortCut.padEnd(12)}${p.name.padEnd(24)}${p.scopes.join(",").padEnd(28)}${p.description}${p.dangerous ? "  (dangerous)" : ""}`),
      ].join("\n"),
    )
  }

  // ---- xray ---------------------------------------------------------------------------------------------------

  const toggleNode = (n: XNode | undefined) => {
    if (!n || !n.children.length) return
    setFolded((set) => {
      const next = new Set(set)
      if (next.has(n.id)) next.delete(n.id)
      else next.add(n.id)
      return next
    })
  }
  const foldAll = () => {
    // one key both ways: anything folded opens everything, otherwise everything below the namespaces folds
    const some = folded().size > 0
    if (some) return setFolded(new Set<string>())
    const next = new Set<string>()
    const walk = (n: XNode, depth: number) => {
      if (depth >= 1 && n.children.length) next.add(n.id)
      n.children.forEach((c) => walk(c, depth + 1))
    }
    xrayRoots().forEach((r) => walk(r, 0))
    setFolded(next)
  }
  const xrayEnter = () => {
    const n = xrayNode()
    if (!n) return
    if (n.kind === "pods") return rowNs({ ns: n.ns, name: n.name, cells: [] }) ? setPicker("actions") : undefined
    if (n.children.length) return toggleNode(n)
    const row = currentRow()
    if (row && !n.ref && n.kind !== "namespaces") return describe(n.kind, row)
  }

  const openKind = (token: string, argument?: string) => {
    const def = resolveKind(token)
    if (argument?.startsWith("/")) {
      push({ type: "table", kind: def.kind, filter: argument.slice(1) })
    } else {
      if (argument) useNamespace(argument)
      push({ type: "table", kind: def.kind, filter: "" })
    }
    say(`Viewing v1/${def.kind}${CLUSTER_SCOPED.has(def.kind) ? "" : ` in namespace ${effNs()}`}`)
  }

  const runCommand = (value: string) => {
    const [head, ...rest] = value.trim().split(/\s+/)
    if (!head) return
    let word = head.toLowerCase()
    // an alias of yours names a resource; it opens like any `:resource` and skips the "command not found" check
    const mapped = userAliases[word]
    if (mapped) {
      word = kindOfGvr(mapped, (resource) => KINDS.find((k) => k.kind === resource || k.aliases.includes(resource))?.kind)
      return openKind(word, rest[0])
    }
    // like vim: :q (and :q!, :wq) closes this page and goes back one step; it leaves hm only from the first page.
    // :qa, :quit and :exit leave at once.
    if (["q", "q!", "wq", "x"].includes(word)) return store.stack.length > 1 ? back() : dialog.clear()
    if (["qa", "qa!", "quit", "exit"].includes(word)) return dialog.clear()
    if (["help", "?"].includes(word)) return setPicker("commands")
    if (["themes", "theme", "skin", "skins"].includes(word)) {
      if (rest[0] && setTheme(rest[0])) return say(`Theme ${rest[0]}`)
      return setPicker("themes")
    }
    if (["alias", "aliases", "a"].includes(word)) return push({ type: "resources" })
    if (word === "init" || word === "import") {
      const wanted = rest.filter((r) => r !== "--dry-run" && r !== "dry")
      const dry = rest.length !== wanted.length
      if (!wanted.length && !dry) return setPicker("init")
      const bad = wanted.find((w) => !INIT_TARGETS.includes(w.toLowerCase()))
      if (bad) return say(`unknown target "${bad}": use ${INIT_TARGETS.join(", ")}`, true)
      return runInit(wanted, dry)
    }
    if (word === "cloud" || providerOf(word)) {
      const which = word === "cloud" ? (providerOf(rest[0] ?? "") ?? "aws") : providerOf(word)!
      return setCloudOpen(which)
    }
    if (word === "brain") return setPicker("brain")
    if (word === "last") return lastScreen()
    if (word === "backlog") return backlogScreen()
    if (word === "recall") return recallScreen(rest.join(" "))
    if (word === "lessons") return lessonsCommand()
    if (word === "confirm") return confirmCurrent()
    if (word === "incident" || word === "inc") return incidentCommand(rest)
    if (word === "incidents") return openText("incidents", "incidents", async () => incidentsLines(requireStore(), active()).join("\n"))
    if (word === "note") return addNote(rest.join(" "))
    if (word === "todo" || word === "todos") return todoCommand(rest.join(" "))
    if (word === "resolve" || word === "mitigate") return setIncidentStatus(word === "resolve" ? "resolved" : "mitigated", rest.join(" "))
    if (word === "pm" || word === "postmortem") return postmortem(rest[0])
    if (word === "audit") return auditScreen()
    if (word === "policy") return policyScreen()
    if (word === "overview") return overview()
    if (word === "gpu") return gpuScreen()
    if (word === "warnings" || word === "warn") return warningsScreen()
    if (word === "diff") {
      if (rest.length < 2) return say("use `diff <context-a> <context-b> [namespace]`", true)
      return diffScreen(rest[0]!, rest[1]!, rest[2] && rest[2] !== "all" ? rest[2] : "")
    }
    if (word === "drift") {
      if (!rest[0]) return say("use `drift <application> [namespace]`", true)
      return driftScreen(rest[0], rest[1] ?? "argocd")
    }
    if (word === "xray") {
      const kind = XRAY_KINDS[(rest[0] ?? "po").toLowerCase()]
      if (!kind) return say(`xray shows ${[...new Set(Object.values(XRAY_KINDS))].join(", ")}`, true)
      if (rest[1]) useNamespace(rest[1])
      return push({ type: "xray", kind, filter: "" })
    }
    if (word === "pulse" || word === "pu") return push({ type: "pulse" })
    if (word === "popeye") return sanitizer()
    if (word === "triage" || word === "tr") return triageScreen()
    if (word === "db" || word === "database") return dbScreen()
    if (word === "changes" || word === "who") return void changesSession()
    if (["bookmarks", "bookmark", "bm"].includes(word)) {
      if (!loadBookmarks().length) return notify("No bookmarks yet. Press ctrl-b on a screen to save it.", "info")
      return setPicker("bookmarks")
    }
    if (word.startsWith("bm:")) {
      const saved = loadBookmarks()[Number(word.slice(3))]
      return saved ? openBookmark(saved) : undefined
    }
    if (word === "plugins" || word === "plugin") return showPlugins()
    if (["pf", "portforward", "portforwards", "forwards"].includes(word)) {
      if (!forwards().length) return notify("No port-forwards are running. Press p on a pod to start one.", "info")
      return setPicker("forwards")
    }
    if (word === "dir")
      return say(`:${word} is not available in nami's /k8s browser.`, true)
    if (resolveKind(word).kind === "contexts") {
      // `:ctx` lists the clusters, `:ctx name` jumps straight into one.
      if (!rest[0]) return push({ type: "table", kind: "contexts", filter: "" })
      useCluster(rest[0])
      return push({ type: "table", kind: "pods", filter: "" })
    }
    if (!knownCommands().includes(word)) {
      const hint = didYouMean(word, knownCommands())
      if (hint && !/[./]/.test(word)) return say(`command not found: ${word} — did you mean :${hint}?`, true)
    }
    openKind(word, rest[0])
  }

  const toggleSort = (column: string) => {
    const v = tableView()
    const t = table()
    if (!v || !t || !t.columns.includes(column)) return say(`No ${column} column here.`, true)
    const current = sort()
    patchView({ sort: { column, desc: current?.column === column ? !current.desc : false } })
  }

  const copy = (value: string, label: string) => {
    if (!clipboard.write) return say("Clipboard not available.", true)
    void clipboard.write(value).then(
      () => notify(`${label} copied to clipboard`, "success", 2500),
      (error) => toast.error(error),
    )
  }

  const isLog = () => view().type === "text" && !!(view() as { logCtx?: unknown }).logCtx
  // the log as a row of cells: red where an error is, amber for a warning, a low dash where it is quiet, and the counts, so trouble is seen before reading
  const logStrip = (): JSX.Element => {
    const all = lines()
    const width = Math.max(10, Math.min(60, inner() - 56))
    const cells = levelStrip(all, width)
    const errors = all.filter((l) => levelOf(l) === "ERROR").length
    const warns = all.filter((l) => levelOf(l) === "WARN").length
    const note = `  ${errors} error${errors === 1 ? "" : "s"}, ${warns} warning${warns === 1 ? "" : "s"}   n and N jump between errors`
    return sideLine(
      <>
        <span>{" "}</span>
        {cells.map((c) => (
          <span style={{ fg: c === "error" ? PAL.orangeRed : c === "warn" ? PAL.darkOrange : PAL.slate }}>{c === "ok" ? "\u2581" : "\u2587"}</span>
        ))}
        <span style={{ fg: errors ? PAL.orangeRed : PAL.slate }}>{pad(note, Math.max(0, inner() - width - 1))}</span>
      </>,
    )
  }

  const textStart = () => Math.max(0, Math.min(scroll(), Math.max(0, lines().length - bodyRows())))

  const move = (delta: number) => {
    if (picker() || cloudOpen() || confirmReq()) return // a glide that started before a pop-up opened must not carry on behind it
    const v = view()
    if (v.type === "text") {
      const next = Math.max(0, textStart() + delta)
      // back at the end: stick to it again so live lines keep scrolling in
      return setScroll(next >= lines().length - bodyRows() ? Number.MAX_SAFE_INTEGER : next)
    }
    clampSelection(selected() + delta)
  }
  const wheelMove = smoothCursor(move)
  // a pop-up on top has the wheel: the list behind it must not scroll
  const wheel = (e: Parameters<typeof wheelMove>[0]) => {
    if (picker() || cloudOpen() || confirmReq()) return undefined
    const direction = (e as any)?.scroll?.direction
    // sideways on a text page: a horizontal gesture, or the wheel with shift held
    if (view().type === "text" && !wrap() && (direction === "left" || direction === "right" || ((e as any)?.modifiers?.shift && (direction === "up" || direction === "down")))) {
      const toRight = direction === "right" || direction === "down"
      return setHscroll((h) => Math.max(0, Math.min(maxH(), h + (toRight ? 6 : -6))))
    }
    return wheelMove(e)
  }

  const jump = (target: "top" | "bottom") => {
    const v = view()
    if (v.type === "text") return setScroll(target === "top" ? 0 : Number.MAX_SAFE_INTEGER)
    clampSelection(target === "top" ? 0 : listLength() - 1)
  }

  // ---------------------------------------------------------------- keys

  // Escape goes through the keymap, not useKeyboard: the dialog's own escape
  // binding closes everything and would win otherwise. Esc steps back one
  // level — first dropping a filter or the prompt.
  const onEscape = () => {
          if (cloudOpen() || confirmReq()) return
          if (picker()) return setPicker(undefined)
          if (prompt()) return setPrompt(undefined)
          const v = view()
          if ((v.type === "table" || v.type === "containers" || v.type === "text" || v.type === "xray") && v.filter) return patchView({ filter: "" })
          back()
  }

  const handleKey = (evt: { name?: string; sequence?: string; ctrl?: boolean; shift?: boolean; meta?: boolean; preventDefault(): void; stopPropagation(): void }) => {
    if (inputBlocked()) return // keys typed into the editor that just closed (a second Enter) are not for hm
    if (cloudOpen() || confirmReq()) return // the cloud screen or the confirmation on top has the keyboard
    if (picker()) return
    if (evt.name === "escape") {
      evt.preventDefault()
      evt.stopPropagation()
      // the first esc lets go of a selection; the next one goes back
      if (renderer.hasSelection) return renderer.clearSelection()
      return onEscape()
    }
    const handled = () => {
      evt.preventDefault()
      evt.stopPropagation()
    }
    if (picker()) return
    const p = prompt()
    if (p) {
      handled()
      if (evt.name === "return") {
        setPrompt(undefined)
        // Enter runs exactly what is in the prompt; Tab is what completes it.
        if (p.kind === ":") return runCommand(p.value)
        if (/^(themes?|skins?)$/.test(p.value.trim())) {
          patchView({ filter: "" })
          return setPicker("themes")
        }
        const v = view()
        if (v.type === "table" || v.type === "containers" || v.type === "text" || v.type === "xray") patchView({ filter: p.value })
        setSelected(0)
        setTop(0)
        return
      }
      if (evt.name === "backspace") return setPrompt({ kind: p.kind, value: p.value.slice(0, -1) })
      if (evt.ctrl && evt.name === "u") return setPrompt({ kind: p.kind, value: "" })
      if (evt.name === "tab" || evt.name === "right") {
        if (p.kind === ":") return setPrompt({ kind: ":", value: p.value + suggest(p.value) })
        return
      }
      const seq = evt.sequence
      if (!evt.ctrl && !evt.meta && seq && seq.length === 1 && seq >= " ") {
        const value = p.value + seq
        setPrompt({ kind: p.kind, value })
        // Filter is live, live: rows narrow as you type.
        if (p.kind === "/") {
          const v = view()
          if (v.type === "table" || v.type === "containers" || v.type === "text" || v.type === "xray") patchView({ filter: value })
          setSelected(0)
          setTop(0)
        }
      }
      return
    }

    handled()
    const v = view()
    const row = currentRow()
    const name = evt.name
    const seq = evt.sequence

    if (evt.ctrl && name === "c") return dialog.clear()
    if (evt.ctrl && name === "t") return say(`Theme ${nextTheme()}`)
    if (seq === ":") return setPicker("command")
    if (seq === "/" && (v.type === "table" || v.type === "containers" || v.type === "text" || v.type === "xray")) return setPrompt({ kind: "/", value: v.filter })
    if (seq === "E" && lastError) return openText("error", "error", async () => lastError)
    if (seq === "?") return setPicker("commands")
    if (evt.ctrl && name === "a") return push({ type: "resources" })
    if (evt.ctrl && name === "r") return void fetchTable(v, loadKey())
    if (evt.ctrl && name === "b") return bookmarkHere()
    if (name === "q" && !evt.ctrl) return store.stack.length > 1 ? back() : undefined // at the root q does nothing, :qa quits
    if (seq === "!") return triageScreen() // the problems, from anywhere
    if (seq === "D") return drifted() > 0 ? void changesSession() : say("Nothing drifted from a release")

    // plugin shortcuts come first: a plugin that binds a key means it
    if (row && (v.type === "table" || v.type === "containers" || v.type === "xray")) {
      const kind = kindOfScreen()
      for (const p of pluginsFor(kind)) {
        const sc = parseShortcut(p.shortCut)!
        if (sc.ctrl ? evt.ctrl && name === sc.key.toLowerCase() : !evt.ctrl && seq === sc.key) return runPlugin(p, row, kind!)
      }
    }
    if (v.type === "xray") {
      const n = xrayNode()
      if (seq === "*") return foldAll()
      if (name === "right" && n && n.children.length && folded().has(n.id)) return toggleNode(n)
      if (name === "left" && n) {
        if (n.children.length && !folded().has(n.id)) return toggleNode(n)
        // already folded or a leaf: step up to the parent line
        const lines = xrayLines()
        for (let i = selected() - 1; i >= 0; i--) if (lines[i]!.depth < lines[selected()]!.depth) return clampSelection(i)
        return
      }
      if (seq === " ") return toggleNode(n)
      if (n && row) {
        if (seq === "d") return describe(n.kind, row)
        if (seq === "y" && n.kind !== "secrets") return yaml(n.kind, row)
        if (n.kind === "pods" || n.kind === "container") {
          if (seq === "l") return n.kind === "container" ? void logs(row.ns ?? effNs(), row.name, n.name, false) : void podLogs(row, false)
          if (seq === "L") return n.kind === "container" ? void logs(row.ns ?? effNs(), row.name, n.name, true) : void podLogs(row, true)
        }
        if (n.kind === "pods") {
          if (seq === "x") return diagnose(row)
          if (seq === "s") return podShell(row, "shell")
          if (seq === "a") return podShell(row, "attach")
          if (seq === "p") return podShell(row, "forward")
        }
        if (seq === "c") return copy(row.name, "Name")
      }
    }

    // your own hotkeys (hotkeys.yaml) run a command from anywhere
    for (const h of userHotkeys) {
      const sc = parseShortcut(h.shortCut)!
      if (sc.ctrl ? evt.ctrl && name === sc.key.toLowerCase() : !evt.ctrl && (seq === sc.key || (sc.key >= "0" && sc.key <= "9" && evt.shift && name === sc.key))) return runCommand(h.command)
    }

    // Number keys: 0 = all, 1, 2 and 4..9 = favourite namespaces, 3 = Sort (the pop-up lists this page's columns).
    if (seq === SORT_KEY && (v.type === "table" || v.type === "containers")) return setPicker("sort")
    if (seq === SORT_KEY && v.type !== "text" && v.type !== "help") return say("Nothing to sort on this page.", true)
    if (seq && /^[0-9]$/.test(seq) && v.type !== "text" && v.type !== "help") {
      const favourite = favouriteOf(Number(seq))
      const chosen = favourite === undefined ? undefined : favorites()[favourite]
      if (chosen) useNamespace(chosen)
      return
    }

    if (isTriage() && seq === "m") {
      setTriageMore((more) => !more)
      return void fetchTable(v, loadKey()) // read again at once, so the list appears or goes with the key
    }
    if (isTriage() && targetLines().length) {
      if (name === "up" || seq === "k") return moveTriage(-1)
      if (name === "down" || seq === "j") return moveTriage(1)
      const picked = triageRow()
      if (picked && name === "return") return openRel({ key: "x", label: picked.row.name, kind: picked.kind, refs: [triageTargets()[cursorLine()]!.ref] }, picked.row.name)
      if (picked && seq === "e") return objectEvents(picked.kind, picked.row)
      if (picked && seq === "d") return describe(picked.kind, picked.row)
      if (picked && seq === "l") {
        if (picked.kind === "pods") return void podLogs(picked.row, false)
        if (["deployments", "statefulsets", "daemonsets"].includes(picked.kind)) return workloadLogs(picked.kind, picked.row)
        return say("This kind has no logs: e shows its events, d describes it.", true)
      }
    }
    if (name === "up" || seq === "k") return move(-1)
    if (name === "down" || seq === "j") return move(1)
    if (name === "pageup") return move(-bodyRows())
    if (name === "pagedown" || (evt.ctrl && name === "f")) return move(bodyRows())
    if (evt.ctrl && name === "d" && v.type === "text") return move(Math.floor(bodyRows() / 2))
    if (evt.ctrl && name === "u" && v.type === "text") return move(-Math.floor(bodyRows() / 2))
    if (v.type === "text" && !wrap()) {
      // sideways: a long line is reached, not cut. Shift goes five times as far; 0 and $ are the start and the end of the longest line.
      if (name === "left" || name === "right") {
        const step = evt.shift ? 40 : 8
        return setHscroll((h) => Math.max(0, Math.min(maxH(), h + (name === "left" ? -step : step))))
      }
      if (seq === "0" || seq === "^") return setHscroll(0)
      if (seq === "$") return setHscroll(maxH())
    }
    if (seq === "w" && v.type === "text") {
      setHscroll(0)
      setWrapChoice(!wrap())
      return say(wrap() ? "Wrap on" : "Wrap off")
    }
    if (name === "home" || seq === "g") return jump("top")
    if (name === "end" || seq === "G") return jump("bottom")
    if (name === "return") return enter()

    // the pages above the lists have no row to ask about, so W asks about the whole cluster or the namespace
    if (v.type === "table" && seq === "W" && v.kind === "home") return clusterAudit()
    if (v.type === "table" && seq === "W" && (v.kind === "nshome" || v.kind === "category") && v.ns) return clusterAudit(v.ns)
    if (v.type === "table" || v.type === "containers") {
      if (seq === "N") return toggleSort("NAME")
      if (seq === "A") return toggleSort("AGE")
      if (seq === "S") return toggleSort("STATUS")
      if (seq === "P") return toggleSort("NAMESPACE")
      if (seq === "c" && row && !(v.type === "table" && v.kind === "nodes")) return copy(row.name, "Name")
      if (seq === "n" && row?.ns) return copy(row.ns, "Namespace")
    }
    if (v.type === "table" && v.kind !== "contexts" && !SYNTHETIC.has(v.kind)) {
      if (seq === " " && row && row.name !== "all") return void showRelations(v.kind, row)
      if (seq === "t" && row && ["services", "ingresses", "httproutes", "grpcroutes"].includes(v.kind)) return traceScreen(v.kind, row)
      if (seq === "d" && row) return describe(v.kind, row)
      if (seq === "y" && row) return yaml(v.kind, row)
      if (seq === "x" && row && v.kind === "secrets") return revealSecret(row)
      if (seq === "e" && row && row.name !== "all") return objectEvents(v.kind, row)
      if (seq === "l" && row && ["deployments", "statefulsets", "daemonsets"].includes(v.kind)) return workloadLogs(v.kind, row)
      if (seq === "l" && row && v.kind === "pods") return void podLogs(row, false)
      if (seq === "L" && row && v.kind === "pods") return void podLogs(row, true)
      if (seq === "x" && row && v.kind === "pods") return diagnose(row)
      if (seq === "u" && row && v.kind === "namespaces") return useNamespace(row.name)
      if (seq === "h" && row && v.kind === "deployments") return rolloutScreen(row)
      if (seq === "o" && row && ORIGIN_KINDS.has(v.kind)) return originScreen(v.kind, row)
      if (seq === "W" && row && ORIGIN_KINDS.has(v.kind)) return objectAudit(v.kind, row)
      if (seq === "o" && row && v.kind === "pods") {
        const at = table()?.columns.indexOf("NODE") ?? -1
        const nodeName = at >= 0 ? row.cells[at] : undefined
        return nodeName ? push({ type: "table", kind: "nodes", filter: nodeName }) : say("This pod is not scheduled on a node yet.", true)
      }
      if (v.kind === "pods" && row) {
        if (seq === "s") return podShell(row, "shell")
        if (seq === "a") return podShell(row, "attach")
        if (seq === "p") return podShell(row, "forward")
      }
      if ((v.kind === "deployments" || v.kind === "statefulsets") && row) {
        if (seq === "s") return (setScaleFor({ kind: v.kind, row }), setPicker("scale"))
        if (seq === "r") return rollout(v.kind, row, "restart")
        if (seq === "u" && v.kind === "deployments") return rollout(v.kind, row, "undo")
      }
      if (v.kind === "daemonsets" && row && seq === "r") return rollout(v.kind, row, "restart")
      if (v.kind === "services" && row && seq === "f") return void fixSelector(row)
      if (seq === "J" && row && row.name !== "all") return void goRelation(v.kind, row, "owner")
      if (v.kind === "deployments" && row && seq === "p") return void goRelation(v.kind, row, "pods")
      if (v.kind === "nodes" && row) {
        if (seq === "c") return node(row, "cordon")
        if (seq === "u") return node(row, "uncordon")
        if (seq === "r") return node(row, "drain")
        if (seq === "p") return enter()
      }
      if (evt.ctrl && name === "d" && row && !["namespaces", "nodes"].includes(v.kind)) return remove(v.kind, row)
      if (evt.ctrl && name === "z") {
        setProblemsOnly((value) => !value)
        return say(problemsOnly() ? "Problems only" : "All rows")
      }
    }
    if (v.type === "containers") {
      if (seq === "l" && row) return void logs(v.ns, v.pod, row.name, false)
      if (seq === "L" && row) return void logs(v.ns, v.pod, row.name, true)
    }
    if (v.type === "text" && v.logCtx) {
      if (seq === "]") return switchLogs({ step: 1 })
      if (seq === "[") return switchLogs({ step: -1 })
      if (seq === "p") return switchLogs({ previous: true })
      if (seq === "t") return switchLogs({ tail: true })
      if (seq === "C") return back() // the pod's containers: state, restarts, why
      if (seq === "n" || seq === "N") {
        const found = findLevel(lines(), textStart() + (seq === "n" ? 0 : 1), seq === "n" ? 1 : -1)
        if (found === undefined) return say(seq === "n" ? "No more errors below" : "No more errors above")
        setScroll(Math.max(0, found - 2))
        return say(`Error on line ${found + 1}`)
      }
      if (seq === "r") {
        setRawLogs((value) => !value)
        return say(rawLogs() ? "Raw lines" : "Structured lines read as text")
      }
    }
    if (v.type === "text" && seq === "c") {
      // what is selected with the mouse, or the whole text when nothing is
      const picked = renderer.hasSelection ? renderer.getSelection()?.getSelectedText() : ""
      return picked ? copy(picked, "Selection") : copy(lines().join("\n"), "Output")
    }
    if (v.type === "text" && seq === " ") return move(bodyRows())
  }
  useKeyboard(handleKey)

  // ---------------------------------------------------------------- menu

  // The header shows only the handful of keys that matter on the page, then `<?> more`: the help screen lists every
  // key of the current view. The full set is still bound; this is only what the header advertises.
  const menu = createMemo<Hotkey[]>(() => {
    const v = view()
    if (v.type === "help") return [{ key: "esc", desc: "Back" }]
    if (v.type === "text") return [{ key: "esc", desc: "Back" }, { key: "/", desc: "Filter" }, { key: "c", desc: "Copy" }, { key: "?", desc: "more" }]
    if (v.type === "resources") return [{ key: "enter", desc: "Open" }, { key: "?", desc: "more" }]
    if (v.type === "pulse") return [{ key: "esc", desc: "Back" }, { key: "?", desc: "more" }]
    if (v.type === "xray") return [{ key: "enter", desc: "Fold" }, { key: "*", desc: "All" }, { key: "d", desc: "Describe" }, { key: "l", desc: "Logs" }, { key: "?", desc: "more" }]
    if (v.type === "table" && v.kind === "contexts") return [{ key: "enter", desc: "Use" }, { key: "?", desc: "more" }]
    if (v.type === "table" && SYNTHETIC.has(v.kind)) return [{ key: "enter", desc: "Open" }, { key: "esc", desc: "Back" }, { key: "?", desc: "more" }]
    const items: Hotkey[] = []
    if (v.type === "containers") items.push({ key: "l", desc: "Logs" })
    else {
      if (v.kind !== "secrets") items.push({ key: "y", desc: "Edit" })
      items.push({ key: "d", desc: "Describe" })
      if (v.kind === "pods") items.push({ key: "l", desc: "Logs" }, { key: "o", desc: "Node" }, { key: "s", desc: "Shell" }, { key: "p", desc: "Forward" })
      if (v.kind === "deployments") items.push({ key: "p", desc: "Pods" }, { key: "l", desc: "Logs" }, { key: "e", desc: "Events" }, { key: "s", desc: "Scale" }, { key: "r", desc: "Restart" }, { key: "u", desc: "Undo" })
      if (v.kind === "nodes") items.push({ key: "p", desc: "Pods" })
      if (v.kind !== "nodes" && v.kind !== "namespaces") items.push({ key: "space", desc: "Relations" }, { key: "J", desc: "Owner" })
      if (["services", "ingresses", "httproutes", "grpcroutes"].includes(v.kind)) items.push({ key: "t", desc: "Traffic" })
      if (v.kind === "secrets") items.push({ key: "x", desc: "Reveal" })
      if (v.kind === "namespaces") items.push({ key: "u", desc: "Use" })
      if (v.kind === "services") items.push({ key: "f", desc: "Fix selector" }, { key: "e", desc: "Events" })
    }
    return [...items, { key: "?", desc: "more" }]
  })

  // ---------------------------------------------------------------- render

  const bold = TextAttributes.BOLD
  const W = () => dimensions().width
  const CW = () => W() - 2 // the table card: one column of margin on each side
  const inner = () => CW() - 2

  const headerLine = (index: number): JSX.Element => {
    const i = info()
    return chromeHeaderLine({
      index,
      width: W(),
      context: shortenValue(i?.context ?? "…"),
      incident: undefined,
      readOnly: readOnlyNow(),
      modeText: "",
      version: i?.version ?? "",
      cpu: load()?.cpu,
      mem: load()?.mem,
      // on the clusters page nothing is connected yet, so empty load bars would say nothing
      subline: onContexts() ? "pick a cluster with Enter, and its load shows here" : undefined,
      numbers: favorites(),
      sort: view().type === "table" || view().type === "containers",
      app: VERSION,
      canGoBack: store.stack.length > 1,
      onBack: () => back(),
      onExit: () => dialog.clear(),
      onTheme: () => setPicker("themes"),
      badge: badge(),
      cachedAt: staleAt(),
      drifted: drifted(),
      cost: costChip(loadCostRates()[cluster() || i?.context || ""], upFrom()),
      onDrifted: () => void changesSession(true),
    })
  }

  // What the frame says about the screen: `pods(all)[13]` for a table, the
  // path for logs/yaml, plain "Help".
  // While you type a filter the title shows it with a cursor; once kept, it stays as plain text.
  const filterShown = (kept: string) => (prompt()?.kind === "/" ? prompt()!.value + "▏" : kept)

  const titleParts = () => {
    const v = view()
    if (v.type === "resources") return { name: "resources", scope: effNs(), count: pickerRows().length }
    if (v.type === "table") {
      const scope = v.via ?? (v.kind === "home" ? ctxName() : v.kind === "clusterwide" ? "all" : v.kind === "nshome" || v.kind === "category" ? (v.ns ?? "all") : CLUSTER_SCOPED.has(v.kind) ? "all" : effNs())
      return { name: v.label ?? v.kind.split(".")[0]!, scope, count: rows().length, filter: filterShown(v.filter) }
    }
    if (v.type === "containers") return { name: "containers", scope: `${v.ns}/${v.pod}`, count: rows().length, filter: filterShown(v.filter) }
    if (v.type === "xray") return { name: `xray ${v.kind}`, scope: v.ns ?? effNs(), count: xrayLines().length, filter: filterShown(v.filter) }
    return undefined
  }

  // "  120-150/980": which lines of the text are on screen, and how many there are
  const textPosition = () => (view().type === "text" && lines().length > bodyRows() ? "  " + position(lines().length, bodyRows(), textStart()) : "")
  const liveTag = () => (live() === "live" ? " ● live" : live() === "ended" ? " ○ ended" : "")

  const frameTitle = (): JSX.Element => {
    const v = view()
    const parts = titleParts()
    if (parts) return chromeFrameTitle(parts)
    if (v.type === "text")
      return (
        <>
          <span style={{ fg: PAL.aqua, bold: true }}>{v.title}</span>
          <span style={{ fg: PAL.slate }}>{textPosition()}</span>
          <span style={{ fg: live() === "live" ? PAL.sky : PAL.aqua, bold: true }}>{liveTag()}</span>
          <span style={{ fg: PAL.aqua }}>{v.filter ? ` </${v.filter}>` : ""}</span>
        </>
      )
    if (v.type === "pulse") return <span style={{ fg: PAL.aqua, bold: true }}>PULSE</span>
    return <span style={{ fg: PAL.aqua, bold: true }}>Help</span>
  }

  const titleLength = () => {
    const v = view()
    const parts = titleParts()
    if (parts) return frameTitleLength(parts)
    if (v.type === "text") return v.title.length + textPosition().length + liveTag().length + (v.filter ? v.filter.length + 4 : 0)
    if (v.type === "pulse") return 5
    return 4
  }

  const frameColor = () => (prompt() ? PAL.dodger : PAL.sky)

  const topBorder = (): JSX.Element => chromeTopBorder({ width: CW(), color: frameColor(), title: frameTitle(), titleLength: titleLength() })

  const viewportCols = () => Math.max(10, inner() - 4) // the line gives two cells to the scrollbar
  const widest = createMemo(() => lines().reduce((m, l) => Math.max(m, l.length), 0))
  const maxH = () => Math.max(0, widest() - viewportCols())
  const hbar = () => {
    if (view().type !== "text" || wrap()) return undefined
    const t = thumb(widest(), viewportCols(), hscroll(), Math.max(0, CW() - 2))
    return t ? { ...t, onPick: (cell: number) => setHscroll(offsetAt(widest(), viewportCols(), Math.max(0, CW() - 2), cell)) } : undefined
  }
  const bottomBorder = (): JSX.Element => chromeBottomBorder({ width: CW(), color: frameColor(), bar: hbar() })

  // Column layout for the current table: widest cell per column, squeezed
  // from the widest down until the line fits inside the frame.
  const layout = createMemo(() => {
    const t = table()
    const v = view()
    if (!t || v.type === "resources" || v.type === "text" || v.type === "help") return undefined
    const marker = sort()?.column
    const widths = t.columns.map((column, index) => {
      const cells = rows().map((row) => (row.cells[index] ?? "").length)
      return Math.max(column.length + (column === marker ? 1 : 0), ...cells) + 2
    }).map((w, index) => (BAR_COLUMNS.has(t.columns[index]!) ? Math.max(w, BAR_WIDTH) : w))
    const budget = inner() - 1
    let total = widths.reduce((a, b) => a + b, 0)
    // Too wide: drop the least useful columns whole (width 0) before squeezing any text.
    for (const name of DROP_ORDER) {
      if (total <= budget) break
      const at = t.columns.indexOf(name)
      if (at < 0 || widths[at] === 0) continue
      total -= widths[at]!
      widths[at] = 0
    }
    // NAMESPACE and NAME are what the eye reads first: they are squeezed last. Other wide columns
    // (node names, IPs, images) are trimmed first, then whole columns are dropped from the right.
    // A row longer than the frame wraps and shears the lines under it while scrolling.
    const protectedAt = [t.columns.indexOf("NAME"), t.columns.indexOf("NAMESPACE")]
    for (const floor of [16, 10]) {
      while (total > budget) {
        const candidates = widths.map((w, i) => (protectedAt.includes(i) ? -1 : w))
        const widest = candidates.indexOf(Math.max(...candidates))
        if (widest < 0 || widths[widest]! <= floor) break
        widths[widest]!--
        total--
      }
    }
    for (let at = t.columns.length - 1; total > budget && at >= 0; at--) {
      if (widths[at] === 0 || protectedAt.includes(at)) continue
      total -= widths[at]!
      widths[at] = 0
    }
    while (total > budget) {
      const widest = widths.indexOf(Math.max(...widths))
      if (widths[widest]! <= 10) break
      widths[widest]!--
      total--
    }
    // Spare room is shared out so the table fills the screen instead of hugging the left edge.
    const visible = widths.filter((w) => w > 0).length
    if (visible && total < budget) {
      const extra = budget - total
      const each = Math.floor(extra / visible)
      let rest = extra - each * visible
      widths.forEach((w, i) => {
        if (w === 0) return
        widths[i] = w + each + (rest-- > 0 ? 1 : 0)
      })
    }
    return widths
  })

  // the header cells are clickable: a click sorts by that column, a second click reverses it (as shift-N / -A / -S / -P do)
  const columnHeader = (): JSX.Element => {
    const t = table()
    const widths = layout()
    const s = sort()
    if (!t || !widths) return <text> </text>
    const sortable = view().type === "table"
    const used = widths.reduce((a, b) => a + b, 0)
    return (
      <box flexDirection="row" backgroundColor={PAL.panel} height={1} flexShrink={0}>
        <text wrapMode="none" flexShrink={0}>{"  "}</text>
        {t.columns.map((column, index) => {
          if (widths[index] === 0) return null
          const active = column === s?.column && !(view().type === "table" && SYNTHETIC.has((view() as { kind: string }).kind))
          const arrow = active ? (s!.desc ? "↓" : "↑") : ""
          const label = column + arrow
          const right = isRightAligned(column)
          return (
            <text wrapMode="none" flexShrink={0} width={widths[index]} onMouseUp={sortable ? click(() => !picker() && !cloudOpen() && toggleSort(column)) : undefined}>
              <span style={{ fg: PAL.slate }}>{right ? " ".repeat(Math.max(0, widths[index]! - label.length - 1)) : ""}</span>
              <span style={{ fg: active ? PAL.sky : PAL.slate, bold: true }}>{column}</span>
              <span style={{ fg: PAL.aqua, bold: true }}>{arrow}</span>
              <span>{right ? " " : " ".repeat(Math.max(0, widths[index]! - label.length))}</span>
            </text>
          )
        })}
        <text wrapMode="none" flexGrow={1}>{" ".repeat(Math.max(0, inner() - 1 - used))}</text>
      </box>
    )
  }

  // A press or drag in the right margin of a text page moves the vertical scrollbar; anywhere else it is left to text selection.
  const pickRow = (e: any) => {
    if (view().type !== "text") return
    const visible = bodyRows()
    setScroll(offsetAt(lines().length, visible, visible, e.y - (HEADER_ROWS + 1)))
  }
  const sideLine = (children: JSX.Element, background?: any, bar?: { thumb: boolean }): JSX.Element =>
    chromeSideLine({ color: frameColor(), children, background, bar, onBar: bar ? pickRow : undefined })

  const rowLine = (row: Row, index: number): JSX.Element => {
    const t = table()!
    const widths = layout()!
    const active = index === selected()
    // The cursor is a raised band with a bar in front, not a solid block: the row keeps its status colour.
    const color = active ? PAL.black : rowColor(t, row, view().type === "table" ? (view() as { kind: string }).kind : undefined)
    // the cursor on a row with a problem keeps the problem's colour, so it does not look like any other selection
    const severity = problemSeverity(t, row)
    const bg = active ? (severity === "error" ? PAL.orangeRed : severity === "warn" ? PAL.darkOrange : PAL.sky) : PAL.panel
    const used = widths.reduce((a, b) => a + b, 0)
    // a lists of things (pods, jobs, nodes) says how each one is in its first cell, before any word: the colour of the row alone does not
    const kind = view().type === "table" ? (view() as { kind: string }).kind : ""
    const dot = view().type === "table" && !NAV_KINDS.has(kind) ? rowTone(t, row, kind) : undefined
    return (
      <text
        wrapMode="none"
        bg={PAL.panel}
        onMouseMove={() => hoverRow(index)}
        onMouseUp={click(() => {
          if (picker() || cloudOpen()) return
          setSelected(index)
          enter()
        })}
      >
        <span style={{ fg: dot ? dotColor(dot) : PAL.sky }}>{dot ? "\u25cf" : " "}</span>
        <span style={{ fg: color, bg, bold: active }}>{" "}</span>
        {t.columns.map((column, c) => {
          const w = widths[c]!
          if (w === 0) return null
          const bar = BAR_COLUMNS.has(column) ? barOf(row.cells[c]) : undefined
          if (!bar) return <span style={{ fg: color, bg, bold: active }}>{pad(row.cells[c] ?? "", w)}</span>
          return (
            <>
              <span style={{ fg: active ? PAL.black : dotColor(bar.level), bg }}>{bar.fill}</span>
              <span style={{ fg: active ? PAL.black : PAL.slate, bg }}>{bar.empty}</span>
              <span style={{ fg: color, bg, bold: active }}>{pad(" " + bar.label, w - BAR_CELLS)}</span>
            </>
          )
        })}
        <span style={{ fg: color, bg, bold: active }}>{" ".repeat(Math.max(0, inner() - 1 - used))}</span>
        <span style={{ bg: PAL.panel }}> </span>
      </text>
    )
  }

  // A page that could not load says so in the middle of the page, once: what failed, why, and what to do. The same
  // text is not repeated in the status line.
  const errorPanel = (): JSX.Element[] => {
    const raw = loadError() ?? ""
    const [title, reason = ""] = raw.split(" — ")
    const hint = /host not found/i.test(raw)
      ? "Go back and pick another cluster. A removed cluster can be dropped with: kubectl config delete-context <name>"
      : /refused|timed out|Cannot reach/i.test(raw)
      ? "Start the cluster, or go back and pick another one."
      : /not authorized|log in/i.test(raw)
        ? "Log in again, then press ctrl-r to retry."
        : "Press ctrl-r to retry, or go back."
    const middle = (text: string, style: { fg: any; bold?: boolean }) => {
      const left = Math.max(0, Math.floor((inner() - text.length) / 2))
      return sideLine(
        <>
          <span>{" ".repeat(left)}</span>
          <span style={style}>{pad(text, inner() - left)}</span>
        </>,
      )
    }
    const block = [
      middle("✖  " + title, { fg: PAL.orangeRed, bold: true }),
      middle("", { fg: PAL.white }),
      middle(reason, { fg: PAL.white }),
      middle("", { fg: PAL.white }),
      middle(hint, { fg: PAL.slate }),
    ]
    const above = Math.max(0, Math.floor((bodyRows() + 1 - block.length) / 3))
    return [...padLines(above), ...block, ...padLines(Math.max(0, bodyRows() + 1 - block.length - above))]
  }

  const emptyLine = (): JSX.Element => sideLine(<span>{" ".repeat(inner())}</span>)

  const pickerLine = (row: Row, index: number): JSX.Element => {
    const active = index === selected()
    const count = Number(row.cells[2])
    // Empty kinds are grey, kinds that have objects are k9s blue.
    const color = active ? PAL.black : count > 0 ? PAL.sky : PAL.slate
    const text = " " + pad(row.cells[0]!, 28) + pad(row.cells[1]!, 10) + pad(String(count), 8, true)
    return sideLine(<span style={{ fg: color, bg: active ? PAL.sky : undefined, bold: active }}>{pad(text, inner())}</span>)
  }

  const pickerHeader = (): JSX.Element =>
    sideLine(<span style={{ fg: PAL.white }}>{pad(" " + pad("NAME", 28) + pad("ALIAS", 10) + pad("COUNT", 8, true), inner())}</span>)

  const filterActive = () => {
    const v = view()
    return v.type === "text" && !!v.filter
  }
  const isTriage = () => {
    const v = view()
    return v.type === "text" && v.name === "triage" && !v.filter
  }
  const targetLines = () => Object.keys(triageTargets()).map(Number).sort((a, b) => a - b)
  const cursorLine = createMemo(() => {
    if (!isTriage()) return -1
    const lines = targetLines()
    if (!lines.length) return -1
    const t = triageTargets()
    return lines.find((i) => `${t[i]!.kind}|${t[i]!.ref}` === triageCursor()) ?? lines[0]!
  })
  const moveTriage = (dir: 1 | -1) => {
    const lines = targetLines()
    const at = lines.indexOf(cursorLine())
    const next = lines[Math.max(0, Math.min(lines.length - 1, at + dir))]
    if (next === undefined) return
    setTriageCursor(`${triageTargets()[next]!.kind}|${triageTargets()[next]!.ref}`)
    // keep the line on screen
    if (next < textStart()) setScroll(Math.max(0, next - 1))
    else if (next >= textStart() + bodyRows()) setScroll(next - bodyRows() + 3)
  }
  const triageRow = (): { kind: string; row: Row } | undefined => {
    const t = triageTargets()[cursorLine()]
    if (!t) return undefined
    const [a, b] = t.ref.includes("/") ? t.ref.split("/") : [undefined, t.ref]
    return { kind: t.kind, row: { ns: a, name: b!, cells: [] } }
  }

  const containerColor = (name: string, names: string[]) => {
    const palette = [PAL.aqua, PAL.navajo, PAL.purple, PAL.darkOrange, PAL.dodger, PAL.orangeRed]
    return palette[Math.max(0, names.indexOf(name)) % palette.length]!
  }

  // One line of a text page. The page scrolls sideways by `hscroll` columns (a long log line is not cut off, it is reached), and the
  // right margin carries the vertical scrollbar: a thumb where the window is, a thin track elsewhere.
  const textLine = (line: string, index = 0): JSX.Element => {
    const v = view()
    const hs = hscroll()
    const vt = thumb(lines().length, bodyRows(), textStart(), bodyRows())
    const bar = vt ? { thumb: index >= vt.start && index < vt.start + vt.size } : undefined
    // the cells a row holds: the scrollbar column takes four, and a line cut at the full width would overflow and slide sideways under a horizontal swipe
    const fit = bar ? inner() - 3 : inner()
    // a key of the secret: its size (or its value, once shown) and a button that shows or hides it
    if (v.type === "text" && v.name === "secretd") {
      const key = dataLines(text() ?? "").get(textStart() + index)
      if (key && !filterActive()) {
        const value = shown()[key.key]
        // the value starts where kubectl's own lines put it (alignDescribe made them one column), so the page stays even
        const raw = lines()[textStart() + index] ?? ""
        const head = "  " + raw.slice(0, Math.max(0, raw.search(/\d+ bytes$/))) // two columns of margin, like every other line of the page
        const room = Math.max(10, inner() - head.length - 10)
        return (
          <box flexDirection="row" height={1} backgroundColor={PAL.panel} justifyContent="space-between">
            <box flexDirection="row">
              <text wrapMode="none" fg={PAL.sky}>
                {head + valueText(key.bytes, value, room) + "  "}
              </text>
              <ChipButton label={value === undefined ? "Show" : "Hide"} onClick={() => showKey(key.key)} />
            </box>
            <text wrapMode="none" fg={bar?.thumb ? PAL.sky : PAL.border}>
              {bar ? (bar.thumb ? "█" : "│") : " "}
            </text>
          </box>
        )
      }
    }
    if (v.type === "text" && ["overview", "gpu", "warnings", "diff", "drift", "init", "audit", "policy", "incident", "incidents", "brain", "triage", "trace", "node", "secret", "secretd", "db", "origin", "rollout", "audit", "objaudit"].includes(v.name)) {
      const { tone, text: shown } = toneOf(line)
      const fg = tone === "ok" ? PAL.navajo : tone === "warn" ? PAL.darkOrange : tone === "error" ? PAL.orangeRed : tone === "muted" ? PAL.slate : tone === "head" ? PAL.aqua : PAL.sky
      // the line the cursor is on (triage): a bar in the colour of how bad it is, with dark text, like any selected row
      const here = isTriage() && textStart() + index === cursorLine()
      const barColor = tone === "error" ? PAL.orangeRed : tone === "warn" ? PAL.darkOrange : PAL.sky
      return sideLine(<span style={{ fg: here ? PAL.black : fg, bg: here ? barColor : undefined, bold: tone === "head" || here }}>{pad(" " + shown.slice(hs), fit)}</span>, undefined, bar)
    }
    if (v.type === "text" && v.name === "popeye") {
      const t = line.trimStart()
      const fg = t.startsWith("✖") ? PAL.orangeRed : t.startsWith("!") ? PAL.darkOrange : t.startsWith("✓") ? PAL.navajo : t.startsWith("·") || /^POP-\d+/.test(t) ? PAL.slate : /^[A-Z][A-Z ]+(\s|$)/.test(line) && !line.startsWith(" ") ? PAL.aqua : line.startsWith("  ") && !line.startsWith("   ") ? PAL.white : PAL.sky
      return sideLine(<span style={{ fg, bold: !line.startsWith(" ") }}>{pad(" " + line.slice(hs), fit)}</span>, undefined, bar)
    }
    // all containers: the name of the container a line came from has its own colour, the same one every time
    const level = v.type === "text" && v.logCtx ? levelOf(line) : undefined
    const levelColor = level === "ERROR" ? PAL.orangeRed : level === "WARN" ? PAL.darkOrange : level === "DEBUG" ? PAL.slate : PAL.sky
    const from = v.type === "text" && v.logCtx?.current === ALL && hs === 0 ? tagOf(line) : undefined
    if (from) {
      const tag = `[${from}]`
      return sideLine(
        <>
          <span style={{ fg: containerColor(from, (v as Extract<View, { type: "text" }>).logCtx!.names), bold: true }}>{" " + tag}</span>
          <span style={{ fg: levelColor }}>{pad(line.slice(tag.length), fit - tag.length - 1)}</span>
        </>,
        undefined,
        bar,
      )
    }
    if (v.type !== "text" || v.name !== "yaml") return sideLine(<span style={{ fg: levelColor }}>{pad(" " + line.slice(hs), fit)}</span>, undefined, bar)
    // Clip across segments so a long line never pushes the frame's edge out.
    let room = inner() - 1
    const parts = yamlSegments(line.slice(hs)).flatMap((segment) => {
      if (room <= 0) return []
      const text = segment.text.length > room ? segment.text.slice(0, room) : segment.text
      room -= text.length
      return [{ text, fg: segment.fg }]
    })
    return sideLine(
      <>
        <span> </span>
        {parts.map((part) => (
          <span style={{ fg: part.fg }}>{part.text}</span>
        ))}
        <span>{" ".repeat(Math.max(0, room))}</span>
      </>,
      undefined,
      bar,
    )
  }

  const helpColumns = (): string[][] => {
    const resource = [
      "<0>        all",
      "<1>        favourite namespace",
      "<3>        Sort (pick the column)",
      "<c>        Copy name",
      "<n>        Copy namespace",
      "<d>        Describe",
      "<e>        Events of the selected object",
      "<y>        Edit YAML in vim (kubectl edit)",
      "<l>        Logs",
      "<shift-l>  Logs Previous",
      "<o>        Show Node (pod)",
      "<s>        Shell (pod) / Scale (deployment)",
      "<r>        Restart (deployment, daemonset)",
      "<u>        Undo rollout (deployment)",
      "<f>        Fix selector (service with no pods)",
      "<space>    Relations of the selected object",
      "<t>        Traffic path of a service or ingress",
      "<x>        Reveal the values of a secret (if you may)",
      "<J>        Owner: pod to replica set, replica set to deployment",
      "<a>        Attach (pod)",
      "<p>        Port-Forward (pod) / Pods (node)",
      "<c r u>    Cordon / Drain / Uncordon (node)",
      "<ctrl-d>   Delete (press twice)",
      "<ctrl-z>   Problems only",
      "<u>        Use namespace",
      "<ctrl-r>   Refresh",
      "<ctrl-t>   Next theme (:themes to pick)",
      "<shift-a>  Sort Age",
      "<shift-n>  Sort Name",
      "<shift-p>  Sort Namespace",
      "<shift-s>  Sort Status",
    ]
    const general = [
      "<ctrl-a>   Aliases",
      "<q>        Back",
      "<esc>      Back/Clear",
      "<:ctx>     Pick cluster (:ctx name)",
      "<:cmd>     Command mode",
      "<:init>    Import clusters (local, EKS, GKE, AKS); :init aws, :init dry",
      "<:cloud>   AWS / :gcp / :azure: accounts and services (i imports a cluster)",
      "<:pf>      Port-forwards running (pick one to stop)",
      "<:xray>    X-ray tree: dp sts ds rs job cj svc po (:xray dp)",
      "<:pulse>   Cluster at a glance",
      "<:triage>  Triage: what users feel now, ranked",
      "<:popeye>  Sanitizer: what is broken or risky",
      "<:overview> Every cluster in the kubeconfig",
      "<:warnings> Warning events, merged",
      "<:gpu>     GPU capacity and holders",
      "<:diff>    :diff <ctx-a> <ctx-b> [ns]",
      "<:drift>   :drift <argo-app> [ns]",
      "<:argo>    Argo CD applications (:isvc: KServe)",
      "<ctrl-b>   Bookmark this view (:bm lists them)",
      "<:plugins> Plugins loaded",
      "<*>        Fold / unfold everything (x-ray)",
      "</term>    Filter mode",
      "<?>        All commands",
      "<shift-e>  Last error, full text",
      "<:q>       Quit",
      "<enter>    View / drill down",
      "<tab>      Complete command",
    ]
    const navigation = ["<j>        Down", "<k>        Up", "<g>        Goto Top", "<shift-g>  Goto Bottom", "<ctrl-f>   Page Down", "<ctrl-b>   Page Up"]
    return [resource, general, navigation]
  }

  // `?` : every command of the page, grouped, each with the key that does it. Choosing one runs it, so the list is also
  // a way to use hm without remembering keys.
  const keyEvent = (label: string) => {
    const inner = label.replace(/^<|>$/g, "")
    if (/[\s:/]/.test(inner) && inner !== "/") return undefined
    const parts = inner.split("-")
    const base = parts.at(-1)!
    const ctrl = parts.includes("ctrl")
    const shift = parts.includes("shift")
    const name = base === "enter" ? "return" : base === "esc" ? "escape" : base
    const sequence = ctrl ? String.fromCharCode(base.charCodeAt(0) & 31) : shift && base.length === 1 ? base.toUpperCase() : base === "enter" ? "\r" : base
    return { name, sequence, ctrl, shift, meta: false, preventDefault() {}, stopPropagation() {} }
  }
  const commandItems = createMemo<PickerItem<string>[]>(() => {
    const sections: [string, string[]][] = [["Resource", helpColumns()[0]!], ["General", helpColumns()[1]!], ["Navigation", helpColumns()[2]!]]
    return sections.flatMap(([category, lines]) =>
      lines.map((line) => {
        const hit = /^(<[^>]*>)\s+(.*)$/.exec(line)
        return { title: hit?.[2] ?? line, footer: hit?.[1] ?? "", category, value: hit?.[1] ?? "" }
      }),
    )
  })
  const commandsPicker = (): JSX.Element => (
    <Picker
      title="Commands"
      placeholder="Search a command or a key"
      items={commandItems()}
      onClose={() => setPicker(undefined)}
      onSelect={(item) => {
        setPicker(undefined)
        const evt = keyEvent(item.value)
        if (evt) queueMicrotask(() => handleKey(evt))
      }}
    />
  )
  // `:` — every place hm can go, searchable. Free text still works: a name nothing matches (a CRD) or anything with
  // arguments (`ctx prod-sim`, `theme ayu`) is run as typed.
  const commandItemsList = (): PickerItem<string>[] => {
    const cluster = ["contexts", "nodes", "namespaces"]
    const kinds = KINDS.map((k) => ({ title: k.title, footer: ":" + k.aliases[0], value: k.aliases[0]!, category: cluster.includes(k.kind) ? "Cluster" : "Resources" }))
    const clusterItems = [
      { title: "Clusters (contexts)", footer: ":ctx", value: "ctx", category: "Cluster" },
      ...kinds.filter((k) => k.category === "Cluster"),
    ]
    const saved: PickerItem<string>[] = loadBookmarks().map((b, i) => ({ title: `${b.context} › ${b.namespace} › ${b.view}`, footer: "★", value: `bm:${i}`, category: "Bookmarks" }))
    const mine: PickerItem<string>[] = userHotkeys.map((h) => ({ title: h.description, footer: h.shortCut.toLowerCase(), value: h.command, category: "Your hotkeys" }))
    const screens: PickerItem<string>[] = [
      { title: "Pulse: the cluster at a glance", footer: ":pulse", value: "pulse", category: "Screens" },
      { title: "X-ray: deployments", footer: ":xray dp", value: "xray dp", category: "Screens" },
      { title: "X-ray: pods", footer: ":xray po", value: "xray po", category: "Screens" },
      { title: "X-ray: statefulsets", footer: ":xray sts", value: "xray sts", category: "Screens" },
      { title: "X-ray: daemonsets", footer: ":xray ds", value: "xray ds", category: "Screens" },
      { title: "X-ray: services", footer: ":xray svc", value: "xray svc", category: "Screens" },
      { title: "X-ray: cronjobs", footer: ":xray cj", value: "xray cj", category: "Screens" },
      { title: "Overview: every cluster in the kubeconfig", footer: ":overview", value: "overview", category: "Screens" },
      { title: "Warnings: events merged by object and reason", footer: ":warnings", value: "warnings", category: "Screens" },
      { title: "GPU: capacity per node and who holds it", footer: ":gpu", value: "gpu", category: "Screens" },
      { title: "Argo CD applications", footer: ":argo", value: "argo", category: "Screens" },
      { title: "KServe inference services", footer: ":isvc", value: "isvc", category: "Screens" },
      { title: "Triage: what users feel now, ranked", footer: ":triage", value: "triage", category: "Screens" },
      { title: "Sanitizer: what is broken or risky", footer: ":popeye", value: "popeye", category: "Screens" },
      { title: "Port-forwards running", footer: ":pf", value: "pf", category: "Screens" },
      { title: "Bookmarks", footer: ":bm", value: "bm", category: "Screens" },
      { title: "Plugins", footer: ":plugins", value: "plugins", category: "Screens" },
      { title: "Import clusters into the kubeconfig (init)", footer: ":init", value: "init", category: "Cloud" },
      { title: "Cloud: AWS accounts, regions, services", footer: ":cloud", value: "cloud", category: "Cloud" },
      { title: "Cloud: Google Cloud", footer: ":gcp", value: "gcp", category: "Cloud" },
      { title: "Cloud: Azure", footer: ":azure", value: "azure", category: "Cloud" },
    ]
    const app: PickerItem<string>[] = [
      { title: "Themes and skins", footer: ":theme", value: "theme", category: "App" },
      { title: "All keys", footer: "?", value: "help", category: "App" },
      { title: "Quit", footer: ":qa", value: "qa", category: "App" },
    ]
    return [...saved, ...mine, ...clusterItems, ...kinds.filter((k) => k.category === "Resources"), ...screens, ...app]
  }
  const commandPalette = (): JSX.Element => (
    <Picker
      title="Go to"
      placeholder="Type a resource, a cluster, or a command"
      items={commandItemsList()}
      preferRaw={(query) => Object.hasOwn(userAliases, query.trim().toLowerCase()) || knownCommands().includes(query.trim().toLowerCase())}
      onClose={() => setPicker(undefined)}
      onRaw={(query) => {
        setPicker(undefined)
        queueMicrotask(() => runCommand(query))
      }}
      onSelect={(item) => {
        setPicker(undefined)
        queueMicrotask(() => runCommand(item.value))
      }}
    />
  )

  // Enter on a pod: what do you want to do with it? The same pop-up as `?`, but for this one row.
  const actionItems = (): PickerItem<string>[] => [
    { title: "Describe", footer: "d", value: "<d>" },
    { title: "Logs", footer: "l", value: "<l>" },
    { title: "Previous logs", footer: "shift-l", value: "<shift-l>" },
    { title: "Diagnose: why is it unhealthy", footer: "x", value: "<x>" },
    { title: "YAML", footer: "y", value: "<y>" },
    { title: "Containers", value: "containers" },
    { title: "Shell", footer: "s", value: "<s>" },
    { title: "Attach", footer: "a", value: "<a>" },
    { title: "Port-forward", footer: "p", value: "<p>" },
    { title: "Show node", footer: "o", value: "<o>" },
    { title: "Delete", footer: "ctrl-d", value: "<ctrl-d>" },
    ...pluginsFor("pods").map((p) => ({ title: p.description, footer: p.shortCut.toLowerCase(), value: `plugin:${p.name}`, category: "Plugins" })),
  ]
  // What an item of the pod's action list does, for the pod it was opened on. Enter and the mouse both come here, so they
  // cannot differ: nothing is replayed as a key press, and the pod is the one the list was opened for.
  const podAction = (value: string, row: Row) => {
    const forNs = rowNs(row)
    if (value.startsWith("plugin:")) {
      const found = plugins.find((p) => p.name === value.slice(7))
      return found ? runPlugin(found, row, "pods") : undefined
    }
    switch (value) {
      case "<d>": return describe("pods", row)
      case "<l>": return void podLogs(row, false)
      case "<shift-l>": return void podLogs(row, true)
      case "<x>": return diagnose(row)
      case "<y>": return yaml("pods", row)
      case "containers": return forNs ? push({ type: "containers", ns: forNs, pod: row.name, filter: "" }) : undefined
      case "<s>": return podShell(row, "shell")
      case "<a>": return podShell(row, "attach")
      case "<p>": return podShell(row, "forward")
      case "<o>": {
        const at = table()?.columns.indexOf("NODE") ?? -1
        const nodeName = at >= 0 ? row.cells[at] : undefined
        return nodeName ? push({ type: "table", kind: "nodes", filter: nodeName }) : say("This pod is not scheduled on a node yet.", true)
      }
      case "<ctrl-d>": return remove("pods", row)
    }
  }
  const actionsPicker = (): JSX.Element => {
    const row = currentRow()
    return (
      <Picker
        title={row?.name ?? "Pod"}
        placeholder="Search an action"
        items={actionItems()}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          if (row) queueMicrotask(() => podAction(item.value, row))
        }}
      />
    )
  }
  const portsPicker = (): JSX.Element => {
    const target = forwardTo()!
    return (
      <Picker
        title={`Forward ${target.pod}`}
        placeholder="Pick a port, or type 8080 / local:remote"
        items={target.ports}
        onClose={() => setPicker(undefined)}
        onRaw={(query) => {
          setPicker(undefined)
          runForward(target.ns, target.pod, query)
        }}
        onSelect={(item) => {
          setPicker(undefined)
          runForward(target.ns, target.pod, item.value)
        }}
      />
    )
  }
  // The pop-up behind the 3 key, on every table page: one row per column of THIS page (a namespace on pods, a status, a node group,
  // an age...), the one in use marked with its direction. Choosing it sorts by it; choosing it again flips the direction.
  const sortPicker = (): JSX.Element => {
    const t = table()
    const now = sort()
    return (
      <Picker
        title="Sort by"
        placeholder="Search a column"
        items={(t?.columns ?? []).map((column) => ({ title: column, value: column, current: now?.column === column, footer: now?.column === column ? (now.desc ? "descending: choose again for ascending" : "ascending: choose again for descending") : undefined }))}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          toggleSort(item.value)
        }}
      />
    )
  }

  const relationsPicker = (): JSX.Element => {
    const target = relFor()!
    const traffic = ["services", "ingresses", "httproutes", "grpcroutes"].includes(target.kind)
    const items: PickerItem<string>[] = [
      ...target.rels.map((r) => ({ title: `${r.label}  (${r.refs.length})`, value: `rel:${r.key}`, category: "Relations" })),
      ...(traffic ? [{ title: "traffic path: where it breaks", value: "x:trace", footer: "t", category: "Look" }] : []),
      ...(target.kind === "nodes" ? [{ title: "what is promised to its pods", value: "x:node", category: "Look" }] : []),
      { title: "events of this object", value: "x:events", footer: "e", category: "Look" },
    ]
    return (
      <Picker
        title={`${target.row.name}: relations`}
        placeholder="Where do you want to go from here?"
        items={items}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          if (item.value === "x:trace") return traceScreen(target.kind, target.row)
          if (item.value === "x:node") return nodeScreen(target.row)
          if (item.value === "x:events") return objectEvents(target.kind, target.row)
          const rel = target.rels.find((r) => `rel:${r.key}` === item.value)
          if (rel) openRel(rel, target.row.name)
        }}
      />
    )
  }

  const selectorPicker = (): JSX.Element => {
    const target = selectorFor()!
    return (
      <Picker
        title={`Selector for ${target.row.name}`}
        placeholder="Pick the labels its pods carry"
        items={target.candidates.map((c) => ({ title: selectorText(c.selector), value: JSON.stringify(c.selector), footer: `${c.from}, ${c.ready}/${c.pods} ready` }))}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          const c = target.candidates.find((x) => JSON.stringify(x.selector) === item.value)
          if (c) applySelector(target.row, c.selector, c.pods, c.ready)
        }}
      />
    )
  }

  const scalePicker = (): JSX.Element => {
    const target = scaleFor()!
    return (
      <Picker
        title={`Scale ${target.row.name} to`}
        placeholder="Replicas"
        items={[0, 1, 2, 3, 5].map((n) => ({ title: String(n), value: String(n), footer: n === 0 ? "stops it: nothing runs" : n === 1 ? "the usual for stage" : undefined }))}
        onClose={() => setPicker(undefined)}
        onSelect={(item) => {
          setPicker(undefined)
          scaleTo(target.kind, target.row, Number(item.value))
        }}
      />
    )
  }

  const themesPicker = (): JSX.Element => {
    const before = themeName()
    return (
      <Picker
        title="Themes"
        placeholder="Search a theme"
        items={themeNames().map((name) => ({ title: name, value: name, current: name === before }))}
        onMove={(item) => void setTheme(item.value, false)}
        onClose={() => {
          setTheme(before, false)
          setPicker(undefined)
        }}
        onSelect={(item) => {
          setTheme(item.value)
          setPicker(undefined)
          say(`Theme ${item.value}`)
        }}
      />
    )
  }

  const helpBody = (): JSX.Element[] => {
    const columns = helpColumns()
    const heads = ["RESOURCE", "GENERAL", "NAVIGATION"]
    const width = Math.floor((inner() - 2) / 3)
    const count = Math.max(...columns.map((column) => column.length))
    const out: JSX.Element[] = [sideLine(<span style={{ fg: PAL.sky }}>{" " + heads.map((head) => pad(head, width)).join("") + " ".repeat(Math.max(0, inner() - 1 - width * 3))}</span>)]
    for (let line = 0; line < count; line++) {
      out.push(
        sideLine(
          <>
            <span> </span>
            {columns.map((column) => {
              const entry = column[line] ?? ""
              const split = entry.indexOf(">") + 1
              return (
                <>
                  <span style={{ fg: PAL.dodger, bold: true }}>{entry.slice(0, split).padEnd(split)}</span>
                  <span style={{ fg: PAL.white }}>{pad(entry.slice(split), width - split)}</span>
                </>
              )
            })}
            <span>{" ".repeat(Math.max(0, inner() - 1 - width * 3))}</span>
          </>,
        ),
      )
    }
    return out
  }

  const visibleRows = createMemo(() => {
    const v = view()
    const start = top()
    const size = bodyRows()
    if (v.type === "resources") return pickerRows().slice(start, start + size)
    if (v.type === "table" || v.type === "containers") return rows().slice(start, start + size)
    return []
  })

  const textWindow = createMemo(() => {
    const start = textStart()
    return lines().slice(start, start + bodyRows())
  })

  const backTo = (level: number) => {
    // each `back()` resets the screen state, so go one level at a time
    while (store.stack.length > level + 1 && store.stack.length > 1) back()
  }
  // The path with what was picked at each step: `nodes (all)  ›  workloads (deployments)  ›  namespaces (ticketrush)`.
  // Names are cut to fit the width, as short as needed, so a deep path never runs off the screen.
  const crumbLabels = (): { labels: string[]; skipped: number } => {
    const stack = store.stack
    const make = (max: number) =>
      stack.map((item, index) => {
        const base = item.type === "table" ? (item.label ?? item.kind) : item.type === "xray" ? `xray ${item.kind}` : item.type === "containers" ? "containers" : item.type === "text" ? item.name : item.type
        const picked = index < stack.length - 1 && (item.type === "table" || item.type === "containers" || item.type === "resources") ? (item.selKey ?? "").split("/").slice(1).join("/") : ""
        if (!picked) return base
        return `${base} (${picked.length > max ? picked.slice(0, Math.max(1, max - 1)) + "…" : picked})`
      })
    const width = (labels: string[]) => labels.reduce((sum, label) => sum + label.length, 0) + (labels.length - 1) * 5 + 2
    let labels = make(24)
    for (let max = 20; max >= 4 && width(labels) > W(); max -= 2) labels = make(max)
    // Still too wide: the oldest steps give way to an ellipsis, so the current place and its parents stay readable.
    let skipped = 0
    while (width(labels) > W() && labels.length - skipped > 2) {
      skipped++
      labels = ["…", ...make(4).slice(skipped)]
    }
    return { labels, skipped }
  }
  const crumbs = (): JSX.Element => {
    const { labels, skipped } = crumbLabels()
    // the ellipsis stands for the first `skipped` steps: a click on it goes to the last of them
    return crumbsLine(labels, (level) => !picker() && !cloudOpen() && backTo(skipped ? (level === 0 ? skipped - 1 : level + skipped - 1) : level))
  }

  const flashLine = (): JSX.Element => {
    const v = view() as { type: string; kind?: string; name?: string }
    const picked = renderer.hasSelection
    return chromeFlashLine({ width: W(), flash: flash(), hints: hintLine(hintsFor(v, { readOnly: readOnlyNow(), selecting: picked }), W() - 6) })
  }

  // ---- x-ray and pulse drawing ---------------------------------------------------------------------------------

  const KIND_TAG: Record<string, string> = {
    namespaces: "ns", deployments: "dp", replicasets: "rs", pods: "po", container: "co", configmaps: "cm", secrets: "sec",
    persistentvolumeclaims: "pvc", serviceaccounts: "sa", services: "svc", statefulsets: "sts", daemonsets: "ds", jobs: "job", cronjobs: "cj",
  }
  const xrayColor = (n: XNode) => (n.ref ? PAL.aqua : { ok: PAL.sky, warn: PAL.darkOrange, toast: PAL.orangeRed, completed: PAL.slate, none: PAL.slate }[rollup(n)])

  const xrayLine = (l: XLine, index: number): JSX.Element => {
    const active = index === selected()
    const n = l.node
    let room = inner() - 1
    const take = (text: string) => {
      const out = text.length > room ? text.slice(0, Math.max(0, room)) : text
      room -= out.length
      return out
    }
    const guide = take(" " + l.guide + (l.hasChildren ? (l.open ? "▾" : "▸") : " ") + " ")
    const tag = take((KIND_TAG[n.kind] ?? n.kind).padEnd(4) + " ")
    const name = take(n.name)
    const info = take(n.info ? "  " + n.info : "")
    const bg = active ? PAL.sky : PAL.panel
    return (
      <text
        wrapMode="none"
        bg={PAL.panel}
        onMouseMove={() => hoverRow(index)}
        onMouseUp={click(() => {
          if (picker() || cloudOpen()) return
          setSelected(index)
          xrayEnter()
        })}
      >
        <span> </span>
        <span style={{ fg: active ? PAL.black : PAL.slate, bg }}>{guide}</span>
        <span style={{ fg: active ? PAL.black : PAL.slate, bg }}>{tag}</span>
        <span style={{ fg: active ? PAL.black : xrayColor(n), bg, bold: active }}>{name}</span>
        <span style={{ fg: active ? PAL.black : PAL.slate, bg }}>{info}</span>
        <span style={{ bg }}>{" ".repeat(Math.max(0, room))}</span>
        <span style={{ bg: PAL.panel }}> </span>
      </text>
    )
  }
  const xrayVisible = createMemo(() => xrayLines().slice(top(), top() + bodyRows()))

  const toneColor = (tone?: Tone) =>
    tone === "ok" ? PAL.navajo : tone === "warn" ? PAL.darkOrange : tone === "error" ? PAL.orangeRed : tone === "muted" ? PAL.slate : tone === "accent" ? PAL.aqua : PAL.white
  const pulseBody = (): JSX.Element[] => {
    const p = pulseData()
    if (!p) return [emptyLine(), sideLine(<span style={{ fg: PAL.slate }}>{pad("  Reading the cluster…", inner())}</span>)]
    return pulseLines(p, history(), inner()).map((segs) => {
      let room = inner() - 1
      const shown = segs.map((seg) => {
        const text = seg.text.length > room ? seg.text.slice(0, Math.max(0, room)) : seg.text
        room -= text.length
        return { ...seg, text }
      })
      return sideLine(
        <>
          <span> </span>
          {shown.map((seg) => (
            <span style={{ fg: toneColor(seg.tone), bold: seg.bold }}>{seg.text}</span>
          ))}
          <span>{" ".repeat(Math.max(0, room))}</span>
        </>,
      )
    })
  }

  const padLines = (count: number): JSX.Element[] => Array.from({ length: Math.max(0, count) }, () => emptyLine())

  return (
    <box
      flexDirection="column"
      width={W()}
      height={dimensions().height}
      backgroundColor={PAL.bg}
      onMouseScroll={wheel}
      onMouseDrag={drag}
      onMouseUp={() => {
        release()
        // letting go of a selection copies it, as a terminal does; esc clears it
        const picked = renderer.hasSelection ? renderer.getSelection()?.getSelectedText() : ""
        if (picked && picked.trim()) copy(picked, "Selection")
      }}
    >
      {Array.from({ length: HEADER_ROWS }, (_, index) => headerLine(index))}
      <box flexDirection="column" paddingLeft={1} paddingRight={1}>
      {topBorder()}
      <Switch>
        <Match when={view().type === "help"}>
          {helpBody()}
          {padLines(bodyRows() - helpBody().length)}
        </Match>
        <Match when={view().type === "text"}>
          {isLog() ? logStrip() : null}
          {textWindow().map((line, index) => textLine(line, index))}
          {padLines(bodyRows() - textWindow().length)}
        </Match>
        <Match when={(view().type === "xray" || view().type === "pulse") && loadError() && !(view().type === "xray" ? xrayRoots().length : pulseData())}>
          {errorPanel()}
        </Match>
        <Match when={view().type === "xray"}>
          {xrayVisible().map((line, index) => xrayLine(line, index + top()))}
          {padLines(bodyRows() - xrayVisible().length)}
        </Match>
        <Match when={view().type === "pulse"}>
          {pulseBody().slice(0, bodyRows())}
          {padLines(bodyRows() - pulseBody().length)}
        </Match>
        <Match when={view().type === "resources"}>
          {pickerHeader()}
          {visibleRows().map((row, index) => pickerLine(row, index + top()))}
          {padLines(bodyRows() - visibleRows().length)}
        </Match>
        <Match when={loadError() && !table()}>
          {errorPanel()}
        </Match>
        <Match when={true}>
          {homeCards()}
          {columnHeader()}
          {visibleRows().map((row, index) => rowLine(row, index + top()))}
          {padLines(bodyRows() - visibleRows().length)}
        </Match>
      </Switch>
      {bottomBorder()}
      <Show when={view().type === "text"}>
        <text wrapMode="none" selectable={false}>{" "}</text>
      </Show>
      </box>
      {crumbs()}
      {flashLine()}
      <Show when={picker() === "commands"}>{untrack(commandsPicker)}</Show>
      <Show when={picker() === "sort"}>{untrack(sortPicker)}</Show>
      <Show when={picker() === "scale" && scaleFor()}>{untrack(scalePicker)}</Show>
      <Show when={picker() === "selector" && selectorFor()}>{untrack(selectorPicker)}</Show>
      <Show when={picker() === "relations" && relFor()}>{untrack(relationsPicker)}</Show>
      <Show when={picker() === "themes"}>{untrack(themesPicker)}</Show>
      <Show when={picker() === "ports" && forwardTo()}>{untrack(portsPicker)}</Show>
      <Show when={picker() === "forwards"}>{untrack(forwardsPicker)}</Show>
      <Show when={picker() === "bookmarks"}>{untrack(bookmarksPicker)}</Show>
      <Show when={confirmReq()}>{untrack(() => <Confirm {...confirmReq()!} />)}</Show>
      <Show when={picker() === "init"}>{untrack(initPicker)}</Show>
      <Show when={picker() === "incident"}>{untrack(incidentPicker)}</Show>
      <Show when={picker() === "brain"}>{untrack(brainPicker)}</Show>
      <Show when={picker() === "lessons"}>{untrack(lessonsPicker)}</Show>
      <Show when={picker() === "todos"}>{untrack(todosPicker)}</Show>
      <Show when={cloudOpen()}>
        <box position="absolute" zIndex={4000} left={0} top={0} width={W()} height={dimensions().height}>
          <CloudHm initial={cloudOpen()} onClose={() => setCloudOpen(undefined)} />
        </box>
      </Show>
      <Show when={popup()}>
        <box
          position="absolute"
          zIndex={2500}
          top={1}
          right={2}
          maxWidth={Math.max(20, Math.min(64, W() - 4))}
          backgroundColor={PAL.raised}
          border={["left"]}
          borderColor={popup()!.kind === "success" ? PAL.navajo : popup()!.kind === "error" ? PAL.orangeRed : PAL.aqua}
          paddingLeft={2}
          paddingRight={2}
          paddingTop={1}
          paddingBottom={1}
          onMouseUp={click(() => setPopup(undefined))}
        >
          <text wrapMode="word" fg={PAL.white}>
            {popup()!.text}
          </text>
        </box>
      </Show>
      <Show when={picker() === "actions"}>{untrack(actionsPicker)}</Show>
      <Show when={picker() === "command"}>{untrack(commandPalette)}</Show>
    </box>
  )
}
