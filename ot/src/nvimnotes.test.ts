import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Runs the real nvim config headless on a tiny workspace and reads back what it drew at the end of each line and in the margin.
const nvim = Bun.which("nvim")

test.skipIf(!nvim)("a hand-changed line says was and now, and has a rollback glyph in the margin; created-by noise is hidden", () => {
  const root = mkdtempSync(join(tmpdir(), "hm-notes-"))
  const rel = "Hands/cronjob/ticker@demo.yaml"
  const live = ["kind: CronJob", "metadata:", "  resourceVersion: \"2\"", "spec:", "  schedule: x", "  policy: Always"]
  const was = ["kind: CronJob", "metadata:", "  resourceVersion: \"1\"", "spec:", "  schedule: x"]
  for (const [dir, lines] of [["ws", live], ["base", was], ["orig", live]] as const) {
    mkdirSync(join(root, dir, "Hands/cronjob"), { recursive: true })
    writeFileSync(join(root, dir, rel), lines.join("\n") + "\n")
  }
  const mk = (line: number, created: boolean) => ({ line, kind: "hand", who: "kubectl-replace", time: "2026-12-10T08:33:00Z", created })
  const meta = { files: { [rel]: { kind: "cronjob", name: "ticker", source: "hand", baseline: { label: "the last apply", count: 1 }, marks: [mk(5, true), mk(6, false)] } }, groups: [], history: [] }
  writeFileSync(join(root, "meta.json"), JSON.stringify(meta))
  writeFileSync(join(root, "probe.lua"), `
vim.cmd("edit " .. vim.fn.fnameescape(vim.env.HM_WS .. "/${rel}"))
vim.cmd("doautocmd BufEnter")
local out = {}
local buf = vim.api.nvim_get_current_buf()
for _, id in pairs(vim.api.nvim_get_namespaces()) do
  for _, m in ipairs(vim.api.nvim_buf_get_extmarks(buf, id, 0, -1, { details = true })) do
    local d = m[4]
    local t = ""
    for _, c in ipairs(d.virt_text or {}) do t = t .. c[1] end
    if t ~= "" then out[#out + 1] = (m[2] + 1) .. " eol " .. t end
    -- the notes are rows under the line now: one entry per row, so was and now stay on rows of their own
    for _, row in ipairs(d.virt_lines or {}) do
      local r = ""
      for _, c in ipairs(row) do r = r .. c[1] end
      out[#out + 1] = (m[2] + 1) .. " note " .. r
    end
    if d.sign_text then out[#out + 1] = (m[2] + 1) .. " sign " .. vim.trim(d.sign_text) end
  end
end
io.open(vim.env.HM_OUT, "w"):write(table.concat(out, "\\n"))
vim.cmd("qa!")`)
  const init = join(import.meta.dir, "../nvim/init.lua")
  const env = { ...process.env, NVIM_APPNAME: "hm-nvim-test", XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_STATE_HOME: root, XDG_CACHE_HOME: root, HM_NO_PLUGINS: "1", HM_WS: join(root, "ws"), HM_META: join(root, "meta.json"), HM_BASE: join(root, "base"), HM_ORIG: join(root, "orig"), HM_OUT: join(root, "out.txt") }
  const run = Bun.spawnSync([nvim!, "--headless", "-u", init, "-c", `luafile ${join(root, "probe.lua")}`], { env, timeout: 20000 })
  expect(run.exitCode).toBe(0)
  const out = Bun.file(join(root, "out.txt"))
  return out.text().then((text) => {
    expect(text).toContain("6 note")
    expect(text).toMatch(/was\s+\(not there\)/)
    expect(text).toMatch(/now\s+Always/)
    expect(text).toContain("6 sign ↩")
    expect(text).not.toContain("created by")
    expect(text).not.toContain("resourceVersion")
    expect(text).not.toMatch(/^3 (eol|note)/m)
  })
})
