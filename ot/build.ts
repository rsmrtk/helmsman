import solidPlugin from "@opentui/solid/bun-plugin"

// One self-contained executable: the Bun runtime, OpenTUI's native renderer and the app in a single file.
// HM_VERSION (the release tag, e.g. 2.0.0) is baked in; OUT names the file.
const version = (process.env.HM_VERSION ?? "2.0.0-dev").replace(/^v/, "")
const outfile = process.env.OUT ?? "./dist/helmsman"
const result = await Bun.build({
  entrypoints: ["./src/main.tsx"],
  plugins: [solidPlugin],
  // A built hm must not read a bunfig.toml / .env / tsconfig.json from whatever directory it is started in.
  compile: { outfile, autoloadBunfig: false, autoloadDotenv: false, autoloadTsconfig: false, autoloadPackageJson: false },
  minify: true,
  define: { HM_VERSION: JSON.stringify(version) },
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
console.log(`built ${outfile} (v${version})`)
