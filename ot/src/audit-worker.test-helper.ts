// Run as a separate process by safety.test.ts: writes N audit lines as fast as it can.
import { audit } from "./safety"
const [file, name, count] = process.argv.slice(2)
for (let i = 0; i < Number(count); i++) audit(file!, { context: "c", action: "cordon", name: `${name}-${i}`, outcome: "ok", detail: "x".repeat(i % 50) })
