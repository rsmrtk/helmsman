import { expect, test } from "bun:test"
import { decode, dot, embedConfig, encode, httpEmbedder, redact, textHash, type Embedder } from "./embed"
import { openStore } from "./incidents"

// A fake provider that knows synonyms: "oom" and "memory" land on the same axis, so a search by meaning finds what a search
// by words cannot. Real vectors do this statistically; this makes the behaviour testable without a network.
const CONCEPTS: Record<string, string[]> = {
  memory: ["oom", "oomkilled", "memory", "limit", "evicted"],
  network: ["dns", "timeout", "latency", "resolve", "connection"],
  disk: ["disk", "volume", "pvc", "full", "space"],
  cert: ["certificate", "tls", "expired", "x509"],
}
const axes = Object.keys(CONCEPTS)
const fake = (calls?: string[][]): Embedder => ({
  model: "fake-1",
  dims: axes.length,
  endpoint: "test://",
  async embed(texts) {
    calls?.push(texts)
    return texts.map((t) => {
      const v = new Float32Array(axes.length)
      const words = t.toLowerCase().match(/[a-z0-9]+/g) ?? []
      axes.forEach((a, i) => (v[i] = words.filter((w) => CONCEPTS[a]!.includes(w)).length))
      const n = Math.hypot(...v) || 1
      return v.map((x) => x / n)
    })
  },
})

test("redaction removes what must not leave the machine", () => {
  const s = redact(
    [
      "password=hunter2xyz and token: abcdef123456",
      "AKIAIOSFODNN7EXAMPLE and ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----",
      "data: " + "QUJD".repeat(20),
      "pod 10.244.0.15 failed",
    ].join("\n"),
  )
  for (const gone of ["hunter2xyz", "abcdef123456", "AKIAIOSFODNN7EXAMPLE", "ghp_abcdef", "eyJhbGci", "MIIEow", "QUJDQUJD", "10.244.0.15"]) expect(s).not.toContain(gone)
  expect(s).toContain("pod [ip] failed")
  expect(redact("OOMKilled after the deploy of web-7f9")).toBe("OOMKilled after the deploy of web-7f9") // ordinary text is left alone
})

test("int8 storage is four times smaller and keeps the order of the nearest neighbours", () => {
  const rnd = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  const r = rnd(7)
  const mk = () => {
    const v = Float32Array.from({ length: 1024 }, r)
    const n = Math.hypot(...v)
    return v.map((x) => x / n)
  }
  const q = mk()
  const docs = Array.from({ length: 200 }, mk)
  docs[17] = Float32Array.from(q.map((x, i) => x + 0.05 * (r() - 0)))
  const f32 = encode(docs[0]!, "f32")
  const i8 = encode(docs[0]!, "i8")
  expect(f32.byteLength).toBe(4096)
  expect(i8.byteLength).toBe(1028)
  expect(dot(decode(f32, "f32"), docs[0]!)).toBeCloseTo(1, 5)
  expect(dot(decode(i8, "i8"), docs[0]!)).toBeGreaterThan(0.999)
  const rank = (enc: "f32" | "i8") => docs.map((d, i) => [dot(q, decode(encode(d, enc), enc)), i] as const).sort((a, b) => b[0] - a[0]).slice(0, 5).map((x) => x[1])
  // random vectors are almost equally far from the question, so places 2-5 are noise: what must hold is that the real
  // neighbour is still first and that the shortlist is nearly the same
  expect(rank("i8")[0]).toBe(17)
  expect(rank("f32")[0]).toBe(17)
  expect(rank("i8").filter((i) => rank("f32").includes(i)).length).toBeGreaterThanOrEqual(4)
})

test("the client sends redacted text in batches of ten and checks what comes back", async () => {
  const seen: any[] = []
  const fetcher = (async (_url: string, init: any) => {
    const body = JSON.parse(init.body)
    seen.push(body)
    return new Response(JSON.stringify({ data: body.input.map((_: string, i: number) => ({ index: i, embedding: [3, 4] })) }), { status: 200 })
  }) as unknown as typeof fetch
  const e = httpEmbedder({ url: "https://x/v1/", key: "k", model: "text-embedding-v3", dims: 2 }, fetcher)
  const out = await e.embed(Array.from({ length: 23 }, (_, i) => `password=secret${i}abcd text ${i}`))
  expect(out).toHaveLength(23)
  expect(seen.map((b) => b.input.length)).toEqual([10, 10, 3])
  expect(JSON.stringify(seen)).not.toContain("secret1abcd")
  expect(seen[0].dimensions).toBe(2)
  expect(Array.from(out[0]!)).toEqual([0.6, 0.8].map((x) => Math.fround(x))) // unit length
  const bad = httpEmbedder({ url: "https://x/v1", key: "k", model: "m" }, (async () => new Response("", { status: 404 })) as any)
  await expect(bad.embed(["a"])).rejects.toThrow("no /embeddings")
  const denied = httpEmbedder({ url: "https://x/v1", key: "k", model: "m" }, (async () => new Response("", { status: 401 })) as any)
  await expect(denied.embed(["a"])).rejects.toThrow("refused the key")
})

