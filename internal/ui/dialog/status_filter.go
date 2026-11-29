// SPDX-License-Identifier: Apache-2.0
// Copyright Authors of K9s

package dialog

import (
	"fmt"

	"github.com/derailed/tcell/v2"
	"github.com/derailed/tview"
	"github.com/rsmrtk/helmsman/internal/config"
	"github.com/rsmrtk/helmsman/internal/ui"
)

const statusFilterKey = "statusFilter"

// StatusOption is one pod status offered by the status filter.
type StatusOption struct {
	Name  string
	Count int
	Color tcell.Color
}

// ShowStatusFilter opens a small multi-select list of pod statuses. The first
// row is "All". Enter or Space toggles a row, the filter applies at once
// through apply, Esc or v closes the list. selected is nil for all statuses.
func ShowStatusFilter(styles *config.Dialog, pages *ui.Pages, opts []StatusOption, selected map[string]bool, apply func(map[string]bool)) {
	sel := make(map[string]bool, len(selected))
	for k, v := range selected {
		if v {
			sel[k] = true
		}
	}

	list := tview.NewList()
	list.ShowSecondaryText(false)
	list.SetSelectedTextColor(styles.ButtonFocusFgColor.Color())
	list.SetSelectedBackgroundColor(styles.ButtonFocusBgColor.Color())

	label := func(i int) string {
		if i == 0 {
			mark := " "
			if len(sel) == 0 {
				mark = "✓"
			}
			return fmt.Sprintf("%s All", mark)
		}
		o := opts[i-1]
		mark := " "
		if sel[o.Name] {
			mark = "✓"
		}

		return fmt.Sprintf("%s [#%06x::b]●[-::-] %s %d", mark, o.Color.TrueColor().Hex(), tview.Escape(o.Name), o.Count)
	}
	redraw := func() {
		for i := 0; i <= len(opts); i++ {
			list.SetItemText(i, label(i), "")
		}
	}
	for i := 0; i <= len(opts); i++ {
		list.AddItem(label(i), "", 0, nil)
	}

	toggle := func(i int) {
		switch {
		case i == 0:
			sel = map[string]bool{}
		case len(sel) == 0:
			sel = map[string]bool{opts[i-1].Name: true}
		case sel[opts[i-1].Name]:
			delete(sel, opts[i-1].Name)
		default:
			sel[opts[i-1].Name] = true
		}
		redraw()
		apply(sel)
	}

	modal := ui.NewModalList("<status>", list)
	close := func() { pages.RemovePage(statusFilterKey) }
	modal.SetDoneFunc(func(i int, _ string) {
		if i < 0 {
			close()
			return
		}
		toggle(i)
	})
	list.SetInputCapture(func(evt *tcell.EventKey) *tcell.EventKey {
		switch {
		case evt.Key() == tcell.KeyRune && evt.Rune() == ' ':
			toggle(list.GetCurrentItem())
			return nil
		case evt.Key() == tcell.KeyRune && (evt.Rune() == 'v' || evt.Rune() == 'q'):
			close()
			return nil
		case evt.Key() == tcell.KeyRune && evt.Rune() == 'j':
			return tcell.NewEventKey(tcell.KeyDown, 0, tcell.ModNone)
		case evt.Key() == tcell.KeyRune && evt.Rune() == 'k':
			return tcell.NewEventKey(tcell.KeyUp, 0, tcell.ModNone)
		}
		return evt
	})

	pages.AddPage(statusFilterKey, modal, false, false)
	pages.ShowPage(statusFilterKey)
}
