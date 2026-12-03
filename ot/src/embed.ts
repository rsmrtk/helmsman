import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import path from "node:path"

// Semantic memory without a model of our own: the vectors come from the same OpenAI-compatible provider the agent already
// uses (a Qwen / DashScope key, or anything with `/embeddings`). Nothing is installed locally. If there is no key, or the
// provider has no embeddings, the memory still works by words (full-text search) and says so.
//
// Text that leaves the machine is redacted first: a vector cannot be edited afterwards, so what was embedded stays embedded.

export type Embedder = {
  model: string
  dims: number
  /** where the text goes, for the record and for the person deciding whether it may */
  endpoint: string
  embed(texts: string[]): Promise<Float32Array[]>
}

// ---- redaction ------------------------------------------------------------------------------------------------------------

const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[private key]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[aws key id]"],
  [/\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}\b/g, "[github token]"],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[api key]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[jwt]"],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:)[^\s@/]+@/gi, "$1[redacted]@"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, "$1 [redacted]"],
  [/((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|authorization)["']?\s*[:=]\s*)(["']?)[^\s"',;]{4,}\2/gi, "$1[redacted]"],
  [/\b[A-Za-z0-9+/]{40,}={0,2}\b/g, "[blob]"], // long base64: secrets in a Secret's data, certificates
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[ip]"],
]


// A long run of base64 characters is only worth hiding if it looks like a secret. Hashes (hex), URL paths and long words
// matched the old rule and were wiped out of web pages the agent had fetched, which damaged the page more than it protected.
// Hex digests, all-lower-case words and paths, and path-like strings of low entropy are let through; anything else that long
// is hidden, because letting a real secret pass is the worse mistake.
function looksLikeSecretBlob(candidate: string): boolean {
  if (/^[0-9a-fA-F]+$/.test(candidate)) return false
  if (!/\d/.test(candidate) && !/[A-Z]/.test(candidate)) return false // all lower case: a word or a path
  if ((candidate.match(/\//g)?.length ?? 0) >= 3) {
    const counts = new Map<string, number>()
    for (const c of candidate) counts.set(c, (counts.get(c) ?? 0) + 1)
    const entropy = -[...counts.values()].reduce((sum, n) => sum + (n / candidate.length) * Math.log2(n / candidate.length), 0)
    if (entropy < 4.3) return false // path-like and not random
  }
  return true
}

function apply(text: string, re: RegExp, to: string): string {
  if (to !== "[blob]") return text.replace(re, to)
  return text.replace(re, (match) => (looksLikeSecretBlob(match.replace(/=+$/, "")) ? to : match))
}

/** For text that goes to the MODEL (tool output): secrets only. IPs and names stay, because diagnosis needs them. */
export function redactSecrets(text: string): string {
  let out = text
  for (const [re, to] of PATTERNS) if (to !== "[ip]") out = apply(out, re, to)
  return out
}

export function redact(text: string): string {
  let out = text
  for (const [re, to] of PATTERNS) out = apply(out, re, to)
  return out
}

// ---- the client ----------------------------------------------------------------------------------------------------------------

export type EmbedConfig = { url: string; key: string; model: string; dims?: number; batch?: number }

// From the environment, or ~/.config/hm/embeddings.yaml. A key is never written by hm; it is read from where you keep it.
export function embedConfig(env = process.env): EmbedConfig | undefined {
  let file: Record<string, any> = {}
  try {
    file = Bun.YAML.parse(readFileSync(path.join(env.HM_CONFIG_DIR ?? path.join(env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "hm"), "embeddings.yaml"), "utf8")) ?? {}
  } catch {}
  const url = env.HM_EMBED_URL ?? file.url
  const keyEnv = file.key_env as string | undefined
  const key = env.HM_EMBED_KEY ?? (keyEnv ? env[keyEnv] : undefined) ?? env.DASHSCOPE_API_KEY
  if (!url || !key) return undefined
  return { url: String(url).replace(/\/+$/, ""), key, model: String(env.HM_EMBED_MODEL ?? file.model ?? "text-embedding-v3"), dims: Number(env.HM_EMBED_DIMS ?? file.dims) || undefined, batch: Number(file.batch) || undefined }
}

const unit = (v: Float32Array) => {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n) || 1
  for (let i = 0; i < v.length; i++) v[i]! /= n
  return v
}

// OpenAI-compatible `POST {url}/embeddings`. DashScope takes at most 10 inputs per call, so the batch is 10 unless set.
export function httpEmbedder(cfg: EmbedConfig, fetcher: typeof fetch = fetch): Embedder {
  const batch = cfg.batch ?? 10
  const embedder: Embedder = {
    model: cfg.model,
    dims: cfg.dims ?? 0,
    endpoint: cfg.url,
    async embed(texts) {
      const out: Float32Array[] = []
      for (let i = 0; i < texts.length; i += batch) {
        const part = texts.slice(i, i + batch).map(redact)
        const res = await fetcher(`${cfg.url}/embeddings`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key}` },
          body: JSON.stringify({ model: cfg.model, input: part, ...(cfg.dims ? { dimensions: cfg.dims } : {}), encoding_format: "float" }),
          signal: AbortSignal.timeout(30_000),
        })
        if (!res.ok) {
          const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160)
          throw new Error(res.status === 401 || res.status === 403 ? `the embeddings endpoint refused the key (${res.status})` : res.status === 404 ? `${cfg.url} has no /embeddings (404): this provider or plan does not offer them` : `embeddings failed (${res.status}) ${body}`)
        }
        const json = (await res.json()) as { data?: { index: number; embedding: number[] }[] }
        const rows = [...(json.data ?? [])].sort((a, b) => a.index - b.index)
        if (rows.length !== part.length) throw new Error(`the embeddings endpoint returned ${rows.length} vectors for ${part.length} texts`)
        for (const r of rows) out.push(unit(Float32Array.from(r.embedding)))
      }
      if (out[0]) embedder.dims = out[0].length
      return out
    },
  }
  return embedder
}

// ---- vectors in a BLOB ------------------------------------------------------------------------------------------------------

export type Encoding = "f32" | "i8"

// float32: 4 bytes a dimension. int8: 1 byte a dimension plus a 4-byte scale; a unit vector loses about 1% of its precision,
// which does not change the order of the nearest neighbours in practice (tested), and the store is four times smaller.
export function encode(v: Float32Array, enc: Encoding): Uint8Array {
  if (enc === "f32") return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))
  let max = 0
  for (const x of v) max = Math.max(max, Math.abs(x))
  const scale = max / 127 || 1
  const out = new Uint8Array(4 + v.length)
  new DataView(out.buffer).setFloat32(0, scale, true)
  const q = new Int8Array(out.buffer, 4, v.length)
  for (let i = 0; i < v.length; i++) q[i] = Math.round(v[i]! / scale)
  return out
}

export function decode(blob: Uint8Array, enc: Encoding): Float32Array {
  if (enc === "f32") return new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength))
  const scale = new DataView(blob.buffer, blob.byteOffset, 4).getFloat32(0, true)
  const q = new Int8Array(blob.buffer, blob.byteOffset + 4, blob.byteLength - 4)
  const out = new Float32Array(q.length)
  for (let i = 0; i < q.length; i++) out[i] = q[i]! * scale
  return out
}

export const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!
  return s
}

export const textHash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16)
