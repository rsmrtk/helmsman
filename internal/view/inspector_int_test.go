// SPDX-License-Identifier: Apache-2.0
// Copyright Authors of helmsman

package view

import (
	"strings"
	"testing"

	"github.com/rsmrtk/helmsman/internal/model"
	"github.com/stretchr/testify/assert"
)

func TestRowFindings(t *testing.T) {
	uu := map[string]struct {
		kind  string
		cells map[string]string
		want  []string
		none  bool
	}{
		"scaled to zero": {"deployments", map[string]string{"VALID": "scaled to 0: no pods run", "READY": "0/0"}, []string{"scaled to 0"}, false},
		"zero zero":      {"deployments", map[string]string{"READY": "0/0"}, []string{"scaled to 0"}, false},
		"not all ready":  {"deployments", map[string]string{"READY": "1/3"}, []string{"ready 1 of 3"}, false},
		"crashing pod":   {"pods", map[string]string{"STATUS": "CrashLoopBackOff", "READY": "0/1", "RESTARTS": "7 (3m ago)"}, []string{"status CrashLoopBackOff", "restarted 7 times"}, false},
		"healthy":        {"pods", map[string]string{"STATUS": "Running", "READY": "1/1", "RESTARTS": "0"}, nil, true},
		"old revision":   {"replicasets", map[string]string{"DESIRED": "0", "READY": "0/0"}, []string{"old revision"}, false},
	}
	for k, u := range uu {
		t.Run(k, func(t *testing.T) {
			got := rowFindings(u.kind, u.cells)
			if u.none {
				assert.Empty(t, got)
				return
			}
			for _, w := range u.want {
				assert.Contains(t, joined(got), w)
			}
		})
	}
}

func joined(ss []string) string {
	out := ""
	for _, s := range ss {
		out += s + "\n"
	}
	return out
}

func TestCommandBar(t *testing.T) {
	hh := model.MenuHints{
		{Mnemonic: "y", Description: "YAML", Visible: true},
		{Mnemonic: "s", Description: "Scale", Visible: true},
		{Mnemonic: "r", Description: "Restart", Visible: true},
		{Mnemonic: "Ctrl-X", Description: "Hidden", Visible: false},
	}
	bar := commandBar("deployments", hh, true, 100)
	assert.Contains(t, bar, "<y> YAML")
	assert.Contains(t, bar, "<s> Scale")
	assert.NotContains(t, bar, "Hidden")
	assert.Contains(t, bar, "read-only")
	// the change keys sit after the "fix" label, the reading keys before it
	assert.Less(t, indexOf(bar, "<y> YAML"), indexOf(bar, "fix"))
	assert.Less(t, indexOf(bar, "fix"), indexOf(bar, "<s> Scale"))
	assert.NotContains(t, commandBar("deployments", hh, false, 100), "read-only")
}

func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}

func TestCommandBarShowsFixKeysEvenWhenReadOnlyHidesThem(t *testing.T) {
	bar := commandBar("deployments", model.MenuHints{{Mnemonic: "y", Description: "YAML", Visible: true}}, true, 100)
	assert.Contains(t, bar, "<s> Scale")
	assert.Contains(t, bar, "<r> Restart")
}

func TestCommandBarDropsKeysThatAreEverywhere(t *testing.T) {
	hh := model.MenuHints{
		{Mnemonic: "Ctrl-T", Description: "Next Theme", Visible: true},
		{Mnemonic: "1", Description: "ticketrush", Visible: true},
		{Mnemonic: "?", Description: "Help", Visible: true},
		{Mnemonic: "z", Description: "ReplicaSets", Visible: true},
	}
	bar := commandBar("deployments", hh, false, 100)
	assert.NotContains(t, bar, "Theme")
	assert.NotContains(t, bar, "ticketrush")
	assert.Contains(t, bar, "<z> ReplicaSets")
}

func TestCommandBarWraps(t *testing.T) {
	var hh model.MenuHints
	for _, k := range []string{"a", "b", "c", "d", "e", "f"} {
		hh = append(hh, model.MenuHint{Mnemonic: k, Description: "A fairly long description", Visible: true})
	}
	for _, l := range strings.Split(commandBar("pods", hh, false, 60), "\n") {
		assert.LessOrEqual(t, len([]rune(plain(l))), 90, "no line runs far past the pane width: %q", l)
	}
	assert.Greater(t, strings.Count(commandBar("pods", hh, false, 60), "\n"), 1)
}

func TestKubectlLines(t *testing.T) {
	got := strings.Join(kubectlLines("deployments", "ticketrush/inventory"), "\n")
	assert.Contains(t, got, "kubectl -n ticketrush scale deploy/inventory --replicas=1")
	assert.Contains(t, got, "rollout undo deploy/inventory")
	assert.Contains(t, strings.Join(kubectlLines("nodes", "ip-10-0-0-1"), "\n"), "describe node ip-10-0-0-1")
	assert.Contains(t, strings.Join(kubectlLines("pods", "ns/p"), "\n"), "logs p --previous")
}

func TestInspectedSkipsSecrets(t *testing.T) {
	_, ok := inspected["secrets"]
	assert.False(t, ok, "secret values must never be drawn into a pane")
}
