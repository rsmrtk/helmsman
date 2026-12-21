import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { trackingApp, valueFiles } from "./argosrc"

test("the application of an object is the first part of its tracking id", () => {
  expect(trackingApp({ metadata: { annotations: { "argocd.argoproj.io/tracking-id": "istio-ingress:/Service:istio-ingress/istio-ingress" } } })).toBe("istio-ingress")
  expect(trackingApp({ metadata: { annotations: {} } })).toBeUndefined()
})

test("the values an application names become files and --set arguments, in that order of strength", () => {
  const dir = mkdtempSync(join(tmpdir(), "hm-argo-t-"))
  const args = valueFiles({ values: "a: 1\n", valuesObject: { b: 2 }, parameters: [{ name: "c", value: "3" }] }, dir)
  expect(args).toEqual(["-f", join(dir, "values.yaml"), "-f", join(dir, "values-object.json"), "--set", "c=3"])
  expect(readFileSync(join(dir, "values-object.json"), "utf8")).toBe('{"b":2}')
  expect(existsSync(join(dir, "values.yaml"))).toBe(true)
  expect(valueFiles(undefined, dir)).toEqual([])
})
