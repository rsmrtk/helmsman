// The containers whose requests and limits count for a pod: the app containers plus native sidecars (initContainers with
// restartPolicy Always, e.g. istio-proxy on Istio 1.28+). Metrics report the sidecar's usage, so leaving it out of the requests
// makes every meshed pod look over its request.
export const resourceContainers = (pod: any): any[] => [
  ...(pod?.spec?.containers ?? []),
  ...(pod?.spec?.initContainers ?? []).filter((c: any) => c.restartPolicy === "Always"),
]
