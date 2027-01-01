import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { isKubeconfigName, mergeK3d, mergeKubeconfig, parseInitArgs, parseInitTargets } from "./init"
import { explain, identityOf } from "./util"

const config = (name: string, server: string, extra = "") => `apiVersion: v1
kind: Config
current-context: ${name}
clusters:
- name: ${name}
  cluster:
    server: ${server}
${extra}users:
- name: u-${name}
  user: {token: t}
contexts:
- name: ${name}
  context: {cluster: ${name}, user: u-${name}}
`

describe("init targets", () => {
  test("no arguments and all mean every target, in a fixed order", () => {
    expect(parseInitTargets([])).toEqual(["local", "aws", "gcp", "azure"])
    expect(parseInitTargets(["azure", "all"])).toEqual(["local", "aws", "gcp", "azure"])
    expect(parseInitTargets(["gcp", "local", "gcp"])).toEqual(["local", "gcp"])
  })
  test("an unknown target is an error that lists the choices", () => {
    expect(() => parseInitTargets(["foo"])).toThrow(/unknown target "foo": use all, local, aws, gcp, azure/)
  })
  test("flags", () => {
    expect(parseInitArgs(["aws", "--region", "eu-north-1,us-east-1", "--dry-run"])).toEqual({ targets: ["aws"], regions: ["eu-north-1", "us-east-1"], dryRun: true, noAnim: false })
    expect(() => parseInitArgs(["--nope"])).toThrow()
  })
})

describe("kubeconfig files", () => {
  test("which file names count", () => {
    for (const n of ["kubeconfig", "kubeconfig-eks", "kubeconfig.yaml", "lab.kubeconfig", "lab-kubeconfig"]) expect(isKubeconfigName(n, "build")).toBe(true)
    expect(isKubeconfigName("config", ".kube")).toBe(true)
    expect(isKubeconfigName("config", "src")).toBe(false)
    expect(isKubeconfigName("values.yaml", ".kube")).toBe(false)
  })

  test("merge adds a context, keeps the rest, and is idempotent", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hm-merge-"))
    const dst = path.join(dir, "config")
    const src = path.join(dir, "kubeconfig-lab")
    writeFileSync(dst, config("mine", "https://mine"))
    writeFileSync(src, config("lab", "https://lab", "    certificate-authority: ca.pem\n"))
    const dry = mergeKubeconfig(src, dst, "proj", true)
    expect(dry.added).toEqual(["lab"])
    expect(readFileSync(dst, "utf8")).not.toContain("lab")
    expect(mergeKubeconfig(src, dst, "proj", false).added).toEqual(["lab"])
    const text = readFileSync(dst, "utf8")
    expect(text).toContain("mine")
    expect(text).toContain(path.join(dir, "ca.pem")) // a relative path became absolute
    expect(mergeKubeconfig(src, dst, "proj", false)).toEqual({ added: [], present: ["lab"] })
  })

  test("a context name taken by another cluster is added under <label>-<name>", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hm-merge-"))
    const dst = path.join(dir, "config")
    const src = path.join(dir, "kubeconfig")
    writeFileSync(dst, config("lab", "https://old"))
    writeFileSync(src, config("lab", "https://new"))
    expect(mergeKubeconfig(src, dst, "proj", false).added).toEqual(["proj-lab"])
    expect(mergeKubeconfig(src, dst, "proj", false).added).toEqual([])
  })

  test("a k3d cluster is added under its own name, and never over another cluster", () => {
    const dst = path.join(mkdtempSync(path.join(tmpdir(), "hm-merge-")), "config")
    writeFileSync(dst, config("mine", "https://mine"))
    const k3d = config("k3d-lab", "https://127.0.0.1:6550")
    expect(mergeK3d(k3d, "lab", dst, false).added).toEqual(["lab"])
    const doc = Bun.YAML.parse(readFileSync(dst, "utf8")) as any
    expect(doc.contexts[1]).toEqual({ name: "lab", context: { cluster: "lab", user: "lab" } })
    expect(doc["current-context"]).toBe("mine")
    expect(readFileSync(dst, "utf8")).not.toContain("k3d-")
    expect(mergeK3d(k3d, "lab", dst, false)).toEqual({ added: [], present: ["lab"] })
    expect(mergeK3d(config("k3d-mine", "https://127.0.0.1:6551"), "mine", dst, false).added).toEqual(["k3d-mine"])
    expect(() => mergeK3d("", "lab", dst, false)).toThrow("no kubeconfig")
  })

  test("a file with no contexts is refused", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hm-merge-"))
    const src = path.join(dir, "kubeconfig")
    writeFileSync(src, "apiVersion: v1\nkind: Config\n")
    expect(() => mergeKubeconfig(src, path.join(dir, "config"), "p", false)).toThrow("no contexts")
  })
})

describe("cloud identity and errors", () => {
  test("an AWS role ARN reads as role @ account", () => {
    expect(identityOf("aws", "arn:aws:sts::123456789012:assumed-role/Admin/me  region eu-north-1")).toEqual({ identity: "Admin @ 123456789012", scope: "region eu-north-1" })
    expect(identityOf("gcp", "me@x.io  project p1")).toEqual({ identity: "me@x.io", scope: "project p1" })
  })
  test("explain names the problem and the fixing command", () => {
    expect(explain("aws", "Your session has expired. aws login").hint).toContain("run: aws login")
    expect(explain("gcp", "SERVICE_DISABLED", "p1").hint).toContain("--project p1")
    expect(explain("azure", "Please run 'az login'").reason).toBe("not signed in to Azure")
    expect(explain("aws", "aws is not installed").hint).toContain("brew install awscli")
  })
})

import { THEMES, logoWidth, renderLogo } from "./anim"

describe("init animation", () => {
  test("every logo has rows of one width, and a frame keeps the letters while it recolours them", () => {
    for (const target of Object.keys(THEMES)) {
      const plain = renderLogo(target, 0, false, false)
      const widths = new Set(plain.map((row) => [...row.slice(2)].length))
      expect(widths.size, target).toBe(1)
      expect([...widths][0]).toBe(logoWidth(target))
      const a = renderLogo(target, 3, false)
      const b = renderLogo(target, 40, false)
      expect(a.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""))).toEqual(b.map((l) => l.replace(/\x1b\[[0-9;]*m/g, "")))
      expect(a.join("")).not.toBe(b.join("")) // the colours moved
    }
  })
  test("the resting frame is flat: the same at any time", () => {
    expect(renderLogo("aws", 1, true)).toEqual(renderLogo("aws", 99, true))
  })
  test("--no-animation is read", () => {
    expect(parseInitArgs(["local", "--no-animation"]).noAnim).toBe(true)
    expect(parseInitArgs(["local"]).noAnim).toBe(false)
  })
})
