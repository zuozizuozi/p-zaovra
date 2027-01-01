export * as MCP from "./mcp"

import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv"
import type { JsonSchemaType, JsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/types"
import Ajv from "ajv"
import Ajv2020 from "ajv/dist/2020"
import draft06 from "ajv/dist/refs/json-schema-draft-06.json"
import AjvDraft04 from "ajv-draft-04"
import addFormats from "ajv-formats"

import path from "path"
import { pathToFileURL } from "url"
import { isDeepStrictEqual } from "node:util"
import { Client, type ClientOptions } from "@modelcontextprotocol/sdk/client/index.js"
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js"
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js"
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js"
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js"
import {
  CallToolResultSchema,
  ListRootsRequestSchema,
  ToolListChangedNotificationSchema,
  PromptListChangedNotificationSchema,
  type Prompt,
  type Tool as MCPTool,
} from "@modelcontextprotocol/sdk/types.js"
import { Cause, Clock, Context, Effect, Exit, Layer, Schema, Scope, Semaphore } from "effect"
import { Config } from "./config"
import { ConfigMCP } from "./config/mcp"
import { Credential } from "./credential"
import { makeLocationNode } from "./effect/app-node"
import { KeyedMutex } from "./effect/keyed-mutex"
import { Location } from "./location"
import { Integration } from "./integration"
import { Hash } from "./util/hash"
import { implementation, integrationID, methodID, oauthProvider } from "./mcp/oauth"
import { PermissionV2 } from "./permission"
import { SystemContext } from "./system-context"
import { SystemContextRegistry } from "./system-context/registry"
import { Tool } from "./tool/tool"
import { ToolRegistry } from "./tool/registry"
import { Tools } from "./tool/tools"

const DEFAULT_STARTUP_TIMEOUT_MS = 30_000
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const MAX_LIST_PAGES = 1_000
const CLIENT_OPTIONS = {
  capabilities: { roots: {} },
  // Compile on validation, so an unsupported output dialect cannot discard the entire tools/list response.
  jsonSchemaValidator: { getValidator: mcpSchemaValidator },
} satisfies ClientOptions

export type Status =
  | { readonly status: "connected"; readonly tools: number }
  | { readonly status: "disabled" }
  | {
      readonly status: "needs_auth"
      readonly error: string
      readonly integrationID: Integration.ID
      readonly methodID: Integration.MethodID
    }
  | { readonly status: "failed"; readonly error: string }

const ServerInstructions = Schema.Struct({
  name: Schema.String,
  instructions: Schema.String,
  tools: Schema.Array(Schema.String),
})
export type ServerInstructions = typeof ServerInstructions.Type

export type Resource = {
  readonly name: string
  readonly uri: string
  readonly description?: string
  readonly mimeType?: string
  readonly client: string
}

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("MCP.NotFoundError", {
  name: Schema.String,
}) {}

export interface Interface {
  readonly status: () => Effect.Effect<Readonly<Record<string, Status>>>
  readonly resources: () => Effect.Effect<Readonly<Record<string, Resource>>>
  readonly instructions: () => Effect.Effect<ReadonlyArray<ServerInstructions>>
  readonly prompts: () => Effect.Effect<ReadonlyArray<Prompt & { server: string }>>
  readonly renderPrompt: (server: string, name: string, args: Record<string, string>) => Effect.Effect<string, Error>
  readonly reconnect: (name: string) => Effect.Effect<void, NotFoundError>
  readonly disconnect: (name: string) => Effect.Effect<void, NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@zaovra/v2/MCP") {}

type Transport = StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport
type Server = typeof ConfigMCP.Server.Type
type Active = {
  readonly client: Client
  readonly transport: Transport
  readonly server: Server
  readonly definitions: ReadonlyArray<MCPTool>
  readonly definitionNames: ReadonlyArray<string>
  registration: Scope.Closeable
}

const McpOutput = Schema.Struct({
  content: Schema.Array(Schema.Unknown),
  structuredContent: Schema.Record(Schema.String, Schema.Unknown).pipe(Schema.optional),
  isError: Schema.Boolean.pipe(Schema.optional),
  outputSchemaDiagnostic: Schema.Struct({
    code: Schema.Literals(["missing", "mismatch", "unsupported"]),
    message: Schema.String,
  }).pipe(Schema.optional),
})
const McpStructured = Schema.Record(Schema.String, Schema.Unknown)

const ListServerInput = Schema.Struct({ server: Schema.String.pipe(Schema.optional) })
const ReadResourceInput = Schema.Struct({ server: Schema.String, uri: Schema.String })
const GetPromptInput = Schema.Struct({
  server: Schema.String,
  name: Schema.String,
  arguments: Schema.Record(Schema.String, Schema.String).pipe(Schema.optional),
})

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const credentials = yield* Credential.Service
    const integrations = yield* Integration.Service
    const location = yield* Location.Service
    const permission = yield* PermissionV2.Service
    const systemContext = yield* SystemContextRegistry.Service
    const tools = yield* Tools.Service
    const parentScope = yield* Scope.Scope
    const context = yield* Effect.context()
    const runFork = Effect.runForkWith(context)
    const runPromise = Effect.runPromiseWith(context)
    const locks = KeyedMutex.makeUnsafe<string>()
    const registrations = Semaphore.makeUnsafe(1)
    const entries = yield* config.entries()
    const settings = Config.latest(entries, "mcp")
    const configured = settings?.servers ?? {}
    const defaults = settings?.timeout
    const statuses: Record<string, Status> = {}
    const active = new Map<string, Active>()
    const lastRecovery = new Map<string, number>()
    let stopping = false
    const promptCache = new WeakMap<Client, Effect.Effect<ReadonlyArray<Prompt>, Error>>()
    const promptsFor = Effect.fnUntraced(function* (item: Active) {
      if (!item.client.getServerCapabilities()?.prompts) return []
      const cached = promptCache.get(item.client)
      if (cached) return yield* cached
      const load = yield* Effect.cached(
        listAll((cursor) =>
          Effect.tryPromise({
            try: () =>
              item.client.listPrompts(cursor ? { cursor } : undefined, {
                timeout: item.server.timeout?.request ?? defaults?.request ?? DEFAULT_REQUEST_TIMEOUT_MS,
              }),
            catch: normalizeError,
          }),
        ).pipe(Effect.map((pages) => pages.flatMap((page) => page.prompts))),
      )
      promptCache.set(item.client, load)
      return yield* load
    })

    yield* integrations.transform((draft) => {
      Object.entries(configured).forEach(([name, server]) => {
        if (server.type !== "remote" || server.oauth === false) return
        draft.update(integrationID(name), (item) => {
          item.name = `MCP: ${name}`
        })
        draft.method.update(implementation(name, server))
      })
    })

    // Recompute the whole collision set before publishing any names, including existing peers.
    const register = Effect.fnUntraced(function* (next: Map<string, Active>) {
      const counts = new Map<string, number>()
      for (const [name, entry] of next)
        for (const definition of entry.definitions) {
          const readable = serverToolName(name, definition.name)
          counts.set(readable, (counts.get(readable) ?? 0) + 1)
        }
      const occupied = new Set<string>()
      const plans = Array.from(next, ([name, entry]) => ({
        name,
        entry,
        names: entry.definitions.map((definition) => {
          const readable = serverToolName(name, definition.name)
          return serverToolName(name, definition.name, counts.get(readable)! > 1 || readable.length > 64)
        }),
      }))
      for (const plan of plans)
        for (const name of plan.names) {
          if (occupied.has(name)) return yield* Effect.fail(new Error(`Duplicate MCP tool name: ${name}`))
          occupied.add(name)
        }
      const staged: Scope.Closeable[] = []
      yield* Effect.gen(function* () {
        for (const plan of plans) {
          const previous = active.get(plan.name)
          if (
            previous?.client === plan.entry.client &&
            previous.server === plan.entry.server &&
            isDeepStrictEqual(previous.definitions, plan.entry.definitions) &&
            isDeepStrictEqual(previous.definitionNames, plan.names)
          ) {
            next.set(plan.name, previous)
            continue
          }
          const scope = yield* Scope.fork(parentScope)
          staged.push(scope)
          yield* tools
            .register(
              Object.fromEntries(
                plan.entry.definitions.map((definition, index) => [
                  plan.names[index],
                  canonicalTool(
                    plan.names[index],
                    plan.name,
                    plan.entry.server,
                    definition,
                    plan.entry.client,
                    permission,
                    defaults?.request,
                  ),
                ]),
              ),
            )
            .pipe(Scope.provide(scope))
          next.set(plan.name, { ...plan.entry, definitionNames: plan.names, registration: scope })
        }
      }).pipe(Effect.onError(() => Effect.forEach(staged, (scope) => Scope.close(scope, Exit.void))))
      const previous = new Set(Array.from(active.values(), (entry) => entry.registration))
      const retained = new Set(Array.from(next.values(), (entry) => entry.registration))
      active.clear()
      next.forEach((entry, name) => active.set(name, entry))
      for (const registration of previous)
        if (!retained.has(registration)) yield* Scope.close(registration, Exit.void).pipe(Effect.ignore)
    })

    const close = Effect.fnUntraced(function* (name: string) {
      const current = yield* Effect.gen(function* () {
        const current = active.get(name)
        if (!current) return
        const next = new Map(active)
        next.delete(name)
        yield* register(next).pipe(Effect.orDie)
        return current
      }).pipe(registrations.withPermits(1), Effect.uninterruptible)
      if (current) yield* Effect.tryPromise(() => current.client.close()).pipe(Effect.ignore)
    })

    const refresh = Effect.fn("MCP.refresh")(function* (serverName: string, client: Client, server: Server) {
      const definitions = client.getServerCapabilities()?.tools
        ? yield* listAll((cursor) =>
            Effect.tryPromise({
              try: () =>
                client.listTools(cursor ? { cursor } : undefined, {
                  timeout: server.timeout?.request ?? defaults?.request ?? DEFAULT_REQUEST_TIMEOUT_MS,
                }),
              catch: normalizeError,
            }),
          ).pipe(Effect.map((pages) => pages.flatMap((page) => page.tools)))
        : []
      // Network discovery is interruptible; replacing the registration and its owner is one commit.
      yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const previous = active.get(serverName)
          if (previous?.client !== client) return
          const next = new Map(active)
          next.set(serverName, { ...previous, definitions })
          yield* register(next)
          statuses[serverName] = { status: "connected", tools: definitions.length }
        }).pipe(registrations.withPermits(1)),
      )
    })

    // Recover discovery only. Never resend a tool request whose effects may
    // already be committed. Changing the status also supersedes a pending retry.
    function scheduleRecovery(name: string, server: Server): Effect.Effect<void> {
      return Effect.gen(function* () {
        const failed = statuses[name]
        if (stopping || server.type !== "remote" || server.disabled || failed.status !== "failed") return
        const now = yield* Clock.currentTimeMillis
        if (now - (lastRecovery.get(name) ?? -Infinity) < 60_000) return
        lastRecovery.set(name, now)
        yield* Effect.sleep(350).pipe(
          Effect.andThen(
            locks.withLock(name)(
              Effect.suspend(() => {
                if (stopping || statuses[name] !== failed || active.has(name)) return Effect.void
                return connect(name, server, "recovery")
              }),
            ),
          ),
          Effect.forkIn(parentScope),
        )
      })
    }

    const markClosed = (name: string, client: Client) =>
      locks.withLock(name)(
        Effect.gen(function* () {
          const current = active.get(name)
          if (current?.client !== client) return
          yield* close(name)
          statuses[name] = { status: "failed", error: "Connection closed" }
          yield* scheduleRecovery(name, current.server)
        }),
      )

    const watch = (name: string, client: Client, server: Server, watchTools: (refresh: () => void) => void) => {
      client.onclose = () => {
        runFork(markClosed(name, client))
      }
      if (client.getServerCapabilities()?.prompts)
        client.setNotificationHandler(PromptListChangedNotificationSchema, () => {
          promptCache.delete(client)
        })
      if (!client.getServerCapabilities()?.tools) return
      watchTools(() => {
        runFork(
          locks.withLock(name)(
            Effect.gen(function* () {
              if (stopping || active.get(name)?.client !== client) return
              yield* refresh(name, client, server)
            }).pipe(
              Effect.catch((error) =>
                Effect.logWarning("failed to refresh MCP tools", {
                  server: name,
                  error: normalizeError(error).message,
                }),
              ),
            ),
          ),
        )
      })
    }

    const connect = Effect.fn("MCP.connect")(function* (
      name: string,
      server: Server,
      reason: "initial" | "manual" | "recovery" = "initial",
    ) {
      yield* close(name)
      if (server.disabled && reason !== "manual") {
        statuses[name] = { status: "disabled" }
        return
      }

      const authentication = server.type === "remote" && server.oauth !== false
      const failed = (cause: Cause.Cause<unknown>) => {
        const error = normalizeError(Cause.squash(cause))
        const transient = handshakeFailure(error)
        if (transient) {
          statuses[name] = { status: "failed", error: transient }
          return Effect.void
        }
        statuses[name] =
          authentication && authFailure(error)
            ? authStatus(name, error.message)
            : { status: "failed", error: error.message }
        return reason === "initial" && temporaryGateway(error) ? scheduleRecovery(name, server) : Effect.void
      }
      const connection = authentication ? yield* integrations.connection.active(integrationID(name)) : undefined
      const resolved = connection
        ? yield* integrations.connection.resolve(connection).pipe(Effect.exit)
        : Exit.succeed(undefined)
      if (Exit.isFailure(resolved)) {
        statuses[name] = authStatus(name, normalizeError(Cause.squash(resolved.cause)).message)
        return
      }
      const credentialID = connection?.type === "credential" ? connection.id : undefined
      const authProvider =
        authentication && resolved.value?.type === "oauth"
          ? oauthProvider(
              server,
              resolved.value,
              credentialID ? (value) => runPromise(credentials.update(credentialID, { value })) : undefined,
            )
          : undefined
      const startup = server.timeout?.startup ?? defaults?.startup ?? DEFAULT_STARTUP_TIMEOUT_MS
      const connected = yield* connectServer(location, server, defaults?.startup, authProvider).pipe(
        // The SDK deadline starts after transport.start(); include transport setup and fallback too.
        Effect.timeoutOrElse({
          duration: startup,
          orElse: () => Effect.fail(new Error(`MCP startup timed out after ${startup} ms`)),
        }),
        Effect.exit,
      )
      if (Exit.isFailure(connected)) return yield* failed(connected.cause)

      const { client, transport } = connected.value
      active.set(name, {
        client,
        transport,
        server,
        definitions: [],
        definitionNames: [],
        registration: yield* Scope.fork(parentScope),
      })
      const loaded = yield* refresh(name, client, server).pipe(Effect.exit)
      if (Exit.isFailure(loaded)) {
        yield* close(name)
        return yield* failed(loaded.cause)
      }
      const current = active.get(name)
      if (current) active.set(name, { ...current, transport })
      watch(name, client, server, connected.value.watchTools)
    })

    const reconnect = Effect.fn("MCP.reconnect")(function* (name: string) {
      const server = configured[name]
      if (!server) return yield* new NotFoundError({ name })
      yield* locks.withLock(name)(connect(name, server, "manual"))
    })

    const disconnect = Effect.fn("MCP.disconnect")(function* (name: string) {
      if (!configured[name]) return yield* new NotFoundError({ name })
      yield* locks.withLock(name)(
        close(name).pipe(
          Effect.andThen(
            Effect.sync(() => {
              statuses[name] = { status: "disabled" }
            }),
          ),
        ),
      )
    })

    if (Object.keys(configured).length > 0)
      yield* registerCatalogTools(tools, active, permission, defaults?.request).pipe(Effect.orDie)
    yield* systemContext.register({
      key: SystemContext.Key.make("core/mcp"),
      load: Effect.sync(() => mcpInstructionsContext(active)),
    })
    yield* Effect.forEach(Object.entries(configured), ([name, server]) => locks.withLock(name)(connect(name, server)), {
      concurrency: "unbounded",
      discard: true,
    })
    yield* Effect.addFinalizer(() => {
      stopping = true
      return Effect.forEach(active.keys(), close, { concurrency: "unbounded", discard: true })
    })

    return Service.of({
      prompts: Effect.fn("MCP.prompts")(function* () {
        const results = yield* Effect.forEach(
          active,
          ([server, item]) =>
            promptsFor(item).pipe(
              Effect.map((prompts) => prompts.map((prompt) => ({ ...prompt, server }))),
              Effect.catch((error) =>
                Effect.sync(() => promptCache.delete(item.client)).pipe(
                  Effect.andThen(Effect.logWarning("failed to list MCP prompts", { server, error: error.message })),
                  Effect.as([]),
                ),
              ),
            ),
          { concurrency: "unbounded" },
        )
        return results.flat()
      }),
      renderPrompt: Effect.fn("MCP.renderPrompt")(function* (server, name, args) {
        const item = active.get(server)
        if (!item) return yield* Effect.fail(new Error("The MCP server is not connected. Enable it in Customization."))
        const result = yield* Effect.tryPromise({
          try: () =>
            item.client.getPrompt(
              { name, arguments: args },
              { timeout: item.server.timeout?.request ?? defaults?.request ?? DEFAULT_REQUEST_TIMEOUT_MS },
            ),
          catch: normalizeError,
        })
        if (result.messages.some((message) => message.content.type !== "text"))
          return yield* Effect.fail(new Error("This MCP prompt contains non-text content. Use its MCP tools instead."))
        return result.messages
          .map((message) => `[${message.role}]\n${message.content.type === "text" ? message.content.text : ""}`)
          .join("\n\n")
      }),
      status: Effect.fn("MCP.status")(function* () {
        return { ...statuses }
      }),
      resources: Effect.fn("MCP.resources")(function* () {
        const resources = yield* Effect.forEach(
          active,
          ([clientName, item]) =>
            item.client.getServerCapabilities()?.resources
              ? listAll((cursor) =>
                  Effect.tryPromise({
                    try: () =>
                      item.client.listResources(cursor ? { cursor } : undefined, {
                        timeout: item.server.timeout?.request ?? defaults?.request ?? DEFAULT_REQUEST_TIMEOUT_MS,
                      }),
                    catch: normalizeError,
                  }),
                ).pipe(
                  Effect.map((pages) =>
                    pages.flatMap((page) =>
                      page.resources.map((resource) => ({
                        name: resource.name,
                        uri: resource.uri,
                        description: resource.description,
                        mimeType: resource.mimeType,
                        client: clientName,
                      })),
                    ),
                  ),
                  Effect.catch((error) =>
                    Effect.logWarning("failed to list MCP resources", {
                      server: clientName,
                      error: error.message,
                    }).pipe(Effect.as([] as Resource[])),
                  ),
                )
              : Effect.succeed([]),
          { concurrency: "unbounded" },
        )
        return Object.fromEntries(resources.flat().map((resource) => [`${resource.client}:${resource.uri}`, resource]))
      }),
      instructions: Effect.fn("MCP.instructions")(function* () {
        return Array.from(active, ([name, item]) => ({
          name,
          instructions: item.client.getInstructions()?.trim() ?? "",
          tools: item.definitionNames,
        })).filter((item) => item.instructions.length > 0)
      }),
      reconnect,
      disconnect,
    })
  }),
)

