import { createEffect, createMemo, createSignal, Match, on, onCleanup, onMount, Show, Switch, untrack, type JSX } from "solid-js"
import { smoothCursor } from "./smooth-scroll"
import { createStore } from "solid-js/store"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid"
import type { RGBA } from "@opentui/core"
import {
  HEADER_ROWS,
  bottomBorder as chromeBottomBorder,
  crumbsLine,
  flashLine as chromeFlashLine,
  frameTitle as chromeFrameTitle,
  frameTitleLength,
  headerLine as chromeHeaderLine,
  pad,
  sideLine as chromeSideLine,
  topBorder as chromeTopBorder,
  type Flash,
  SORT_KEY,
  favouriteOf,
} from "./chrome"
import { PAL, defaultSort, filterRows, isRightAligned, sortRows, toTable, type Row, type Sort, type Table } from "./model"
import { absent } from "./db"
import { Picker, type PickerItem } from "./picker"
import { themeNames, nextTheme, setTheme, themeName } from "./theme"
import { VERSION, runInteractive, useClipboard, useDialog, useSDK, useTheme, useToast } from "./shims"
import { click } from "./mouse"
import { audit, auditFile, loadPolicy } from "./safety"
import { PROVIDERS, cliFor, importCommand, providerOf, runImport, type Provider } from "./cloud-data"

// /cloud: the same page as the cluster browser (hm), with AWS names instead of Kubernetes ones: services rather than
// kinds, a region rather than a namespace, an account rather than a cluster. Read-only like everything else here: it
// lists, the agent acts. The header, the `:` and `?` pop-ups, the theme list, the mouse and the colours are hm's.

type Service = { key: string; label: string; noun: string; clusters?: boolean }
type View = { type: "services" } | { type: "table"; service: string; filter: string; sort?: Sort; selKey?: string }

// Regions on the number keys, the the way namespaces are kept on 0-9. 0 is whatever the aws CLI is configured for.
const REGIONS = ["default", "us-east-1", "us-west-2", "eu-west-1", "eu-central-1", "ap-southeast-1"]

// every commercial AWS region, for the list behind key 6 (the number keys hold only the first few favourites)
export const ALL_REGIONS = [
  "us-east-1", "us-east-2", "us-west-1", "us-west-2", "ca-central-1", "ca-west-1", "mx-central-1", "sa-east-1",
  "eu-central-1", "eu-central-2", "eu-west-1", "eu-west-2", "eu-west-3", "eu-north-1", "eu-south-1", "eu-south-2",
  "ap-southeast-1", "ap-southeast-2", "ap-southeast-3", "ap-southeast-4", "ap-southeast-5", "ap-northeast-1", "ap-northeast-2", "ap-northeast-3",
  "ap-south-1", "ap-south-2", "ap-east-1", "me-south-1", "me-central-1", "il-central-1", "af-south-1",
]

const PROBLEM = /(failed|error|terminated|deleted|impaired|unhealthy|inactive)/i
const BUSY = /(pending|creating|updating|modifying|starting|stopping|provisioning|shutting|deleting)/i
const IDLE = /(stopped|disabled)/i

function rowColor(table: Table, row: Row): RGBA {
  const index = table.columns.findIndex((column) => ["STATE", "STATUS"].includes(column))
  const state = index >= 0 ? (row.cells[index] ?? "") : ""
  if (PROBLEM.test(state)) return PAL.orangeRed
  if (BUSY.test(state)) return PAL.darkOrange
  if (IDLE.test(state)) return PAL.slate
  return PAL.sky
}

