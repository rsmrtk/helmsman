import { expect, test } from "bun:test"
import { buildLogin, pluginOf } from "./login"

const view = (exec: object | undefined) => JSON.stringify({ clusters: [{ name: "c", cluster: { server: "https://x", "certificate-authority-data": "QQ==" } }], contexts: [{ name: "ctx", context: { cluster: "c", user: "u" } }], "current-context": "ctx", users: [{ name: "u", user: exec ? { exec } : { "client-certificate-data": "QQ==" } }] })
const exec = { command: "aws", args: ["eks", "get-token", "--cluster-name", "x"], env: [{ name: "AWS_PROFILE", value: "p" }], apiVersion: "client.authentication.k8s.io/v1beta1" }
const NOW = Date.parse("2026-12-10T09:00:00Z")
const cred = (token: string, expires?: string) => JSON.stringify({ status: { token, ...(expires ? { expirationTimestamp: expires } : {}) } })

test("the token replaces the plugin in the kubeconfig, and the cluster, its certificate and the context stay", () => {
  const login = buildLogin(view(exec), cred("TOK", "2026-12-10T09:15:00Z"), NOW)!
  const cfg = JSON.parse(login.config)
  expect(cfg.users[0].user).toEqual({ token: "TOK" })
  expect(cfg.clusters[0].cluster["certificate-authority-data"]).toBe("QQ==")
  expect(cfg["current-context"]).toBe("ctx")
  expect(login.until).toBe(Date.parse("2026-12-10T09:14:00Z")) // a minute before it expires
})

test("no cache when there is nothing to cache: no plugin, no token, a token that is about to expire, or an answer that is not JSON", () => {
  expect(buildLogin(view(undefined), cred("TOK"), NOW)).toBeNull()
  expect(buildLogin(view(exec), JSON.stringify({ status: {} }), NOW)).toBeNull()
  expect(buildLogin(view(exec), cred("TOK", "2026-12-10T09:00:30Z"), NOW)).toBeNull()
  expect(buildLogin(view(exec), "not json", NOW)).toBeNull()
  expect(buildLogin("not json", cred("TOK"), NOW)).toBeNull()
})

test("the plugin comes with its arguments and environment, and one that needs cluster info or a person is left alone", () => {
  expect(pluginOf(view(exec))).toEqual({ command: "aws", args: ["eks", "get-token", "--cluster-name", "x"], env: { AWS_PROFILE: "p" } })
  expect(pluginOf(view({ ...exec, provideClusterInfo: true }))).toBeNull()
  expect(pluginOf(view({ ...exec, interactiveMode: "Always" }))).toBeNull()
  expect(pluginOf(view(undefined))).toBeNull()
})
