// SPDX-License-Identifier: Apache-2.0
// Copyright Authors of helmsman

package view

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/derailed/tcell/v2"
	"github.com/rsmrtk/helmsman/internal"
	"github.com/rsmrtk/helmsman/internal/client"
	"github.com/rsmrtk/helmsman/internal/model"
	"github.com/rsmrtk/helmsman/internal/ui"
)

// The inspector is the pane under a workload table: where you are in the hierarchy, what looks wrong with
// the selected row, the keys that act on it, and its YAML. It follows the selection, so each step down
// (deployment, replica set, pod) shows the object you are about to open without opening it.

const inspectorTTL = 10 * time.Second

// inspected lists the kinds that get a pane. Secrets are left out on purpose: their YAML holds the values.
var inspected = map[string]string{
	"deployments":  "Deployment: owns ReplicaSets, one per revision. Enter goes to them, Shift-P straight to the pods.\nKubernetes counts 0/0 as healthy: compare READY with what you expect to run.",
	"replicasets":  "ReplicaSet: one revision of the pod template. The one with DESIRED above 0 is live; older ones are rollback targets.\nEnter shows its pods.",
	"pods":         "Pod: the unit that actually runs. Read STATUS, READY and RESTARTS first.\nEnter opens its actions, l logs, Shift-L previous logs, d describe.",
	"statefulsets": "StatefulSet: pods with stable names and disks, created one by one. Enter shows its pods.",
	"daemonsets":   "DaemonSet: one pod per node. DESIRED is the node count, so compare it with READY.",
	"services":     "Service: a stable name in front of pods chosen by a selector. No endpoints means no pod matches or none is ready.",
	"nodes":        "Node: a machine. Pods listed under it share its CPU, memory and disk.",
	"jobs":         "Job: runs pods until they complete.",
	"cronjobs":     "CronJob: creates Jobs on a schedule.",
	"ingresses":    "Ingress: routes outside traffic to Services. ADDRESS empty means the load balancer is not ready.",
}

// mutating keys change the cluster, so they are marked and, in read-only mode, locked.
var mutating = []string{"scale", "restart", "edit", "delete", "kill", "rollback", "set image", "cordon", "drain", "trigger", "suspend", "resume", "shell", "attach"}

var tagRX = regexp.MustCompile(`\[[^\]]*\]`)

func plain(s string) string {
	return strings.TrimSpace(tagRX.ReplaceAllString(s, ""))
}

type yamlEntry struct {
	text string
	err  error
	at   time.Time
}

type inspector struct {
	b     *Browser
	kind  string
	mx    sync.Mutex
	cache map[string]yamlEntry
	busy  map[string]bool
}

// installInspector puts the pane under the browser's table when its kind is one worth inspecting.
func installInspector(b *Browser) {
	kind := b.GVR().R()
	if _, ok := inspected[kind]; !ok {
		return
	}
	in := &inspector{b: b, kind: kind, cache: map[string]yamlEntry{}, busy: map[string]bool{}}
	b.GetTable().SetPane(in.pane)
	b.AddBindKeysFn(func(aa *ui.KeyActions) {
		aa.Add(ui.KeyShiftI, ui.NewKeyAction("Inspector", in.toggle, true))
	})
}

func (in *inspector) toggle(*tcell.EventKey) *tcell.EventKey {
	in.b.GetTable().CyclePane()
	return nil
}

// cells returns the selected row as header -> text.
func (in *inspector) cells() map[string]string {
	t := in.b.GetTable()
	row := t.GetSelectedRowIndex()
	out := map[string]string{}
	for c := 0; c < t.GetColumnCount(); c++ {
		h := t.GetCell(0, c)
		v := t.GetCell(row, c)
		if h == nil || v == nil {
			continue
		}
		out[strings.ToUpper(strings.Trim(plain(h.Text), "↑↓ "))] = plain(v.Text)
	}
	return out
}