const KEYS: PickerItem<string>[] = [
  { title: "Services", footer: "ctrl-a", value: "<ctrl-a>", category: "Go to" },
  { title: "Sign in (aws login)", footer: "shift-l", value: "<shift-l>", category: "Account" },
  { title: "Refresh", footer: "ctrl-r", value: "<ctrl-r>", category: "Account" },
  { title: "Default region", footer: "0", value: "<0>", category: "Region" },
  { title: "Favourite region", footer: "1…5", value: "<1>", category: "Region" },
  { title: "All regions…", footer: "6", value: "<6>", category: "Region" },
  { title: "Filter", footer: "/", value: "/", category: "List" },
  { title: "Copy name", footer: "c", value: "<c>", category: "List" },
  { title: "Sort by name", footer: "shift-n", value: "<shift-n>", category: "List" },
  { title: "Sort by state", footer: "shift-s", value: "<shift-s>", category: "List" },
  { title: "Import cluster into the kubeconfig (EKS, GKE, AKS)", footer: "i", value: "<i>", category: "List" },
  { title: "Back", footer: "q", value: "<q>", category: "Navigate" },
]

export function CloudHm(props: { onClose?: () => void; initial?: Provider }) {
  useTheme()
  const dialog = useDialog()
  // inside helmsman the screen is an overlay: leaving it goes back to the page underneath
  const close = () => (props.onClose ? props.onClose() : dialog.clear())
  const toast = useToast()
  const sdk = useSDK()
  const clipboard = useClipboard()
  const dimensions = useTerminalDimensions()
  const renderer = useRenderer()

  onMount(() => dialog.setSize("full"))

  const [provider, setProvider] = createSignal<Provider>(props.initial ?? "aws")
  const [region, setRegion] = createSignal("")
  const [info, setInfo] = createSignal<{ profile: string; account: string; identity: string; region: string }>()
  const [services, setServices] = createSignal<Service[]>([])
  // undefined means the count call failed (no credentials, no access): drawn grey like an empty service.
  const [counts, setCounts] = createSignal<Record<string, number | undefined>>({})
  const [table, setTable] = createSignal<Table>()
  const [loadError, setLoadError] = createSignal<string>()
  const [flash, setFlash] = createSignal<Flash | undefined>({ text: "Viewing aws services — :gcp and :azure switch the cloud" })
  const [prompt, setPrompt] = createSignal<{ kind: "/"; value: string }>()
  const [picker, setPicker] = createSignal<"commands" | "sort" | "themes" | "command" | "regions" | undefined>()
  const [selected, setSelected] = createSignal(0)
  const [top, setTop] = createSignal(0)
  const [store, setStore] = createStore<{ stack: View[] }>({ stack: [{ type: "services" }] })

  const view = createMemo(() => store.stack.at(-1)!)
  const W = () => dimensions().width
  const CW = () => W() - 2
  const inner = () => CW() - 2
  const regionName = () => region() || info()?.region || "default"

  let flashTimer: ReturnType<typeof setTimeout> | undefined
  const say = (message: string, error = false) => {
    if (flashTimer) clearTimeout(flashTimer)
    setFlash({ text: message, error })
    flashTimer = setTimeout(() => setFlash(undefined), error ? 6000 : 3000)
  }
  onCleanup(() => flashTimer && clearTimeout(flashTimer))

  const reset = () => {
    setSelected(0)
    setTop(0)
    setTable(undefined)
    setLoadError(undefined)
  }
  const push = (next: View) => {
    setStore("stack", (stack) => [...stack, next])
    reset()
  }
  const back = () => {
    if (store.stack.length <= 1) return close()
    setStore("stack", (stack) => stack.slice(0, -1))
    reset()
  }
  const patchView = (patch: Partial<Extract<View, { type: "table" }>>) => setStore("stack", store.stack.length - 1, patch)

  // ---------------------------------------------------------------- data

  const refreshInfo = () =>
    sdk.client.experimental.cloud.context({ provider: provider() }).then(
      (result) => result.data && setInfo(result.data),
      () => undefined,
    )

  // A provider switch starts the screen over: its own services, its own account
  createEffect(
    on(provider, () => {
      setInfo(undefined)
      setServices([])
      setCounts({})
      setRegion("")
      setStore("stack", [{ type: "services" }])
      reset()
      void refreshInfo()
      sdk.client.experimental.cloud.services({ provider: provider() }).then(
        (result) => result.data && setServices([...result.data]),
        () => undefined,
      )
    }),
  )

  const listing = (service: string) => sdk.client.experimental.cloud.resources({ provider: provider(), service, ...(region() ? { region: region() } : {}) })

  const loadKey = createMemo(() => {
    const v = view()
    return JSON.stringify([provider(), store.stack.length, v.type, region(), v.type === "table" ? v.service : "", services().length])
  })

  const load = async (key: string) => {
    const v = view()
    if (v.type === "services") {
      const entries = await Promise.all(services().map(async (service) => [service.key, await listing(service.key).then((r) => r.data?.rows.length, () => undefined)] as const))
      if (key === loadKey()) setCounts(Object.fromEntries(entries))
      return
    }
    const result = await listing(v.service).catch((error: unknown) => ({ data: undefined, error: { message: error instanceof Error ? error.message : String(error) } }))
    if (key !== loadKey()) return
    if (!result.data) {
      setLoadError(result.error && "message" in result.error ? String(result.error.message) : "aws CLI failed")
      return
    }
    setTable(toTable(result.data))
    setLoadError(undefined)
  }

  createEffect(on(loadKey, (key) => void load(key)))

  // AWS calls are slower and rate-limited, so tables refresh at a gentler beat than the cluster pages.
  const timer = setInterval(() => {
    if (view().type === "table") void load(loadKey())
  }, 10_000)
  onCleanup(() => clearInterval(timer))

  // ---------------------------------------------------------------- derived

  const sort = createMemo(() => {
    const t = table()
    const v = view()
    return t ? (v.type === "table" && v.sort ? v.sort : defaultSort(t.columns)) : undefined
  })

  const rows = createMemo<Row[]>(() => {
    const t = table()
    const v = view()
    if (!t || v.type !== "table") return []
    return filterRows(sortRows(t, sort()!), v.filter)
  })

  const serviceRows = createMemo<Row[]>(() => services().map((service) => ({ name: service.key, cells: [service.key, service.label, service.noun, String(counts()[service.key] ?? "-")] })))

  const signedOut = () => info() !== undefined && !info()!.account
  const hintLines = () => (signedOut() && view().type === "services" && provider() === "aws" ? 8 : 0)
  const bodyRows = () => Math.max(1, dimensions().height - 12)
  const listLength = () => (view().type === "services" ? serviceRows().length : rows().length)
  const currentRow = () => (view().type === "services" ? serviceRows()[selected()] : rows()[selected()])

  const clampSelection = (index: number) => {
    const next = Math.min(Math.max(0, listLength() - 1), Math.max(0, index))
    setSelected(next)
    if (next < top()) setTop(next)
    else if (next >= top() + bodyRows()) setTop(next - bodyRows() + 1)
    const current = currentRow()
    if (current && view().type === "table") patchView({ selKey: current.name })
  }

  // After a refresh the cursor stays on the same resource, not the same index.
  createEffect(
    on(rows, (list) => {
      const v = view()
      if (v.type !== "table" || !v.selKey) return
      const found = list.findIndex((row) => row.name === v.selKey)
      if (found >= 0 && found !== selected()) setSelected(found)
      else if (found < 0 && selected() >= list.length) setSelected(Math.max(0, list.length - 1))
    }),
  )

  // ---------------------------------------------------------------- actions

  const resolveService = (word: string) => {
    const lower = word.toLowerCase()
    return services().find((service) => service.key === lower || service.label.toLowerCase() === lower || service.noun.toLowerCase() === lower || `${service.noun.toLowerCase()}s` === lower)
  }

  const openService = (word: string) => {
    const service = resolveService(word)
    if (!service) return say(`Unknown AWS service "${word}" — try ${services().map((item) => item.key).join(", ")}.`, true)
    push({ type: "table", service: service.key, filter: "" })
    say(`Viewing ${provider()} ${service.key}${provider() === "aws" ? ` in ${regionName()}` : ""}`)
  }

  const useRegion = (name: string) => {
    setRegion(name === "default" ? "" : name)
    say(`Viewing region ${name}`)
  }

  const toggleSort = (column: string) => {
    const t = table()
    if (!t?.columns.includes(column)) return say(`No ${column} column here.`, true)
    patchView({ sort: { column, desc: sort()?.column === column ? !sort()!.desc : false } })
  }

  const copy = (value: string, label: string) => {
    if (!clipboard.write) return say("Clipboard not available.", true)
    void clipboard.write(value).then(
      () => say(`${label} copied to clipboard`),
      (error) => toast.error(error),
    )
  }

  // Sign-in hands the terminal to the aws CLI (browser login, SSO or access keys), then re-reads who we are.
  // Credentials stay in ~/.aws: nami stores nothing.
  const SIGN_IN: Record<string, { cli: string; args: string[]; label: string }> = {
    login: { cli: "aws", args: ["login"], label: "aws login (browser)" },
    sso: { cli: "aws", args: ["configure", "sso"], label: "aws configure sso" },
    configure: { cli: "aws", args: ["configure"], label: "aws configure (access keys)" },
    gcloud: { cli: "gcloud", args: ["auth", "login"], label: "gcloud auth login (browser)" },
    az: { cli: "az", args: ["login"], label: "az login (browser)" },
  }

  const signIn = async (kind: keyof typeof SIGN_IN) => {
    const pick = provider() === "gcp" ? "gcloud" : provider() === "azure" ? "az" : kind
    const { cli, args, label } = SIGN_IN[pick]!
    say(`Running ${label}…`)
    const code = await runInteractive({ renderer, command: cli, args }).catch((error: unknown) => {
      say(error instanceof Error && "code" in error && error.code === "ENOENT" ? `${cli} CLI is not installed` : String(error), true)
      return undefined
    })
    if (code === undefined) return
    await refreshInfo()
    reset()
    setCounts({})
    void load(loadKey())
    if (code !== 0) return say(`${label} exited with code ${code}`, true)
    say(info()?.account ? `Signed in: ${info()!.identity.split("/").at(-1) || info()!.account}` : "Not signed in yet — press L to try again", !info()?.account)
  }

  // `i` on a cluster row (EKS, GKE, AKS): add it to the kubeconfig, so helmsman and kubectl can open it
  const importRow = async () => {
    const v = view()
    const row = currentRow()
    if (v.type !== "table" || !row || !services().find((item) => item.key === v.service)?.clusters) return say("Select a cluster row (EKS, GKE or AKS) to import it.", true)
    try {
      const project = provider() === "gcp" ? (info()?.region ?? "") : ""
      const [cli, args] = importCommand(provider(), row, region() || (info()?.region ?? ""), project)
      say(`Importing ${row.name}…`)
      // recorded like every other change to what hm can reach; if the record cannot be kept, nothing is imported
      const policy = loadPolicy()
      try {
        audit(auditFile(policy), { context: info()?.account ?? provider(), action: "import", kind: provider(), name: row.name, detail: `${cli} ${args.join(" ")}`.slice(0, 300), outcome: "approved" })
      } catch {
        if (policy.auditRequired) return say(`The audit trail cannot be written (${auditFile(policy)}): nothing was imported.`, true)
      }
      await runImport(cli, args)
      say(`Imported ${row.name} into your kubeconfig: open it from :ctx`)
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true)
    }
  }

  const runCommand = (value: string) => {
    const [head, ...rest] = value.trim().split(/\s+/)
    if (!head) return
    const word = head.toLowerCase()
    if (["q", "quit", "q!", "exit"].includes(word)) return close()
    if (["help", "?"].includes(word)) return setPicker("commands")
    if (["theme", "themes"].includes(word)) {
      if (rest[0] && setTheme(rest[0])) return say(`Theme ${rest[0]}`)
      return setPicker("themes")
    }
    const asProvider = word === "cloud" ? providerOf(rest[0] ?? "") : providerOf(word)
    if (asProvider) {
      if (asProvider !== provider()) setProvider(asProvider)
      return say(`Viewing ${asProvider}`)
    }
    if (["alias", "aliases", "services", "svc", "a"].includes(word)) return push({ type: "services" })
    if (["login", "signin", "l"].includes(word)) return void signIn("login")
    if (word === "sso") return void signIn("sso")
    if (["configure", "keys"].includes(word)) return void signIn("configure")
    if (["region", "regions", "rg"].includes(word)) {
      if (provider() !== "aws") return say("Regions are an AWS notion: switch with :aws", true)
      return rest[0] ? useRegion(rest[0]) : setPicker("regions")
    }
    openService(word)
    if (rest[0]?.startsWith("/")) patchView({ filter: rest[0].slice(1) })
  }

  const move = (delta: number) => clampSelection(selected() + delta)
  const wheel = smoothCursor(move)

  const enter = () => {
    const row = currentRow()
    if (!row) return
    if (view().type === "services") return openService(row.name)
    say("Listing only — ask the agent to act on this resource.")
  }

  // ---------------------------------------------------------------- keys

  const onEscape = () => {
    if (picker()) return setPicker(undefined)
    if (prompt()) return setPrompt(undefined)
    const v = view()
    if (v.type === "table" && v.filter) return patchView({ filter: "" })
    back()
  }

  const handleKey = (evt: { name?: string; sequence?: string; ctrl?: boolean; shift?: boolean; meta?: boolean; preventDefault(): void; stopPropagation(): void }) => {
    if (picker()) return
    evt.preventDefault()
    evt.stopPropagation()
    if (evt.name === "escape") return onEscape()
    const p = prompt()
    if (p) {
      if (evt.name === "return") return setPrompt(undefined)
      if (evt.name === "backspace") {
        const value = p.value.slice(0, -1)
        setPrompt({ kind: "/", value })
        if (view().type === "table") patchView({ filter: value })
        return
      }
      if (evt.ctrl && evt.name === "u") {
        setPrompt({ kind: "/", value: "" })
        if (view().type === "table") patchView({ filter: "" })
        return
      }
      const seq = evt.sequence
      if (evt.ctrl || evt.meta || !seq || seq.length !== 1 || seq < " ") return
      const value = p.value + seq
      setPrompt({ kind: "/", value })
      if (view().type === "table") {
        patchView({ filter: value })
        setSelected(0)
        setTop(0)
      }
      return
    }

    const v = view()
    const row = currentRow()
    const seq = evt.sequence
    const name = evt.name

    if (evt.ctrl && name === "c") return close()
    if (evt.ctrl && name === "t") return say(`Theme ${nextTheme()}`)
    if (seq === ":") return setPicker("command")
    if (seq === "/" && v.type === "table") return setPrompt({ kind: "/", value: v.filter })
    if (seq === "L") return void signIn("login")
    if (seq === "?") return setPicker("commands")
    if (evt.ctrl && name === "a") return push({ type: "services" })
    if (evt.ctrl && name === "r") return void load(loadKey())
    if (name === "q" && !evt.ctrl) return back()

    // Region keys: 0 = the CLI's default, 1, 2, 4, 5, 6 = favourites, 7 = the list of every region, 3 = Sort (every page).
    if (seq === SORT_KEY && view().type === "table") return setPicker("sort")
    if (seq === SORT_KEY) return say("Nothing to sort on this page.", true)
    if (provider() === "aws" && seq === "7") return setPicker("regions")
    if (provider() === "aws" && seq && /^[0-9]$/.test(seq)) {
      const favourite = favouriteOf(Number(seq))
      const chosen = favourite === undefined ? undefined : REGIONS[favourite]
      if (chosen) useRegion(chosen)
      return
    }

    if (name === "up" || seq === "k") return move(-1)
    if (name === "down" || seq === "j") return move(1)
    if (name === "pageup" || (evt.ctrl && name === "b")) return move(-bodyRows())
    if (name === "pagedown" || (evt.ctrl && name === "f")) return move(bodyRows())
    if (name === "home" || seq === "g") return clampSelection(0)
    if (name === "end" || seq === "G") return clampSelection(listLength() - 1)
    if (name === "return") return enter()

    if (v.type === "table") {
      if (seq === "i") return void importRow()
      if (seq === "N") return toggleSort(table()?.columns[0] ?? "NAME")
      if (seq === "S") return toggleSort(table()?.columns.find((column) => ["STATE", "STATUS"].includes(column)) ?? "STATE")
      if (seq === "c" && row) return copy(row.name, "Name")
    }
  }
  useKeyboard(handleKey)

  // A picker item is a key label like "<ctrl-r>": turn it into the key event it stands for, so the pop-up runs the
  // same code as the key itself.
  const keyEvent = (label: string) => {
    const noop = { preventDefault() {}, stopPropagation() {} }
    if (label === "/") return { sequence: "/", name: "/", ...noop }
    const inner = label.replace(/^<|>$/g, "")
    const ctrl = /^ctrl-/.test(inner)
    const shift = /^shift-/.test(inner)
    const key = inner.replace(/^(ctrl|shift)-/, "")
    return { name: key, sequence: shift ? key.toUpperCase() : key, ctrl, shift, ...noop }
  }

  // ---------------------------------------------------------------- pop-ups

  const commandsPicker = (): JSX.Element => (
    <Picker
      title="Commands"
      placeholder="Search a command or a key"
      items={KEYS}
      onClose={() => setPicker(undefined)}
      onSelect={(item) => {
        setPicker(undefined)
        const evt = keyEvent(item.value)
        queueMicrotask(() => handleKey(evt))
      }}
    />
  )

  const commandPalette = (): JSX.Element => (
    <Picker
      title="Go to"
      placeholder="Type a service or a command"
      items={[
        ...services().map((service) => ({ title: service.label, footer: ":" + service.key, value: service.key, category: "Services" })),
        { title: "Services", footer: ":svc", value: "svc", category: "App" },
        { title: "Sign in (aws login)", footer: ":login", value: "login", category: "App" },
        { title: "Sign in with SSO", footer: ":sso", value: "sso", category: "App" },
        { title: "Sign in with access keys", footer: ":keys", value: "keys", category: "App" },
        { title: "Amazon Web Services", footer: ":aws", value: "aws", category: "Cloud" },
        { title: "Google Cloud", footer: ":gcp", value: "gcp", category: "Cloud" },
        { title: "Azure", footer: ":azure", value: "azure", category: "Cloud" },
        { title: "All regions…", footer: ":region", value: "region", category: "App" },
        { title: "Themes", footer: ":theme", value: "theme", category: "App" },
        { title: "Quit", footer: ":q", value: "q", category: "App" },
      ]}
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

  const regionsPicker = (): JSX.Element => {
    const now = regionName()
    return (
      <Picker
        title="Region"
        placeholder="Search a region, or type one (eu-west-4)"
        items={[
          { title: "default", footer: "the aws CLI's own", value: "default", current: now === "default" },
          ...ALL_REGIONS.map((name) => ({ title: name, value: name, current: name === now })),
        ]}
        onClose={() => setPicker(undefined)}
        onRaw={(query) => {
          setPicker(undefined)
          if (/^[a-z]{2}(-[a-z]+)+-\d$/.test(query.trim())) useRegion(query.trim())
          else say(`"${query}" is not a region name (like eu-west-4)`, true)
        }}
        onSelect={(item) => {
          setPicker(undefined)
          useRegion(item.value)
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

  // ---------------------------------------------------------------- render

  const filterShown = (kept: string) => (prompt() ? prompt()!.value + "▏" : kept)
  const sideLine = (children: JSX.Element, background?: string) => chromeSideLine({ color: PAL.sky, children, background })
  const emptyLine = () => sideLine(<span>{" ".repeat(inner())}</span>)
  const padLines = (count: number) => Array.from({ length: Math.max(0, count) }, () => emptyLine())

  const headerLine = (index: number) => {
    const i = info()
    return chromeHeaderLine({
      index,
      width: W(),
      name: provider() === "aws" ? "aws" : provider() === "gcp" ? "gcp" : "azure",
      context: i?.account || "not signed in",
      readOnly: true,
      version: "",
      detail: `${i?.profile ?? "…"}  ${regionName()}`,
      subline: ((i?.identity ?? "").split(":").at(-1) ?? "") || "",
      numbers: provider() === "aws" ? [...REGIONS, "more…"] : [],
      sort: view().type === "table",
      app: VERSION,
      canGoBack: store.stack.length > 1,
      onBack: () => back(),
      onExit: () => dialog.clear(),
      onTheme: () => setPicker("themes"),
    })
  }

  const titleParts = () => {
    const v = view()
    if (v.type === "services") return { name: "services", scope: regionName(), count: serviceRows().length }
    return { name: v.service, scope: regionName(), count: rows().length, filter: filterShown(v.filter) }
  }

  const layout = createMemo(() => {
    const t = table()
    if (!t || view().type !== "table") return undefined
    const marker = sort()?.column
    const widths = t.columns.map((column, index) => Math.max(column.length + (column === marker ? 1 : 0), ...rows().map((row) => (row.cells[index] ?? "").length)) + 2)
    const budget = inner() - 1
    let total = widths.reduce((a, b) => a + b, 0)
    while (total > budget) {
      const widest = widths.indexOf(Math.max(...widths))
      if (widths[widest]! <= 10) break
      widths[widest]!--
      total--
    }
    // Spare room is shared out so the table fills the screen instead of hugging the left edge.
    if (total < budget && widths.length) {
      const each = Math.floor((budget - total) / widths.length)
      let rest = budget - total - each * widths.length
      widths.forEach((w, i) => (widths[i] = w + each + (rest-- > 0 ? 1 : 0)))
    }
    return widths
  })

  const columnHeader = (): JSX.Element => {
    const t = table()
    const widths = layout()
    const s = sort()
    if (!t || !widths) return <text> </text>
    const used = widths.reduce((a, b) => a + b, 0)
    return (
      <box flexDirection="row" backgroundColor={PAL.panel} height={1} flexShrink={0}>
        <text wrapMode="none" flexShrink={0}>{"  "}</text>
        {t.columns.map((column, index) => {
          const active = column === s?.column
          const arrow = active ? (s!.desc ? "↓" : "↑") : ""
          const label = column + arrow
          const right = isRightAligned(column)
          return (
            <text wrapMode="none" flexShrink={0} width={widths[index]} onMouseUp={click(() => !picker() && toggleSort(column))}>
              <span>{right ? " ".repeat(Math.max(0, widths[index]! - label.length - 1)) : ""}</span>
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

  // One row: a filled band for the cursor, hover moves it, a click opens.
  const band = (index: number, color: RGBA, text: string): JSX.Element => {
    const active = index === selected()
    return (
      <text
        wrapMode="none"
        bg={PAL.panel}
        onMouseMove={() => !picker() && selected() !== index && setSelected(index)}
        onMouseUp={click(() => {
          if (picker()) return
          setSelected(index)
          enter()
        })}
      >
        <span> </span>
        <span style={{ fg: active ? PAL.black : color, bg: active ? PAL.sky : PAL.panel, bold: active }}>{pad(text, inner())}</span>
        <span style={{ bg: PAL.panel }}> </span>
      </text>
    )
  }

  const rowLine = (row: Row, index: number): JSX.Element => {
    const t = table()!
    const widths = layout()!
    const text = " " + t.columns.map((column, c) => (isRightAligned(column) ? pad(row.cells[c] ?? "", widths[c]! - 1, true) + " " : pad(row.cells[c] ?? "", widths[c]!))).join("")
    return band(index, rowColor(t, row), text)
  }

  // The service list is where "available vs. not" shows: a service with resources is blue, an empty or unreachable one grey.
  const serviceHeader = () => (
    <text wrapMode="none" bg={PAL.panel}>
      <span> </span>
      <span style={{ fg: PAL.slate, bold: true, bg: PAL.panel }}>{pad("  " + pad("NAME", 12) + pad("SERVICE", 24) + pad("LISTS", 26) + pad("COUNT", 8, true), inner())}</span>
      <span> </span>
    </text>
  )
  const serviceLine = (row: Row, index: number): JSX.Element => {
    const count = Number(row.cells[3])
    return band(index, count > 0 ? PAL.sky : PAL.slate, " " + pad(row.cells[0]!, 12) + pad(row.cells[1]!, 24) + pad(row.cells[2]!, 26) + pad(row.cells[3]!, 8, true))
  }

  const errorPanel = (): JSX.Element[] => {
    const raw = loadError() ?? ""
    const hint = /expired|credentials|login|not authorized|Unable to locate/i.test(raw) ? "Press L to sign in again, then ctrl-r to retry." : "Press ctrl-r to retry, or go back."
    const middle = (text: string, style: { fg: any; bold?: boolean }) => {
      const left = Math.max(0, Math.floor((inner() - text.length) / 2))
      return sideLine(
        <>
          <span>{" ".repeat(left)}</span>
          <span style={style}>{pad(text, inner() - left)}</span>
        </>,
      )
    }
    const gone = absent(raw)
    const block = [middle(gone ? "·  not in this account right now" : "✖  " + raw.split("\n")[0], { fg: gone ? PAL.slate : PAL.orangeRed, bold: !gone }), middle("", { fg: PAL.white }), middle(hint, { fg: PAL.slate })]
    const above = Math.max(0, Math.floor((bodyRows() + 1 - block.length) / 3))
    return [...padLines(above), ...block, ...padLines(Math.max(0, bodyRows() + 1 - block.length - above))]
  }

  const signInHint = (): JSX.Element[] =>
    hintLines()
      ? [
          emptyLine(),
          sideLine(<span style={{ fg: PAL.orangeRed, bold: true }}>{pad("  Not signed in to AWS — every service shows 0.", inner())}</span>),
          emptyLine(),
          sideLine(<span style={{ fg: PAL.white }}>{pad("  L  or  :login   sign in with your AWS console account (opens the browser)", inner())}</span>),
          sideLine(<span style={{ fg: PAL.white }}>{pad("  :sso            sign in through IAM Identity Center (aws configure sso)", inner())}</span>),
          sideLine(<span style={{ fg: PAL.white }}>{pad("  :keys           paste an access key + secret (aws configure)", inner())}</span>),
          emptyLine(),
          sideLine(<span style={{ fg: PAL.slate }}>{pad("  No AWS account yet? Create one at https://portal.aws.amazon.com/billing/signup, then press L.", inner())}</span>),
        ]
      : []

  const visible = createMemo(() => (view().type === "services" ? serviceRows() : rows()).slice(top(), top() + bodyRows()))
  const parts = () => titleParts()

  return (
    <box flexDirection="column" width={W()} height={dimensions().height} backgroundColor={PAL.bg} onMouseScroll={wheel}>
      {Array.from({ length: HEADER_ROWS }, (_, index) => headerLine(index))}
      <box flexDirection="column" paddingLeft={1} paddingRight={1}>
        {chromeTopBorder({ width: CW(), color: PAL.sky, title: chromeFrameTitle(parts()), titleLength: frameTitleLength(parts()) })}
        <Switch>
          <Match when={view().type === "services"}>
            {serviceHeader()}
            {visible().map((row, index) => serviceLine(row, index + top()))}
            {padLines(bodyRows() - visible().length - hintLines())}
            {signInHint()}
          </Match>
          <Match when={loadError() && !table()}>{errorPanel()}</Match>
          <Match when={true}>
            {columnHeader()}
            {visible().map((row, index) => rowLine(row, index + top()))}
            {padLines(bodyRows() - visible().length)}
          </Match>
        </Switch>
        {chromeBottomBorder({ width: CW(), color: PAL.sky })}
      </box>
      {crumbsLine(store.stack.map((item) => (item.type === "table" ? item.service : item.type)), (level) => { if (!picker()) while (store.stack.length > level + 1 && store.stack.length > 1) back() })}
      {chromeFlashLine({ width: W(), flash: flash() })}
      <Show when={picker() === "commands"}>{untrack(commandsPicker)}</Show>
      <Show when={picker() === "themes"}>{untrack(themesPicker)}</Show>
      <Show when={picker() === "sort"}>{untrack(sortPicker)}</Show>
      <Show when={picker() === "regions"}>{untrack(regionsPicker)}</Show>
      <Show when={picker() === "command"}>{untrack(commandPalette)}</Show>
    </box>
  )
}
