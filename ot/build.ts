import solidPlugin from "@opentui/solid/bun-plugin"

// One self-contained executable: the Bun runtime, OpenTUI's native renderer and the app in a single file.
const result = await Bun.build({
  entrypoints: ["./src/main.tsx"],
  plugins: [solidPlugin],
  compile: { outfile: "./dist/hm" },
  minify: true,
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
console.log("built dist/hm")