func (in *inspector) pane(width, height int) (title, body string) {
	path := in.b.GetTable().GetSelectedItem()
	if path == "" {
		return " inspector ", tagDim + "nothing selected" + tagReset
	}
	title = fmt.Sprintf(" ▸ %s %s   %sShift-I: size / off%s ", in.kind, path, tagDim, tagReset)

	var sb strings.Builder
	sb.WriteString(tagDim + inspected[in.kind] + tagReset + "\n")
	for _, f := range rowFindings(in.kind, in.cells()) {
		fmt.Fprintf(&sb, "%s%s%s\n", statusTag("CrashLoopBackOff"), f, tagReset)
	}
	sb.WriteString("\n" + commandBar(in.kind, in.b.Hints(), in.b.app.Config.IsReadOnly(), width) + "\n")
	for _, l := range kubectlLines(in.kind, path) {
		sb.WriteString(tagDim + "$ " + tagReset + l + "\n")
	}
	sb.WriteString("\n")

	used := strings.Count(sb.String(), "\n") + 1
	sb.WriteString(in.yamlText(path, max(height-used-1, 3)))

	return title, sb.String()
}

// rowFindings turns a row into what is wrong with it, in words.
func rowFindings(kind string, c map[string]string) []string {
	var out []string
	if v := c["VALID"]; v != "" {
		out = append(out, "⚠ "+v)
	}
	if kind == "deployments" && c["READY"] == "0/0" && c["VALID"] == "" {
		out = append(out, "⚠ scaled to 0: no pods run, so every caller of it fails (Kubernetes still calls this healthy)")
	}
	if r := c["READY"]; strings.Contains(r, "/") {
		a, b, _ := strings.Cut(r, "/")
		if a != b && c["VALID"] == "" {
			out = append(out, fmt.Sprintf("⚠ ready %s of %s", a, b))
		}
	}
	if s := c["STATUS"]; kind == "pods" && s != "" && s != "Running" && s != "Completed" && s != "Succeeded" {
		out = append(out, "⚠ status "+s)
	}
	if n, err := strconv.Atoi(strings.Fields(c["RESTARTS"] + " 0")[0]); err == nil && n > 0 {
		out = append(out, fmt.Sprintf("⚠ restarted %d times: press Shift-L for the logs of the previous run", n))
	}
	if kind == "replicasets" && c["DESIRED"] == "0" {
		out = append(out, "· old revision (desired 0): safe rollback target, not serving traffic")
	}
	return out
}

// fixKeys are the keys that change things, per kind. Read-only mode hides them, so they are listed from here
// (dim, with a lock) to show what becomes possible after :rw.
var fixKeys = map[string][]string{
	"deployments":  {"<s> Scale", "<r> Restart", "<i> Set Image", "<e> Edit", "<Ctrl-D> Delete"},
	"replicasets":  {"<Ctrl-L> Rollback to this revision", "<Ctrl-D> Delete"},
	"pods":         {"<Ctrl-K> Kill", "<s> Shell", "<e> Edit", "<Ctrl-D> Delete"},
	"statefulsets": {"<s> Scale", "<r> Restart", "<e> Edit"},
	"daemonsets":   {"<r> Restart", "<e> Edit"},
	"services":     {"<e> Edit", "<Ctrl-D> Delete"},
	"nodes":        {"<c> Cordon", "<u> Uncordon", "<r> Drain"},
}

// skipKey drops keys that are the same on every page, so the bar shows what is special about this one.
func skipKey(h model.MenuHint) bool {
	switch {
	case h.Mnemonic == "" || !h.Visible || h.Mnemonic == "?":
		return true
	case len(h.Mnemonic) == 1 && h.Mnemonic >= "0" && h.Mnemonic <= "9":
		return true // namespace shortcuts
	}
	switch h.Description {
	case "Inspector", "Jump", "Next Theme", "Problems Only", "Bookmark", "Help", "Copy":
		return true
	}
	return false
}

// wrapItems joins items into lines no wider than width, each starting with the given label.
func wrapItems(label string, items []string, width int) []string {
	if len(items) == 0 {
		return nil
	}
	const indent = 6
	var lines []string
	cur := label
	for _, it := range items {
		if len([]rune(plain(cur)))+len([]rune(it))+2 > width && len([]rune(plain(cur))) > indent {
			lines = append(lines, cur)
			cur = strings.Repeat(" ", indent)
		}
		cur += it + "  "
	}
	return append(lines, cur)
}

