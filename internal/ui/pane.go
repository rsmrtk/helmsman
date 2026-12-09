// SPDX-License-Identifier: Apache-2.0
// Copyright Authors of helmsman

package ui

import (
	"github.com/derailed/tcell/v2"
	"github.com/derailed/tview"
)

// PaneFunc builds the text of the pane under a table. width and height are the inner size of the pane.
type PaneFunc func(width, height int) (title, body string)

// Pane sizes: off, then a share of the screen.
const (
	paneOff = iota
	paneNormal
	paneTall
	paneModes
)

type pane struct {
	fn   PaneFunc
	mode int
	view *tview.TextView
}

// SetPane installs the pane drawn under the table; nil removes it.
func (t *Table) SetPane(f PaneFunc) {
	if f == nil {
		t.pane = nil
		return
	}
	v := tview.NewTextView()
	v.SetDynamicColors(true)
	v.SetBorder(true)
	v.SetWrap(false)
	t.pane = &pane{fn: f, mode: paneNormal, view: v}
}

// HasPane tells whether a pane is installed.
func (t *Table) HasPane() bool {
	return t.pane != nil
}

// CyclePane switches the pane between off, normal and tall.
func (t *Table) CyclePane() {
	if t.pane != nil {
		t.pane.mode = (t.pane.mode + 1) % paneModes
	}
}

// PaneHeight returns how many rows the pane takes out of a screen that is total rows high.
func PaneHeight(mode, total int) int {
	if total < 16 {
		return 0 // too small to split: the table matters more
	}
	switch mode {
	case paneNormal:
		return max(8, total*45/100)
	case paneTall:
		return max(8, total*70/100)
	}

	return 0
}

// Draw shrinks the table to make room for the pane and draws both. The parent resets the rect to the full
// area on every frame, so the table keeps the shrunk one between frames and mouse clicks land on its rows.
func (t *Table) Draw(screen tcell.Screen) {
	if t.pane == nil {
		t.SelectTable.Table.Draw(screen)
		return
	}
	x, y, w, h := t.GetRect()
	ph := PaneHeight(t.pane.mode, h)
	if ph == 0 {
		t.SelectTable.Table.Draw(screen)
		return
	}
	t.SetRect(x, y, w, h-ph)
	t.SelectTable.Table.Draw(screen)

	title, body := t.pane.fn(w-2, ph-2)
	t.pane.view.SetTitle(title)
	t.pane.view.SetText(body)
	t.pane.view.ScrollToBeginning()
	t.pane.view.SetRect(x, y+h-ph, w, ph)
	t.pane.view.Draw(screen)
}
