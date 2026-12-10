import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { editorCommand, ensureNvimConfig } from "./nvimconfig"

test("the editor's config is written under its own name, hm's file is renewed, the user's is never overwritten", () => {
  const home = mkdtempSync(join(tmpdir(), "hm-home-"))
  const saved = process.env.XDG_CONFIG_HOME
  delete process.env.XDG_CONFIG_HOME
  try {
    const dir = ensureNvimConfig(home)
    expect(dir).toBe(join(home, ".config", "hm-nvim"))
    expect(readFileSync(join(dir, "init.lua"), "utf8")).toContain("HM_WS")
    expect(readFileSync(join(dir, "colors", "rsmrtk.lua"), "utf8")).toContain("rsmrtk")
    writeFileSync(join(dir, "init.lua"), "-- stale")
    writeFileSync(join(dir, "user.lua"), "-- mine")
    ensureNvimConfig(home)
    expect(readFileSync(join(dir, "init.lua"), "utf8")).toContain("HM_WS")
    expect(readFileSync(join(dir, "user.lua"), "utf8")).toBe("-- mine")
  } finally {
    if (saved !== undefined) process.env.XDG_CONFIG_HOME = saved
  }
})

test("the editor runs in the terminal as it is; with a font asked for and kitty it gets a window of its own", () => {
  expect(editorCommand({}, "/f.yaml")).toEqual({ command: "nvim", args: ["/f.yaml"] })
  expect(editorCommand({ HM_EDITOR_FONT: "Comic Relief" }, "/f.yaml", "/k/kitty")).toEqual({ command: "nvim", args: ["/f.yaml"] }) // not in kitty
  expect(editorCommand({ HM_EDITOR_FONT: "Comic Relief", KITTY_WINDOW_ID: "3" }, "/f.yaml")).toEqual({ command: "nvim", args: ["/f.yaml"] }) // no kitty binary
  const c = editorCommand({ HM_EDITOR_FONT: " Comic Relief ", KITTY_WINDOW_ID: "3" }, "/f.yaml", "/k/kitty")
  expect(c.command).toBe("/k/kitty")
  expect(c.args).toContain("font_family=Comic Relief")
  expect(c.args).toContain("listen_on=none") // not a second kitty on the first one's socket
  expect(c.args).toContain("macos_quit_when_last_window_closed=yes") // else the process outlives the editor and hm waits for it
  expect(c.args.slice(-2)).toEqual(["nvim", "/f.yaml"])
})