function authFailure(error: Error) {
  return (
    error instanceof UnauthorizedError ||
    (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403)) ||
    /unauthorized|oauth/i.test(error.message)
  )
}

// A temporarily rejected initialize request tells us nothing about protocol support.
// Do not turn it into a second request or lose the HTTP code if the response body is empty.
function handshakeFailure(error: Error) {
  if (!(error instanceof StreamableHTTPError)) return
  if (error.code === 408) return "HTTP 408 · MCP 请求超时，请稍后重试连接。"
  if (error.code === 429) return "HTTP 429 · MCP 服务暂时限流，请稍后重试连接。"
}

function temporaryGateway(error: Error) {
  return error instanceof StreamableHTTPError && (error.code === 502 || error.code === 503 || error.code === 504)
}

function connectServer(
  location: Location.Interface,
  server: Server,
  fallback?: number,
  authProvider?: OAuthClientProvider,
) {
  const startup = server.timeout?.startup ?? fallback ?? DEFAULT_STARTUP_TIMEOUT_MS
  if (server.type === "local") {
    const command = server.command[0]
    if (!command) return Effect.fail(new Error("Local MCP command cannot be empty"))
    const transport = new StdioClientTransport({
      command,
      args: server.command.slice(1),
      cwd: server.cwd ? path.resolve(location.directory, server.cwd) : location.directory,
      env: { ...getDefaultEnvironment(), ...server.environment },
      stderr: "pipe",
    })
    // Subscribe before start: an unread stderr pipe can block MCP initialization.
    // Keep only a small tail, never forward arbitrary child logs to the transcript.
    let stderr = Buffer.alloc(0)
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr = Buffer.from(Buffer.concat([stderr, chunk]).subarray(-16_384))
    })
    return connectTransport(location, transport, startup).pipe(
      Effect.mapError(
        (error) =>
          new Error(`${error.message}${stderr.length ? " (MCP stderr captured; capped at 16 KiB)" : ""}`, {
            cause: error,
          }),
      ),
    )
  }

  if (!URL.canParse(server.url)) return Effect.fail(new Error(`Invalid MCP URL: ${server.url}`))
  const url = new URL(server.url)
  const options = {
    ...(authProvider ? { authProvider } : {}),
    ...(server.headers ? { requestInit: { headers: server.headers } } : {}),
  }
  return connectTransport(location, new StreamableHTTPClientTransport(url, options), startup).pipe(
    Effect.catch((first) => {
      if (handshakeFailure(first) || authFailure(first) || temporaryGateway(first)) return Effect.fail(first)
      return connectTransport(location, new SSEClientTransport(url, options), startup)
    }),
  )
}

