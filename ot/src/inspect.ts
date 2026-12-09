// Small rules about workloads that the browser draws; plain functions so they can be tested without a terminal.

// A deployment or stateful set at 0/0 has exactly what was asked for, so Kubernetes calls it healthy and nothing in a
// plain table is red, yet nothing runs.
export const isScaledToZero = (kind: string, ready: string) => (kind === "deployments" || kind === "statefulsets") && ready === "0/0"

// A replica set belongs to a deployment when its name is `<deployment>-<hash>`: one dash-free suffix.
export const ownsReplicaSet = (owner: string, rs: string) => rs.startsWith(`${owner}-`) && /^[a-z0-9]+$/.test(rs.slice(owner.length + 1))
