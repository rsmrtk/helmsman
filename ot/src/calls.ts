// Protection between hm and a cluster that answers slowly or not at all.
// A screen asks the cluster again every few seconds. When each answer takes 15 s, new questions pile up on top of old ones
// (the profile showed fifteen reads in flight, again and again), kubectl processes eat the machine, and hm and the editor next to it freeze.
// Three rules fix that without changing any caller:
//   1. the same read that is already running is shared, not started again;
//   2. at most `limit` reads run at once, the rest wait their turn;
//   3. after repeated timeouts for one cluster, reads fail at once for a while (growing 5 s, 10 s ... up to a minute), then one is let through.
// Anything that changes the cluster (apply, delete, scale ...) skips all three: it must never be held back or merged.

const READ_VERBS = new Set(["get", "top", "describe", "api-resources", "api-versions", "version", "auth", "events"])
const SLOW = /timed out|timeout|deadline|unable to connect|i\/o|connection refused|no route|network is unreachable|tls handshake|killed|ETIMEDOUT|ECONNREFUSED/i

export const isRead = (args: string[]): boolean => READ_VERBS.has(args[0] ?? "")

type Breaker = { fails: number; openUntil: number }

export function createCallGuard(opts: { limit?: number; now?: () => number } = {}) {
  const limit = opts.limit ?? 6
  const now = opts.now ?? Date.now
  const inflight = new Map<string, Promise<string>>()
  const breakers = new Map<string, Breaker>()
  let running = 0
  const waiting: (() => void)[] = []

  const acquire = () =>
    new Promise<void>((resolve) => {
      if (running < limit) {
        running++
        resolve()
      } else waiting.push(() => (running++, resolve()))
    })
  const release = () => {
    running--
    waiting.shift()?.()
  }

  const breaker = (ctx: string) => breakers.get(ctx) ?? { fails: 0, openUntil: 0 }

  async function guarded(ctx: string, fn: () => Promise<string>): Promise<string> {
    const b = breaker(ctx)
    if (b.fails >= 3 && now() < b.openUntil) {
      throw new Error(`the cluster is not answering (slow or unreachable), asking again in ${Math.ceil((b.openUntil - now()) / 1000)} s`)
    }
    await acquire()
    try {
      const out = await fn()
      breakers.delete(ctx)
      return out
    } catch (error) {
      if (SLOW.test(String((error as Error)?.message ?? error))) {
        const next = breaker(ctx)
        next.fails++
        next.openUntil = now() + Math.min(60_000, 5_000 * 2 ** Math.max(0, next.fails - 3))
        breakers.set(ctx, next)
      }
      throw error
    } finally {
      release()
    }
  }

  return {
    call(ctx: string | undefined, args: string[], fn: () => Promise<string>): Promise<string> {
      if (!isRead(args)) return fn()
      const key = `${ctx ?? ""}\0${args.join("\0")}`
      const shared = inflight.get(key)
      if (shared) return shared
      const p = guarded(ctx ?? "", fn).finally(() => inflight.delete(key))
      inflight.set(key, p)
      return p
    },
    /** For the screen: is this cluster being held off, and until when? */
    heldOff(ctx: string | undefined): number {
      const b = breaker(ctx ?? "")
      return b.fails >= 3 && now() < b.openUntil ? b.openUntil - now() : 0
    },
    stats: () => ({ running, waiting: waiting.length, inflight: inflight.size }),
  }
}

// Answers that hardly ever change (the kubeconfig, the server version) are kept for `ttl` ms instead of being asked again every
// beat: the profile showed `kubectl config view` spawned every 3 s, and 4 s each when the machine was busy. Failures are not kept.
export function createMemo(ttl: number, now: () => number = Date.now) {
  const kept = new Map<string, { at: number; value: Promise<string> }>()
  return {
    get(key: string, fn: () => Promise<string>): Promise<string> {
      const hit = kept.get(key)
      if (hit && now() - hit.at < ttl) return hit.value
      const value = fn()
      kept.set(key, { at: now(), value })
      value.catch(() => kept.get(key)?.value === value && kept.delete(key))
      return value
    },
    clear: () => kept.clear(),
  }
}

// How soon the big cluster read may run again: not before it has rested for as long as it took (at least `floor` ms). A cluster that
// needs 30 s for the read is not asked again every 4 s, which is what kept a freshly started cluster slow.
export const restFor = (tookMs: number, floor = 4000): number => Math.min(60_000, Math.max(floor, Math.round(tookMs * 1.5)))
