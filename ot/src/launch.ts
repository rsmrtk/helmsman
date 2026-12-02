// How helmsman was started: `helmsman --context prod -n web -c pods` opens that cluster, namespace and resource directly
// instead of the cluster picker.

export type Launch = { context?: string; namespace?: string; command?: string; write?: boolean }

export function parseLaunch(argv: string[]): Launch {
  const out: Launch = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const value = () => {
      const v = argv[++i]
      if (!v || v.startsWith("-")) throw new Error(`${arg} needs a value`)
      return v
    }
    const eq = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : undefined
    if (arg === "--context" || arg.startsWith("--context=")) out.context = eq ?? value()
    else if (arg === "-n" || arg === "--namespace" || arg.startsWith("--namespace=")) out.namespace = eq ?? value()
    else if (arg === "-c" || arg === "--command" || arg.startsWith("--command=")) out.command = eq ?? value()
    else if (arg === "--write" || arg === "--readwrite") out.write = true
    else if (arg === "--readonly" || arg === "--headless") continue
    else throw new Error(`unknown flag ${arg}: try helmsman --help`)
  }
  return out
}

export const launch: Launch = (() => {
  try {
    return parseLaunch(process.argv.slice(2).filter((a) => !["init", "doctor", "version", "help", "incident"].includes(a)))
  } catch {
    return {}
  }
})()
