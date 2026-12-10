import { expect, test } from "bun:test"
import { clusterIcon, ICON, withIcon } from "./icons"

test("a thing gets its glyph and a space, and an unknown thing keeps its text", () => {
  expect(withIcon("nodes", "Nodes")).toBe(`${ICON.nodes} Nodes`)
  expect(withIcon("nothing-like-this", "Plain")).toBe("Plain")
})

test("every glyph is one character a Nerd Font has, and the cluster glyph follows where it runs", () => {
  for (const [, g] of Object.entries(ICON)) expect([...g]).toHaveLength(1)
  const aws = clusterIcon("arn:aws:eks:eu-north-1:1:cluster/x")
  expect(aws).toBe(String.fromCodePoint(0xf270))
  expect(clusterIcon("gke_proj_zone_x")).toBe(String.fromCodePoint(0xf1a0))
  expect(clusterIcon("kind-lab")).toBe(String.fromCodePoint(0xf108))
  expect(clusterIcon("something", "https://10.0.0.1")).toBe(String.fromCodePoint(0xf10fe))
})
