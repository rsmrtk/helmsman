// The editor's own configuration, kept apart from the user's nvim (NVIM_APPNAME=hm-nvim: ~/.config/hm-nvim and ~/.local/share/hm-nvim).
// init.lua is hm's and is written again when it differs; user.lua is the user's and is only ever created, never overwritten.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import init from "../nvim/init.lua" with { type: "text" }
import scheme from "../nvim/rsmrtk.lua" with { type: "text" }

export const NVIM_APPNAME = "hm-nvim"
export const nvimAvailable = () => Boolean((globalThis as any).Bun?.which("nvim"))

export function ensureNvimConfig(home = homedir()): string {
  const dir = join(process.env.XDG_CONFIG_HOME || join(home, ".config"), NVIM_APPNAME)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "init.lua")
  let current = ""
  try {
    current = readFileSync(file, "utf8")
  } catch {}
  if (current !== init) writeFileSync(file, init)
  mkdirSync(join(dir, "colors"), { recursive: true })
  const colors = join(dir, "colors", "rsmrtk.lua")
  let colorsNow = ""
  try {
    colorsNow = readFileSync(colors, "utf8")
  } catch {}
  if (colorsNow !== scheme) writeFileSync(colors, scheme)
  const user = join(dir, "user.lua")
  try {
    readFileSync(user)
  } catch {
    writeFileSync(user, "-- Your own settings for hm's editor. hm never overwrites this file.\n-- vim.opt.relativenumber = true\n")
  }
  return dir
}

// How the editor is started. Its font is the terminal's (hm cannot change a terminal's font), so by default it runs in the same window. With
// HM_EDITOR_FONT set and kitty as the terminal, it opens in a window of its own with that font and goes back to hm when it closes. A terminal
// draws every letter in a cell of the same width: a font that is not monospace will look uneven there (Comic Mono is the monospace Comic).
export function editorCommand(env: Record<string, string | undefined>, target: string, kittyPath?: string): { command: string; args: string[] } {
  const font = env.HM_EDITOR_FONT?.trim()
  if (font && env.KITTY_WINDOW_ID && kittyPath) {
    return {
      command: kittyPath,
      args: [
        "--override", `font_family=${font}`,
        "--override", "bold_font=auto", "--override", "italic_font=auto", "--override", "bold_italic_font=auto",
        // a window of its own, not a second kitty listening on the first one's socket
        "--override", "listen_on=none", "--override", "allow_remote_control=no",
        // on a Mac kitty otherwise stays alive with no window, and hm would wait for it for ever
        "--override", "macos_quit_when_last_window_closed=yes",
        "--override", "remember_window_size=no", "--override", "initial_window_width=170c", "--override", "initial_window_height=48c",
        "--title", "hm editor", "nvim", target,
      ],
    }
  }
  return { command: "nvim", args: [target] }
}

export const kittyBinary = () => (globalThis as any).Bun?.which("kitty") ?? (["/Applications/kitty.app/Contents/MacOS/kitty"].find((p) => existsSync(p)) as string | undefined)
