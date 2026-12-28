#!/usr/bin/env bun

import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { resolveChannel } from "./utils"

const root = path.resolve(import.meta.dir, "..")
const required = [
  ...(process.platform === "win32" && resolveChannel() === "prod" ? ["node_modules/.zaovra/history.db"] : []),
  ...(process.platform === "win32"
    ? ["resources/bin/rg.exe", "resources/licenses/ripgrep-LICENSE-MIT.txt", "resources/licenses/ripgrep-UNLICENSE.txt"]
    : []),
  "out/main/index.js",
  "out/main/sidecar.js",
  "out/preload/index.js",
  "out/renderer/index.html",
  "resources/icons/icon.icns",
  "resources/icons/icon.ico",
  "resources/icons/icon.png",
  "resources/entitlements.plist",
]

const missing = (
  await Promise.all(
    required.map(async (file) => ({
      file,
      exists: await Bun.file(path.join(root, file)).exists(),
    })),
  )
).filter((item) => !item.exists)

if (missing.length > 0) {
  throw new Error(`Desktop package inputs are missing:\n${missing.map((item) => `- ${item.file}`).join("\n")}`)
}

const sidecar = await Bun.file(path.join(root, "out/main/sidecar.js")).text()
const serverChunk = sidecar.match(/import\("(\.\/chunks\/node-[^"]+\.js)"\)/)?.[1]
if (!serverChunk || !(await Bun.file(path.join(root, "out/main", serverChunk)).exists())) {
  throw new Error("Desktop sidecar does not reference an embedded Zaovra server chunk")
}

// A bundled migration importing its own entry point leaves top-level await
// unsettled even though all files exist. Load the exact chunk in a fresh Node
// process without starting a listener or opening an installed desktop profile.
const { version } = await Bun.file(path.join(root, "package.json")).json()
if (!version || (process.env.ZAOVRA_VERSION && process.env.ZAOVRA_VERSION !== version)) {
  throw new Error(`Desktop version ${version} does not match the requested build ${process.env.ZAOVRA_VERSION}`)
}
// Rollup may wrap the server namespace in a minified export. Check the public
// health response so a stale bundle cannot report a different release version.
const probe = `
  import assert from "node:assert/strict"
  const build = await import(process.argv[1])
  const servers = [build, ...Object.values(build)].filter((mod) => typeof mod?.Server?.Default === "function")
  assert.equal(servers.length, 1, "Expected one embedded Zaovra server")
  const response = await servers[0].Server.Default().app.request("/global/health")
  assert.equal(response.status, 200)
  const state = await response.json()
  assert.equal(state.healthy, true)
  assert.equal(state.version, process.argv[2], "Embedded server version differs from Electron")
  process.exit(0)
`
const home = mkdtempSync(path.join(os.tmpdir(), "zaovra-sidecar-"))
try {
  const entry = pathToFileURL(path.join(root, "out/main", serverChunk)).href
  execFileSync("node", ["--input-type=module", "--eval", probe, entry, version], {
    cwd: home,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: home,
      USERPROFILE: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      XDG_DATA_HOME: home,
      XDG_STATE_HOME: home,
      XDG_CONFIG_HOME: home,
      XDG_CACHE_HOME: home,
      ZAOVRA_DB: ":memory:",
      ZAOVRA_DISABLE_MODELS_FETCH: "true",
      ZAOVRA_DISABLE_AUTOUPDATE: "true",
    },
    timeout: 30_000,
    windowsHide: true,
  })
} finally {
  rmSync(home, { recursive: true, force: true })
}

console.log(`Desktop package inputs ready (${required.length} files checked, embedded server healthy at ${version})`)
