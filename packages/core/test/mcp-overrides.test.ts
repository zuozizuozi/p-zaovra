import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect, Layer, Option } from "effect"
import { Config } from "@zaovra-ai/core/config"
import { ConfigCustomization } from "@zaovra-ai/core/config/customization"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { FSUtil } from "@zaovra-ai/core/fs-util"
import { Global } from "@zaovra-ai/core/global"
import { Location } from "@zaovra-ai/core/location"
import { MCP } from "@zaovra-ai/core/mcp"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { ToolOutputStore } from "@zaovra-ai/core/tool-output-store"
import { ApplicationTools } from "@zaovra-ai/core/tool/application-tools"
import { ToolRegistry } from "@zaovra-ai/core/tool/registry"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"

function document(input: unknown) {
  return new Config.Document({ type: "document", info: Option.getOrThrow(Config.decode(input)) })
}

const off = { enabled: false }
const on = { enabled: true }
const remote = { type: "remote", url: "https://fixture.invalid", headers: { "x-fixture": "private" } } as const
const local = { type: "local", command: ["never-run"], environment: { FLAG: "kept" } } as const
const base = document({
  mcp: { servers: { remote, local, pause: { ...local, disabled: true } }, timeout: { startup: 3000, request: 1000 } },
})

test("legacy toggles resolve only known names in order without mutating the inherited document", () => {
  const project = document({ mcp: { local: off, remote: off, missing: on, constructor: on }, skills: ["./new"] })
  const closer = document({ mcp: { remote: on, pause: on }, experimental: { mcp_timeout: 7000 } })
  const result = Config.latest([base, project, closer], "mcp")
  expect(result?.servers).toEqual({
    remote: { ...remote, disabled: false },
    local: { ...local, disabled: true },
    pause: { ...local, disabled: false },
  })
  expect(result?.timeout).toEqual({ startup: 3000, request: 7000 })
  expect(Config.latest([base, project], "skills")).toEqual(["./new"])
  expect(Config.latest([base], "mcp")?.servers?.pause.disabled).toBe(true)
  expect(Config.latest([base], "mcp")?.servers?.local.disabled).toBeUndefined()
  expect(Object.keys(Config.latest([project], "mcp")?.servers ?? {})).toEqual([])
  expect(JSON.stringify(project.info)).not.toContain("private")
})

test("a full MCP list still replaces earlier lists, mixed legacy settings inherit only named targets", () => {
  const mixed = document({ mcp: { local: off, extra: { ...remote, ...off } }, experimental: { mcp_timeout: 2000 } })
  const full = document({ mcp: { servers: { own: { ...local, disabled: true } } } })
  expect(Config.latest([base, mixed], "mcp")?.servers).toEqual({
    local: { ...local, disabled: true },
    extra: { ...remote, disabled: true },
  })
  expect(Config.latest([base, mixed, full, document({ mcp: { local: on } })], "mcp")?.servers).toEqual({
    own: { ...local, disabled: true },
  })
  expect(Config.latest([base, document({ mcp: { servers: {} } })], "mcp")?.servers).toEqual({})
})

test("a malformed legacy definition cannot silently become a switch", () => {
  for (const value of [
    { enabled: "false" },
    { enabled: true, type: "unknown" },
    { enabled: true, command: [] },
    { enabled: true, type: "remote" },
  ])
    expect(Option.isNone(Config.decode({ mcp: { local: value } }))).toBe(true)
})

function runtime(dir: string, global: string) {
  return AppNodeBuilder.build(LayerNode.group([Config.node, ApplicationTools.node, ToolRegistry.node, MCP.node]), [
    [Global.node, Global.layerWith({ config: global, home: path.join(global, "home") })],
    [
      Location.node,
      Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(dir) }))),
    ],
    [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
  ])
}

