import { expect, spyOn, test } from "bun:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import path from "path"
import { Effect, Exit, Layer } from "effect"
import { Config } from "@zaovra-ai/core/config"
import { ConfigMCP } from "@zaovra-ai/core/config/mcp"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { Location } from "@zaovra-ai/core/location"
import { MCP } from "@zaovra-ai/core/mcp"
import { PermissionV2 } from "@zaovra-ai/core/permission"
import { ProjectV2 } from "@zaovra-ai/core/project"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { ToolOutputStore } from "@zaovra-ai/core/tool-output-store"
import { ApplicationTools } from "@zaovra-ai/core/tool/application-tools"
import { ToolRegistry } from "@zaovra-ai/core/tool/registry"
import { SessionV2 } from "@zaovra-ai/core/session"
import { executeTool, toolDefinitions, toolIdentity } from "./lib/tool"

const directory = AbsolutePath.make(path.resolve(import.meta.dirname, "fixture"))

function remoteFixture() {
  const attempts = new Map<string, number>()
  const lists = new Map<string, number>()
  const probes: string[] = []
  const calls: string[] = []
  const clients: Client[] = []
  const version = { value: "original" }
  const connect = Client.prototype.connect
  const observe = spyOn(Client.prototype, "connect").mockImplementation(function (this: Client, ...args) {
    clients.push(this)
    return connect.apply(this, args)
  })
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const name = new URL(request.url).pathname.slice(1)
      if (request.method !== "POST") {
        if (name.startsWith("auth")) calls.push("auth-fallback")
        if (!lists.has(name)) probes.push(name)
        return new Response(null, { status: 405 })
      }
      const input = (await request.json()) as {
        id: number
        method: string
        params: { protocolVersion: string; name: string }
      }
      const respond = (result: unknown) => Response.json({ id: input.id, jsonrpc: "2.0", result })
      if (input.method === "initialize") {
        const count = (attempts.get(name) ?? 0) + 1
        attempts.set(name, count)
        if (count === 1 && name === "timeout") return new Response("timed out", { status: 408 })
        if (count === 1 && name === "limited") return new Response("too many requests", { status: 429 })
        if (count === 1 && name === "backoff")
          return new Response("try later", { status: 429, headers: { "Retry-After": "2" } })
        if (name === "auth") return new Response("access denied", { status: 403 })
        if (name === "auth401") return new Response("invalid credential", { status: 401 })
        if (name === "slow") await Bun.sleep(1250)
        if (name === "down" || (name === "temporary" && count === 1))
          return new Response("gateway unavailable", { status: 503 })
        return respond({
          protocolVersion: input.params.protocolVersion,
          serverInfo: { name, version: "1" },
          capabilities: { tools: { listChanged: true } },
        })
      }
      if (input.method === "tools/list") {
        const count = (lists.get(name) ?? 0) + 1
        lists.set(name, count)
        if ((name === "early" || name === "broken") && count === 1) {
          const event = (payload: object) =>
            "event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", ...payload }) + "\n\n"
          const change = event({ method: "notifications/tools/list_changed" })
          const result = { tools: [{ name: "obsolete", inputSchema: { type: "object" } }] }
          const error = { code: -32603, message: "discovery failed" }
          return new Response(
            change.repeat(3) + event({ id: input.id, ...(name === "early" ? { result } : { error }) }),
            {
              headers: { "Content-Type": "text/event-stream" },
            },
          )
        }
        if (name === "discovery" && attempts.get(name) === 1)
          return new Response("discovery unavailable", { status: 503 })
        return respond({ tools: [{ name: version.value, description: name, inputSchema: { type: "object" } }] })
      }
      if (input.method === "tools/call") {
        calls.push(name + "/" + input.params.name)
        if (name === "live" && input.params.name === "original") return new Response("unknown result", { status: 503 })
        return respond({ content: [{ type: "text", text: "ok" }] })
      }
      return new Response(null, { status: 202 })
    },
  })
  return {
    attempts,
    probes,
    lists,
    calls,
    clients,
    version,
    config: (...names: string[]) =>
      new ConfigMCP.Info({
        servers: Object.fromEntries(
          names.map((name) => [
            name,
            new ConfigMCP.Remote({
              type: "remote",
              url: "http://127.0.0.1:" + server.port + "/" + name,
              oauth: false,
              timeout: new ConfigMCP.Timeout({ startup: name === "slow" ? 450 : 1500, request: 1000 }),
            }),
          ]),
        ),
      }),
    async close() {
      observe.mockRestore()
      await server.stop(true)
    },
  }
}

