<h1 align="center">helmsman</h1>

<p align="center"><b>A terminal UI for Kubernetes that tells you what is wrong before you read a single line.</b></p>

<p align="center">
  <img src="docs/img/tour.svg" alt="helmsman tour: cluster picker, pods, YAML, diagnose, themes, jump palette, overview" width="100%">
</p>

**helmsman (`hm`) is the companion of [nami](https://github.com/rsmrtk): nami has no screens of its own for clusters, it draws the same pages with the same look and code.** What you see here is what nami shows.

`helmsman` starts where you actually start: on a **cluster picker**. Pick a cluster, look at its nodes
(or take them all), pick a namespace, land in the pods. `Esc` walks back one level at a time. Every status has its own colour, healthy pods
fade into the background, and anything broken is loud.

> Status: early development (`v1.0.3`). Expect rough edges. See [change_logs](change_logs/).

## Watch it (28 s, 60 fps)

<p align="center">
  <a href="docs/media/helmsman-promo.mp4" title="Play the 28-second promo">
    <img src="docs/media/helmsman-promo.jpg" alt="helmsman promo video: 35 pods, which one is broken? Broken is loud, press x and know why, hm init imports every cluster" width="100%">
  </a>
</p>

<p align="center"><sub>Click the picture to play the video (<a href="docs/media/helmsman-promo.mp4">docs/media/helmsman-promo.mp4</a>).</sub></p>

## See it

The animation at the top is a real recording (`docs/demo.cast`, play it with `asciinema play`). The screenshots
below were taken from a live run against the demo cluster (`demo/up.sh`).

**Pods in a status palette.** Healthy is green, finished is blue, waiting is amber, broken is red or
pink, failing rows are bold. The table title counts pods per status.

<p align="center"><img src="docs/screens/pods.png" alt="pods in all namespaces" width="100%"></p>

**Why is this pod broken?** Press `x`. Findings with advice, every container's state, the latest events
and the tail of the previous logs, on one screen.

<p align="center"><img src="docs/screens/diagnose.png" alt="diagnose a crash-looping pod" width="100%"></p>

**YAML, describe and logs wear the pod's colour.** The frame, title and keys follow the pod's status.

<p align="center">
  <img src="docs/screens/describe.png" alt="describe view" width="49%">
  <img src="docs/screens/yaml.png" alt="yaml view" width="49%">
</p>

**Start on a cluster, not on a guess, and the machines first.** Clusters, then nodes, then namespaces, then pods.
After the cluster comes its nodes, with an `all` row on top that stands for every node. The node you pick narrows the
pods you see after the namespace; `all` keeps them all. `Enter` goes on to the namespaces, `p` opens the pods of the
highlighted node. (Cordon, uncordon and drain are refused on `all`.)

<p align="center">
  <img src="docs/screens/nodes.png" alt="nodes with the all row" width="49%">
  <img src="docs/screens/namespaces.png" alt="namespaces" width="49%">
</p>

**One command to import every cluster.** `hm init aws gcp azure local` finds your EKS, GKE and AKS clusters and the
local ones (kind, k3d, minikube) and writes them into the kubeconfig.

<p align="center"><img src="docs/screens/init.png" alt="hm init for local, AWS, GCP and Azure" width="70%"></p>

Also on board: `:overview` lists every kubeconfig context with version, nodes, pods and what is wrong; `Ctrl-F` is a
fuzzy jump palette over bookmarks, clusters, namespaces and resources; `Ctrl-T` cycles eight themes (the two screens
above are in one of them).

## Install

You need a kubeconfig (anything `kubectl` can use) and `kubectl` on your `PATH`. Then pick one way.

> **helmsman 2.0** is a new program: the interface was rewritten on [OpenTUI](https://github.com/sst/opentui) (the
> engine behind nami) and lives in [`ot/`](ot). It ships as one self-contained executable, `helmsman`, with `hm` as a
> short alias. Homebrew and `make install` give you 2.x, which has everything 1.x had that is listed under *Using it*:
> `init` (with the logo animations), `doctor`, x-ray, pulse, a sanitizer, bookmarks, plugins and skins, your own
> aliases / hotkeys / views, `:overview`, `:diff`, `:gpu`, `:warnings`, `:drift`, `:argo`, `:isvc` and `:cloud`. The Go
> helmsman 1.x (the rest of this repository) is still buildable with `make install-go` (installs `helmsman-go`).

### With Go (1.x)

```sh
go install github.com/rsmrtk/helmsman@latest
```

That puts a `helmsman` binary in `$(go env GOPATH)/bin`. If typing `helmsman` says *command not found*,
add that directory to your `PATH`:

```sh
export PATH="$PATH:$(go env GOPATH)/bin"     # add this line to ~/.zshrc or ~/.bashrc
```

### From source

```sh
git clone https://github.com/rsmrtk/helmsman.git
cd helmsman
make install                    # needs Bun: builds helmsman 2.x, copies it and the hm alias to ~/.local/bin
# or choose where it goes:  make install INSTALL_DIR=/usr/local/bin
```

`~/.local/bin` must be on your `PATH` (it is on most Linux distributions; on macOS add
`export PATH="$HOME/.local/bin:$PATH"` to `~/.zshrc`).

### Your clusters

```sh
helmsman init                          # same as `init all`
helmsman init all                      # local clusters and every cloud you are signed in to
helmsman init local                    # only this machine and this project
helmsman init local aws                # local clusters and Amazon EKS
helmsman init aws --region eu-north-1  # only EKS, in that region
helmsman init gcp                      # Google GKE
helmsman init azure                    # Azure AKS
helmsman init all --dry-run            # show what would be imported
```

After `init` the clusters are in your kubeconfig, so `helmsman` and `kubectl` see them from any terminal. Your
current context is not changed, and running it again changes nothing.

`local` finds the Kubernetes that lives on your machine: **kubeconfig files in the git repository you are standing in**
(`build/kubeconfig-eks`, `kubeconfig.yaml`, `.kube/config`, up to three levels deep; outside a repository only the
current directory) and **kind, k3d and minikube clusters**. The first are tied to the project; the second are clusters of
the whole machine. A context whose name is already taken by another cluster is added as `<repo>-<name>`. A k3d cluster is
added under its own name, without the `k3d-` prefix, unless another cluster already has that name.

<p align="center"><img src="docs/img/init.svg" alt="helmsman init demo" width="100%"></p>

On a terminal the target's own logo is the loading animation, drawn once and recolored in place: the K8S lettering stands still
while a blue gradient flows across it, a beam of light crosses AWS, four flat Google colors scroll through Google Cloud
as hard-edged diagonal bands (no gradients), a wave of blue rolls through Azure. `helmsman init demo` plays all four
without contacting anything. `--no-animation` or `HELMSMAN_NO_ANIM=1` gives plain text, and `HELMSMAN_ICONS=plain`
replaces the [Nerd Font](https://www.nerdfonts.com/) icons with text. In a terminal that supports the Kitty text sizing
protocol (kitty; others are detected by asking the terminal) the glyph in the heading is drawn twice as big;
`HELMSMAN_ICON_SCALE=1` turns that off, `3` or `4` makes it bigger. Below 45 columns the logo is plain text.

### Something not working?

```sh
helmsman doctor              # kubeconfig, the cluster behind your context, terminal, Nerd Font, cloud CLIs
helmsman doctor --no-cloud   # skip the cloud sign-in checks
```

It changes nothing, says what to fix with the command to run, and exits non-zero when something is broken.

### Homebrew

```sh
brew install rsmrtk/tap/helmsman
brew upgrade helmsman        # later, to move to a newer release
```

The tap is [`rsmrtk/homebrew-tap`](https://github.com/rsmrtk/homebrew-tap). A workflow there checks for a new
release of this repository every few hours and updates the formula, so `brew upgrade` picks up a new tag without
any manual step. [`docs/homebrew/helmsman.rb`](docs/homebrew/helmsman.rb) is kept as a reference copy of the formula.

### Prebuilt binaries

Download the archive for your system from the
[Releases](https://github.com/rsmrtk/helmsman/releases) page, unpack it and put `helmsman` somewhere on
your `PATH`.

### Run it

```sh
helmsman
```

There is nothing to set up. helmsman reads the same kubeconfig as `kubectl` (`$KUBECONFIG`, or
`~/.kube/config`), so every cluster `kubectl` can reach is already on the cluster picker: kind, minikube,
k3d, Docker Desktop, OrbStack, and EKS/GKE/AKS once their credentials are in the kubeconfig
(`:cloud import <cluster>` does that for you). A cluster added while helmsman is open appears within a few
seconds. With no cluster at all, helmsman opens a short screen that says how to get one.

Check the install with `helmsman version`. A Go toolchain (see `go.mod` for the version) is only needed to
build; running needs nothing else.

## Using it

### helmsman 2.x

`helmsman` (or `hm`) opens on your clusters: Enter drills in (cluster, nodes, namespaces, pods, containers). Everything
is read through `kubectl`, with the kubeconfig you already have. `?` lists every key, `:` jumps anywhere, `/` filters,
Enter on a pod opens its actions, and a row follows the mouse.

Everything works from the keyboard and from the mouse, through the same code: click a row to open it, click a list item in
a pop-up (or outside it to close), click a column header to sort (again to reverse), click an earlier crumb at the bottom to
go back to that screen, `‹ back` and `◐ theme` at the top, the wheel to scroll, and a corner pop-up to dismiss it.

#### Investigating top-down: the shape of Kubernetes, one page per level

hm follows how Kubernetes is built (see `docs/k8s-entities.md`). Enter goes one level down, each level is its own page, and
the crumbs at the bottom (with what you picked at each step) go back up:

```
cluster ─┬─ Problems now        what users feel, ranked (the triage)
         ├─ Namespaces ── namespace ── category ── kind list ── object ── its children ... ── containers
         ├─ Nodes ── node ── the pods running on it (shown, not owned)
         └─ Cluster-wide ── volumes, storage classes, ingress classes, roles, webhooks, CRDs
```

A namespace page lists its categories (Workloads, Network, Config, Storage, Access, Scaling and limits, Events) with counts and a
PROBLEMS column, so a problem is visible from above before you open anything. Network shows Gateway API kinds when the cluster has them.

Under an object, Enter goes to its first child, read from what the objects say about each other (owner references, label
selectors, backend references), not guessed from names: deployment to replica sets to pods to containers; service to endpoint
slices to pods; ingress to its services; route to its services; autoscaler to its target; claim to volume; config map or secret to
the pods that read it.

**Space** on any object opens the menu of its relations, up, sideways and down: owner, node, the services that select a pod, the
ingresses that route to a service, config maps, secrets, claims, service account, network policies, disruption budgets, events.
`J` goes straight to the owner, `p` on a deployment to its pods.

Lists carry a PROBLEMS column for what a plain `get` hides: a service that selects no pod, a service whose pods are not ready,
an ingress whose backend is missing, has no such port or nobody behind it, a deployment scaled to 0 (red), an autoscaler that cannot
scale, a claim that is not bound, a quota at its limit. Services also show SELECTS and ENDPOINTS.

`x` on a secret shows its values (decoded) on one screen, if the cluster lets you read it (a forbidden answer is shown as it is) and your
policy allows the action `reveal`. Lists and the relation index never hold a value; the audit trail records the name of the secret and
never a value. Every table is left-aligned, so a header and its values start in the same place and the gaps between columns are equal;
`describe` pages put every `Key:` value on one column.

Every theme is adapted when it is loaded: a colour that fails the rules below is moved as little as possible and keeps its hue, and a
theme that already passes is left alone. Body text reaches 4.5:1 against the background, hints 3.5:1, every other colour 3:1, error and
warning 3.5:1; red and amber are pulled apart when a theme makes them neighbours (20 of the 33 themes did); the text on the cursor
reads on primary, error and warning. YAML takes its colours from the theme too. `src/adapt.ts` holds the rules and the audit, and the
tests run it over every theme.

`:q` goes back one step (it leaves hm only from the first page, like vim closing a window); `:qa`, `:quit` and `:exit` leave at once.
**Problems now** refreshes itself every few seconds, and a problem that clears stays listed for ten minutes as cleared, with how many
times it came back, so a flapping problem reads as one flapping problem instead of "nothing is failing" and then "a problem" again.

**Reading a log or any text page:** the page scrolls up and down (wheel, arrows, `g` `G`) and sideways (`←` `→`, `shift` for a bigger step, `0` and
`$` for the start and the end of the longest line, or the wheel with shift held), so a long line is reached instead of cut. A scrollbar
sits on the right (a thumb that you can click and drag) and, when something is wider than the screen, another along the bottom. The
title shows which lines are on screen (`76-100/100`). Drag with the mouse to select; letting go copies the selection, `c` copies the
selection (or all of it when nothing is selected) and the first `esc` lets go of it.

**Logs belong to a container, not to a pod.** A pod opens on its containers: init, sidecar (an init with `restartPolicy: Always`),
ordinary and ephemeral, each with state, ready, restarts, why it last ended and, when it runs but is not ready, the probe's answer from the
pod's events; a crash loop or an OOM kill makes the row red. Enter on a container opens its logs; `l` on a pod opens the default container
(the `kubectl.kubernetes.io/default-container` annotation, else the first of `spec.containers`). In the log, `[` `]` switch container (the last
stop is **All containers**: one request each, merged by time, every line prefixed and coloured by its container), `p` toggles the run before
the last restart, `t` cycles 100, 400 and 2000 lines, `r` shows raw JSON (structured lines read as `time LEVEL what key=value` and are coloured
by level), `C` goes back to the containers. When there is nothing to read hm says why (kubectl's answer, the container's state, the pod's events).
`q` goes back one page and does nothing on the first page; `:qa` quits.

**Who changed what.** Lists of deployments, stateful sets, daemon sets, services, ingresses and autoscalers have an `ORIGIN` column: `helm ticketrush`
(a release owns it), `helm ticketrush + hand (2)` (a release owns it and somebody changed fields by hand since), `kubectl, no release`. It comes from
`metadata.managedFields`, which records who wrote every field and when. `o` on a row opens the object's origin: who wrote what, the fields changed by hand
with the cluster's value next to the chart's (`helm get manifest`), the risks (`strategy: Recreate` stops every pod at the next update), and how to put it
back through the release. The **Changes** row on the cluster page (or `:changes`) opens straight into the editor, with the changes as the tree. It starts from the release: **Drifted
changes** (violet) are objects of a release whose value differs from the release's chart (a field a hand wrote with the same value is not a change),
**Hands changes** (red) are objects outside a release that were changed after kubectl created them (an object kubectl created and nobody touched is not
listed at all), **Helm changes** (blue) are what a release wrote in the last day. Each has a folder per kind and the manifests inside.

**The first pages.** The cluster list and the cluster page carry Nerd Font glyphs (the cluster by where it runs, every row by what it is), and the cluster page opens with six cards:
health, nodes, pods, deployments, releases (drifted or in sync) and events, each with one number coloured by how well it is. They are drawn when the terminal is wide and tall enough.

**Drift in the header.** When objects of a release no longer match their chart (a value differs, not merely who wrote it) the header says `✎ N drifted`; `D`, or a
click on that line, opens them in the editor. It is checked after every read of the cluster with the same test the Changes editor uses.

**More than Helm, and what is not released yet.** The Changes editor also covers roles, role bindings, service accounts, claims and cluster roles (the cluster's own
`system:*` and `eks:*` ones are left out), so a hand on RBAC shows. An object an Argo CD manages is compared with what Argo last applied; one that Flux or Terraform
syncs without leaving a copy goes to **Cannot compare** (a hand wrote it, and hm says it cannot tell whether it differs, and how to compare). **Not released yet**
lists what a chart on disk would change: put the chart in `~/.config/hm/charts.yaml` (`- release: x`, `namespace: y`, `path: ~/charts/x`) and hm renders it
with the values the release already has and compares it with what is deployed, read-only, with the command that releases it (hook jobs are not counted).
`W` on a row asks the cluster's audit log (CloudWatch Logs Insights, the last 24 h) who sent what to that object, with the body of each change; `W` on the cluster page or a namespace page lists every write a person or a tool sent there (not the controllers').

**Faster.** On a cluster that logs in with a plugin (EKS) the login runs once and its token (kept in memory, passed through stdin, never in a file) is used by every
call, about three times faster; the secrets are read as names only; the managed-fields read happens every 30 s, not every refresh. `HM_NO_TOKEN_CACHE=1` turns the login cache off.

**Every list has cards and a status dot.** Pods, nodes, namespaces and every other list open with four cards (how many, how many are well, how many need a look,
and the restarts or the namespaces it spreads over), made from the same rule that colours the rows. A dot in front of each row says how it is, and CPU and memory
shares (`%CPU/R`, `%MEM/R`) are drawn as short bars so a list is read by its lengths. The clusters page says where each cluster runs (kind, OrbStack, EKS) and
repeats nothing. A namespace page has its own cards. The Secrets and ConfigMaps lists have a **READ BY** column (how many pods read each; "no pod" means no pod
reads it now, a scaled-down workload may still name it). Identical events are one row with a COUNT.

**More pages.** `h` on a deployment opens its rollout: how far it is, every revision with its image, what changed from the previous one and what Kubernetes says
when it is stuck. In a log, a strip under the title maps where the errors are in the log (position, not time) and `n` / `N` jump between them. `W` on the cluster
page or a namespace page lists every write a person or a tool sent there in the last 24 hours (not the controllers'), `W` on a row does the same for that object.
For a cluster that costs money while it is up, put its hourly rate in `~/.config/hm/cost.yaml` (`ticketrush-stage: 0.30`) and the header shows how long the oldest
node has run and about what that is: your rate times the hours, an estimate and not the bill.

**The editor is live.** While it is open hm reads the cluster again every few seconds and the session follows it: a new change appears in the tree, an object you
fix (in the editor or anywhere else) leaves its group by itself, open files that nobody edited are re-read, and the bar says `live HH:MM:SS`. A file with
edits in it is never overwritten; if the cluster changed that object after you opened it the bar says so, and hm refuses to apply a stale edit.

**The editor.** `y` on a manifest opens the namespace's manifests in nvim with its own configuration (`~/.config/hm-nvim`, your nvim is not touched; your
settings go in `user.lua`): the manifests as a tree on the left and every open one a tab, nothing else in the way. `SPACE c` lists every block that differs from a release, field by field as `was → now` (Enter jumps there), `SPACE v` the Helm revisions of each release (failed ones too), `SPACE o` the outline of the file; the same key closes the panel. Where a field differs from what the data proves it should be (the release's chart, what `kubectl apply` last sent, or the previous release revision), the old line shows in red just above the changed one and the changed line is lit green, in the file itself, with the source named under the first line, where plain words say what it was and what it is, field by field, and a **Restore to release** button in the bar above (it takes clicks) puts every such field back; a click on a bar in the margin (or `SPACE i`) opens a small window that says in words who wrote that line and when, and for a changed one what it was and what it is (`r` there puts it back); `SPACE r` puts a block back, `SPACE R` all of them, `SPACE d` hides the red. The margin works like an IDE's git margin and shows **what you changed in this session**: a green bar for a line you added, a blue one for a line you changed, a red mark where you removed lines, and the bar above the file counts them (`+1 ~2 -1 edited here`); a click on a bar (or `SPACE i`) says what it was and what it is, and `r` puts it back. Who wrote a line is shown by its colour and the note at its end (orange: a hand wrote it, with who and when).

The bottom line shows the keys of the page you are on, with what Enter does here. The header shows what is wrong on every page
(`✖` users feel it, `▲` degraded, `· n cleared` recently); `!` opens it from anywhere. On the problems page the cursor moves over the
findings: Enter opens the object, `l` its logs, `e` its events, `d` describes it.

`:db` (or the Database row of the cluster page) shows the database: connections, the oldest open transactions, who waits for whom, and
which **pod** each client IP is, flagging a pod nothing owns. hm holds no database credentials: it runs the command you put in
`~/.config/hm/db.yaml` (`command: [...]`), which must run the SQL it passes in `ARGS` and print the result.

While an incident is open (`:incident new ...`) hm writes on its timeline what it sees appear and clear (`hm saw: ...`,
`hm saw it clear: ...`) next to what you did, so the time to detect and the time to recover are on it without being written by hand.

A secret's page (Enter on it) shows each key with its size and a **Show** button, like the back button: it fills when the pointer is over
it, a click reveals that value (through the same guard and audit as `x`) and the button becomes **Hide**.

A problem lights the row, it does not sit in a cell on the side: the PROBLEMS cell opens with a mark (`✖` someone feels it, `▲`
degraded, `·` only worth knowing) and the whole row, and the cursor on it, take the theme's error colour (`▲`: its warning colour).
The pages above the lists do the same, so a red Network row on the namespace page leads you to the service that is red below it.

**The answer is a state, not a reading.** The header of every page carries it, and so does the problems page, in one word that does not
flicker: `✖ broken` (users feel something), `▲ degraded`, `↻ recovering` (nothing failing right now, but a problem was there a moment
ago: it counts as healthy only after a minute without one) or `● ok`. A problem that clears stays listed as cleared with how long it
lasted and how often it came back, and every finding says how long it has been going on. Things that are only worth knowing never decide
the state; they are counted and listed on `m`.

**Problems now** (the first row of the cluster page, or `:triage`) is those same checks over the whole cluster, ranked by who feels
them: what users feel, what is degraded, what is worth knowing. Each finding says why, what to do, and **how to reach the object in
hm** (namespace, category, kind, name). It covers: a service that selects no pod or whose pods are not ready, a `targetPort` no
container declares, the cluster's own DNS, an ingress with a missing backend, a wrong port, nobody behind it, no load balancer
address or no class, a route to nowhere; a workload scaled to 0, not ready, stuck, or unable to create pods (a quota, an admission
rule); pods crash-looping, OOM-killed, not ready, evicted, stuck terminating, stuck creating, or reading a config map or secret that
does not exist; failed jobs, suspended cron jobs, autoscalers that cannot scale, unbound claims; nodes not ready, under pressure,
cordoned, full or overcommitted; quotas at their limit, disruption budgets that allow none, network policies that deny all ingress,
a namespace stuck terminating; and the cluster's warning events. It says what it cannot see (load balancer health, IAM, certificates,
errors in the app, the database).

`t` on a service or ingress opens its **traffic path** from the outside in (load balancer, ingress, service, endpoints, pods, port)
with the first broken step marked and a likely fix. It reads Kubernetes only: a load balancer's own health checks are not read.

| Key | On | What it does |
| --- | --- | --- |
| `space` | any object | relations menu |
| `J`, `p` | object, deployment | owner (up), pods |
| `t` | service, ingress, route | traffic path |
| `e` | any object | its events |
| `f` | service | fix a selector that matches no pod (picks the labels its pods carry) |
| `s` `r` `u` | deployment | scale, restart, undo rollout |

Every change goes through the same guard as delete: read-only mode refuses it, the policy can deny or require a
confirmation, and each attempt is in the audit trail. The pages read everything in one `kubectl get` of the main kinds across the
cluster, kept for a few seconds; on a very large cluster that read is the cost to watch.

#### Safety: read-only by default, a policy, and a record of everything

helmsman 2.3 starts **read-only**: nothing that changes a cluster (delete, drain, cordon, edit, a shell, a dangerous plugin)
runs until you switch with `:rw` (`:ro` goes back, `--write` starts in read-write). Even then every change shows what it
will touch (what comes back by itself, which service loses its endpoint, which pods are lost for good, which budget blocks
a drain) and asks; when the impact is high the answer starts on *Cancel*.

Rules live in `~/.config/hm/policy.yaml`, and an organisation can put `/etc/hm/policy.yaml` beside it, which the user's file
cannot loosen (a deny always wins):

```yaml
default_mode: readonly
modes:
  - {context: "*prod*", mode: readonly, locked: true}   # cannot be switched to read-write
rules:
  - match: {action: exec}                  # delete drain cordon uncordon edit exec plugin portforward import scale restart rollback reveal
    effect: deny                           # deny | confirm | allow
    reason: no shells on managed clusters
  - match: {action: delete, namespace: "kube-*"}
    effect: deny
audit: {required: true}                    # a change is refused when the record cannot be written
```

Every attempt (allowed, refused, cancelled, finished) is appended to `~/.local/state/hm/audit.jsonl`: who, host, cluster,
what, the verdict and why. Each line carries the hash of the one before it, so an edited or removed line is detected.
`:audit` shows the trail and checks it, `:policy` shows the rules in force. Both also exist inside nami.

#### Incidents: the record of what happened and what was done

`:incident new <title> [sev1..sev4]` opens an incident and makes it the one you are working on (shown in the header). From then
on every action you try (allowed, refused, cancelled, finished) goes on its timeline with the hash of its audit line;
`:note <text>` adds what you saw, `:todo <text>` a follow-up, `:resolve <cause>` closes it, `:incidents` lists them with the
numbers (mean time to resolve, causes that keep coming back), `:pm` drafts the post-mortem from the record. Opening one also
shows look-alikes from earlier incidents ("has this happened before?"). The same from a terminal: `helmsman incident
list | show | new | note | todo | resolve | export | stats`.

The record is one SQLite file, `~/.local/share/hm/incidents.db`, shared by helmsman and nami on the machine. It is separate
from nami's own session database on purpose (that one belongs to the engine nami is built on and has its own migrations).

| Screen / key | What it does |
| --- | --- |
| `:xray dp` (`sts` `ds` `rs` `job` `cj` `svc` `po`) | a tree of what a kind owns and uses: namespace, workload, replica set, pod, containers, with the config maps, secrets, claims and service account each pod refers to. A failing pod colours every ancestor. Enter / `Space` fold, `*` folds everything, `d` `y` `l` act on the node |
| `:pulse` | the cluster at a glance: pods by phase, nodes, workloads, CPU / MEM history, the latest warnings |
| `:popeye` | a sanitizer: failing pods, missing probes and limits, `:latest` images, services with no endpoints, unbound claims, config maps and secrets nothing reads. Findings have stable `POP-` codes, a score and a grade |
| `p` on a pod | port-forward in the background; a pop-up says when it is up, `:pf` lists and stops them |
| `Shift-L` / `l` | previous / live logs (`kubectl logs -f`) |
| `Ctrl-B`, `:bm` | save the current place, or open a saved one (`~/.config/hm/bookmarks.yaml`) |
| `:theme`, `:skin <name>` | 32 themes and 43 bundled skins (`k9s:<name>`, the community skin format); skins in `~/.config/hm/skins` are listed too |
| `:plugins` | plugins, read from `plugins.yaml` / `plugins/*.yaml` in `~/.config/hm`. `$NAMESPACE $NAME $CONTEXT $CLUSTER $RESOURCE_NAME $FILTER $KUBECONFIG $COL-<COLUMN>` are filled in; plugins appear in a pod's actions |
| `:overview` | every cluster in the kubeconfig: version, nodes, pods, problems (unreachable ones are named, not skipped) |
| `:diff <ctx-a> <ctx-b> [ns]` | workloads, services, ingresses and config maps of two clusters side by side; secrets and config maps are compared by a hash, never shown |
| `:gpu` | GPU capacity per node and the pods holding it |
| `:warnings` (`:warn`) | Warning events merged by object and reason, most repeated first |
| `:drift <argo-app> [ns]` | which resources of an Argo CD application differ from git, worst first |
| `:argo` (`:app`), `:isvc` | Argo CD applications, KServe inference services |
| `:rw` / `:ro`, `:audit`, `:policy` | switch the mode, read the record of every action (checked for tampering), see the rules in force |
| `:cloud`, `:aws`, `:gcp`, `:azure` | accounts and services of the three clouds. AWS regions: keys `0`-`5`, and `6` opens the list of every region. `L` signs in, `i` on an EKS / GKE / AKS row imports it into the kubeconfig |
| `~/.config/hm/aliases.yaml`, `hotkeys.yaml`, `views.yaml` | your own aliases, hotkeys and column views, in the community YAML format |
| `helmsman --context <name> -n <ns> -c <resource>` | start in that place instead of the cluster picker |
| `:init` (`:init aws`, `:init dry`) | the same import from inside helmsman: a list of where to look, then a screen with the result. Also `helmsman init` in a terminal, and `Everything, as a dry run` in the list |
| `helmsman init`, `helmsman init demo`, `helmsman doctor` | import your clusters (each cloud has its own animated logo while it works, `--no-animation` turns it off), play the animations, check what helmsman needs |

### helmsman 1.x keys

```sh
helmsman                          # start on the cluster picker
helmsman -c pods                  # start directly in a resource view
helmsman --context prod -n web -c pods
```

| Key | Action |
| --- | --- |
| `Esc` | back one level |
| `Ctrl-F` | jump palette (bookmarks, clusters, namespaces, resources) |
| `Ctrl-B` | bookmark / un-bookmark the current place |
| `Ctrl-T` | next theme |
| `Ctrl-Z` | problems only |
| `x` | diagnose the selected pod; the view refreshes itself, `r` restarts the pod (with confirmation, not in `--readonly`) |
| `v` | filter the pods by status: a small list of the statuses on screen (with counts), pick one, several, or `All`; `Space`/`Enter` toggles, `Esc` closes |
| `y` `d` `l` | YAML / describe / logs of the selected row |
| `c` | copy the selected name |
| `?` | every key for the current view |
| `:` | command prompt |

Commands you can type after `:`

| Command | What it does |
| --- | --- |
| `:ctx`, `:ns`, `:pods`, `:deploy`, … | the usual resource and context commands |
| `:overview` | every kubeconfig context with nodes, pods and problems |
| `:diff <ctx-a> <ctx-b> [namespace]` | workloads and images side by side across two clusters |
| `:gpu` | GPU capacity per node and the pods holding it |
| `:warnings` (`:warn`) | Warning events merged by object and reason, most repeated first |
| `:drift <argo-app> [namespace]` | which resources of an Argo CD application differ from git |
| `:argo`, `:app`, `:isvc` | Argo CD applications, KServe inference services |
| `:cloud` | AWS, GCP and Azure accounts (see below) |

Everything else works as in the engine helmsman is built on, `?` shows it inside the app.

### Trends and fleet screens

- **CPU TREND** column on pods: `→` steady, `↑ +40m` rising, `↓ -25m` falling, compared with the pod's own
  recent average. It fills in while helmsman is open and needs metrics-server (without it the column stays
  empty).
- The hint menu at the top groups keys by what they do (look at a row / change it / app-wide) and shows the
  logo only when the terminal is wide enough for every label.
- `:diff` compares workloads (images and replicas), ConfigMaps, Secrets, Services and Ingresses between two
  clusters. Secret and ConfigMap contents are compared through a short hash and never shown.

### What the colours mean

| Colour | Statuses |
| --- | --- |
| green | Running |
| blue | Completed, Succeeded |
| raspberry | Running but not every container ready |
| amber | Pending, ContainerCreating |
| teal | Init, PodInitializing |
| red / coral | CrashLoopBackOff, OOMKilled, Error |
| pink | ImagePullBackOff, InvalidImageName |
| purple | Terminating |

Deployments, StatefulSets, DaemonSets, ReplicaSets, nodes, PVs, PVCs, namespaces and custom resources
(Argo CD `Synced`/`Degraded`, KServe `Ready`, …) use the same palette. Any colour can be overridden in a
skin:

```yaml
k9s:
  frame:
    status:
      pods:
        CrashLoopBackOff: "#ff5370"
```

### Clouds

`:cloud` reads AWS, GCP and Azure through the CLIs you are already signed in with (`aws`, `gcloud`, `az`).
helmsman stores no credentials.

```
:cloud                              who you are signed in as, per provider
:cloud aws ec2|s3|eks|rds           list resources
:cloud gcp vm|gke|buckets
:cloud azure vm|aks|storage|group
:cloud login aws|gcp|azure          sign in (hands the terminal to the provider's own login)
:cloud import <cluster>             add an EKS, GKE or AKS cluster to your kubeconfig
```

After `:cloud import`, the cluster shows up in `:ctx` and in `Ctrl-F`. GKE also needs
`gke-gcloud-auth-plugin` (`gcloud components install gke-gcloud-auth-plugin`).

### Configuration

Config, skins and bookmarks live in the helmsman config dir (`~/Library/Application Support/helmsman` on
macOS, `~/.config/helmsman` on Linux). Environment variables can be given as `HELMSMAN_<NAME>`
(`CONFIG_DIR`, `LOGS_DIR`, `SKIN`, `EDITOR`, …).

## Privacy

helmsman has no telemetry and does not check for updates. It talks to the clusters in your kubeconfig and,
when you ask for it, to the `aws`, `gcloud` and `az` programs on your machine. The only other network use is
the optional image vulnerability scan, which is off unless you enable it in the config.

## Try it on a cluster full of problems

```sh
./demo/up.sh                                   # kind cluster with pods in every state
helmsman --context kind-hm-demo -c pods -n demo
```

Needs [kind](https://kind.sigs.k8s.io/) and Docker. Remove it with `kind delete cluster --name hm-demo`.

## Development

```sh
go test ./...                                          # unit tests
E2E_CONTEXT=kind-hm-demo go test -tags e2e ./e2e/...   # against the demo cluster (also run in CI)
python3 demo/screenshots.py                            # regenerate the SVG stills in docs/img (needs pyte)
python3 demo/record.py && python3 demo/tour_svg.py     # re-record the animated tour
```

## Acknowledgements and license

helmsman is a modified derivative of [k9s](https://github.com/derailed/k9s) by Fernand Galiana and
contributors, and builds on its engine. It is distributed under the [Apache License 2.0](LICENSE), the
same license as k9s. The original copyright notice is kept in [COPYING](COPYING) and [NOTICE](NOTICE).
Changes and additions made in this project are copyright rsmrtk.
