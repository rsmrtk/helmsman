// Nerd Font glyphs for the first pages: one per kind of thing, so a list is read by its shapes before its words. Only glyphs of the Font Awesome
// range and of the Material Design set that every Nerd Font v3 (and kitty's built-in symbols) carries; each is followed by a space in a cell.

const G = (code: number) => String.fromCodePoint(code)

export const ICON: Record<string, string> = {
  // the cluster page
  problems: G(0xf21e), changes: G(0xf040), namespaces: G(0xf07b), nodes: G(0xf233), database: G(0xf1c0), clusterwide: G(0xf0ac),
  // the categories of a namespace
  workloads: G(0xf1b3), network: G(0xf0e8), config: G(0xf013), storage: G(0xf0a0), access: G(0xf084), scaling: G(0xf080), events: G(0xf0f3),
  // kinds
  deployments: G(0xf1b2), statefulsets: G(0xf1c0), daemonsets: G(0xf233), cronjobs: G(0xf017), jobs: G(0xf0ae), pods: G(0xf1b3),
  ingresses: G(0xf0e8), services: G(0xf0ac), endpointslices: G(0xf1e0), networkpolicies: G(0xf023), configmaps: G(0xf013), secrets: G(0xf084),
  persistentvolumeclaims: G(0xf0a0), serviceaccounts: G(0xf2bd), roles: G(0xf132), rolebindings: G(0xf0c1),
  horizontalpodautoscalers: G(0xf080), poddisruptionbudgets: G(0xf132), resourcequotas: G(0xf0e4), limitranges: G(0xf0e4),
  persistentvolumes: G(0xf0a0), storageclasses: G(0xf1c0), clusterroles: G(0xf132), clusterrolebindings: G(0xf0c1), customresourcedefinitions: G(0xf12e),
}

// a cell's text with the glyph of its kind in front; unknown things keep their text as it is
export const withIcon = (key: string, text: string) => (ICON[key] ? `${ICON[key]} ${text}` : text)

// the glyph of a cluster by where it runs, read from its name and address
export function clusterIcon(cluster: string, server = ""): string {
  const text = `${cluster} ${server}`.toLowerCase()
  if (/arn:aws|eks|amazonaws/.test(text)) return G(0xf270) // amazon
  if (/gke_|googleapis|gcp/.test(text)) return G(0xf1a0) // google
  if (/aks|azmk8s|azure/.test(text)) return G(0xf0c2) // a cloud
  if (/kind-|minikube|docker-desktop|colima|orbstack|k3d|k3s|rancher-desktop|127\.0\.0\.1|localhost/.test(text)) return G(0xf108) // a laptop
  return G(0xf10fe) // the Kubernetes wheel
}

// where a cluster runs, in words, and whether that is a cloud or this machine
export function clusterPlace(cluster: string, server = ""): { label: string; cloud: boolean } {
  const text = `${cluster} ${server}`.toLowerCase()
  if (/arn:aws|eks|amazonaws/.test(text)) return { label: "AWS EKS", cloud: true }
  if (/gke_|googleapis|gcp/.test(text)) return { label: "Google GKE", cloud: true }
  if (/aks|azmk8s|azure/.test(text)) return { label: "Azure AKS", cloud: true }
  if (/orbstack/.test(text)) return { label: "OrbStack", cloud: false }
  if (/kind-/.test(text)) return { label: "kind", cloud: false }
  if (/minikube|docker-desktop|colima|k3d|k3s|rancher-desktop|127\.0\.0\.1|localhost/.test(text)) return { label: "this machine", cloud: false }
  return { label: "cluster", cloud: true }
}