test("project switches gate stdio in its actual cwd and remote initialize before any tool use", async () => {
  await using tmp = await tmpdir()
  const global = path.join(tmp.path, "global")
  const file = path.join(global, "zaovra.json")
  const launches = path.join(tmp.path, "launches")
  const fixture = path.resolve(import.meta.dirname, "fixture/mcp-canonical-stdio.ts")
  const script = path.join(tmp.path, "record.ts")
  await Bun.write(
    script,
    'import { appendFileSync } from "node:fs"\nappendFileSync(' +
      JSON.stringify(launches) +
      ', process.cwd()+"\\n")\nawait import(' +
      JSON.stringify(Bun.pathToFileURL(fixture).href) +
      ")",
  )
  let requests = 0
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const message = (await request.json()) as { id?: number; method: string; params: { protocolVersion: string } }
      if (message.method === "initialize") requests++
      if (message.id === undefined) return new Response(null, { status: 202 })
      const result =
        message.method === "initialize"
          ? {
              protocolVersion: message.params.protocolVersion,
              serverInfo: { name: "test", version: "1" },
              capabilities: { tools: {} },
            }
          : { tools: [] }
      return Response.json({ jsonrpc: "2.0", id: message.id, result })
    },
  })
  try {
    const command = { type: "local", command: [process.execPath, script] }
    const http = { type: "remote", url: server.url.href, oauth: false }
    const raw = JSON.stringify({
      mcp: {
        local: command,
        remote: http,
        other: { ...command, ...off },
        asleep: { ...http, ...off },
      },
    })
    await Bun.write(file, raw)
    const disabled = { mcp: { local: off, remote: off } }
    const cases = [
      ["disabled", disabled, undefined],
      ["nested", disabled, undefined],
      ["mixed", { ...disabled, experimental: { mcp_timeout: 3000 } }, undefined],
      ["legacy", { mcp: { local: { ...command, ...off }, remote: { ...http, ...off } } }, undefined],
      [
        "native",
        { mcp: { servers: { local: { ...command, disabled: true }, remote: { ...http, disabled: true } } } },
        undefined,
      ],
      ["enable", { mcp: { local: off, remote: off, other: on, asleep: on } }, "other"],
      ["untouched", {}, "local"],
      ["reopened", disabled, undefined],
    ] as const
    const expected: string[] = []
    for (const [name, config, active] of cases) {
      const dir = path.join(tmp.path, name === "reopened" ? "disabled" : name)
      await fs.mkdir(dir, { recursive: true })
      const project = path.join(dir, name === "nested" ? ".zaovra/zaovra.jsonc" : "zaovra.json")
      if (name !== "reopened") await Bun.write(project, JSON.stringify(config))
      const statuses = await Effect.runPromise(
        Effect.flatMap(MCP.Service, (service) => service.status()).pipe(
          Effect.provide(runtime(dir, global)),
          Effect.scoped,
        ),
      )
      if (active) expected.push(dir)
      const cwd = (
        await Bun.file(launches)
          .text()
          .catch(() => "")
      )
        .split("\n")
        .filter(Boolean)
      expect(cwd).toEqual(expected)
      expect(requests).toBe(expected.length)
      expect(statuses.local.status).toBe(active === "local" ? "connected" : "disabled")
      expect(statuses.remote.status).toBe(active === "local" ? "connected" : "disabled")
      if (active === "other") {
        expect(statuses.other.status).toBe("connected")
        expect(statuses.asleep.status).toBe("connected")
      }
      expect(await Bun.file(file).text()).toBe(raw)
      expect(await Bun.file(project).json()).toEqual(config)
    }
  } finally {
    await server.stop(true)
  }
}, 30000)

test("editing a legacy project switch preserves its neighbors and never copies parent settings", async () => {
  await using tmp = await tmpdir()
  const global = path.join(tmp.path, "global")
  const project = path.join(tmp.path, "project", "zaovra.json")
  const file = path.join(global, "zaovra.json")
  const raw = JSON.stringify({ mcp: { servers: { remote, other: remote } } })
  await Bun.write(file, raw)
  await Bun.write(project, JSON.stringify({ mcp: { remote: off, other: off } }))
  const layer = AppNodeBuilder.build(LayerNode.group([Config.node, Global.node, FSUtil.node]), [
    [Global.node, Global.layerWith({ config: global, home: global })],
    [
      Location.node,
      Layer.succeed(
        Location.Service,
        Location.Service.of(location({ directory: AbsolutePath.make(path.dirname(project)) })),
      ),
    ],
  ])
  await Effect.runPromise(ConfigCustomization.toggleMCP("remote", true).pipe(Effect.provide(layer), Effect.scoped))
  expect(await Bun.file(file).text()).toBe(raw)
  const switched = { remote: on, other: off }
  expect(await Bun.file(project).json()).toEqual({ mcp: switched })
  const change = (name: string, add: boolean) =>
    Effect.runPromise(
      ConfigCustomization.updateMCP(
        name,
        add ? { type: "local", command: ["fixture"], disabled: true } : undefined,
      ).pipe(Effect.provide(layer), Effect.scoped),
    )
  await expect(change("remote", false)).rejects.toThrow()
  await expect(change("other", true)).rejects.toThrow()
  await change("new", true)
  expect(await Bun.file(project).json()).toEqual({
    mcp: { ...switched, new: { type: "local", command: ["fixture"], enabled: false } },
  })
  await change("new", false)
  expect(await Bun.file(project).json()).toEqual({ mcp: switched })
  await Bun.write(project, JSON.stringify({ mcp: { remote: off } }))
  await expect(change("new", true)).rejects.toThrow()
  expect(await Bun.file(project).json()).toEqual({ mcp: { remote: off } })
  const mixed = { remote: off, local: { ...local, ...off } }
  await Bun.write(project, JSON.stringify({ mcp: mixed }))
  await expect(change("local", false)).rejects.toThrow()
  expect(await Bun.file(project).json()).toEqual({ mcp: mixed })
  expect(await Bun.file(file).text()).toBe(raw)
})
