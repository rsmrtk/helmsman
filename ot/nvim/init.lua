-- helmsman's editor. Managed by hm and written again on every upgrade: put your own settings in ~/.config/hm-nvim/user.lua.
-- It is an IDE-style layout for Kubernetes manifests: the manifests of the namespace as a tree on the left, every open one a tab on top,
-- and every line marked by who wrote it (green: a release, orange: a hand). :wq saves; hm then shows what changed and asks before it applies.

vim.g.mapleader = " "
vim.g.hm_editor = true -- the rsmrtk scheme must not clear the Hm* groups below
local o = vim.opt
o.number = true
o.signcolumn = "yes"
o.termguicolors = true
o.mouse = "a"
o.cursorline = true
o.expandtab = true
o.shiftwidth = 2
o.tabstop = 2
o.wrap = true -- a long value wraps inside the window instead of running off to the right
o.linebreak = true -- at a space, not in the middle of a word
o.breakindent = true -- the wrapped part stays under its own key, as in an IDE's soft wrap
o.breakindentopt = "shift:2"
o.showbreak = "\u{21aa} "
o.sidescrolloff = 0
o.scrolloff = 3
o.smoothscroll = true
o.splitright = true
o.showmode = false
o.laststatus = 3
o.updatetime = 300
o.swapfile = false -- a crashed session must not greet the next one with "swap file exists"
o.backup = false
o.writebackup = false
o.confirm = false -- a prompt is drawn invisibly under noice (an empty Cmdline box): refuse with a message instead

local ws = vim.env.HM_WS
if ws and ws ~= "" then vim.cmd.cd(vim.fn.fnameescape(ws)) end -- the tree is rooted at the session, wherever hm was started

-- ---- who wrote each line ------------------------------------------------------------------------------------------------------

vim.api.nvim_set_hl(0, "HmHand", { fg = "#ff9e64", bold = true })
vim.api.nvim_set_hl(0, "HmHandText", { fg = "#ff9e64", italic = true })
vim.api.nvim_set_hl(0, "HmHandLine", { bg = "#33271a" })
vim.api.nvim_set_hl(0, "HmRelease", { fg = "#7fd88f" })
-- the groups of the Changes session: what the top folders of the tree are called and coloured
vim.api.nvim_set_hl(0, "HmDrifted", { fg = "#c792ea", bold = true })
vim.api.nvim_set_hl(0, "HmHands", { fg = "#e5738a", bold = true })
vim.api.nvim_set_hl(0, "HmHelm", { fg = "#92b3f4", bold = true })
vim.api.nvim_set_hl(0, "HmUnverified", { fg = "#828bb8", bold = true })
vim.api.nvim_set_hl(0, "HmPending", { fg = "#e0af68", bold = true })
local ns = vim.api.nvim_create_namespace("hm-blame")

local meta
if ws and ws ~= "" then
  local f = io.open(vim.env.HM_META or (ws .. "/.hm-meta.json"), "r")
  if f then
    local ok, decoded = pcall(vim.json.decode, f:read("*a"))
    f:close()
    if ok then meta = decoded end
  end
end

-- /tmp and a home on a link are the same place under two names: compare the real paths
local function real(path) return ((vim.uv or vim.loop).fs_realpath(path)) or vim.fn.fnamemodify(path, ":p") end