test("initial tools/list coalesces early changes for its own successful connection only", async () => {
  const fixture = remoteFixture()
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const mcp = yield* MCP.Service
        const registry = yield* ToolRegistry.Service
        const names = () => toolDefinitions(registry).pipe(Effect.map((tools) => tools.map((tool) => tool.name)))
        for (let i = 0; i < 60 && !(yield* names()).includes("mcp_early_original"); i++) yield* Effect.sleep(25)
        expect(yield* names()).toContain("mcp_early_original")
        expect(yield* names()).not.toContain("mcp_early_obsolete")
        expect((yield* mcp.status()).broken.status).toBe("failed")
        const result = yield* executeTool(registry, {
          sessionID: SessionV2.ID.make("ses_early"),
          ...toolIdentity,
          call: { type: "tool-call", id: "call-early", name: "mcp_early_original", input: {} },
        })
        expect(result.type).toBe("text")
        expect(fixture.calls).toEqual(["early/original"])
        yield* mcp.disconnect("early")
        expect(yield* names()).not.toContain("mcp_early_original")
        expect(Object.fromEntries(fixture.lists)).toEqual({ early: 2, broken: 1, healthy: 1 })
        fixture.version.value = "replacement"
        yield* mcp.reconnect("early")
        expect(yield* names()).toContain("mcp_early_replacement")
        expect(yield* names()).not.toContain("mcp_early_original")
        expect(fixture.lists.get("early")).toBe(3)
        expect(fixture.calls).toEqual(["early/original"])
      }).pipe(Effect.provide(layer(fixture.config("early", "broken", "healthy"))), Effect.scoped),
    )
  } finally {
    await fixture.close()
  }
})

test("408 and 429 retain the original handshake status without probing SSE or retrying a tool", async () => {
  const fixture = remoteFixture()
  const names = ["timeout", "limited", "backoff"]
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const mcp = yield* MCP.Service
        yield* Effect.sleep(475)
        const statuses = yield* mcp.status()
        expect(statuses.healthy.status).toBe("connected")
        for (const name of names) {
          expect(fixture.attempts.get(name)).toBe(1)
          expect(fixture.probes).not.toContain(name)
          expect(statuses[name]).toMatchObject({
            status: "failed",
            error: expect.stringContaining(name === "timeout" ? "408" : "429"),
          })
          expect(JSON.stringify(statuses[name])).not.toContain("405")
          yield* mcp.reconnect(name)
          expect((yield* mcp.status())[name].status).toBe("connected")
          expect(fixture.attempts.get(name)).toBe(2)
          expect(fixture.lists.get(name)).toBe(1)
        }
        expect(fixture.calls).toEqual([])
      }).pipe(Effect.provide(layer(fixture.config("healthy", ...names))), Effect.scoped),
    )
  } finally {
    await fixture.close()
  }
})

test("remote startup isolates a 503, recovers once, and never retries authorization failures", async () => {
  const fixture = remoteFixture()
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const mcp = yield* MCP.Service
        const registry = yield* ToolRegistry.Service
        const healthy = (yield* mcp.status()).healthy
        expect(healthy.status).toBe("connected")
        const result = yield* executeTool(registry, {
          sessionID: SessionV2.ID.make("ses_healthy"),
          ...toolIdentity,
          call: { type: "tool-call", id: "call-healthy", name: "mcp_healthy_original", input: {} },
        })
        expect(result.type).toBe("text")
        yield* Effect.sleep(1250)
        const statuses = yield* mcp.status()
        expect(statuses.temporary.status).toBe("connected")
        expect(statuses.auth.status).toBe("failed")
        expect(statuses.auth401.status).toBe("failed")
        expect(statuses.down.status).toBe("failed")
        expect(Object.fromEntries(fixture.attempts)).toEqual({ temporary: 2, healthy: 1, auth: 1, auth401: 1, down: 2 })
        expect(fixture.calls).toEqual(["healthy/original"])
      }).pipe(Effect.provide(layer(fixture.config("healthy", "temporary", "auth", "auth401", "down"))), Effect.scoped),
    )
    await Bun.sleep(600)
    expect(fixture.attempts.get("temporary")).toBe(2)
  } finally {
    await fixture.close()
  }
})

