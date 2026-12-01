// SPDX-License-Identifier: Apache-2.0
// Copyright Authors of helmsman

package view

import (
	"fmt"
	"sort"
	"strings"

	"github.com/derailed/tcell/v2"
	"github.com/rsmrtk/helmsman/internal/ui/dialog"
)

// Errors used to pop a modal that covered the table. They are now a one-line toast in the flash bar: the table stays
// visible, the first line says what went wrong, and Shift-E opens the full text when there is more.

// toastMaxLen is the longest first line a toast shows before it is cut.
const toastMaxLen = 110

const expandKeyHint = " [Shift-E: details]"

// errorToast shows msg as a toast and remembers the full text for Shift-E.
func (a *App) errorToast(msg string) {
	msg = strings.TrimSpace(msg)
	if msg == "" {
		return
	}
	a.lastErr = msg
	first, rest, multi := strings.Cut(msg, "\n")
	first = strings.TrimSpace(first)
	cut := false
	if r := []rune(first); len(r) > toastMaxLen {
		first, cut = string(r[:toastMaxLen-1])+"…", true
	}
	if multi && strings.TrimSpace(rest) != "" || cut {
		first += expandKeyHint
	}
	a.Flash().Err(fmt.Errorf("%s", first))
}

// errorDetailsCmd opens the full text of the last toast error.
func (a *App) errorDetailsCmd(evt *tcell.EventKey) *tcell.EventKey {
	if a.lastErr == "" {
		return evt
	}
	d := a.Styles.Dialog()
	dialog.ShowError(&d, a.Content.Pages, a.lastErr)

	return nil
}

// didYouMean returns the closest known command to typed, or "" when nothing is near enough to be a typo.
func didYouMean(typed string, known []string) string {
	typed = strings.ToLower(typed)
	type cand struct {
		name string
		d    int
	}
	var cc []cand
	for _, k := range known {
		if k == "" {
			continue
		}
		cc = append(cc, cand{k, levenshtein(typed, strings.ToLower(k))})
	}
	if len(cc) == 0 {
		return ""
	}
	sort.SliceStable(cc, func(i, j int) bool {
		if cc[i].d != cc[j].d {
			return cc[i].d < cc[j].d
		}
		return len(cc[i].name) < len(cc[j].name)
	})
	limit := 1 + len(typed)/4
	if cc[0].d > limit {
		return ""
	}

	return cc[0].name
}

func levenshtein(a, b string) int {
	ra, rb := []rune(a), []rune(b)
	prev := make([]int, len(rb)+1)
	for j := range prev {
		prev[j] = j
	}
	for i := 1; i <= len(ra); i++ {
		cur := make([]int, len(rb)+1)
		cur[0] = i
		for j := 1; j <= len(rb); j++ {
			cost := 1
			if ra[i-1] == rb[j-1] {
				cost = 0
			}
			cur[j] = min(prev[j]+1, cur[j-1]+1, prev[j-1]+cost)
		}
		prev = cur
	}

	return prev[len(rb)]
}
