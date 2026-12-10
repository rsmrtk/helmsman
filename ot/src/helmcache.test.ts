import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cachedManifest, parseReleaseRows, parseReleaseTable, parseSecretNames, revisionsOf } from "./helmcache"

test("a manifest is asked of helm once per revision and read from disk after that; an empty answer is not remembered", async () => {
  const home = mkdtempSync(join(tmpdir(), "hm-hc-"))
  let calls = 0
  const ask = async () => (++calls, "kind: Deployment")
  expect(await cachedManifest("c", "ns", "rel", "6", ask, home)).toBe("kind: Deployment")
  expect(await cachedManifest("c", "ns", "rel", "6", ask, home)).toBe("kind: Deployment")
  expect(calls).toBe(1)
  expect(await cachedManifest("c", "ns", "rel", "7", ask, home)).toBe("kind: Deployment")
  expect(calls).toBe(2) // another revision is another file
  let failing = 0
  expect(await cachedManifest("c", "ns", "bad", "1", async () => (++failing, ""), home)).toBe("")
  await cachedManifest("c", "ns", "bad", "1", async () => (++failing, ""), home)
  expect(failing).toBe(2)
  expect(await cachedManifest("c", "ns", "rel", undefined, ask, home)).toBe("kind: Deployment") // no revision: not cached
  expect(calls).toBe(3)
})

test("the release secrets say the revision in force and the one before it", () => {
  const rows = parseReleaseRows("ticketrush ticketrush 6 deployed 2026-12-10T05:32:50Z\nticketrush ticketrush 5 failed 2026-12-10T05:32:40Z\nticketrush ticketrush 2 superseded 2026-12-09T15:11:37Z\nticketrush ticketrush 4 superseded 2026-12-10T05:32:24Z\nkube-system aws-load-balancer-controller 1 deployed 2026-12-09T13:44:00Z\nweird line")
  expect(rows).toHaveLength(5)
  expect(revisionsOf(rows, "ticketrush", "ticketrush")).toEqual({ current: "6", previous: "4" }) // a failed attempt is not "the previous revision"
  expect(revisionsOf(rows, "kube-system", "aws-load-balancer-controller")).toEqual({ current: "1" })
  expect(revisionsOf(rows, "x", "y")).toEqual({})
})

test("the release secrets from the server-side table carry the labels at the end and no contents", () => {
  const rows = parseReleaseTable("ticketrush   sh.helm.release.v1.ticketrush.v6   helm.sh/release.v1   1   9h   ticketrush   6   deployed\nkube-system   sh.helm.release.v1.lbc.v1   helm.sh/release.v1   1   15h   lbc   1   deployed\nstray line")
  expect(rows).toEqual([
    { ns: "ticketrush", name: "ticketrush", revision: 6, status: "deployed", at: "" },
    { ns: "kube-system", name: "lbc", revision: 1, status: "deployed", at: "" },
  ])
})

test("secrets are known by their names alone", () => {
  expect(parseSecretNames("ticketrush   mysql-admin   Opaque   2   9h\nkube-system   x   kubernetes.io/service-account-token   3   1d")).toEqual([
    { kind: "Secret", metadata: { name: "mysql-admin", namespace: "ticketrush" }, type: "Opaque" },
    { kind: "Secret", metadata: { name: "x", namespace: "kube-system" }, type: "kubernetes.io/service-account-token" },
  ])
})