local function relative(path)
  if not ws or ws == "" then return nil end
  local prefix = real(ws) .. "/"
  local full = real(path)
  if full:sub(1, #prefix) ~= prefix then return nil end
  return full:sub(#prefix + 1)
end

local groups = {}
for _, g in ipairs(meta and meta.groups or {}) do groups[g.dir] = g end

local function hhmm(t)
  if not t then return "" end
  local y, mo, d, h, mi = t:match("(%d+)-(%d+)-(%d+)T(%d+):(%d+)")
  if not y then return "" end
  -- the cluster writes UTC; show the local clock
  local utc = os.time({ year = y, month = mo, day = d, hour = h, min = mi, isdst = false })
  local now = os.time()
  local offset = os.time(os.date("*t", now)) - os.time(os.date("!*t", now))
  return os.date("%H:%M", utc + offset + 0)
end

-- What a row of virtual text may be: the window's width, so nothing runs off to the right (virtual text does not wrap). Cut at the width with an ellipsis.
local function view_width(buf)
  local win = vim.fn.bufwinid(buf)
  if win == -1 then return math.max(40, vim.o.columns - 40) end
  local wi = vim.fn.getwininfo(win)[1]
  return math.max(30, vim.api.nvim_win_get_width(win) - (wi and wi.textoff or 0) - 2)
end

local function clamp(row, width)
  local out, used = {}, 0
  for _, c in ipairs(row) do
    local w = vim.fn.strdisplaywidth(c[1])
    if used + w <= width then
      out[#out + 1] = c
      used = used + w
    else
      local keep = width - used - 1
      if keep > 0 then out[#out + 1] = { vim.fn.strcharpart(c[1], 0, keep) .. "\u{2026}", c[2] } end
      break
    end
  end
  return out
end

local line_notes = {} -- buffer -> line -> { was, now }; a Lua table, because vim.b turns integer keys into a list of nils

local function mark(buf)
  vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  local rel = meta and relative(vim.api.nvim_buf_get_name(buf))
  local info = rel and meta.files[rel]
  if not info then
    if vim.api.nvim_get_current_buf() == buf then vim.wo.winbar = nil end
    return
  end
  local count = vim.api.nvim_buf_line_count(buf)
  -- who wrote a line is shown by the line's own colour and a note at its end, not in the margin: the margin is for what you change here
  -- "created by kubectl-apply" on every line is noise once we know what differs: then only the changed lines carry a note, with was and now
  local notes = line_notes[buf] or {}
  local quiet = info.baseline ~= nil
  for _, m in ipairs(info.marks or {}) do
    if m.line <= count and m.kind == "hand" and not m.created then quiet = true end
  end
  local noted = {}
  local width = view_width(buf)
  -- the note goes under the line, short rows that fit the window: what was written, then was and now (or the chart's value) one under the other
  local function note(line, m)
    local n = notes[line]
    local pad = ((vim.api.nvim_buf_get_lines(buf, line - 1, line, false)[1] or ""):match("^%s*") or "") .. "  "
    local rows = {}
    if m then
      rows[#rows + 1] = { { pad .. "\u{270e} " .. (m.created and "created by " or "changed by hand \u{00b7} ") .. m.who .. " " .. hhmm(m.time), "HmHandText" } }
    else
      rows[#rows + 1] = { { pad .. "\u{270e} changed", "HmHandText" } }
    end
    if n then
      rows[#rows + 1] = { { pad .. "  was  ", "Comment" }, { " " .. n.was .. " ", "HmSumWas" } }
      rows[#rows + 1] = { { pad .. "  now  ", "Comment" }, { " " .. n.now .. " ", "HmSumNow" }, { "   SPACE r puts it back", "Comment" } }
    elseif m and not m.created then
      if m.chart then rows[#rows + 1] = { { pad .. "  chart ", "Comment" }, { " " .. m.chart .. " ", "HmSumNow" } } end
      rows[#rows + 1] = { { pad .. "  the old value is not recorded anywhere", "Comment" } }
    end
    for i, r in ipairs(rows) do rows[i] = clamp(r, width) end
    vim.api.nvim_buf_set_extmark(buf, ns, line - 1, 0, { line_hl_group = "HmHandLine", virt_lines = rows, virt_lines_above = false })
    noted[line] = true
  end
  for _, m in ipairs(info.marks or {}) do
    if m.line <= count and m.kind == "hand" and not (quiet and m.created and not notes[m.line]) then note(m.line, m) end
  end
  for line in pairs(notes) do
    if line <= count and not noted[line] then note(line, nil) end
  end
  -- how many blocks still differ: counted live, so after SPACE r or the button the bar says so
  local differing = vim.b[buf].hm_hunks
  local gone = info.baseline and differing == 0
  local state
  if info.pending then
    state = "%#HmPending#\u{f135} not released yet%*"
  elseif gone then
    state = "%#HmRelease#● same as the release%*"
  elseif info.source == "hand" then
    -- no release owns it: it was applied with kubectl (a script, a person), so there is no release it could have drifted from
    state = (info.baseline and "%#HmHand#✎ changed after the last apply" or "%#HmHand#▲ no release owns it") .. "%*"
  elseif info.baseline and info.source == "release+hand" then
    state = ("%%#HmHand#✎ %d differ from the release%%*"):format(differing or info.baseline.count)
  elseif info.baseline then
    state = ("%%#HmRelease#● %d changed by the last release%%*"):format(info.baseline.count)
  else
    state = "%#HmRelease#● as released%*"
  end
  -- short: the window is not wide. The source of "was" is written under the first line of the file.
  if vim.api.nvim_buf_is_valid(buf) then vim.bo[buf].modifiable = not info.readonly end -- what is not released yet is shown, not edited
  local button = (info.baseline and not gone and not info.pending) and "%#HmButton#%@v:lua.HmRestore@ \u{f0e2} Restore to release %X%*  " or ""
  local edits = ""
  local e = vim.b[buf].hm_session
  if e and (e[1] + e[2] + e[3]) > 0 then edits = ("  %%#HmGitAdd#+%d %%#HmGitMod#~%d %%#HmGitDel#-%d%%* edited here"):format(e[1], e[2], e[3]) end
  if vim.api.nvim_get_current_buf() == buf then vim.wo.winbar = ("%s%%#Title#%s/%s%%*  %s%s"):format(button, info.kind, info.name, state, edits) end
end

vim.api.nvim_create_autocmd({ "BufReadPost", "BufEnter" }, { callback = function(a) mark(a.buf) end })

local open_panels, close_tab, quit -- defined below; the plugin setup only calls them later

-- Nerd Font glyphs (Font Awesome range, present in every Nerd Font): one per kind, so a tree and a tab tell what an object is at a glance.
local KIND_ICON = {
  deployment = "\u{f1b3}", statefulset = "\u{f1c0}", daemonset = "\u{f233}", service = "\u{f0ac}", ingress = "\u{f0e8}", configmap = "\u{f013}",
  horizontalpodautoscaler = "\u{f080}", poddisruptionbudget = "\u{f132}", networkpolicy = "\u{f023}", cronjob = "\u{f017}",
}
local GROUP_ICON = { Drifted = "\u{f0ec}", Hands = "\u{f256}", Unverified = "\u{f128}", Pending = "\u{f135}", Helm = "\u{f013}" }
local function kind_of(rel) -- `Hands/configmap/x.yaml` or `configmap/x.yaml` -> configmap
  if not rel then return nil end
  local parts = vim.split(rel, "/", { plain = true })
  return KIND_ICON[parts[2]] and parts[2] or (KIND_ICON[parts[1]] and parts[1] or nil)
end

vim.opt.fillchars = { eob = " ", fold = " ", foldopen = "\u{f078}", foldclose = "\u{f054}", foldsep = " ", vert = "\u{2502}" }
vim.opt.foldmethod = "indent" -- a YAML section folds: za toggles, zM closes all, zR opens all
vim.opt.foldlevelstart = 99
vim.opt.foldcolumn = "0" -- the digits of a fold column say nothing here; za still folds
vim.opt.pumblend = 8
vim.opt.winblend = 0

-- The last line of the file stays the last thing on the screen: the wheel and <C-e> do not scroll on into the empty black below it.
for _, key in ipairs({ "<ScrollWheelDown>", "<C-e>" }) do
  vim.keymap.set({ "n", "v" }, key, function()
    if vim.fn.line("w$") >= vim.fn.line("$") then return "" end
    return key
  end, { expr = true, remap = false, desc = "scroll down, but not past the end" })
end

-- ---- the layout: sidebar, tabs, status ----------------------------------------------------------------------------------------

if not vim.env.HM_NO_PLUGINS then
  local lazypath = vim.fn.stdpath("data") .. "/lazy/lazy.nvim"
  if not (vim.uv or vim.loop).fs_stat(lazypath) then
    vim.fn.system({ "git", "clone", "--filter=blob:none", "--branch=stable", "https://github.com/folke/lazy.nvim.git", lazypath })
    if vim.v.shell_error ~= 0 then
      vim.api.nvim_echo({ { "hm: could not fetch the editor plugins (offline?): editing works, the sidebar and tabs need the network once.\n", "WarningMsg" } }, true, {})
    end
  end
  if (vim.uv or vim.loop).fs_stat(lazypath) then
    vim.opt.rtp:prepend(lazypath)
    pcall(vim.cmd.colorscheme, "rsmrtk") -- before the plugins, so what they derive from the scheme is already its colours
    require("lazy").setup({
      -- messages and the command line as quiet popups, not a bar that jumps at the bottom
      { "rcarriga/nvim-notify", lazy = false, opts = { stages = "fade", timeout = 2500, render = "compact", top_down = false } },
      {
        "folke/noice.nvim", lazy = false, dependencies = { "MunifTanjim/nui.nvim", "rcarriga/nvim-notify" },
        opts = {
          cmdline = { view = "cmdline_popup" },
          presets = { command_palette = true, long_message_to_split = true, lsp_doc_border = true },
          lsp = { progress = { enabled = false }, hover = { enabled = false }, signature = { enabled = false } },
        },
      },
      -- Search Everywhere: the file by name, and the text in every manifest of the session (rg is what looks; it only reads)
      {
        "nvim-telescope/telescope.nvim", branch = "master", dependencies = { "nvim-lua/plenary.nvim" }, cmd = "Telescope",
        keys = {
          { "<leader>ff", "<cmd>Telescope find_files<cr>", desc = "find a manifest by name" },
          { "<leader>fg", "<cmd>Telescope live_grep<cr>", desc = "find text in every manifest" },
          { "<leader>fb", "<cmd>Telescope buffers<cr>", desc = "open files" },
        },
        opts = {
          defaults = { layout_strategy = "horizontal", layout_config = { prompt_position = "top", width = 0.92, height = 0.85 }, sorting_strategy = "ascending", path_display = { "truncate" } },
          pickers = { find_files = { hidden = false } },
        },
      },
      -- the keys that exist, shown when you pause after SPACE: nothing to remember
      { "folke/which-key.nvim", event = "VeryLazy", opts = { preset = "modern", delay = 350, icons = { mappings = false } } },
      -- guides for the indentation, and the block the cursor is in: what makes a long YAML file readable
      { "lukas-reineke/indent-blankline.nvim", main = "ibl", lazy = false,
        opts = { indent = { char = "\u{258f}" }, scope = { show_start = false, show_end = false, char = "\u{258e}" } } },
      {
        "nvim-neo-tree/neo-tree.nvim", branch = "v3.x", lazy = false,
        dependencies = { "nvim-lua/plenary.nvim", "nvim-tree/nvim-web-devicons", "MunifTanjim/nui.nvim" },
        opts = {
          close_if_last_window = true,
          popup_border_style = "rounded",
          default_component_configs = { indent = { with_markers = true, with_expanders = true, expander_collapsed = "\u{f054}", expander_expanded = "\u{f078}" }, name = { trailing_slash = false } },
          window = { width = 36, mappings = { ["<space>"] = "none", ["s"] = "none", ["S"] = "none", ["t"] = "none", ["w"] = "none", ["q"] = function() quit() end } }, -- no keys that open a split or a tab: they break the layout
          filesystem = {
            -- off: it re-opens the folder of the open file at every refresh, so a folder you closed opened again by itself
            follow_current_file = { enabled = false },
            filtered_items = { hide_dotfiles = true, hide_gitignored = false },
            use_libuv_file_watcher = false, -- the live sync below redraws the tree when hm says something changed; a second watcher only doubled the redraws
            components = {
              -- in the Changes session the top folders are the groups: their own name, count and colour, and everything under them in that colour
              name = function(config, node, state)
                local result = require("neo-tree.sources.common.components").name(config, node, state)
                local rel = meta and relative(node.path or "")
                local seg = rel and rel:match("^([^/]+)")
                local g = seg and groups[seg]
                if g and type(result) == "table" then
                  result.highlight = g.hl
                  if rel == seg then result.text = ("%s (%d)"):format(g.label, g.count) end
                end
                return result
              end,
              -- the icon of the kind (a folder per kind, a file per object) and of each group, in the group's colour
              icon = function(config, node, state)
                local result = require("neo-tree.sources.common.components").icon(config, node, state)
                local rel = meta and relative(node.path or "")
                if type(result) ~= "table" or not rel then return result end
                local seg = rel:match("^([^/]+)")
                local g = seg and groups[seg]
                if g and rel == seg and GROUP_ICON[seg] then
                  result.text, result.highlight = GROUP_ICON[seg] .. " ", g.hl
                elseif g then
                  local kind = kind_of(rel)
                  if kind then result.text = KIND_ICON[kind] .. " " end
                  result.highlight = g.hl
                end
                return result
              end,
              -- a pencil on the manifests somebody changed by hand, so the tree itself says where to look
              hm_origin = function(_, node)
                local rel = meta and relative(node.path or "")
                local info = rel and meta.files[rel]
                if info and #(info.handFields or {}) > 0 then return { text = " ✎", highlight = "HmHand" } end
                return {}
              end,
            },
            renderers = {
              directory = { { "indent" }, { "icon" }, { "current_filter" }, { "name" } },
              file = { { "indent" }, { "icon" }, { "name", use_git_status_colors = false }, { "hm_origin" } },
            },
          },
        },
      },
      {
        "akinsho/bufferline.nvim", version = "*", lazy = false, dependencies = "nvim-tree/nvim-web-devicons",
        opts = { options = {
          mode = "buffers", always_show_bufferline = true, diagnostics = false, separator_style = "slant",
          offsets = { { filetype = "neo-tree", text = "  MANIFESTS", highlight = "Directory", separator = true } },
          indicator = { style = "underline" },
          modified_icon = "\u{f111}",
          show_buffer_close_icons = true,
          max_name_length = 34,
          -- a tab says what the object is (the icon of its kind) and, with a pencil, that a hand changed it
          name_formatter = function(buf)
            local rel = meta and relative(buf.path or "")
            local info = rel and meta.files[rel]
            if not info then return buf.name end
            local icon = KIND_ICON[info.kind:gsub("s$", "")] or KIND_ICON[info.kind] or ""
            return ("%s  %s%s"):format(icon, info.name, #(info.handFields or {}) > 0 and " \u{f040}" or "")
          end,
          close_command = function(n) close_tab(n) end,
          right_mouse_command = function(n) close_tab(n) end,
        } },
      },
      {
        "nvim-lualine/lualine.nvim", lazy = false, dependencies = "nvim-tree/nvim-web-devicons",
        opts = function()
          -- what the open file is, from the session's own record: kind/name, its release, and whether a hand changed it
          local function info()
            local rel = meta and relative(vim.api.nvim_buf_get_name(0))
            return rel and meta.files[rel]
          end
          return {
            options = { theme = "auto", globalstatus = true, section_separators = { left = "\u{e0b0}", right = "\u{e0b2}" }, component_separators = "" },
            sections = {
              lualine_a = { { "mode", icon = "\u{e7a2}" } },
              lualine_b = { function() local i = info() return i and ("\u{f1b3} " .. i.kind .. "/" .. i.name) or vim.fn.expand("%:t") end },
              lualine_c = {
                { function() local i = info() return i and i.release and ("\u{f013} helm " .. i.release) or "" end, color = { fg = "#92b3f4" } },
                { function()
                  local i = info()
                  if not i then return "" end
                  if i.source == "hand" then return "\u{f071} no release" end
                  return #(i.handFields or {}) > 0 and ("\u{f040} " .. #i.handFields .. " by hand") or ""
                end, color = { fg = "#ff9e64", gui = "bold" } },
              },
              lualine_x = {
                { function()
                  if not (meta and vim.env.HM_META) then return "" end
                  if meta.error then return "\u{f071} sync paused: " .. meta.error end
                  local n = #(meta.stale or {})
                  if n > 0 then return ("\u{f071} %d changed in the cluster"):format(n) end
                  return "\u{f111} live " .. os.date("%H:%M:%S", math.floor((meta.syncedAt or 0) / 1000))
                end, color = function() return { fg = (meta and (meta.error or #(meta.stale or {}) > 0)) and "#e0af68" or "#7fd88f" } end },
                { "diagnostics", symbols = { error = "\u{f057} ", warn = "\u{f071} " } }, "filetype",
              },
              lualine_y = { "progress" },
              lualine_z = { "location" },
            },
          }
        end,
      },
    }, { install = { colorscheme = { "rsmrtk" } }, checker = { enabled = false }, change_detection = { notify = false } })
    vim.api.nvim_create_autocmd("VimEnter", {
      once = true,
      callback = function()
        if vim.fn.exists(":Neotree") == 2 and ws and ws ~= "" then
          -- the Changes session shows every folder open from the first draw: they are marked open before the tree is shown, not opened one by one after
          if next(groups) then
            pcall(function()
              local state = require("neo-tree.sources.manager").get_state("filesystem")
              state.explicitly_opened_directories = state.explicitly_opened_directories or {}
              for file in pairs(meta.files) do
                local dir = file:match("^(.*)/[^/]+$")
                while dir and dir ~= "" do
                  state.explicitly_opened_directories[real(ws) .. "/" .. dir] = true
                  dir = dir:match("^(.*)/[^/]+$")
                end
              end
            end)
          end
          vim.cmd("Neotree show left")
          vim.cmd("wincmd p")
        end
      end,
    })
  end
end

-- ---- side panels, like an IDE's: CHANGES (what a hand changed), OUTLINE (the structure of the file), REVISIONS (the release's history) ----------------

vim.api.nvim_set_hl(0, "HmPanelTitle", { fg = "#92b3f4", bold = true })

local panels = {}
local changes_fill, revisions_fill -- defined once what they need exists (below)

-- A scratch window in a split. `fill()` returns the lines and, for each line, where Enter goes: { file = relative path, line = n }.
local function panel(name, place, size, fill)
  local existing = panels[name]
  if existing and vim.api.nvim_win_is_valid(existing.win) then return existing end
  vim.cmd(place)
  local win = vim.api.nvim_get_current_win()
  local buf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_win_set_buf(win, buf)
  vim.bo[buf].buftype = "nofile"
  vim.bo[buf].bufhidden = "wipe"
  vim.bo[buf].swapfile = false
  vim.bo[buf].filetype = "hm-panel"
  for _, opt in ipairs({ "number", "relativenumber", "cursorline", "wrap" }) do vim.wo[win][opt] = (opt == "cursorline") end
  vim.wo[win].signcolumn = "no"
  vim.wo[win].foldcolumn = "0"
  vim.wo[win].winfixwidth = true
  vim.wo[win].winbar = "%#HmPanelTitle# " .. name
  if size then vim.api.nvim_win_set_width(win, size) end
  local p = { win = win, buf = buf, targets = {} }
  panels[name] = p
  vim.keymap.set("n", "<CR>", function()
    local t = p.targets[vim.api.nvim_win_get_cursor(0)[1]]
    if not t then return end
    vim.cmd("wincmd p")
    if t.file then vim.cmd("edit " .. vim.fn.fnameescape(ws .. "/" .. t.file)) end
    if t.line then pcall(vim.api.nvim_win_set_cursor, 0, { t.line, 0 }) end
  end, { buffer = buf, desc = "go there" })
  vim.keymap.set("n", "q", function() quit() end, { buffer = buf, desc = "leave" })
  p.refresh = function()
    if not vim.api.nvim_buf_is_valid(buf) then return end
    local lines, targets = fill()
    p.targets = targets
    -- the same text again: touch nothing, so the scroll position and the cursor stay where the reader put them
    if vim.deep_equal(p.lines, lines) then return end
    p.lines = lines
    local view = vim.api.nvim_win_is_valid(win) and vim.api.nvim_win_call(win, vim.fn.winsaveview) or nil
    vim.bo[buf].modifiable = true
    vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
    vim.bo[buf].modifiable = false
    if view then pcall(vim.api.nvim_win_call, win, function() vim.fn.winrestview(view) end) end
  end
  p.refresh()
  return p
end

local function outline_fill()
  local lines, targets = {}, {}
  local buf = vim.fn.bufnr("#") > 0 and vim.fn.bufnr("#") or 0
  for _, b in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(b) and vim.bo[b].buftype == "" and vim.api.nvim_buf_get_name(b) ~= "" and vim.api.nvim_get_current_buf() ~= b then buf = b end
  end
  local cur = vim.api.nvim_get_current_buf()
  if vim.bo[cur].buftype == "" and vim.api.nvim_buf_get_name(cur) ~= "" then buf = cur end
  if buf == 0 then return { "(no file)" }, {} end
  for i, text in ipairs(vim.api.nvim_buf_get_lines(buf, 0, -1, false)) do
    local indent, dash, key, rest = text:match("^(%s*)(%-?%s*)([%w_%-%./]+):%s*(.*)$")
    if key and #indent <= 8 and #lines < 250 then
      local shown = (rest ~= "" and #rest <= 28 and not rest:match("^[|>]")) and ("  " .. rest) or ""
      lines[#lines + 1] = indent .. (dash ~= "" and "• " or "") .. key .. shown
      targets[#lines] = { line = i }
    end
  end
  return lines, targets
end

-- One panel at a time on the right, opened when asked for (SPACE c / o / v) and closed by the same key: nothing in the way by default.
local PANELS = { CHANGES = { fill = function() return changes_fill() end, key = "c" }, OUTLINE = { fill = outline_fill, key = "o" }, REVISIONS = { fill = function() return revisions_fill() end, key = "v" } }
local function toggle_panel(name)
  local back = vim.api.nvim_get_current_win()
  local was_open = panels[name] and vim.api.nvim_win_is_valid(panels[name].win)
  for n, p in pairs(panels) do
    if p and vim.api.nvim_win_is_valid(p.win) then pcall(vim.api.nvim_win_close, p.win, true) end
    panels[n] = nil
  end
  if was_open then return end
  panel(name, "botright vsplit", 46, PANELS[name].fill)
  if vim.api.nvim_win_is_valid(back) then vim.api.nvim_set_current_win(back) end
end
open_panels = function() toggle_panel("CHANGES") end
vim.api.nvim_create_user_command("HmPanels", open_panels, {})

-- ---- what it was, in the file itself -----------------------------------------------------------------------------------------------------
-- Like an IDE's inline diff: where a field differs from what the data proves it should be (the chart, what `kubectl apply` last sent, or the
-- previous release revision), the old line shows in red just above the changed one, and the changed line is lit in green. No other page: the
-- file you edit is the diff. SPACE r puts the block under the cursor back to the red line, SPACE R every block, SPACE d hides the old lines.

local base = vim.env.HM_BASE
local ins = vim.api.nvim_create_namespace("hm-inline")
vim.api.nvim_set_hl(0, "HmOldLine", { bg = "#3b1f2a", fg = "#e5738a" })
vim.api.nvim_set_hl(0, "HmNewLine", { bg = "#1d3326" })
local shown = true
local hunks = {} -- buffer -> the hunks last drawn, for the revert keys

local function info_of(buf)
  local rel = meta and relative(vim.api.nvim_buf_get_name(buf))
  return rel and meta.files[rel], rel
end

local function baseline_lines(rel)
  local f = base and io.open(base .. "/" .. rel, "r")
  if not f then return nil end
  local text = f:read("*a")
  f:close()
  local lines = vim.split(text, "\n", { plain = true })
  if lines[#lines] == "" then table.remove(lines) end
  return lines
end

vim.api.nvim_set_hl(0, "HmButton", { bg = "#92b3f4", fg = "#04060a", bold = true })
vim.api.nvim_set_hl(0, "HmSumTitle", { fg = "#92b3f4", bold = true })
vim.api.nvim_set_hl(0, "HmSumText", { fg = "#eeeeee" })
vim.api.nvim_set_hl(0, "HmSumWas", { fg = "#ff8fa3", bg = "#3b1c26", bold = true })
vim.api.nvim_set_hl(0, "HmSumNow", { fg = "#8ee6a0", bg = "#173323", bold = true })

local function when(t)
  if not t then return "" end
  local y, mo, d, h, mi = t:match("(%d+)-(%d+)-(%d+)T(%d+):(%d+)")
  if not y then return "" end
  local now = os.time()
  local offset = os.time(os.date("*t", now)) - os.time(os.date("!*t", now))
  local zone = ("GMT%s%d%s"):format(offset >= 0 and "+" or "-", math.floor(math.abs(offset) / 3600), math.abs(offset) % 3600 ~= 0 and (":%02d"):format(math.floor(math.abs(offset) % 3600 / 60)) or "")
  return os.date("%Y%m%d %H:%M", os.time({ year = y, month = mo, day = d, hour = h, min = mi, isdst = false }) + offset) .. " " .. zone
end

-- `containers[psp].resources.limits.memory` for a line: the keys above it with less indentation; a list element is named by its `name:`
local function path_of(lines, row)
  local indent = #lines[row]:match("^%s*")
  local parts = { lines[row]:match("^%s*%-?%s*([%w_%-%./]+):") or "" }
  for r = row - 1, 1, -1 do
    local i = #lines[r]:match("^%s*")
    if i < indent or (i == indent and lines[r]:match("^%s*%-")) then
      local item = lines[r]:match("^%s*%-%s*name:%s*(.-)%s*$")
      local key = lines[r]:match("^%s*%-?%s*([%w_%-%./]+):")
      if item and i < indent + 1 then
        table.insert(parts, 1, "[" .. item .. "]")
        indent = i + 1 -- the key that owns the list (`containers:`) sits at the same column as its dashes
      elseif key and i < indent then
        table.insert(parts, 1, key)
        indent = i
      end
    end
  end
  local out = ""
  for _, p in ipairs(parts) do out = out .. ((p:sub(1, 1) == "[" or out == "") and "" or ".") .. p end
  out = out:gsub("^spec%.template%.spec%.", ""):gsub("^spec%.", "")
  return out
end

local function value_of(line, count)
  if not line then return "(nothing)" end
  local v = line:match("^%s*%-?%s*[%w_%-%./]+:%s*(.*)$")
  if v == "|" or v == "|-" or v == ">" then return ("(a text of %d lines)"):format(count or 0) end
  return (v and v ~= "") and v or vim.trim(line)
end

-- Plain words above the file: what it was and what it is, field by field, or why there is nothing to compare.
local function summary(buf, info, list, old, new)
  local out = { { { "  WHAT CHANGED IN THIS FILE", "HmSumTitle" } } }
  local mark1 = (info.marks or {})[1]
  if info.pending then
    out[1] = { { "  NOT RELEASED YET: the chart on disk is not what is deployed", "HmSumTitle" } }
    if info.pending.state == "new" then
      out[#out + 1] = { { "  This object is NEW: the chart creates it, it does not exist in the cluster yet.", "HmSumText" } }
    elseif info.pending.state == "removed" then
      out[#out + 1] = { { "  The chart no longer has this object: the next release deletes it.", "HmSumWas" } }
    end
  end
  if info.source == "history" then
    out[1] = { { "  AN OLDER VERSION, kept by hm", "HmSumTitle" } }
    out[#out + 1] = { { "  This is what the object looked like at " .. when((info.writes or {})[1] and info.writes[1].time) .. ". The file above it in the tree is the state now.", "HmSumText" } }
    out[#out + 1] = { { "  Read only: it is a record, nothing here is applied.", "Comment" } }
    info = vim.tbl_extend("force", info, { writes = {} })
  elseif info.baseline and list and #list > 0 then
    for i, h in ipairs(list) do
      if i > 8 then
        out[#out + 1] = { { ("  … and %d more"):format(#list - 8), "HmSumText" } }
        break
      end
      local sa, ca, sb, cb = h[1], h[2], h[3], h[4] -- as vim.diff gives them: start and count in the old text, start and count in the new
      local where = path_of(new, math.max(1, math.min(sb, #new)))
      if where:match("resourceVersion$") then goto continue end -- the server renumbers it on every write: not a change anyone made
      local was = ca > 0 and value_of(old[sa], ca - 1) or "(not there)"
      local now = cb > 0 and value_of(new[sb], cb - 1) or "(removed)"
      local wasW, nowW = info.pending and "deployed " or "was ", info.pending and "next release " or "now "
      out[#out + 1] = { { "  " .. where .. ":   ", "HmSumText" }, { wasW, "Comment" }, { was, "HmSumWas" }, { "   \u{2192}   " .. nowW, "Comment" }, { now, "HmSumNow" } }
      ::continue::
    end
    if info.pending then
      out[#out + 1] = { { "  Red is deployed now, green is what the next release makes. Release it with:", "Comment" } }
      out[#out + 1] = { { "    " .. info.pending.command, "HmSumText" } }
    else
      out[#out + 1] = { { "  \"was\" comes from " .. info.baseline.label .. ". Nothing else in this file differs from it.", "Comment" } }
    end
  elseif info.pending then
    out[#out + 1] = { { "  Release it with:", "Comment" } }
    out[#out + 1] = { { "    " .. info.pending.command, "HmSumText" } }
  elseif mark1 and mark1.created and info.source == "hand" then
    out[#out + 1] = { { ("  Before: it did not exist.   Now: created by %s on %s, and not changed since."):format(mark1.who, when(mark1.time)), "HmSumText" } }
    out[#out + 1] = { { "  So there is no earlier version to compare with, and nothing here to fix.", "Comment" } }
  elseif info.source == "release+hand" and info.comparable == false then
    local how = ({ flux = "flux diff kustomization <name>", terraform = "terraform plan", argo = "argocd app diff <app>" })[info.tool or ""] or "the tool's own diff"
    out[#out + 1] = { { ("  A hand wrote %s, and nothing here says what %s wants (it syncs without leaving a copy)."):format(table.concat(info.handFields or {}, ", "), info.tool or "the tool"), "HmSumText" } }
    out[#out + 1] = { { "  So hm cannot tell whether it differs. Compare with: " .. how, "Comment" } }
    out[#out + 1] = { { "  The cluster never keeps the value a field had before, only who wrote it and when. hm keeps a version of each object from the first time it sees it, so the next change shows was and now here.", "Comment" } }
  elseif info.source == "release+hand" then
    out[#out + 1] = { { ("  A hand wrote %s, but the value is the same as the release's: nothing differs from it."):format(table.concat(info.handFields or {}, ", ")), "HmSumText" } }
    out[#out + 1] = { { "  Nothing to fix.", "Comment" } }
  elseif info.source == "release" then
    out[#out + 1] = { { ("  Written by %s; nothing was changed by hand after that.   Nothing to fix."):format(info.release and ("helm release " .. info.release) or "a release"), "HmSumText" } }
  elseif info.source == "hand" and mark1 then
    out[#out + 1] = { { ("  Changed by %s on %s after it was created."):format(mark1.who, when(mark1.time)), "HmSumText" } }
    out[#out + 1] = { { "  No release and no earlier kubectl apply says what it was, so the old value is not known.", "Comment" } }
  elseif info.source == "hand" then
    out[#out + 1] = { { "  Applied with kubectl and no release owns it. Nothing says anything different.", "HmSumText" } }
  else
    out[#out + 1] = { { "  No difference from what the chart, the last apply or the previous revision say.", "HmSumText" } }
  end
  for i, w in ipairs(info.writes or {}) do
    if i == 1 then out[#out + 1] = { { "  Written (newest first), and the fields each one wrote:", "Comment" } } end
    local hl = w.source == "hand" and "HmHandText" or "HmSumText"
    out[#out + 1] = { { ("    %s   %s   by %s"):format(when(w.time), w.source == "hand" and "a hand" or "a release", w.who), hl } }
    local f = w.fields or {}
    if #f > 0 then
      local shown = {}
      for j = 1, math.min(#f, 6) do shown[#shown + 1] = f[j] end
      out[#out + 1] = { { "        " .. table.concat(shown, ", ") .. (#f > 6 and ("  (+" .. (#f - 6) .. " more)") or ""), "Comment" } }
    end
  end
  out[#out + 1] = { { "", "Normal" } }
  -- under the first line: Neovim does not draw virtual lines above the very first line of a window
  local sw = view_width(buf)
  for i, r in ipairs(out) do out[i] = clamp(r, sw) end
  pcall(vim.api.nvim_buf_set_extmark, buf, ins, 0, 0, { virt_lines = out, virt_lines_above = false })
end

local orig_dir = vim.env.HM_ORIG
local function orig_lines(rel)
  local f = orig_dir and io.open(orig_dir .. "/" .. rel, "r")
  if not f then return nil end
  local lines = vim.split(f:read("*a"), "\n", { plain = true })
  f:close()
  if lines[#lines] == "" then table.remove(lines) end
  return lines
end

local function inline(buf)
  vim.api.nvim_buf_clear_namespace(buf, ins, 0, -1)
  hunks[buf] = nil
  local info, rel = info_of(buf)
  if not info then return end
  local new = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  local old = info.baseline and baseline_lines(rel) or nil
  local list = old and vim.diff(table.concat(old, "\n") .. "\n", table.concat(new, "\n") .. "\n", { result_type = "indices", algorithm = "patience" }) or nil
  vim.b[buf].hm_hunks = list and #list or nil
  -- the words under the first line describe the cluster against the release (the file as hm wrote it), so your own edits do not rewrite them
  local cluster = orig_lines(rel) or new
  local clusterlist = old and vim.diff(table.concat(old, "\n") .. "\n", table.concat(cluster, "\n") .. "\n", { result_type = "indices", algorithm = "patience" }) or nil
  -- per line: what the value was in the release or the last apply, and what it is now; mark() writes it at the end of the line
  local notes = {}
  for _, h in ipairs(list or {}) do
    local sa, ca, sb, cb = h[1], h[2], h[3], h[4]
    -- a glyph in the margin on the first row of each block: a click on it opens the popup with the Rollback button
    pcall(vim.api.nvim_buf_set_extmark, buf, ins, math.max(cb > 0 and sb or sb, 1) - 1, 0, { sign_text = "\u{21a9}", sign_hl_group = "HmHandText", priority = 90 })
    if cb == 0 then
      notes[math.max(sb, 1)] = { was = value_of(old[sa], ca - 1), now = "(removed)" }
    else
      for r = sb, sb + cb - 1 do
        local o = (r - sb) < ca and old[sa + (r - sb)] or nil
        if not new[r]:match("^%s*resourceVersion:") then notes[r] = { was = o and value_of(o, 0) or "(not there)", now = value_of(new[r], 0) } end -- the server renumbers it on every write: never a hand's change
      end
    end
  end
  line_notes[buf] = list and notes or nil
  summary(buf, info, clusterlist, old, cluster)
  pcall(mark, buf)
  if not shown or not old then return end
  hunks[buf] = {}
  for _, h in ipairs(list) do
    local sa, ca, sb, cb = h[1], h[2], h[3], h[4]
    if ca == 1 and cb == 1 and (old[sa] or ""):match("^%s*resourceVersion:") then goto next_hunk end -- the server renumbers it on every write
    table.insert(hunks[buf], { sa = sa, ca = ca, sb = sb, cb = cb })
    local virt = {}
    local hw = view_width(buf)
    for i = sa, sa + ca - 1 do virt[#virt + 1] = clamp({ { "  \u{2212} " .. old[i], "HmOldLine" } }, hw) end
    local row = (cb > 0 and sb or sb + 1) - 1 -- a pure removal has no line of its own: it goes under the line before
    if #virt > 0 then
      pcall(vim.api.nvim_buf_set_extmark, buf, ins, math.max(row, 0), 0, { virt_lines = virt, virt_lines_above = cb > 0 or sb == 0 })
    end
    for r = sb, sb + cb - 1 do
      pcall(vim.api.nvim_buf_set_extmark, buf, ins, r - 1, 0, { line_hl_group = "HmNewLine", priority = 50 })
    end
    ::next_hunk::
  end
end

-- The CHANGES panel: every block that differs from what it should be, in every file of the session, as `was → now`; Enter goes there.
changes_fill = function()
  local lines, targets = {}, {}
  local files = {}
  for file, info in pairs(meta and meta.files or {}) do if info.baseline then files[#files + 1] = file end end
  table.sort(files)
  for _, file in ipairs(files) do
    local info = meta.files[file]
    local old = baseline_lines(file)
    local f = io.open(real(ws) .. "/" .. file, "r")
    if old and f then
      local new = vim.split(f:read("*a"), "\n", { plain = true })
      f:close()
      if new[#new] == "" then table.remove(new) end
      local list = vim.diff(table.concat(old, "\n") .. "\n", table.concat(new, "\n") .. "\n", { result_type = "indices", algorithm = "patience" })
      for _, h in ipairs(list) do
        local sa, ca, sb, cb = h[1], h[2], h[3], h[4]
        lines[#lines + 1] = ("%s/%s  %s"):format(info.kind, info.name, path_of(new, math.max(1, math.min(sb, #new))))
        targets[#lines] = { file = file, line = math.max(sb, 1) }
        lines[#lines + 1] = ("   was %s  \u{2192}  now %s"):format(ca > 0 and value_of(old[sa], ca - 1) or "(not there)", cb > 0 and value_of(new[sb], cb - 1) or "(removed)")
        targets[#lines] = targets[#lines - 1]
      end
    end
  end
  if #lines == 0 then lines = { "\u{25cf} nothing differs from a release", "  in this session" } end
  return lines, targets
end

-- The REVISIONS panel: each release on its own, newest revision first, so "6 deployed" is never mixed up with another release's "1".
revisions_fill = function()
  local lines, order, by = {}, {}, {}
  for _, h in ipairs(meta and meta.history or {}) do
    if not by[h.release] then by[h.release] = {}; order[#order + 1] = h.release end
    table.insert(by[h.release], h)
  end
  for _, rel in ipairs(order) do
    lines[#lines + 1] = "\u{f013} " .. rel
    table.sort(by[rel], function(a, b) return tonumber(a.revision) > tonumber(b.revision) end)
    for _, h in ipairs(by[rel]) do
      local glyph = h.status == "deployed" and "\u{25cf}" or (h.status == "failed" and "\u{2716}" or "\u{b7}")
      lines[#lines + 1] = ("  %s %s  %s  %s%s"):format(glyph, tostring(h.revision), h.status or "", hhmm(h.updated), (h.description and h.description ~= "") and ("  " .. h.description:sub(1, 40)) or "")
    end
  end
  if #lines == 0 then lines = { "(no Helm release for these manifests)" } end
  return lines, {}
end

local gitmarks -- the margin of your own edits, defined further down

local function revert(all)
  local buf = vim.api.nvim_get_current_buf()
  local list = hunks[buf]
  if not list or #list == 0 then return vim.notify("Nothing to put back here.", vim.log.levels.INFO) end
  local _, rel = info_of(buf)
  local old = baseline_lines(rel)
  local row = vim.api.nvim_win_get_cursor(0)[1]
  local picked = {}
  for _, h in ipairs(list) do
    if all or (row >= h.sb and row <= math.max(h.sb + h.cb - 1, h.sb)) then picked[#picked + 1] = h end
  end
  if #picked == 0 then return vim.notify("The cursor is not on a changed block.", vim.log.levels.INFO) end
  table.sort(picked, function(x, y) return x.sb > y.sb end) -- from the bottom, so the lines above keep their numbers
  for _, h in ipairs(picked) do
    local back = {}
    for i = h.sa, h.sa + h.ca - 1 do back[#back + 1] = old[i] end
    local start = h.cb > 0 and h.sb - 1 or h.sb
    vim.api.nvim_buf_set_lines(buf, start, start + h.cb, false, back)
  end
  inline(buf)
  if gitmarks then gitmarks(buf) end
  mark(buf)
end

_G.HmRestore = function() vim.schedule(function() revert(true) end) end -- the winbar button

local function toggle_before()
  shown = not shown
  inline(vim.api.nvim_get_current_buf())
end

vim.api.nvim_create_autocmd({ "BufReadPost", "BufEnter", "TextChanged", "InsertLeave" }, { callback = function(a) inline(a.buf) end })

-- ---- the margin: what you changed in this session, as in an IDE's git margin -------------------------------------------------------------------
-- Compared with the file as hm last wrote it (what the cluster had when you opened it, renewed while you have not touched it): green bar, a line
-- you added; blue bar, a line you changed; a red mark, lines you removed. The bars go when you put the lines back, and never mean anything else.

vim.api.nvim_set_hl(0, "HmGitAdd", { fg = "#7fd88f", bold = true })
vim.api.nvim_set_hl(0, "HmGitMod", { fg = "#92b3f4", bold = true })
vim.api.nvim_set_hl(0, "HmGitDel", { fg = "#e5738a", bold = true })
local gitns = vim.api.nvim_create_namespace("hm-git")
local session_hunks = {} -- buffer -> { { sa, ca, sb, cb, kind } }


gitmarks = function(buf)
  if not vim.api.nvim_buf_is_valid(buf) then return end
  vim.api.nvim_buf_clear_namespace(buf, gitns, 0, -1)
  session_hunks[buf] = nil
  vim.b[buf].hm_session = nil
  local info, rel = info_of(buf)
  if not info then return end
  local old = orig_lines(rel)
  if not old then return end
  local new = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  local list = vim.diff(table.concat(old, "\n") .. "\n", table.concat(new, "\n") .. "\n", { result_type = "indices", algorithm = "patience" })
  local add, mod, del = 0, 0, 0
  session_hunks[buf] = {}
  for _, h in ipairs(list) do
    local sa, ca, sb, cb = h[1], h[2], h[3], h[4]
    local kind = ca == 0 and "add" or (cb == 0 and "del" or "mod")
    table.insert(session_hunks[buf], { sa = sa, ca = ca, sb = sb, cb = cb, kind = kind })
    if kind == "del" then
      del = del + ca
      pcall(vim.api.nvim_buf_set_extmark, buf, gitns, math.max(sb, 1) - 1, 0, { sign_text = "\u{2582}", sign_hl_group = "HmGitDel", priority = 100 })
    else
      if kind == "add" then add = add + cb else mod = mod + cb end
      for r = sb, sb + cb - 1 do
        pcall(vim.api.nvim_buf_set_extmark, buf, gitns, r - 1, 0, { sign_text = "\u{258d}", sign_hl_group = kind == "add" and "HmGitAdd" or "HmGitMod", priority = 100 })
      end
    end
  end
  if #list > 0 then vim.b[buf].hm_session = { add, mod, del } end
  pcall(mark, buf) -- the bar above the file counts them
end

vim.api.nvim_create_autocmd({ "BufReadPost", "BufEnter", "TextChanged", "TextChangedI", "InsertLeave" }, { callback = function(a) gitmarks(a.buf) end })

local function session_hunk_at(buf, line)
  for _, h in ipairs(session_hunks[buf] or {}) do
    if h.kind == "del" then
      if line == math.max(h.sb, 1) then return h end
    elseif line >= h.sb and line <= h.sb + h.cb - 1 then
      return h
    end
  end
end

-- put your own edit back to what the file was
local function undo_session_hunk(buf, h)
  local _, rel = info_of(buf)
  local old = orig_lines(rel) or {}
  local back = {}
  for i = h.sa, h.sa + h.ca - 1 do back[#back + 1] = old[i] end
  local start = h.cb > 0 and h.sb - 1 or h.sb
  vim.api.nvim_buf_set_lines(buf, start, start + h.cb, false, back)
  gitmarks(buf)
end

-- ---- click on a bar: what this line is ----------------------------------------------------------------------------------------------------
-- The bars in the left margin say who wrote a line: green, the release itself (so the line is what the release deployed); orange, a hand.
-- A click on one opens a small window that says it in words: who wrote the field, when, and for a changed one what it was and what it is, with r to put it back.

local function line_story(buf, line)
  local info, rel = info_of(buf)
  if not info then return nil end
  local mark
  for _, m in ipairs(info.marks or {}) do if m.line == line then mark = m break end end
  local hunk
  for _, h in ipairs(hunks[buf] or {}) do
    if line >= h.sb and line <= math.max(h.sb + h.cb - 1, h.sb) then hunk = h break end
  end
  local text = vim.api.nvim_buf_get_lines(buf, line - 1, line, false)[1] or ""
  local field = vim.trim(text):gsub("^%- ", "")
  local out, styles = { " line " .. line .. "   " .. field, "" }, {}
  local function add(s, style) out[#out + 1] = s if style then styles[#out] = style end end
  -- what you changed here comes first: it is what the bar in the margin means
  local mine = session_hunk_at(buf, line)
  if mine then
    local old = orig_lines(rel) or {}
    local was, now = {}, {}
    for i = mine.sa, mine.sa + mine.ca - 1 do was[#was + 1] = vim.trim(old[i] or "") end
    for i = mine.sb, mine.sb + mine.cb - 1 do now[#now + 1] = vim.trim(vim.api.nvim_buf_get_lines(buf, i - 1, i, false)[1] or "") end
    add(({ add = "You added this", mod = "You changed this", del = "You removed this" })[mine.kind] .. " (not applied yet)", "HmSumTitle")
    add("")
    add("  was   " .. (#was > 0 and table.concat(was, " / ") or "(not there)"), "HmSumWas")
    add("  now   " .. (#now > 0 and table.concat(now, " / ") or "(removed)"), "HmSumNow")
    add("")
    add("  was = the file as it was when you opened it (or when the cluster last changed it).", "Comment")
    add("  r  puts it back      q  closes      Leave the editor with q to see the diff and apply it.", "Comment")
    return out, styles, "session", mine
  end
  if hunk then
    local old = baseline_lines(rel) or {}
    local was = {}
    for i = hunk.sa, hunk.sa + hunk.ca - 1 do was[#was + 1] = vim.trim(old[i] or "") end
    local now = {}
    for i = hunk.sb, hunk.sb + hunk.cb - 1 do now[#now + 1] = vim.trim(vim.api.nvim_buf_get_lines(buf, i - 1, i, false)[1] or "") end
    add(mark and ("Changed by hand: " .. mark.who .. ", " .. when(mark.time)) or "Differs from what it should be", "HmSumTitle")
    add("")
    add("  was   " .. (#was > 0 and table.concat(was, " / ") or "(not there)"), "HmSumWas")
    add("  now   " .. (#now > 0 and table.concat(now, " / ") or "(removed)"), "HmSumNow")
    add("")
    add("  \"was\" comes from " .. (info.baseline and info.baseline.label or "the data"), "Comment")
    add("  r  puts it back to what it was      q  closes", "Comment")
    return out, styles, "drift"
  end
  if mark and mark.created then
    add("Written when the object was created", "HmSumTitle")
    add("")
    add("  by " .. mark.who .. ", " .. when(mark.time))
    add("  Before that this object did not exist, so there is nothing earlier to compare with.", "Comment")
  elseif mark and mark.kind == "hand" then
    add("Written by hand: " .. mark.who .. ", " .. when(mark.time), "HmSumTitle")
    add("")
    add("  The value is the same as the one the release (or the last apply) has,", "Comment")
    add("  so nothing differs: it was written by hand, but it changes nothing.", "Comment")
  elseif mark then
    add("Written by the release" .. (info.release and (": " .. info.release) or ""), "HmSumTitle")
    add("")
    add("  by " .. mark.who .. ", " .. when(mark.time))
    add("  This line is what the release deployed. A green bar is NOT a change waiting to be", "Comment")
    add("  released: it only says the release wrote this field. Nothing differs from it.", "Comment")
  else
    add("Nobody's record on this line", "HmSumTitle")
    add("")
    add("  Set by the cluster itself (defaults and controllers), or part of a block.", "Comment")
  end
  return out, styles, nil
end

local function show_line_story(buf, line)
  local out, styles, revertible, mine = line_story(buf, line)
  if not out then return end
  -- the buttons, as the last line: Rollback (when there is something to put back) and Close
  local gap, b1, b2 = "  ", " \u{27f2} Rollback ", " \u{2715} Close "
  local row = ""
  local ranges = {}
  local col = vim.fn.strdisplaywidth(gap)
  row = gap
  if revertible then
    ranges.rollback = { col + 1, col + vim.fn.strdisplaywidth(b1) }
    row = row .. b1 .. gap
    col = col + vim.fn.strdisplaywidth(b1) + vim.fn.strdisplaywidth(gap)
  end
  ranges.close = { col + 1, col + vim.fn.strdisplaywidth(b2) }
  row = row .. b2
  out[#out + 1] = ""
  out[#out + 1] = row
  local fbuf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_lines(fbuf, 0, -1, false, out)
  vim.bo[fbuf].modifiable = false
  for i, style in pairs(styles) do vim.api.nvim_buf_add_highlight(fbuf, -1, style, i - 1, 0, -1) end
  vim.api.nvim_buf_add_highlight(fbuf, -1, "Title", 0, 0, -1)
  local last = #out - 1
  local byte = #gap
  if revertible then
    vim.api.nvim_buf_add_highlight(fbuf, -1, "HmButton", last, byte, byte + #b1)
    byte = byte + #b1 + #gap
  end
  vim.api.nvim_buf_add_highlight(fbuf, -1, "HmSumText", last, byte, byte + #b2)
  vim.api.nvim_buf_add_highlight(fbuf, -1, "CursorLine", last, byte, byte + #b2)
  local width = 24
  for _, l in ipairs(out) do width = math.max(width, vim.fn.strdisplaywidth(l) + 2) end
  vim.cmd("stopinsert") -- a click while typing leaves insert mode: the popup is about what is already there
  local win = vim.api.nvim_open_win(fbuf, true, {
    relative = "cursor", row = 1, col = 4, width = math.min(width, 96), height = #out, style = "minimal", border = "rounded", title = " what this line is ", title_pos = "left",
  })
  local function close() if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end end
  local function rollback()
    close()
    if revertible == "session" and mine then
      undo_session_hunk(buf, mine)
    else
      vim.api.nvim_win_set_cursor(0, { line, 0 })
      revert(false)
    end
  end
  vim.keymap.set("n", "q", close, { buffer = fbuf })
  vim.keymap.set("n", "<Esc>", close, { buffer = fbuf })
  -- a click on a button does what it says; a click elsewhere in the popup does nothing
  vim.keymap.set("n", "<LeftMouse>", function()
    local pos = vim.fn.getmousepos()
    if pos.winid ~= win then return close() end
    if pos.line == #out then
      if revertible and pos.wincol >= ranges.rollback[1] and pos.wincol <= ranges.rollback[2] then return rollback() end
      if pos.wincol >= ranges.close[1] and pos.wincol <= ranges.close[2] then return close() end
    end
  end, { buffer = fbuf })
  if revertible then vim.keymap.set("n", "r", rollback, { buffer = fbuf }) end
  vim.api.nvim_create_autocmd({ "BufLeave", "WinLeave" }, { buffer = fbuf, once = true, callback = close })
end

-- a click in the margin (the bars, the numbers) opens it, also while you type; anywhere else the mouse does what it always did
local function margin_click()
  local pos = vim.fn.getmousepos()
  local win = pos.winid
  if win and win > 0 and vim.api.nvim_win_is_valid(win) then
    local buf = vim.api.nvim_win_get_buf(win)
    local textoff = vim.fn.getwininfo(win)[1].textoff
    if info_of(buf) and vim.bo[buf].buftype == "" and pos.line > 0 and pos.wincol <= textoff then
      vim.schedule(function()
        pcall(vim.api.nvim_set_current_win, win)
        pcall(vim.api.nvim_win_set_cursor, win, { pos.line, 0 })
        show_line_story(buf, pos.line)
      end)
      return ""
    end
  end
  return "<LeftMouse>"
end
vim.keymap.set({ "n", "i" }, "<LeftMouse>", margin_click, { expr = true, desc = "click a bar: what this line is, with Rollback" })
vim.keymap.set("n", "<leader>i", function() show_line_story(vim.api.nvim_get_current_buf(), vim.api.nvim_win_get_cursor(0)[1]) end, { desc = "what this line is" })

-- ---- tabs, quitting, and putting the layout back ------------------------------------------------------------------------------

-- Closing a tab must not close a window: show another buffer (or an empty one) in the windows that show this one, then delete it.
close_tab = function(buf)
  buf = buf or vim.api.nvim_get_current_buf()
  local others = vim.tbl_filter(function(b)
    return b ~= buf and vim.bo[b].buflisted and vim.bo[b].buftype == "" and vim.api.nvim_buf_get_name(b) ~= ""
  end, vim.api.nvim_list_bufs())
  for _, w in ipairs(vim.fn.win_findbuf(buf)) do
    vim.api.nvim_win_call(w, function()
      if #others > 0 then vim.api.nvim_win_set_buf(w, others[#others]) else vim.cmd("enew") end
    end)
  end
  if vim.api.nvim_buf_is_valid(buf) and not pcall(vim.api.nvim_buf_delete, buf, {}) then
    vim.notify("unsaved changes: save with :w, or close and discard with :bd!", vim.log.levels.WARN)
  end
end

-- Leaving is one step. The sidebar and the panels are windows too, so a plain :q would close one window and leave the editor (and hm,
-- which waits for it) running; here q, :q, :wq, :x and ZZ all leave. With unsaved manifests it does NOT open a dialog (noice drew
-- vim.fn.confirm as an empty "Cmdline" box, so Enter picked the default, Stay, and the editor "threw you back"): it says what is unsaved,
-- and a second :q within five seconds leaves and discards. :wq saves and leaves.
local warned_at = 0
quit = function()
  local dirty = {}
  for _, b in ipairs(vim.api.nvim_list_bufs()) do
    if vim.bo[b].modified and vim.bo[b].buftype == "" then dirty[#dirty + 1] = "  " .. vim.fn.fnamemodify(vim.api.nvim_buf_get_name(b), ":t") end
  end
  if #dirty == 0 then return vim.cmd("qa") end
  if vim.uv.now() - warned_at < 5000 then return vim.cmd("qa!") end
  warned_at = vim.uv.now()
  vim.notify(("%d manifest(s) changed and not saved:\n%s\n\n:wq  save and leave\n:q again within 5 s  leave, nothing applied"):format(#dirty, table.concat(dirty, "\n")), vim.log.levels.WARN)
end
vim.api.nvim_create_user_command("HmQuit", quit, {})
vim.cmd([[
  cnoreabbrev <expr> q  (getcmdtype() ==# ':' && getcmdline() ==# 'q')  ? 'HmQuit' : 'q'
  cnoreabbrev <expr> wq (getcmdtype() ==# ':' && getcmdline() ==# 'wq') ? 'wqa'    : 'wq'
  cnoreabbrev <expr> x  (getcmdtype() ==# ':' && getcmdline() ==# 'x')  ? 'wqa'    : 'x'
  cnoreabbrev <expr> q! (getcmdtype() ==# ':' && getcmdline() ==# 'q!') ? 'qa!'    : 'q!'
]])
vim.keymap.set("n", "q", quit, { desc = "leave" }) -- the macro recorder is not what this editor is for
vim.keymap.set("n", "ZZ", "<cmd>wqa<cr>", { desc = "save everything and leave" })
vim.keymap.set("n", "ZQ", "<cmd>qa!<cr>", { desc = "discard and leave" })

-- Everything back where it was: one window for the file, the sidebar, the panels.
local function layout()
  vim.cmd("only")
  panels = {}
  if vim.fn.exists(":Neotree") == 2 then pcall(vim.cmd, "Neotree show left") end
  vim.cmd("wincmd p")
end
vim.api.nvim_create_user_command("HmLayout", layout, {})

-- ---- keys ---------------------------------------------------------------------------------------------------------------------

local map = vim.keymap.set
map("n", "<leader>e", "<cmd>Neotree toggle<cr>", { desc = "sidebar" })
map("n", "<Tab>", "<cmd>bnext<cr>", { desc = "next tab" })
map("n", "<S-Tab>", "<cmd>bprevious<cr>", { desc = "previous tab" })
map("n", "<leader>x", function() close_tab() end, { desc = "close tab" })
map("n", "<leader>l", layout, { desc = "put the layout back" })
map("n", "<leader>c", function() toggle_panel("CHANGES") end, { desc = "list of what differs, field by field" })
map("n", "<leader>o", function() toggle_panel("OUTLINE") end, { desc = "outline of this file" })
map("n", "<leader>v", function() toggle_panel("REVISIONS") end, { desc = "the release revisions" })
map("n", "<leader>d", toggle_before, { desc = "show or hide the old lines" })
map("n", "<leader>r", function() revert(false) end, { desc = "put this block back to the red line" })
map("n", "<leader>R", function() revert(true) end, { desc = "put every block back" })
map({ "n", "i" }, "<C-s>", "<cmd>write<cr>", { desc = "save" })
map("n", "<leader>w", "<cmd>write<cr>", { desc = "save" })
map("n", "<leader>q", quit, { desc = "leave" })
map("n", "<leader>?", function()
  vim.notify("SPACE e  sidebar\nTab / Shift-Tab  next / previous tab\nRed line = what it was, green = what it is. SPACE r puts a block back, SPACE R all, SPACE d hides the red\nSPACE x  close tab\nSPACE i  what this line is (a click on the margin does the same)\nSPACE l  put the layout back\nCtrl-s  save\n:wq  save everything and leave: hm shows the diff and asks before it applies\n:q  leave (asks about unsaved files)    :q!  leave, nothing applied", vim.log.levels.INFO)
end, { desc = "help" })

-- ---- live: the session follows the cluster ----------------------------------------------------------------------------------------------------
-- hm re-reads the cluster while this editor is open and rewrites the session: files appear, change or disappear, and the record next to it
-- (HM_META) says so. Here the record is watched; when it changes the open files are re-read (never one with unsaved edits), the tree, the panels
-- and the bar are redrawn, and what changed is said once. Fix an object in another window and it leaves the Drifted group here by itself.

vim.opt.autoread = true
local sync = { seq = meta and meta.seq or 0, mtime = nil, files = {} }
for file in pairs(meta and meta.files or {}) do sync.files[file] = true end

local function refresh_everything(added, removed)
  for _, b in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(b) and vim.bo[b].buftype == "" then
      local rel = relative(vim.api.nvim_buf_get_name(b))
      if rel then
        if not meta.files[rel] and not vim.bo[b].modified then
          -- it no longer differs from what it should be: its tab goes, so the editor never shows a file that is gone
          close_tab(b)
        elseif not vim.bo[b].modified then
          vim.cmd("silent! checktime " .. b)
          pcall(inline, b)
        end
        if vim.api.nvim_buf_is_valid(b) then pcall(mark, b) end
      end
    end
  end
  for _, p in pairs(panels) do if p.refresh and vim.api.nvim_win_is_valid(p.win) then pcall(p.refresh) end end
  pcall(function() require("neo-tree.sources.manager").refresh("filesystem") end)
  pcall(function() require("lualine").refresh() end)
  local parts = {}
  if #added > 0 then parts[#parts + 1] = ("+%d new"):format(#added) end
  if #removed > 0 then parts[#parts + 1] = ("%d resolved"):format(#removed) end
  if #parts > 0 then vim.notify("Changes updated: " .. table.concat(parts, ", "), vim.log.levels.INFO) end
end

local function reload_meta()
  local path = vim.env.HM_META
  if not path or path == "" then return end
  local stat = (vim.uv or vim.loop).fs_stat(path)
  if not stat then return end
  local stamp = stat.mtime.sec .. "." .. stat.mtime.nsec
  if stamp == sync.mtime then return end
  sync.mtime = stamp
  local f = io.open(path, "r")
  if not f then return end
  local ok, decoded = pcall(vim.json.decode, f:read("*a"))
  f:close()
  if not ok or type(decoded) ~= "table" or (decoded.seq or 0) == sync.seq then return end
  sync.seq = decoded.seq or 0
  local added, removed, now = {}, {}, {}
  for file in pairs(decoded.files or {}) do
    now[file] = true
    if not sync.files[file] then added[#added + 1] = file end
  end
  for file in pairs(sync.files) do if not now[file] then removed[#removed + 1] = file end end
  sync.files = now
  -- the tables the rest of this file reads are updated in place
  for k in pairs(meta) do meta[k] = nil end
  for k, v in pairs(decoded) do meta[k] = v end
  for k in pairs(groups) do groups[k] = nil end
  for _, g in ipairs(meta.groups or {}) do groups[g.dir] = g end
  vim.defer_fn(function() refresh_everything(added, removed) end, 250) -- hm removes files a moment after it writes the record
  for _, file in ipairs(meta.stale or {}) do
    local b = vim.fn.bufnr(real(ws) .. "/" .. file)
    if b > 0 and vim.bo[b].modified then
      vim.notify(file:match("([^/]+)$") .. " changed in the cluster after you opened it: save it and hm will refuse if it moved; :e! reloads the cluster's version.", vim.log.levels.WARN)
    end
  end
end

if meta and vim.env.HM_META then
  local timer = (vim.uv or vim.loop).new_timer()
  timer:start(1000, 1000, vim.schedule_wrap(function() pcall(reload_meta) end))
end

local user = vim.fn.stdpath("config") .. "/user.lua"
if (vim.uv or vim.loop).fs_stat(user) then dofile(user) end
