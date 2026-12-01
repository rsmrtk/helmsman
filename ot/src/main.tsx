import { render } from "@opentui/solid"
import { App } from "./app"

await render(() => <App />, { exitOnCtrlC: false, targetFps: 60 })