test("a slow server cannot prevent healthy startup or recovery from a transient first tool listing", async () => {
  const fixture = remoteFixture()
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const mcp = yield* MCP.Service
        const registry = yield* ToolRegistry.Service
        const names = () => toolDefinitions(registry).pipe(Effect.map((tools) => tools.map((tool) => tool.name)))
        expect(yield* names()).toContain("mcp_healthy_original")
        expect((yield* mcp.status()).slow.status).toBe("failed")
        for (let i = 0; i < 60 && !(yield* names()).includes("mcp_discovery_original"); i++) yield* Effect.sleep(25)
        expect(yield* names()).toContain("mcp_discovery_original")
        expect((yield* mcp.status()).discovery.status).toBe("connected")
        expect(Object.fromEntries(fixture.attempts)).toEqual({ slow: 1, healthy: 1, discovery: 2 })
        expect(fixture.calls).toEqual([])
      }).pipe(Effect.provide(layer(fixture.config("slow", "healthy", "discovery"))), Effect.scoped),
    )
  } finally {
    await fixture.close()
  }
})

test("remote disconnect, scope exit and explicit reconnect supersede a delayed startup retry", async () => {
  for (const action of ["disconnect", "reconnect", "exit"] as const) {
    const fixture = remoteFixture()
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const mcp = yield* MCP.Service
          expect((yield* mcp.status()).temporary.status).toBe("failed")
          if (action === "exit") return
          yield* mcp[action]("temporary")
          yield* Effect.sleep(550)
          expect((yield* mcp.status()).temporary.status).toBe(action === "disconnect" ? "disabled" : "connected")
        }).pipe(Effect.provide(layer(fixture.config("temporary"))), Effect.scoped),
      )
      if (action === "exit") await Bun.sleep(600)
      expect(fixture.attempts.get("temporary")).toBe(action === "reconnect" ? 2 : 1)
    } finally {
      await fixture.close()
    }
  }
})

test("remote close replaces tools once without replay, ignores late listeners and honors disconnect", async () => {
  const fixture = remoteFixture()
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const mcp = yield* MCP.Service
        const registry = yield* ToolRegistry.Service
        const old = fixture.clients[0]
        const late = old.onclose!
        const names = () => toolDefinitions(registry).pipe(Effect.map((tools) => tools.map((tool) => tool.name)))
        const call = (name: string) =>
          executeTool(registry, {
            sessionID: SessionV2.ID.make("ses_live"),
            ...toolIdentity,
            call: { type: "tool-call", id: "call-" + name, name: "mcp_live_" + name, input: {} },
          })
        expect((yield* call("original")).type).toBe("error")
        fixture.version.value = "updated"
        yield* Effect.promise(() => old.close())
        for (let i = 0; i < 60 && !(yield* names()).includes("mcp_live_updated"); i++) yield* Effect.sleep(25)
        expect(yield* names()).toContain("mcp_live_updated")
        expect(yield* names()).not.toContain("mcp_live_original")
        late()
        yield* Effect.sleep(50)
        expect((yield* call("updated")).type).toBe("text")
        expect(fixture.calls).toEqual(["live/original", "live/updated"])
        yield* Effect.promise(() => fixture.clients.at(-1)!.close())
        yield* mcp.disconnect("live")
        yield* Effect.sleep(650)
        expect((yield* mcp.status()).live.status).toBe("disabled")
        expect(fixture.attempts.get("live")).toBe(2)
        expect(yield* names()).not.toContain("mcp_live_updated")
      }).pipe(Effect.provide(layer(fixture.config("live"))), Effect.scoped),
    )
  } finally {
    await fixture.close()
  }
})

