// SPDX-License-Identifier: Apache-2.0
// Copyright Authors of helmsman

package view

import (
	"fmt"
	"slices"
	"strings"

	"github.com/derailed/tcell/v2"
	"github.com/derailed/tview"
	"github.com/rsmrtk/helmsman/internal/ui"
	"github.com/sahilm/fuzzy"
)

const (
	commandsPage  = "commands"
	commandsWidth = 58
	commandsRows  = 10 // visible list rows; the rest scrolls
	commandsTop   = 8  // rows under the header, so the table below stays visible
)

type commandItem struct {
	key, desc string
	featured  bool
	run       ui.ActionHandler
	key2      tcell.Key
}

// commandItems lists every command of the current view and the app-wide ones, one line each.
func (a *App) commandItems() []commandItem {
	seen := map[tcell.Key]bool{}
	var items []commandItem
	add := func(aa *ui.KeyActions) {
		if aa == nil {
			return
		}
		aa.Range(func(k tcell.Key, ka ui.KeyAction) {
			name, ok := tcell.KeyNames[k]
			if !ok || ka.Description == "" || seen[k] || k == ui.KeyHelp || !ka.Opts.Visible {
				return
			}
			seen[k] = true
			items = append(items, commandItem{
				key: ui.ToMnemonic(name), desc: ka.Description, run: ka.Action, key2: k,
				featured: slices.Contains(ui.FeaturedKeys(), strings.ToLower(name)),
			})
		})
	}
	if top, ok := a.Content.Top().(interface{ Actions() *ui.KeyActions }); ok {
		add(top.Actions())
	}
	add(a.GetActions())
	// the header's own keys first, then everything else A to Z
	slices.SortStableFunc(items, func(x, y commandItem) int {
		if x.featured != y.featured {
			if x.featured {
				return -1
			}
			return 1
		}
		return strings.Compare(strings.ToLower(x.desc), strings.ToLower(y.desc))
	})

	return items
}

// moreCmd opens the `<?> more` popup: a searchable list of every command, as a pop-up over the table. Enter runs
// the highlighted command, Esc closes.
func (a *App) moreCmd(evt *tcell.EventKey) *tcell.EventKey {
	if evt != nil && evt.Rune() == '?' && a.Prompt().InCmdMode() {
		return evt
	}
	if a.Content.Pages.HasPage(commandsPage) {
		a.Content.Pages.RemovePage(commandsPage)
		return nil
	}
	var (
		items  = a.commandItems()
		shown  = items
		styles = a.Styles
		accent = styles.Frame().Border.FocusColor.Color()
		input  = tview.NewInputField()
		list   = tview.NewList()
		labels = make([]string, len(items))
	)
	keyW := 0
	for _, it := range items {
		keyW = max(keyW, len(it.key))
	}
	label := func(it commandItem) string { return fmt.Sprintf(" %-*s  %s", keyW, it.key, it.desc) }
	for i, it := range items {
		labels[i] = it.key + " " + it.desc
	}

	input.SetLabel(" ⌕ ").SetLabelColor(accent)
	input.SetFieldBackgroundColor(styles.BgColor()).SetFieldTextColor(styles.FgColor())
	input.SetBackgroundColor(styles.BgColor())
	list.ShowSecondaryText(false).SetHighlightFullLine(true)
	list.SetMainTextColor(styles.FgColor()).SetBackgroundColor(styles.BgColor())
	list.SetSelectedBackgroundColor(accent).SetSelectedTextColor(styles.BgColor())

	refill := func(q string) {
		list.Clear()
		shown = shown[:0:0]
		if q == "" {
			shown = items
		} else {
			for _, m := range fuzzy.Find(q, labels) {
				shown = append(shown, items[m.Index])
			}
		}
		for _, it := range shown {
			list.AddItem(tview.Escape(label(it)), "", 0, nil)
		}
	}
	refill("")

	closePopup := func() { a.Content.Pages.RemovePage(commandsPage) }
	choose := func() {
		i := list.GetCurrentItem()
		if i < 0 || i >= len(shown) {
			return
		}
		it := shown[i]
		closePopup()
		if it.run != nil {
			it.run(tcell.NewEventKey(it.key2, rune(it.key2), tcell.ModNone))
		}
	}
	input.SetChangedFunc(refill)
	input.SetInputCapture(func(e *tcell.EventKey) *tcell.EventKey {
		switch e.Key() {
		case tcell.KeyEscape:
			closePopup()
			return nil
		case tcell.KeyEnter:
			choose()
			return nil
		case tcell.KeyDown, tcell.KeyCtrlN, tcell.KeyTab:
			list.SetCurrentItem(min(list.GetCurrentItem()+1, max(list.GetItemCount()-1, 0)))
			return nil
		case tcell.KeyUp, tcell.KeyCtrlK, tcell.KeyBacktab:
			list.SetCurrentItem(max(list.GetCurrentItem()-1, 0))
			return nil
		default:
			return e
		}
	})

	footer := tview.NewTextView().SetDynamicColors(true).SetTextAlign(tview.AlignCenter)
	footer.SetBackgroundColor(styles.BgColor())
	footer.SetText("[::d]↑↓ choose  ·  Enter run  ·  Esc close[::-]")

	body := tview.NewFlex().SetDirection(tview.FlexRow)
	body.AddItem(input, 1, 0, true)
	body.AddItem(list, commandsRows, 0, false)
	body.AddItem(footer, 1, 0, false)
	body.SetBorder(true).SetBorderColor(accent).SetTitleColor(accent)
	body.SetTitle(" Commands ")
	body.SetBackgroundColor(styles.BgColor())
	height := min(commandsRows, max(len(items), 1)) + 4
	if len(items) < commandsRows {
		body.ResizeItem(list, max(len(items), 1), 0)
	}

	// A small window in the upper middle, drawn straight onto the screen: no full-size spacer boxes, because those
	// repaint their whole area and would blank the table behind the window.
	win := &floatingWindow{Box: tview.NewBox(), body: body, width: commandsWidth, height: height, top: commandsTop}
	win.SetBackgroundColor(tcell.ColorDefault)

	a.Content.Pages.AddPage(commandsPage, win, false, true)
	a.SetFocus(win)

	return nil
}

// floatingWindow draws body at a fixed size, centred horizontally, and nothing else.
type floatingWindow struct {
	*tview.Box
	body               tview.Primitive
	width, height, top int
}

func (f *floatingWindow) Draw(screen tcell.Screen) {
	sw, sh := screen.Size()
	w := min(f.width, sw)
	h := min(f.height, max(sh-f.top, 3))
	f.body.SetRect((sw-w)/2, f.top, w, h)
	f.body.Draw(screen)
}

func (f *floatingWindow) Focus(delegate func(p tview.Primitive)) { delegate(f.body) }

func (f *floatingWindow) HasFocus() bool { return f.body.HasFocus() }

func (f *floatingWindow) InputHandler() func(*tcell.EventKey, func(p tview.Primitive)) {
	return f.body.InputHandler()
}

func (f *floatingWindow) MouseHandler() func(tview.MouseAction, *tcell.EventMouse, func(p tview.Primitive)) (bool, tview.Primitive) {
	return f.body.MouseHandler()
}