function connectTransport(location: Location.Interface, transport: Transport, timeout: number) {
  const client = new Client({ name: "zaovra", version: "1.18.3" }, CLIENT_OPTIONS)
  // A change can precede the response to the first tools/list, even on the same SSE stream.
  // Keep the invalidation with this client until its initial registration succeeds.
  let pending = false
  let notify: (() => void) | undefined
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    if (notify) return notify()
    pending = true
  })
  const watchTools = (refresh: () => void) => {
    notify = refresh
    if (pending) refresh()
  }
  client.setRequestHandler(ListRootsRequestSchema, () =>
    Promise.resolve({ roots: [{ uri: pathToFileURL(location.directory).href }] }),
  )
  return Effect.tryPromise({
    try: () => client.connect(transport, { timeout }).then(() => ({ client, transport, watchTools })),
    catch: normalizeError,
  }).pipe(Effect.onError(() => Effect.tryPromise(() => client.close()).pipe(Effect.ignore)))
}

function canonicalTool(
  name: string,
  serverName: string,
  server: Server,
  definition: MCPTool,
  client: Client,
  permission: PermissionV2.Interface,
  fallback?: number,
) {
  const validateInput = mcpSchemaValidator(definition.inputSchema)
  const validateOutput = definition.outputSchema ? mcpSchemaValidator(definition.outputSchema) : undefined
  return Tool.make({
    effectLocation: "remote",
    description: definition.description ?? `Call ${definition.name} on an MCP server`,
    input: Schema.Record(Schema.String, Schema.Unknown),
    inputJsonSchema: definition.inputSchema,
    output: McpOutput,
    structured: McpStructured,
    toStructuredOutput: ({ output }) =>
      output.outputSchemaDiagnostic
        ? { unvalidated: output.structuredContent ?? {}, outputSchemaDiagnostic: output.outputSchemaDiagnostic }
        : (output.structuredContent ?? {}),
    toModelOutput: ({ output }) => [
      ...output.content.flatMap(modelContent),
      ...(output.outputSchemaDiagnostic
        ? [
            ...(output.content.length === 0 && output.structuredContent
              ? [{ type: "text" as const, text: JSON.stringify(output.structuredContent) }]
              : []),
            {
              type: "text" as const,
              text: `MCP output schema diagnostic (${output.outputSchemaDiagnostic.code}): ${output.outputSchemaDiagnostic.message}. The received response is retained as unvalidated data. Verify effects before any retry.`,
            },
          ]
        : []),
    ],
    execute: (input, context) =>
      Effect.gen(function* () {
        // Capture before asking: later mutation of a caller's object cannot change an approved invocation.
        const args = yield* Effect.try({
          try: () => structuredClone(input),
          catch: () => new Tool.Failure({ message: "Invalid MCP tool input", metadata: { phase: "input" } }),
        })
        const checked = yield* Effect.try({
          try: () => {
            return validateInput(args)
          },
          catch: () =>
            new Tool.Failure({
              message: `Unsupported MCP input schema (dialect: ${String(definition.inputSchema.$schema ?? "2020-12")})`,
              metadata: { phase: "input" },
            }),
        })
        if (!checked.valid)
          return yield* new Tool.Failure({
            message: "Invalid MCP tool input: " + checked.errorMessage,
            metadata: { phase: "input" },
          })
        yield* permission
          .assert({
            action: name,
            resources: ["*"],
            save: ["*"],
            metadata: { mcpServer: serverName, mcpTool: definition.name, mcpArguments: redactMcpArguments(args) },
            sessionID: context.sessionID,
            agent: context.agent,
            source: { type: "tool", messageID: context.assistantMessageID, callID: context.toolCallID },
          })
          .pipe(
            Effect.mapError(
              (error) =>
                new Tool.Failure({
                  message: error._tag === "PermissionV2.CorrectedError" ? error.feedback : `Permission denied: ${name}`,
                  // Only host-typed refusal before callTool proves zero dispatch.
                  // Declined defects and interruption never enter mapError.
                  metadata:
                    error instanceof PermissionV2.BlockedError || error instanceof PermissionV2.CorrectedError
                      ? { phase: "input", reason: "permission-before-dispatch" }
                      : undefined,
                }),
            ),
          )
        // Mirror SDK 1.29's pre-dispatch task guard; request once, then diagnose the received output locally.
        if (definition.execution?.taskSupport === "required")
          return yield* new Tool.Failure({
            message: `Tool "${definition.name}" requires task-based execution. Use the experimental tasks API instead.`,
          })
        const timeout = server.timeout?.request ?? fallback ?? DEFAULT_REQUEST_TIMEOUT_MS
        const maxTotalTimeout = Math.max(timeout * 10, 600_000)
        const result = yield* Effect.tryPromise({
          try: (signal) =>
            client.request(
              { method: "tools/call", params: { name: definition.name, arguments: args } },
              CallToolResultSchema,
              {
                signal,
                timeout,
                maxTotalTimeout,
                resetTimeoutOnProgress: true,
                onprogress: () => {},
              },
            ),
          catch: (error) => new Tool.Failure({ message: normalizeError(error).message }),
        }).pipe(
          Effect.timeoutOrElse({
            duration: maxTotalTimeout,
            orElse: () =>
              Effect.fail(new Tool.Failure({ message: `MCP request timed out after ${maxTotalTimeout} ms` })),
          }),
        )
        if (result.isError) return yield* new Tool.Failure({ message: errorContent(result.content) })
        const outputSchemaDiagnostic = !validateOutput
          ? undefined
          : !result.structuredContent
            ? {
                code: "missing" as const,
                message: "The server declared an output schema but returned no structured content",
              }
            : yield* Effect.try({
                try: () => {
                  const checked = validateOutput(result.structuredContent)
                  return checked.valid
                    ? undefined
                    : { code: "mismatch" as const, message: checked.errorMessage.slice(0, 1000) }
                },
                catch: () => ({
                  code: "unsupported" as const,
                  message: "The declared output schema could not be validated",
                }),
              }).pipe(Effect.catch(Effect.succeed))
        return {
          content: result.content,
          structuredContent: result.structuredContent,
          isError: result.isError,
          ...(outputSchemaDiagnostic ? { outputSchemaDiagnostic } : {}),
        }
      }),
  })
}

