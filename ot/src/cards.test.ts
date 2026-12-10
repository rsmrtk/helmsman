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
