package ui

import (
	"testing"

	"github.com/rsmrtk/helmsman/internal/model"
	"github.com/stretchr/testify/assert"
)

func TestFeaturedKeepsShortListAndMore(t *testing.T) {
	var keys []string
	for _, h := range featured(model.MenuHints{
		{Mnemonic: "0", Description: "all", Visible: true},
		{Mnemonic: "y", Description: "YAML", Visible: true},
		{Mnemonic: "ctrl-k", Description: "Kill", Visible: true},
		{Mnemonic: "p", Description: "Port-Forward", Visible: true},
		{Mnemonic: "t", Description: "Transfer", Visible: true},
	}) {
		keys = append(keys, h.Mnemonic)
	}
	assert.Equal(t, []string{"0", "y", "p", "?"}, keys)
}

func TestFeaturedLeavesPlainViewsAlone(t *testing.T) {
	hh := model.MenuHints{{Mnemonic: "esc", Description: "Back", Visible: true}}
	assert.Equal(t, hh, featured(hh))
}