test("configuration comes from the environment, and no key means no embeddings (not a crash)", () => {
  // an empty config directory: this must not depend on the embeddings.yaml of whoever runs the test
  const empty = { HM_CONFIG_DIR: "/nonexistent/hm-test" }
  expect(embedConfig({ ...empty })).toBeUndefined()
  expect(embedConfig({ ...empty, HM_EMBED_URL: "https://x/v1" })).toBeUndefined()
  expect(embedConfig({ ...empty, HM_EMBED_URL: "https://x/v1/", DASHSCOPE_API_KEY: "k" })).toMatchObject({ url: "https://x/v1", model: "text-embedding-v3" })
  expect(embedConfig({ ...empty, HM_EMBED_URL: "u", HM_EMBED_KEY: "k", HM_EMBED_MODEL: "m", HM_EMBED_DIMS: "512" })).toMatchObject({ model: "m", dims: 512 })
})

test("indexing sends only what is new or changed, and forgets what is gone", async () => {
  const s = openStore(":memory:")
  const calls: string[][] = []
  const e = fake(calls)
  const a = s.open({ title: "payments OOMKilled after deploy" })
  s.event(a.id, { kind: "note", text: "memory climbs after every release" })
  expect(await s.index(a.id, e)).toBe(2)
  expect(await s.index(a.id, e)).toBe(0) // nothing changed: nothing sent
  s.update(a.id, { root_cause: "limit too low" })
  expect(await s.index(a.id, e)).toBe(1) // only the head changed
  expect(calls.flat().filter((t) => t.includes("memory climbs"))).toHaveLength(1) // the note was sent once, not three times
  expect(s.vectorStats()).toMatchObject({ vectors: 2, incidents: 1, dims: 4, models: "fake-1" })
  const wide = { ...fake(), model: "fake-2" }
  expect(await s.index(a.id, wide)).toBe(2) // a different model: vectors are not comparable, so they are redone
})

test("by meaning an incident is found that shares no word with the question; by words alone it is not", async () => {
  const s = openStore(":memory:")
  const e = fake()
  const mem = s.open({ title: "checkout pods evicted overnight" })
  s.update(mem.id, { root_cause: "memory limit far too low", summary: "raised the limit" })
  const dns = s.open({ title: "dns timeouts between services" })
  s.update(dns.id, { root_cause: "coredns overloaded" })
  await s.indexAll(e)
  const question = "payments OOMKilled"
  expect(s.similar(question).map((h) => h.incident.id)).not.toContain(mem.id) // no shared word
  const r = await s.recall(question, e)
  expect(r.mode).toBe("hybrid")
  expect(r.hits[0]!.incident.id).toBe(mem.id)
  expect(r.hits.map((h) => h.incident.id)).not.toContain(dns.id) // an unrelated one scores nothing by meaning
})

test("hybrid ranks what both searches like above what only one likes", async () => {
  const s = openStore(":memory:")
  const e = fake()
  const both = s.open({ title: "disk full on the database volume" })
  s.update(both.id, { root_cause: "pvc out of space" })
  const wordsOnly = s.open({ title: "database failover drill" })
  s.update(wordsOnly.id, { summary: "the volume of alerts was fine" })
  await s.indexAll(e)
  const r = await s.recall("database volume disk full", e)
  expect(r.hits[0]!.incident.id).toBe(both.id)
})

test("without a key, or when the provider fails, recall falls back to words and says why", async () => {
  const s = openStore(":memory:")
  const i = s.open({ title: "dns timeouts in the mesh" })
  s.update(i.id, { root_cause: "coredns overloaded" })
  const none = await s.recall("dns timeouts", undefined)
  expect(none).toMatchObject({ mode: "words", why: "no embeddings configured" })
  expect(none.hits[0]!.incident.id).toBe(i.id)
  const broken: Embedder = { ...fake(), async embed() { throw new Error("no /embeddings (404)") } }
  const r = await s.recall("dns timeouts", broken)
  expect(r.mode).toBe("words")
  expect(r.why).toContain("404")
  expect(r.hits[0]!.incident.id).toBe(i.id)
})

test("removing an incident removes its vectors", async () => {
  const s = openStore(":memory:")
  const a = s.open({ title: "x memory" })
  await s.index(a.id, fake())
  expect(s.vectorStats().vectors).toBe(1)
  s.db.query("DELETE FROM incident WHERE id = ?").run(a.id)
  expect(s.vectorStats().vectors).toBe(0)
})

test("a password inside a URL is removed, the rest of the address stays", () => {
  expect(redact("psql postgres://app:hunter2hunter2@db.internal:5432/x")).toBe("psql postgres://app:[redacted]@db.internal:5432/x")
  expect(redact("see https://example.com/docs and git@host:repo")).toBe("see https://example.com/docs and git@host:repo")
})