// commandBar lists the keys of the current page. Keys that change the cluster are marked, and shown locked in read-only.
func commandBar(kind string, hh model.MenuHints, readOnly bool, width int) string {
	var read, change []string
	for _, h := range hh {
		if skipKey(h) {
			continue
		}
		item := fmt.Sprintf("<%s> %s", h.Mnemonic, h.Description)
		if isMutating(h.Description) {
			change = append(change, item)
			continue
		}
		read = append(read, item)
	}
	lines := wrapItems(statusTag("Completed")+"look  "+tagReset, read, width)
	if len(change) == 0 {
		change = fixKeys[kind] // read-only hides the real ones
	}
	fix := wrapItems(statusTag("Pending")+"fix   "+tagReset, change, width)
	if readOnly && len(fix) > 0 {
		fix[len(fix)-1] += tagDim + "🔒 read-only, type :rw to enable" + tagReset
	}
	return strings.Join(append(lines, fix...), "\n")
}

// kubectlLines are the same actions as shell commands for the selected object, ready to copy: the key to learn
// what the tool does underneath, and the way out when the tool is not at hand.
func kubectlLines(kind, path string) []string {
	ns, name, ok := strings.Cut(path, "/")
	if !ok {
		ns, name = "", path
	}
	n := ""
	if ns != "" {
		n = " -n " + ns
	}
	k := "kubectl" + n
	switch kind {
	case "deployments":
		return []string{
			fmt.Sprintf("%s get deploy/%s -o yaml   |   %s describe deploy/%s", k, name, k, name),
			fmt.Sprintf("%s rollout history deploy/%s   |   %s rollout undo deploy/%s", k, name, k, name),
			fmt.Sprintf("%s scale deploy/%s --replicas=1   |   %s rollout restart deploy/%s", k, name, k, name),
			fmt.Sprintf("%s get events --sort-by=.lastTimestamp | tail", k),
		}
	case "replicasets":
		return []string{fmt.Sprintf("%s describe rs/%s   |   %s get pods --show-labels", k, name, k)}
	case "pods":
		return []string{
			fmt.Sprintf("%s logs %s --tail=50   |   %s logs %s --previous", k, name, k, name),
			fmt.Sprintf("%s describe pod/%s   |   %s exec -it %s -- sh", k, name, k, name),
			fmt.Sprintf("%s get events --field-selector involvedObject.name=%s", k, name),
		}
	case "nodes":
		return []string{fmt.Sprintf("kubectl describe node %s   |   kubectl get pods -A --field-selector spec.nodeName=%s", name, name)}
	}
	return []string{fmt.Sprintf("%s get %s/%s -o yaml   |   %s describe %s/%s", k, strings.TrimSuffix(kind, "s"), name, k, strings.TrimSuffix(kind, "s"), name)}
}

func isMutating(desc string) bool {
	d := strings.ToLower(desc)
	for _, m := range mutating {
		if strings.Contains(d, m) {
			return true
		}
	}
	return false
}

func (in *inspector) yamlText(path string, lines int) string {
	key := in.kind + "|" + path
	in.mx.Lock()
	e, ok := in.cache[key]
	stale := !ok || time.Since(e.at) > inspectorTTL
	start := stale && !in.busy[key]
	if start {
		in.busy[key] = true
	}
	in.mx.Unlock()
	if start {
		go in.fetch(key, path)
	}
	switch {
	case !ok:
		return tagDim + "loading yaml…" + tagReset
	case e.err != nil:
		return statusTag("Error") + "yaml: " + escapeTags(e.err.Error()) + tagReset
	}
	ll := strings.Split(strings.TrimRight(e.text, "\n"), "\n")
	more := ""
	if len(ll) > lines {
		more = fmt.Sprintf("\n%s… %d more lines: y shows all%s", tagDim, len(ll)-lines, tagReset)
		ll = ll[:lines]
	}
	return colorizeYAML(in.b.app.Styles.Views().Yaml, strings.Join(ll, "\n")) + more
}

func (in *inspector) fetch(key, path string) {
	ctx := context.WithValue(context.Background(), internal.KeyFactory, in.b.app.factory)
	gvr := in.b.GVR()
	text, err := fetchYAML(ctx, gvr, path)

	in.mx.Lock()
	changed := in.cache[key].text != text
	if len(in.cache) > 64 {
		in.cache = map[string]yamlEntry{}
	}
	in.cache[key] = yamlEntry{text: text, err: err, at: time.Now()}
	delete(in.busy, key)
	in.mx.Unlock()

	if changed {
		in.b.app.QueueUpdateDraw(func() {})
	}
}

func fetchYAML(ctx context.Context, gvr *client.GVR, path string) (string, error) {
	return model.NewYAML(gvr, path).ToYAML(ctx, gvr, path, false)
}