test.each([100, 120_000])("progress renews the idle deadline but has a total cap (request=%d)", async (timeout) => {
  // Calls through to the real SDK and stdio server; inspect the actual dispatch options without a ten-minute test.
  const requests = spyOn(Client.prototype, "request")
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const registry = yield* ToolRegistry.Service
        const result = yield* executeTool(registry, {
          sessionID: SessionV2.ID.make("ses_mcp_deadline"),
          ...toolIdentity,
          call: { type: "tool-call", id: "call-deadline", name: "mcp_fixture_echo", input: { text: "ok" } },
        })
        expect(result.type).toBe("text")
        const sent = requests.mock.calls.findLast(([request]) => request.method === "tools/call")
        expect(sent?.[2]).toMatchObject({
          timeout,
          resetTimeoutOnProgress: true,
          maxTotalTimeout: Math.max(timeout * 10, 600_000),
        })
      }).pipe(
        Effect.provide(
          layer(
            new ConfigMCP.Info({
              servers: {
                fixture: new ConfigMCP.Local({
                  type: "local",
                  command: [process.execPath, path.join(directory, "mcp-canonical-stdio.ts")],
                  timeout: new ConfigMCP.Timeout({ request: timeout }),
                }),
              },
            }),
          ),
        ),
        Effect.scoped,
      ),
    )
  } finally {
    requests.mockRestore()
  }
})
function layer(mcp: ConfigMCP.Info) {
  return AppNodeBuilder.build(LayerNode.group([ApplicationTools.node, ToolRegistry.node, MCP.node]), [
    [
      Config.node,
      Layer.succeed(
        Config.Service,
        Config.Service.of({
          entries: () => Effect.succeed([new Config.Document({ type: "document", info: new Config.Info({ mcp }) })]),
        }),
      ),
    ],
    [
      Location.node,
      Layer.succeed(
        Location.Service,
        Location.Service.of({ directory, project: { id: ProjectV2.ID.global, directory } }),
      ),
    ],
    [PermissionV2.node, Layer.mock(PermissionV2.Service, { assert: () => Effect.void })],
    [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
  ])
}

test.each([1000, undefined])("catalog requests honor server timeout before global fallback (%s)", async (request) => {
  const requests = spyOn(Client.prototype, "request")
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const registry = yield* ToolRegistry.Service
        const mcp = yield* MCP.Service
        const calls = [
          { name: "list_mcp_resources", input: { server: "fixture" } },
          { name: "list_mcp_resource_templates", input: { server: "fixture" } },
          { name: "read_mcp_resource", input: { server: "fixture", uri: "memory://project/facts" } },
          { name: "list_mcp_prompts", input: { server: "fixture" } },
          { name: "get_mcp_prompt", input: { server: "fixture", name: "review", arguments: { target: "runtime" } } },
        ]
        for (const call of calls) {
          const result = yield* executeTool(registry, {
            sessionID: SessionV2.ID.make("ses_mcp_catalog"),
            ...toolIdentity,
            call: { type: "tool-call", id: call.name, ...call },
          })
          expect(result.type).toBe("text")
        }
        yield* mcp.resources()
        yield* mcp.prompts()
        yield* mcp.renderPrompt("fixture", "review", { target: "runtime" })
        for (const method of [
          "resources/list",
          "resources/templates/list",
          "resources/read",
          "prompts/list",
          "prompts/get",
        ]) {
          const sent = requests.mock.calls.filter(([value]) => value.method === method)
          expect(sent.length).toBeGreaterThan(0)
          for (const call of sent) expect(call[2]?.timeout).toBe(request ?? 2000)
        }
      }).pipe(
        Effect.provide(
          layer(
            new ConfigMCP.Info({
              timeout: new ConfigMCP.Timeout({ request: 2000 }),
              servers: {
                fixture: new ConfigMCP.Local({
                  type: "local",
                  command: [process.execPath, path.join(directory, "mcp-canonical-stdio.ts")],
                  timeout: new ConfigMCP.Timeout({ request }),
                }),
              },
            }),
          ),
        ),
        Effect.scoped,
      ),
    )
  } finally {
    requests.mockRestore()
  }
})

test("startup deadline closes SSE without an endpoint and reports failed", async () => {
  const state = { opened: false, closed: false }
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (request.method !== "GET") return new Response(null, { status: 405 })
      return new Response(
        new ReadableStream({
          start(controller) {
            state.opened = true
            controller.enqueue(new TextEncoder().encode(": waiting for endpoint\n\n"))
          },
          cancel() {
            state.closed = true
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      )
    },
  })
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const mcp = yield* MCP.Service
        const result = yield* mcp.reconnect("slow").pipe(Effect.timeout(1500), Effect.exit)
        expect(state.opened).toBe(true)
        expect(Exit.isSuccess(result)).toBe(true)
        const status = yield* mcp.status()
        expect(status.slow.status).toBe("failed")
        if (status.slow.status === "failed") expect(status.slow.error).toMatch(/timed out/i)
        yield* Effect.sleep(30)
        expect(state.closed).toBe(true)
      }).pipe(
        Effect.provide(
          layer(
            new ConfigMCP.Info({
              servers: {
                slow: new ConfigMCP.Remote({
                  type: "remote",
                  url: `http://127.0.0.1:${server.port}/mcp`,
                  oauth: false,
                  disabled: true,
                  timeout: new ConfigMCP.Timeout({ startup: 100 }),
                }),
              },
            }),
          ),
        ),
        Effect.scoped,
      ),
    )
  } finally {
    await server.stop(true)
  }
})
