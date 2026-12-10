-- rsmrtk: the palette of the hm "rsmrtk" theme (helmsman/ot/src/themes/rsmrtk.json), dark only.
-- Solid #04060a background by default; `vim.g.rsmrtk_transparent = true` keeps the terminal's own instead.
local transparent = vim.g.rsmrtk_transparent == true

-- hm's editor sets its own Hm* groups before the scheme loads: clearing everything would wipe them
if not vim.g.hm_editor then
  vim.cmd 'highlight clear'
  if vim.fn.exists 'syntax_on' == 1 then vim.cmd 'syntax reset' end
end
vim.o.termguicolors = true
vim.o.background = 'dark'
vim.g.colors_name = 'rsmrtk'

local c = {
  bg = '#04060a', panel = '#04060a', element = '#0d1119', s4 = '#282828', s5 = '#323232', s6 = '#3c3c3c',
  border = '#484848', border2 = '#606060', muted = '#808080', text = '#eeeeee',
  blue = '#92b3f4', blue2 = '#b4cbf8', purple = '#c792ea', lilac = '#b79df0', red = '#e5738a',
  green = '#7fd88f', cyan = '#56b6c2', teal = '#4fd6be', pink = '#e58fb0',
  add_bg = '#1b2b34', del_bg = '#2d1f26', change_bg = '#1e2433', diff_del = '#c53b53', ctx = '#828bb8',
}
local bg = transparent and "NONE" or c.bg
local panel = transparent and 'NONE' or c.panel

local function hl(group, spec) vim.api.nvim_set_hl(0, group, spec) end

