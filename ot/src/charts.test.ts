import { expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chartFingerprint, loadChartConfig, manifestObjects, pendingBetween } from "./charts"

const manifest = (replicas: number, extra = "") => `---\napiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: psp\n  namespace: t\nspec:\n  replicas: ${replicas}\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: psp\nspec:\n  type: ClusterIP\n${extra}`

test("a chart that renders differently from what is deployed is pending: what changed, what is new and what would go", () => {
  const deployed = manifestObjects(manifest(1) + "---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: old\n")
  const rendered = manifestObjects(manifest(2) + "---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: fresh\n")
  const p = pendingBetween(deployed, rendered, "t")
  expect(p.map((x) => `${x.state}:${x.kind}/${x.name}`)).toEqual(["new:ConfigMap/fresh", "removed:ConfigMap/old", "changed:Deployment/psp"])
  const changed = p.find((x) => x.state === "changed")!
  expect(changed.fields).toBe(1)
  expect(changed.deployed.spec.replicas).toBe(1)
  expect(changed.rendered.spec.replicas).toBe(2)
})

test("a chart that renders the same as what is deployed has nothing pending, whichever namespace the manifest leaves out", () => {
  expect(pendingBetween(manifestObjects(manifest(1)), manifestObjects(manifest(1)), "t")).toEqual([])
})

test("the charts of the releases come from the config file, ~ is the home, a broken file is no charts", () => {
  const home = mkdtempSync(join(tmpdir(), "hm-charts-"))
  const saved = process.env.XDG_CONFIG_HOME
  delete process.env.XDG_CONFIG_HOME
  try {
    expect(loadChartConfig(home)).toEqual([])
    mkdirSync(join(home, ".config", "hm"), { recursive: true })
    writeFileSync(join(home, ".config", "hm", "charts.yaml"), "- release: ticketrush\n  namespace: ticketrush\n  path: ~/charts/ticketrush\n- nonsense: true\n")
    expect(loadChartConfig(home)).toEqual([{ release: "ticketrush", namespace: "ticketrush", path: `${home}/charts/ticketrush` }])
    writeFileSync(join(home, ".config", "hm", "charts.yaml"), ": : not yaml [")
    expect(loadChartConfig(home)).toEqual([])
  } finally {
    if (saved !== undefined) process.env.XDG_CONFIG_HOME = saved
  }
})

test("the fingerprint of a chart moves when a file of it does", () => {
  const dir = mkdtempSync(join(tmpdir(), "hm-chart-"))
  mkdirSync(join(dir, "templates"))
  writeFileSync(join(dir, "Chart.yaml"), "name: x\n")
  writeFileSync(join(dir, "templates", "a.yaml"), "a: 1\n")
  const first = chartFingerprint(dir)
  expect(chartFingerprint(dir)).toBe(first)
  utimesSync(join(dir, "templates", "a.yaml"), new Date(), new Date(Date.now() + 5000))
  expect(chartFingerprint(dir)).not.toBe(first)
  expect(chartFingerprint(join(dir, "nowhere"))).toBe("missing")
})

test("a hook job that only the render has is not pending", () => {
  const hook = "---\napiVersion: batch/v1\nkind: Job\nmetadata:\n  name: migrate\n  annotations:\n    helm.sh/hook: pre-upgrade\n"
  expect(pendingBetween(manifestObjects(manifest(1)), manifestObjects(manifest(1) + hook), "t")).toEqual([])
})