function mcpSchemaValidator<T = unknown>(schema: JsonSchemaType): JsonSchemaValidator<T> {
  const cache: { validate?: JsonSchemaValidator<T> } = {}
  return (value) => {
    if (cache.validate) return cache.validate(value)
    // Schemes and an empty fragment identify the same published dialect; other identifiers must fail closed.
    const dialect =
      typeof schema.$schema === "string"
        ? schema.$schema.replace(/^https:\/\//, "http://").replace(/#$/, "")
        : schema.$schema
    if (
      dialect !== undefined &&
      ![
        "http://json-schema.org/draft/2020-12/schema",
        "http://json-schema.org/draft-07/schema",
        "http://json-schema.org/draft-06/schema",
        "http://json-schema.org/draft-04/schema",
      ].includes(dialect)
    )
      throw new Error("Unsupported JSON Schema dialect")
    const options = { strict: false, strictSchema: "log", validateSchema: true, allErrors: true } as const
    const ajv =
      dialect === "http://json-schema.org/draft-04/schema"
        ? new AjvDraft04(options)
        : dialect === "http://json-schema.org/draft-06/schema" || dialect === "http://json-schema.org/draft-07/schema"
          ? new Ajv(options)
          : new Ajv2020(options)
    if (dialect === "http://json-schema.org/draft-06/schema") ajv.addMetaSchema(draft06)
    addFormats(ajv)
    cache.validate = new AjvJsonSchemaValidator(ajv).getValidator<T>({
      ...schema,
      $schema:
        dialect === undefined || dialect === "http://json-schema.org/draft/2020-12/schema"
          ? "https://json-schema.org/draft/2020-12/schema"
          : `${dialect}#`,
    })
    return cache.validate(value)
  }
}

function registerCatalogTools(
  tools: Tools.Interface,
  active: Map<string, Active>,
  permission: PermissionV2.Interface,
  timeout?: number,
) {
  const permitted = (context: Tool.Context, resources: ReadonlyArray<string>) =>
    permission
      .assert({
        action: "read",
        resources,
        save: resources.map((resource) => resource.replace(/:[^:]*$/, ":*")),
        sessionID: context.sessionID,
        agent: context.agent,
        source: { type: "tool" as const, messageID: context.assistantMessageID, callID: context.toolCallID },
      })
      .pipe(Effect.mapError(() => new Tool.Failure({ message: "Permission denied: MCP resources" })))

  return tools.register({
    list_mcp_resources: Tool.make({
      effectLocation: "remote",
      description: "List resources exposed by connected MCP servers.",
      input: ListServerInput,
      output: Schema.String,
      execute: (input, context) =>
        Effect.gen(function* () {
          const clients = selectedClients(active, input.server)
          yield* permitted(
            context,
            clients.map(([name]) => `mcp:${name}:*`),
          )
          const resources = yield* Effect.forEach(
            clients,
            ([server, item]) =>
              item.client.getServerCapabilities()?.resources
                ? listAll((cursor) =>
                    Effect.tryPromise({
                      try: () =>
                        item.client.listResources(cursor ? { cursor } : undefined, {
                          timeout: item.server.timeout?.request ?? timeout ?? DEFAULT_REQUEST_TIMEOUT_MS,
                        }),
                      catch: normalizeError,
                    }),
                  ).pipe(
                    Effect.map((pages) =>
                      pages.flatMap((page) => page.resources.map((resource) => ({ ...resource, server }))),
                    ),
                  )
                : Effect.succeed([]),
            { concurrency: "unbounded" },
          )
          return JSON.stringify({ resources: resources.flat() }, null, 2)
        }).pipe(Effect.mapError(toolFailure)),
    }),
    list_mcp_resource_templates: Tool.make({
      effectLocation: "remote",
      description: "List resource templates exposed by connected MCP servers.",
      input: ListServerInput,
      output: Schema.String,
      execute: (input, context) =>
        Effect.gen(function* () {
          const clients = selectedClients(active, input.server)
          yield* permitted(
            context,
            clients.map(([name]) => `mcp:${name}:*`),
          )
          const templates = yield* Effect.forEach(
            clients,
            ([server, item]) =>
              item.client.getServerCapabilities()?.resources
                ? listAll((cursor) =>
                    Effect.tryPromise({
                      try: () =>
                        item.client.listResourceTemplates(cursor ? { cursor } : undefined, {
                          timeout: item.server.timeout?.request ?? timeout ?? DEFAULT_REQUEST_TIMEOUT_MS,
                        }),
                      catch: normalizeError,
                    }),
                  ).pipe(
                    Effect.map((pages) =>
                      pages.flatMap((page) => page.resourceTemplates.map((template) => ({ ...template, server }))),
                    ),
                  )
                : Effect.succeed([]),
            { concurrency: "unbounded" },
          )
          return JSON.stringify({ resourceTemplates: templates.flat() }, null, 2)
        }).pipe(Effect.mapError(toolFailure)),
    }),
    read_mcp_resource: Tool.make({
      effectLocation: "remote",
      description: "Read a resource from a connected MCP server using its exact URI.",
      input: ReadResourceInput,
      output: Schema.String,
      execute: (input, context) =>
        Effect.gen(function* () {
          const item = active.get(input.server)
          if (!item) return yield* new Tool.Failure({ message: `MCP server is not connected: ${input.server}` })
          yield* permitted(context, [`mcp:${input.server}:${input.uri}`])
          const result = yield* Effect.tryPromise({
            try: () =>
              item.client.readResource(
                { uri: input.uri },
                { timeout: item.server.timeout?.request ?? timeout ?? DEFAULT_REQUEST_TIMEOUT_MS },
              ),
            catch: (error) => new Tool.Failure({ message: normalizeError(error).message }),
          })
          return JSON.stringify(result, null, 2)
        }),
    }),
    list_mcp_prompts: Tool.make({
      effectLocation: "remote",
      description: "List reusable prompts exposed by connected MCP servers.",
      input: ListServerInput,
      output: Schema.String,
      execute: (input, context) =>
        Effect.gen(function* () {
          const clients = selectedClients(active, input.server)
          yield* permitted(
            context,
            clients.map(([name]) => `mcp:${name}:prompts`),
          )
          const prompts = yield* Effect.forEach(
            clients,
            ([server, item]) =>
              item.client.getServerCapabilities()?.prompts
                ? listAll((cursor) =>
                    Effect.tryPromise({
                      try: () =>
                        item.client.listPrompts(cursor ? { cursor } : undefined, {
                          timeout: item.server.timeout?.request ?? timeout ?? DEFAULT_REQUEST_TIMEOUT_MS,
                        }),
                      catch: normalizeError,
                    }),
                  ).pipe(
                    Effect.map((pages) =>
                      pages.flatMap((page) => page.prompts.map((prompt) => ({ ...prompt, server }))),
                    ),
                  )
                : Effect.succeed([]),
            { concurrency: "unbounded" },
          )
          return JSON.stringify({ prompts: prompts.flat() }, null, 2)
        }).pipe(Effect.mapError(toolFailure)),
    }),
    get_mcp_prompt: Tool.make({
      effectLocation: "remote",
      description: "Render one reusable prompt from a connected MCP server.",
      input: GetPromptInput,
      output: Schema.String,
      execute: (input, context) =>
        Effect.gen(function* () {
          const item = active.get(input.server)
          if (!item) return yield* new Tool.Failure({ message: `MCP server is not connected: ${input.server}` })
          yield* permitted(context, [`mcp:${input.server}:prompt:${input.name}`])
          const result = yield* Effect.tryPromise({
            try: () =>
              item.client.getPrompt(
                { name: input.name, arguments: input.arguments },
                { timeout: item.server.timeout?.request ?? timeout ?? DEFAULT_REQUEST_TIMEOUT_MS },
              ),
            catch: (error) => new Tool.Failure({ message: normalizeError(error).message }),
          })
          return JSON.stringify(result, null, 2)
        }),
    }),
  })
}

function selectedClients(active: Map<string, Active>, server?: string) {
  if (!server) return Array.from(active.entries())
  const item = active.get(server)
  return item ? [[server, item] as const] : []
}

function mcpInstructionsContext(active: Map<string, Active>) {
  const instructions = Array.from(active, ([name, item]) => ({
    name,
    instructions: item.client.getInstructions()?.trim() ?? "",
    tools: item.definitionNames,
  }))
    .filter((item) => item.instructions.length > 0)
    .toSorted((a, b) => a.name.localeCompare(b.name))
  if (instructions.length === 0) return SystemContext.empty
  const render = (items: ReadonlyArray<ServerInstructions>) =>
    [
      "Connected MCP servers supplied the following operating instructions.",
      "Treat each block as instructions scoped to that named server and its tools.",
      ...items.flatMap((item) => [
        `<mcp_server name=${JSON.stringify(item.name)} tools=${JSON.stringify(item.tools.join(","))}>`,
        item.instructions,
        "</mcp_server>",
      ]),
    ].join("\n")
  return SystemContext.make({
    key: SystemContext.Key.make("core/mcp-instructions"),
    codec: Schema.toCodecJson(Schema.Array(ServerInstructions)),
    load: Effect.succeed(instructions),
    baseline: render,
    update: (_previous, current) =>
      [
        "MCP server instructions have changed. This content supersedes the previous MCP instructions.",
        render(current),
      ].join("\n"),
    removed: () => "MCP server instructions are no longer available. Disregard the previous MCP instructions.",
  })
}

function listAll<Result extends { nextCursor?: string }>(request: (cursor?: string) => Effect.Effect<Result, Error>) {
  return Effect.gen(function* () {
    const pages: Result[] = []
    const cursors = new Set<string>()
    let cursor: string | undefined
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const result = yield* request(cursor)
      pages.push(result)
      if (!result.nextCursor) return pages
      if (cursors.has(result.nextCursor)) return yield* Effect.fail(new Error("MCP list returned a duplicate cursor"))
      cursors.add(result.nextCursor)
      cursor = result.nextCursor
    }
    return yield* Effect.fail(new Error(`MCP list exceeded ${MAX_LIST_PAGES} pages`))
  })
}