local groups = {
  -- editor chrome
  Normal = { fg = c.text, bg = bg }, NormalNC = { fg = c.text, bg = bg }, NormalFloat = { fg = c.text, bg = c.panel },
  FloatBorder = { fg = c.border2, bg = c.panel }, FloatTitle = { fg = c.blue, bg = c.panel, bold = true },
  SignColumn = { bg = bg }, FoldColumn = { fg = c.muted, bg = bg }, Folded = { fg = c.blue, bg = c.element },
  LineNr = { fg = c.border2 }, CursorLineNr = { fg = c.blue, bold = true }, CursorLine = { bg = c.element },
  CursorColumn = { bg = c.element }, ColorColumn = { bg = c.element },
  Visual = { bg = '#2a3a5c' }, VisualNOS = { bg = '#2a3a5c' }, Search = { fg = c.bg, bg = c.lilac },
  IncSearch = { fg = c.bg, bg = c.blue }, CurSearch = { fg = c.bg, bg = c.blue }, Substitute = { fg = c.bg, bg = c.red },
  MatchParen = { fg = c.blue2, bg = c.s5, bold = true }, Cursor = { fg = c.bg, bg = c.text },
  Whitespace = { fg = c.s5 }, NonText = { fg = c.s6 }, EndOfBuffer = { fg = bg == 'NONE' and c.s6 or c.bg },
  SpecialKey = { fg = c.s6 }, Conceal = { fg = c.muted }, Directory = { fg = c.blue },
  VertSplit = { fg = c.border }, WinSeparator = { fg = c.border }, Title = { fg = c.blue, bold = true },
  Pmenu = { fg = c.text, bg = c.panel }, PmenuSel = { fg = c.text, bg = '#2a3a5c' }, PmenuSbar = { bg = c.element },
  PmenuThumb = { bg = c.border2 }, WildMenu = { fg = c.bg, bg = c.blue },
  StatusLine = { fg = c.text, bg = panel }, StatusLineNC = { fg = c.muted, bg = panel },
  TabLine = { fg = c.muted, bg = panel }, TabLineSel = { fg = c.text, bg = c.element, bold = true }, TabLineFill = { bg = panel },
  WinBar = { fg = c.text, bg = bg }, WinBarNC = { fg = c.muted, bg = bg },
  MsgArea = { fg = c.text }, ModeMsg = { fg = c.blue, bold = true }, MoreMsg = { fg = c.green }, Question = { fg = c.blue },
  ErrorMsg = { fg = c.red }, WarningMsg = { fg = c.lilac },

  -- syntax
  Comment = { fg = c.muted, italic = true }, Constant = { fg = c.purple }, String = { fg = c.green },
  Character = { fg = c.green }, Number = { fg = c.purple }, Boolean = { fg = c.purple }, Float = { fg = c.purple },
  Identifier = { fg = c.pink }, Function = { fg = c.blue }, Statement = { fg = c.purple }, Conditional = { fg = c.purple },
  Repeat = { fg = c.purple }, Label = { fg = c.purple }, Operator = { fg = c.cyan }, Keyword = { fg = c.purple, italic = true },
  Exception = { fg = c.purple }, PreProc = { fg = c.cyan }, Include = { fg = c.purple }, Define = { fg = c.purple },
  Macro = { fg = c.cyan }, PreCondit = { fg = c.cyan }, Type = { fg = c.teal }, StorageClass = { fg = c.purple },
  Structure = { fg = c.teal }, Typedef = { fg = c.teal }, Special = { fg = c.blue2 }, SpecialChar = { fg = c.blue2 },
  Tag = { fg = c.blue }, Delimiter = { fg = c.text }, SpecialComment = { fg = c.muted, italic = true },
  Debug = { fg = c.red }, Underlined = { underline = true }, Error = { fg = c.red }, Todo = { fg = c.bg, bg = c.lilac, bold = true },

  -- treesitter
  ['@variable'] = { fg = c.pink }, ['@variable.builtin'] = { fg = c.red, italic = true },
  ['@variable.parameter'] = { fg = c.pink, italic = true }, ['@variable.member'] = { fg = c.blue2 },
  ['@property'] = { fg = c.blue2 }, ['@field'] = { fg = c.blue2 }, ['@parameter'] = { fg = c.pink, italic = true },
  ['@constant'] = { fg = c.purple }, ['@constant.builtin'] = { fg = c.purple }, ['@constant.macro'] = { fg = c.cyan },
  ['@module'] = { fg = c.blue2 }, ['@namespace'] = { fg = c.blue2 }, ['@string'] = { fg = c.green },
  ['@string.escape'] = { fg = c.cyan }, ['@string.regexp'] = { fg = c.cyan }, ['@string.special'] = { fg = c.cyan },
  ['@character'] = { fg = c.green }, ['@number'] = { fg = c.purple }, ['@boolean'] = { fg = c.purple },
  ['@type'] = { fg = c.teal }, ['@type.builtin'] = { fg = c.teal, italic = true }, ['@type.definition'] = { fg = c.teal },
  ['@attribute'] = { fg = c.cyan }, ['@function'] = { fg = c.blue }, ['@function.builtin'] = { fg = c.blue },
  ['@function.call'] = { fg = c.blue }, ['@function.method'] = { fg = c.blue }, ['@function.method.call'] = { fg = c.blue },
  ['@constructor'] = { fg = c.teal }, ['@operator'] = { fg = c.cyan }, ['@keyword'] = { fg = c.purple, italic = true },
  ['@keyword.function'] = { fg = c.purple }, ['@keyword.return'] = { fg = c.purple }, ['@keyword.operator'] = { fg = c.cyan },
  ['@keyword.import'] = { fg = c.purple }, ['@punctuation'] = { fg = c.text }, ['@punctuation.bracket'] = { fg = c.text },
  ['@punctuation.delimiter'] = { fg = c.text }, ['@comment'] = { fg = c.muted, italic = true },
  ['@comment.todo'] = { fg = c.bg, bg = c.lilac }, ['@comment.warning'] = { fg = c.bg, bg = c.lilac },
  ['@comment.error'] = { fg = c.bg, bg = c.red }, ['@comment.note'] = { fg = c.bg, bg = c.cyan },
  ['@tag'] = { fg = c.blue }, ['@tag.attribute'] = { fg = c.purple, italic = true }, ['@tag.delimiter'] = { fg = c.muted },
  ['@markup.heading'] = { fg = c.blue, bold = true }, ['@markup.strong'] = { fg = c.purple, bold = true },
  ['@markup.italic'] = { fg = c.lilac, italic = true }, ['@markup.link'] = { fg = c.blue },
  ['@markup.link.url'] = { fg = c.cyan, underline = true }, ['@markup.raw'] = { fg = c.green },
  ['@markup.list'] = { fg = c.blue }, ['@markup.quote'] = { fg = c.teal, italic = true },

  -- yaml (vim syntax and treesitter), coloured like the author's own editor: blue keys, purple italic plain values, mint quoted strings
  yamlBlockMappingKey = { fg = c.blue }, yamlFlowMappingKey = { fg = c.blue }, yamlKeyValueDelimiter = { fg = '#6f86b8' },
  yamlPlainScalar = { fg = c.purple, italic = true }, yamlFlowString = { fg = '#80e0c0' }, yamlInteger = { fg = c.purple, italic = true },
  yamlFloat = { fg = c.purple, italic = true }, yamlConstant = { fg = c.purple, italic = true }, yamlBlockCollectionItemStart = { fg = c.blue, bold = true },
  yamlAnchor = { fg = c.red }, yamlAlias = { fg = c.red }, yamlNodeTag = { fg = c.teal }, yamlDocumentStart = { fg = c.muted },
  yamlFlowIndicator = { fg = c.blue }, yamlBlockScalarHeader = { fg = c.lilac },
  ['@string.yaml'] = { fg = c.purple, italic = true }, ['@property.yaml'] = { fg = c.blue }, ['@boolean.yaml'] = { fg = c.purple, italic = true },
  ['@number.yaml'] = { fg = c.purple, italic = true }, ['@punctuation.special.yaml'] = { fg = c.blue },
  ['@punctuation.delimiter.yaml'] = { fg = '#6f86b8' }, ['@label.yaml'] = { fg = c.red },

  -- diagnostics and LSP
  DiagnosticError = { fg = c.red }, DiagnosticWarn = { fg = c.lilac }, DiagnosticInfo = { fg = c.cyan },
  DiagnosticHint = { fg = c.teal }, DiagnosticOk = { fg = c.green },
  DiagnosticUnderlineError = { undercurl = true, sp = c.red }, DiagnosticUnderlineWarn = { undercurl = true, sp = c.lilac },
  DiagnosticUnderlineInfo = { undercurl = true, sp = c.cyan }, DiagnosticUnderlineHint = { undercurl = true, sp = c.teal },
  DiagnosticVirtualTextError = { fg = c.red, bg = c.del_bg }, DiagnosticVirtualTextWarn = { fg = c.lilac, bg = c.change_bg },
  DiagnosticVirtualTextInfo = { fg = c.cyan, bg = c.change_bg }, DiagnosticVirtualTextHint = { fg = c.teal, bg = c.add_bg },
  LspReferenceText = { bg = c.s5 }, LspReferenceRead = { bg = c.s5 }, LspReferenceWrite = { bg = c.s5, underline = true },
  LspInlayHint = { fg = c.border2, bg = c.element }, LspSignatureActiveParameter = { fg = c.blue, bold = true },

  -- diff and git
  DiffAdd = { bg = c.add_bg }, DiffDelete = { fg = c.diff_del, bg = c.del_bg }, DiffChange = { bg = c.change_bg },
  DiffText = { bg = '#2a3a5c' }, Added = { fg = c.teal }, Removed = { fg = c.diff_del }, Changed = { fg = c.blue },
  GitSignsAdd = { fg = c.teal }, GitSignsChange = { fg = c.blue }, GitSignsDelete = { fg = c.diff_del },

  -- telescope
  TelescopeNormal = { fg = c.text, bg = c.panel }, TelescopeBorder = { fg = c.border2, bg = c.panel },
  TelescopePromptNormal = { fg = c.text, bg = c.element }, TelescopePromptBorder = { fg = c.element, bg = c.element },
  TelescopePromptTitle = { fg = c.bg, bg = c.blue, bold = true }, TelescopePreviewTitle = { fg = c.bg, bg = c.green, bold = true },
  TelescopeResultsTitle = { fg = c.bg, bg = c.purple, bold = true }, TelescopeSelection = { bg = '#2a3a5c' },
  TelescopeMatching = { fg = c.blue2, bold = true }, TelescopePromptPrefix = { fg = c.blue },

  -- neo-tree
  NeoTreeNormal = { fg = c.text, bg = panel }, NeoTreeNormalNC = { fg = c.text, bg = panel },
  NeoTreeDirectoryName = { fg = c.blue }, NeoTreeDirectoryIcon = { fg = c.blue }, NeoTreeRootName = { fg = c.purple, bold = true },
  NeoTreeIndentMarker = { fg = c.s6 }, NeoTreeGitAdded = { fg = c.teal }, NeoTreeGitModified = { fg = c.blue },
  NeoTreeGitDeleted = { fg = c.diff_del }, NeoTreeGitUntracked = { fg = c.lilac }, NeoTreeGitConflict = { fg = c.red },
  NeoTreeDotfile = { fg = c.muted }, NeoTreeFileNameOpened = { fg = c.blue2 },

  -- completion (nvim-cmp)
  CmpItemAbbr = { fg = c.text }, CmpItemAbbrMatch = { fg = c.blue, bold = true }, CmpItemAbbrMatchFuzzy = { fg = c.blue },
  CmpItemAbbrDeprecated = { fg = c.muted, strikethrough = true }, CmpItemMenu = { fg = c.muted },
  CmpItemKindFunction = { fg = c.blue }, CmpItemKindMethod = { fg = c.blue }, CmpItemKindVariable = { fg = c.pink },
  CmpItemKindKeyword = { fg = c.purple }, CmpItemKindSnippet = { fg = c.cyan }, CmpItemKindClass = { fg = c.teal },
  CmpItemKindField = { fg = c.blue2 }, CmpItemKindProperty = { fg = c.blue2 }, CmpItemKindText = { fg = c.green },

  -- bufferline, indent guides, alpha
  BufferLineFill = { bg = bg }, IblIndent = { fg = c.s5 }, IblScope = { fg = c.border2 },
  AlphaHeader = { fg = c.blue }, AlphaButtons = { fg = c.purple }, AlphaShortcut = { fg = c.blue2 }, AlphaFooter = { fg = c.muted },
}

for group, spec in pairs(groups) do hl(group, spec) end

vim.g.terminal_color_0 = c.element; vim.g.terminal_color_8 = c.border2
vim.g.terminal_color_1 = c.red; vim.g.terminal_color_9 = c.red
vim.g.terminal_color_2 = c.green; vim.g.terminal_color_10 = c.green
vim.g.terminal_color_3 = c.lilac; vim.g.terminal_color_11 = c.lilac
vim.g.terminal_color_4 = c.blue; vim.g.terminal_color_12 = c.blue2
vim.g.terminal_color_5 = c.purple; vim.g.terminal_color_13 = c.pink
vim.g.terminal_color_6 = c.cyan; vim.g.terminal_color_14 = c.teal
vim.g.terminal_color_7 = c.text; vim.g.terminal_color_15 = '#ffffff'
