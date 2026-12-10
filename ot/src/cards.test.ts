import { expect, test } from "bun:test"
import { cardLines, cardsOf, cardWidth } from "./cards"

const stats = { nodes: { ready: 4, total: 4 }, pods: { ready: 30, total: 31 }, deployments: { ready: 4, total: 4 }, namespaces: 6, warnings: 0 }

test("six cards say what is well: health, nodes, pods, deployments, releases, events, each toned by how well", () => {
  const c = cardsOf(stats, { level: "healthy", users: 0, degraded: 0 }, 0)
  expect(c.map((x) => x.caption)).toEqual(["HEALTH", "NODES", "PODS", "DEPLOYMENTS", "RELEASES", "EVENTS"])
  expect(c.map((x) => x.tone)).toEqual(["ok", "ok", "warn", "ok", "ok", "ok"])
  expect(c[2]!.value).toBe("30/31")
})

test("a broken cluster, drift and warnings change their cards, and an unread cluster says so instead of claiming health", () => {
  const c = cardsOf({ ...stats, nodes: { ready: 0, total: 2 }, warnings: 3 }, { level: "broken", users: 2, degraded: 1 }, 2)
  expect(c[0]).toMatchObject({ tone: "error", value: "✖ 2 broken" })
  expect(c[1]!.tone).toBe("error")
  expect(c[4]).toMatchObject({ tone: "drift", value: "✎ 2 drifted" })
  expect(c[5]).toMatchObject({ tone: "warn", value: "▲ 3 warnings" })
  expect(cardsOf(undefined, undefined, 0)).toHaveLength(1)
  expect(cardsOf(undefined, undefined, 0)[0]).toMatchObject({ tone: "muted" })
})

test("the cards fit a page or are not drawn: a narrow or a short terminal gets none", () => {
  expect(cardWidth(150, 6, 40)).toBeGreaterThanOrEqual(19)
  expect(cardWidth(80, 6, 40)).toBe(0)
  expect(cardWidth(150, 6, 24)).toBe(0)
  const lines = cardLines(cardsOf(stats, { level: "healthy", users: 0, degraded: 0 }, 0)[1]!, 24)
  expect(lines.every((l) => l.length === 22)).toBe(true)
})

test("the clusters page counts where clusters run and names the one in use", async () => {
  const { contextCards } = await import("./cards")
  const { clusterPlace } = await import("./icons")
  const list = [
    { name: "kind-a", cluster: "kind-a", user: "kind-a", namespace: "", current: false },
    { name: "stage", cluster: "arn:aws:eks:eu-north-1:1:cluster/stage", user: "x", namespace: "", current: true },
  ]
  const c = contextCards(list, (x) => clusterPlace(x.cluster))
  expect(c.map((x) => x.value)).toEqual(["2", "1", "1", "stage"])
  expect(c[3]!.sub).toBe("AWS EKS")
  expect(contextCards([], () => ({ label: "", cloud: false }))[3]).toMatchObject({ value: "none", tone: "warn" })
})

test("a list's cards count the rows that are well and the ones that need a look, and add restarts or namespaces when the list has them", async () => {
  const { listCards } = await import("./cards")
  const ok = listCards("Pods", ["ok", "ok", "muted"], 0)
  expect(ok.map((c) => c.value)).toEqual(["3", "3/3", "● none", "0"])
  expect(ok[1]!.tone).toBe("ok")
  const bad = listCards("Pods", ["ok", "error", "warn"], 7, 3)
  expect(bad[1]).toMatchObject({ value: "1/3", tone: "warn" })
  expect(bad[2]).toMatchObject({ value: "✖ 2", tone: "error", sub: "1 failing, 1 not ready" })
  expect(bad[3]).toMatchObject({ caption: "RESTARTS", value: "7", tone: "warn" })
  expect(listCards("Nodes", ["ok"], undefined, 3)[3]!.caption).toBe("NAMESPACES")
  expect(listCards("Nodes", ["ok"], undefined, 1)).toHaveLength(3)
  expect(listCards("Pods", [])[1]!.tone).toBe("muted")
})

test("a namespace page has its own cards: the name, its pods, its deployments and its warnings", async () => {
  const { namespaceCards } = await import("./cards")
  const c = namespaceCards("ticketrush", { nodes: { ready: 0, total: 0 }, pods: { ready: 8, total: 9 }, deployments: { ready: 4, total: 4 }, namespaces: 1, warnings: 2 })
  expect(c.map((x) => x.value)).toEqual(["ticketrush", "8/9", "4/4", "\u25b2 2 warnings"])
  expect(c[1]!.tone).toBe("warn")
  expect(namespaceCards("x", undefined)).toHaveLength(1)
})
