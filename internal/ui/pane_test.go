// SPDX-License-Identifier: Apache-2.0
// Copyright Authors of helmsman

package ui_test

import (
	"strings"
	"testing"

	"github.com/derailed/tcell/v2"
	"github.com/rsmrtk/helmsman/internal/client"
	"github.com/rsmrtk/helmsman/internal/ui"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPaneHeight(t *testing.T) {
	assert.Equal(t, 0, ui.PaneHeight(0, 50), "off")
	assert.Equal(t, 0, ui.PaneHeight(1, 12), "a small screen keeps the table whole")
	assert.Equal(t, 22, ui.PaneHeight(1, 50))
	assert.Greater(t, ui.PaneHeight(2, 50), ui.PaneHeight(1, 50))
}

func TestTableDrawsPane(t *testing.T) {
	screen := tcell.NewSimulationScreen("UTF-8")
	require.NoError(t, screen.Init())
	screen.SetSize(80, 40)

	tb := ui.NewTable(client.PodGVR)
	tb.SetPane(func(_, _ int) (string, string) { return " the-title ", "the-body" })
	tb.SetRect(0, 0, 80, 40)
	tb.Draw(screen)
	screen.Show()

	cells, w, h := screen.GetContents()
	var all strings.Builder
	for i := 0; i < w*h; i++ {
		all.WriteString(string(cells[i].Runes))
	}
	assert.Contains(t, all.String(), "the-title")
	assert.Contains(t, all.String(), "the-body")

	_, _, _, th := tb.GetRect()
	assert.Less(t, th, 40, "the table gives rows to the pane")

	tb.CyclePane()
	tb.CyclePane() // off
	tb.SetRect(0, 0, 80, 40)
	tb.Draw(screen)
	_, _, _, th = tb.GetRect()
	assert.Equal(t, 40, th, "pane off: the table takes everything")
}
