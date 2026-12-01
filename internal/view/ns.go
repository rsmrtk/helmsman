// SPDX-License-Identifier: Apache-2.0
// Copyright Authors of K9s

package view

import (
	"github.com/derailed/tcell/v2"
	"github.com/rsmrtk/helmsman/internal/client"
	"github.com/rsmrtk/helmsman/internal/model1"
	"github.com/rsmrtk/helmsman/internal/render"
	"github.com/rsmrtk/helmsman/internal/ui"
	"k8s.io/apimachinery/pkg/util/sets"
)

const (
	favNSIndicator     = "+"
	defaultNSIndicator = "(*)"
)

// Namespace represents a namespace viewer.
type Namespace struct {
	ResourceViewer
}

// NewNamespace returns a new viewer.
func NewNamespace(gvr *client.GVR) ResourceViewer {
	n := Namespace{
		ResourceViewer: NewBrowser(gvr),
	}
	n.GetTable().SetDecorateFn(n.decorate)
	n.GetTable().SetEnterFn(n.switchNs)
	n.AddBindKeysFn(n.bindKeys)

	return &n
}

func (n *Namespace) bindKeys(aa *ui.KeyActions) {
	aa.Bulk(ui.KeyMap{
		ui.KeyU: ui.NewKeyAction("Use", n.useNsCmd, true),
	})
}

func (n *Namespace) switchNs(app *App, _ ui.Tabular, _ *client.GVR, path string) {
	n.useNamespace(path)
	_, ns := client.Namespaced(path)
	// Reached through the nodes step (cluster -> nodes -> namespaces -> pods)? Then the pods are narrowed to the node
	// that was highlighted there; `all` (or no nodes step) keeps every pod of the namespace.
	if node := nodeChosenBefore(app); node != "" {
		app.Flash().Infof("Pods of node %s in namespace %s", node, ns)
		showPods(app, ns+"/", nil, "spec.nodeName="+node)
		return
	}
	app.gotoResource(client.PodGVR.String()+" "+ns, "", false, true)
}

// nodeChosenBefore returns the node highlighted on the nodes screen directly below the namespaces screen, or "" when
// the namespaces list was not opened from the nodes step or when the synthetic `all` row was chosen.
func nodeChosenBefore(app *App) string {
	prev, ok := app.Content.Previous().(*Node)
	if !ok || prev == nil {
		return ""
	}
	sel := prev.GetTable().GetSelectedItem()
	if sel == nodeAll {
		return ""
	}

	return sel
}

func (n *Namespace) useNsCmd(*tcell.EventKey) *tcell.EventKey {
	path := n.GetTable().GetSelectedItem()
	if path == "" {
		return nil
	}
	n.useNamespace(path)

	return nil
}

func (n *Namespace) useNamespace(fqn string) {
	_, ns := client.Namespaced(fqn)
	if client.CleanseNamespace(n.App().Config.ActiveNamespace()) == ns {
		return
	}
	if err := n.App().switchNS(ns); err != nil {
		n.App().Flash().Err(err)
		return
	}
	if err := n.App().Config.SetActiveNamespace(ns); err != nil {
		n.App().Flash().Err(err)
		return
	}
}

func (n *Namespace) decorate(td *model1.TableData) {
	if n.App().Conn() == nil || td.RowCount() == 0 {
		return
	}
	// checks if all ns is in the list if not add it.
	if _, ok := td.FindRow(client.NamespaceAll); !ok {
		td.AddRow(model1.RowEvent{
			Kind: model1.EventUnchanged,
			Row: model1.Row{
				ID:     client.NamespaceAll,
				Fields: model1.Fields{render.AllRowLabel, "Active", "", "", ""},
			},
		},
		)
	}

	var (
		favs     = sets.New(n.App().Config.FavNamespaces()...)
		activeNS = n.App().Config.ActiveNamespace()
	)
	td.RowsRange(func(i int, re model1.RowEvent) bool {
		_, n := client.Namespaced(re.Row.ID)
		if favs.Has(n) {
			re.Row.Fields[0] += favNSIndicator
		}
		if n == activeNS {
			re.Row.Fields[0] += defaultNSIndicator
		}
		re.Kind = model1.EventUnchanged
		td.SetRow(i, re)
		return true
	})
}
