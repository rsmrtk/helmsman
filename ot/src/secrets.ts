// Showing a secret's values. hm never reads them into its lists or its index: only when you ask for one secret, with `x`,
// it fetches that secret, decodes it, and shows it on that one screen. Whether you may is decided by the cluster (RBAC:
// a forbidden answer is shown as it is) and by your policy (action `reveal`); every request is in the audit trail, which
// records the name of the secret and never a value.

import { MARK } from "./fleet"

const MAX_SHOWN = 4000

export type Value = { key: string; text: string; binary: boolean; bytes: number }

// base64 to text; a value that is not valid UTF-8 (a keystore, a certificate in DER) is not shown as garbage.
export function decodeValue(key: string, b64: string): Value {
  const buf = Buffer.from(b64 ?? "", "base64")
  const text = buf.toString("utf8")
  const binary = text.includes("�") || /[\u0000-\u0008\u000E-\u001F]/.test(text)
  return { key, text: binary ? "" : text, binary, bytes: buf.length }
}

export function secretLines(secret: any): string[] {
  const name = `${secret.metadata?.namespace ?? ""}/${secret.metadata?.name ?? ""}`
  const values = Object.entries<string>(secret.data ?? {}).map(([k, v]) => decodeValue(k, v))
  const out = [`${MARK.head}SECRET ${name}   ${secret.type ?? ""}`, `${MARK.warn}these are the real values: do not paste this screen anywhere`, ""]
  if (!values.length) return [...out, `${MARK.muted}no keys`]
  const col = Math.max(...values.map((v) => v.key.length)) + 2
  for (const v of values) {
    if (v.binary) {
      out.push(`${v.key.padEnd(col)}<${v.bytes} bytes of binary data>`)
      continue
    }
    const more = v.text.length > MAX_SHOWN ? `\n${" ".repeat(col)}... ${v.text.length - MAX_SHOWN} more characters` : ""
    const lines = (v.text.length > MAX_SHOWN ? v.text.slice(0, MAX_SHOWN) : v.text).replace(/\r/g, "").split("\n")
    out.push(`${v.key.padEnd(col)}${lines[0] ?? ""}`, ...lines.slice(1).map((l) => `${" ".repeat(col)}${l}`))
    if (more) out.push(more.slice(1))
  }
  return out
}