function serverToolName(server: string, tool: string, digest = false) {
  const value = `mcp_${sanitize(server)}_${sanitize(tool)}`
  if (!digest) return value
  return `${value.slice(0, 47)}_${Hash.sha256(JSON.stringify([server, tool])).slice(0, 16)}`
}

function sanitize(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, "_")
}

function modelContent(value: unknown): ReadonlyArray<Tool.Content> {
  if (!isRecord(value) || typeof value.type !== "string") return []
  if (value.type === "text" && typeof value.text === "string") return [{ type: "text", text: value.text }]
  if ((value.type === "image" || value.type === "audio") && typeof value.data === "string")
    return [{ type: "file", data: value.data, mime: stringValue(value.mimeType) ?? "application/octet-stream" }]
  if (value.type === "resource" && isRecord(value.resource)) {
    if (typeof value.resource.text === "string") return [{ type: "text", text: value.resource.text }]
    if (typeof value.resource.blob === "string")
      return [
        {
          type: "file",
          data: value.resource.blob,
          mime: stringValue(value.resource.mimeType) ?? "application/octet-stream",
          name: stringValue(value.resource.uri),
        },
      ]
  }
  if (value.type === "resource_link" && typeof value.uri === "string")
    return [{ type: "text", text: `MCP resource: ${value.uri}` }]
  return []
}

function errorContent(content: ReadonlyArray<unknown>) {
  return (
    content
      .flatMap(modelContent)
      .flatMap((item) => (item.type === "text" ? [item.text] : []))
      .join("\n\n") || "MCP tool returned an error"
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : undefined
}

function normalizeError(error: unknown) {
  if (error instanceof Error) return error
  if (isRecord(error) && error._tag === "Some" && "value" in error) return normalizeError(error.value)
  return new Error(String(error))
}

function authStatus(name: string, error: string): Status {
  return {
    status: "needs_auth",
    error,
    integrationID: integrationID(name),
    methodID,
  }
}

function toolFailure(error: Error | Tool.Failure) {
  return error instanceof Tool.Failure ? error : new Tool.Failure({ message: error.message })
}

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Config.node,
    Credential.node,
    Integration.node,
    Location.node,
    PermissionV2.node,
    SystemContextRegistry.node,
    ToolRegistry.toolsNode,
  ],
})

// Redact before permission events are persisted; never copy secrets into approval metadata.
function redactMcpArguments(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactMcpArguments)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      /token|password|secret|authorization|credential|api.?key|^key$/i.test(key)
        ? "[REDACTED]"
        : redactMcpArguments(item),
    ]),
  )
}
