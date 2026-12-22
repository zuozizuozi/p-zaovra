import { SessionCompaction } from "../src/session/compaction"
import { describe, expect } from "bun:test"
import { LLM, Message } from "@zaovra-ai/llm"
import { LLMClient, RequestExecutor } from "@zaovra-ai/llm/route"
import { DateTime, Effect, Layer } from "effect"
import { FetchHttpClient, Headers } from "effect/unstable/http"
import { Credential } from "@zaovra-ai/core/credential"
import { Integration } from "@zaovra-ai/core/integration"
import { ModelV2 } from "@zaovra-ai/core/model"
import { ProviderV2 } from "@zaovra-ai/core/provider"
import { ProjectV2 } from "@zaovra-ai/core/project"
import { SessionRunnerModel } from "@zaovra-ai/core/session/runner/model"
import { SessionV2 } from "@zaovra-ai/core/session"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { it } from "./lib/effect"

type Api =
  | {
      readonly type: "aisdk"
      readonly package: string
      readonly url?: string
      readonly settings?: Record<string, unknown>
    }
  | { readonly type: "native"; readonly url?: string; readonly settings: Record<string, unknown> }

const model = (api: Api, variants: ModelV2.Info["variants"] = []) =>
  ModelV2.Info.make({
    id: ModelV2.ID.make("test-model"),
    providerID: ProviderV2.ID.make("test-provider"),
    name: "Test model",
    api: { id: ModelV2.ID.make("api-test-model"), ...api },
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    request: {
      headers: { "x-test": "header" },
      body: { apiKey: "secret", custom_extension: { enabled: true } },
    },
    variants,
    time: { released: 0 },
    cost: [],
    status: "active",
    enabled: true,
    limit: { context: 100, output: 20 },
  })

describe("SessionRunnerModel", () => {
  for (const maxTokens of [undefined, 16384])
    it.effect(`compiles unknown Anthropic model capacity with a positive cap ${maxTokens}`, () =>
      Effect.gen(function* () {
        const resolved = yield* SessionRunnerModel.fromCatalogModel(
          ModelV2.Info.make({
            ...model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://example.test/v1" }),
            limit: { context: 0, output: 0 },
            request: { headers: {}, body: maxTokens === undefined ? {} : { maxTokens } },
          }),
        )
        const prepared = yield* LLMClient.prepare(LLM.request({ model: resolved, prompt: "hello" }))
        expect(prepared.body).toMatchObject({ max_tokens: maxTokens ?? 4096 })
        // An explicit request bound does not invent a known model capacity.
        expect(resolved.route.defaults.limits?.output).toBe(0)
      }),
    )

  for (const name of ["max_tokens", "maxTokens", "max_output_tokens", "max_completion_tokens"]) {
    it.effect(`normalizes the explicit output ceiling ${name}`, () =>
      Effect.gen(function* () {
        const resolved = yield* SessionRunnerModel.fromCatalogModel(
          ModelV2.Info.make({
            ...model({ type: "aisdk", package: "@ai-sdk/openai-compatible", url: "https://example.test/v1" }),
            request: { headers: {}, body: { [name]: 32000 } },
          }),
        )
        expect(resolved.route.defaults.generation?.maxTokens).toBe(32000)
        expect(resolved.route.defaults.http?.body).not.toHaveProperty(name)
      }),
    )
  }

  it.effect("uses the configured Chat output parameter in the actual compiled request", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        model({
          type: "aisdk",
          package: "@ai-sdk/openai-compatible",
          url: "https://example.test/openai",
          settings: { maxTokensParameter: "max_completion_tokens" },
        }),
      )
      const prepared = yield* LLMClient.prepare(
        LLM.request({ model: resolved, prompt: "test", generation: { maxTokens: 16384 } }),
      )
      expect(prepared.body).toMatchObject({ max_completion_tokens: 16384 })
      expect(JSON.parse(JSON.stringify(prepared.body))).not.toHaveProperty("max_tokens")
      expect(resolved.route.defaults.generation?.maxTokens).toBeUndefined()
    }),
  )

  for (const body of [{ max_tokens: 10, max_output_tokens: 20 }, { maxTokens: 0 }, { max_tokens: "16000" }]) {
    it.effect(`rejects invalid or conflicting output ceilings ${JSON.stringify(body)}`, () =>
      Effect.gen(function* () {
        const error = yield* SessionRunnerModel.fromCatalogModel(
          ModelV2.Info.make({
            ...model({ type: "aisdk", package: "@ai-sdk/openai-compatible", url: "https://example.test/v1" }),
            request: { headers: {}, body },
          }),
        ).pipe(Effect.flip)
        expect(error).toBeInstanceOf(SessionRunnerModel.InvalidOutputLimitError)
      }),
    )
  }

  for (const status of [200, 403, 404]) {
    it.effect(`keeps a pinned BYOK model and regional endpoint on catalog changes (HTTP ${status})`, () =>
      Effect.gen(function* () {
        const received: Array<{ path: string; body: unknown }> = []
        const reason = status === 403 ? "Region unavailable" : "Model unavailable"
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              async fetch(request) {
                received.push({ path: new URL(request.url).pathname, body: await request.json() })
                if (status !== 200) return Response.json({ error: { message: reason } }, { status })
                return new Response('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\n', {
                  headers: { "content-type": "text/event-stream" },
                })
              },
            }),
          ),
          (server) => Effect.sync(() => server.stop(true)),
        )
        const catalog = model({
          type: "aisdk",
          package: "@ai-sdk/openai-compatible",
          url: `http://127.0.0.1:${server.port}/east/v1`,
        })
        const resolved = yield* SessionRunnerModel.fromCatalogModel(
          ModelV2.Info.make({
            ...catalog,
            id: ModelV2.ID.make("provider-5.6"),
            api: { ...catalog.api, id: ModelV2.ID.make("east-5.6") },
            request: { headers: {}, body: {} },
          }),
          { type: "key", key: "test-only" },
        )
        const request = LLMClient.generate(LLM.request({ model: resolved, prompt: "Hello" })).pipe(
          Effect.provide(
            LLMClient.layer.pipe(Layer.provide(RequestExecutor.layer.pipe(Layer.provide(FetchHttpClient.layer)))),
          ),
        )
        if (status === 200) expect((yield* request).text).toBe("OK")
        else {
          const error = yield* request.pipe(Effect.flip)
          expect(error.reason).toMatchObject({ retryable: false })
          expect(error.reason.message).toContain(reason)
        }
        expect(received).toHaveLength(1)
        expect(received[0]).toMatchObject({ path: "/east/v1/chat/completions", body: { model: "east-5.6" } })
        for (const field of ["reasoning", "reasoning_effort", "thinking", "persistent"]) {
          expect(received[0].body).not.toHaveProperty(field)
        }
      }),
    )
  }

  for (const pkg of ["@ai-sdk/openai-compatible", "@openrouter/ai-sdk-provider", "@ai-sdk/anthropic"]) {
    it.effect(`sends catalog generation settings through real local HTTP for ${pkg}`, () =>
      Effect.gen(function* () {
        const received: Array<{ body: unknown; authorized: boolean }> = []
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              async fetch(request) {
                received.push({
                  body: await request.json(),
                  authorized:
                    pkg === "@ai-sdk/anthropic"
                      ? request.headers.get("x-api-key") === "test-only"
                      : request.headers.get("authorization") === "Bearer test-only",
                })
                const events =
                  pkg === "@ai-sdk/anthropic"
                    ? [
                        { type: "message_start", message: { usage: { input_tokens: 1 } } },
                        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
                        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } },
                        { type: "content_block_stop", index: 0 },
                        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
                        { type: "message_stop" },
                      ]
                    : [{ choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] }]
                return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
                  headers: { "content-type": "text/event-stream" },
                })
              },
            }),
          ),
          (server) => Effect.sync(() => server.stop(true)),
        )
        const resolved = yield* SessionRunnerModel.fromCatalogModel(
          ModelV2.Info.make({
            ...model({ type: "aisdk", package: pkg, url: `http://127.0.0.1:${server.port}/v1` }),
            request: {
              headers: {},
              body: {
                temperature: 0.2,
                max_tokens: 16000,
                top_p: 0.9,
                stop: "END",
                custom_extension: true,
                ...(pkg === "@ai-sdk/anthropic" ? { thinking: { type: "enabled", budget_tokens: 12000 } } : {}),
              },
            },
          }),
          { type: "key", key: "test-only" },
        )
        const result = yield* LLMClient.generate(LLM.request({ model: resolved, prompt: "Hello" })).pipe(
          Effect.provide(
            LLMClient.layer.pipe(Layer.provide(RequestExecutor.layer.pipe(Layer.provide(FetchHttpClient.layer)))),
          ),
        )
        expect(result.text).toBe("OK")
        expect(received).toHaveLength(1)
        expect(received[0]).toMatchObject({
          authorized: true,
          body: {
            model: "api-test-model",
            temperature: 0.2,
            max_tokens: 16000,
            top_p: 0.9,
            custom_extension: true,
            ...(pkg === "@ai-sdk/anthropic"
              ? { stop_sequences: ["END"], thinking: { type: "enabled", budget_tokens: 12000 } }
              : { stop: ["END"] }),
          },
        })
      }),
    )
  }

  for (const body of [
    { temperature: "wrong" },
    { model: "override" },
    { messages: [] },
    { tools: [] },
    { thinking: { type: "unsupported" } },
  ]) {
    it.effect(`rejects invalid or protocol-owned catalog settings: ${Object.keys(body)[0]}`, () =>
      Effect.gen(function* () {
        const resolved = yield* SessionRunnerModel.fromCatalogModel(
          ModelV2.Info.make({
            ...model({ type: "aisdk", package: "@ai-sdk/anthropic" }),
            request: { headers: {}, body },
          }),
        )
        const error = yield* LLMClient.prepare(LLM.request({ model: resolved, prompt: "Hello" })).pipe(Effect.flip)
        expect(error.reason.message).toContain("cannot overlay protocol-owned")
      }),
    )
  }

  for (const url of [undefined, "https://router.example/api/v1"]) {
    it.effect(`routes OpenRouter through native Chat with ${url ?? "the default endpoint"}`, () =>
      Effect.gen(function* () {
        const catalog = ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@openrouter/ai-sdk-provider", url }),
          api: { type: "aisdk", package: "@openrouter/ai-sdk-provider", url, id: ModelV2.ID.make("vendor/model") },
          request: { headers: { "HTTP-Referer": "https://zaovra.com/" }, body: { reasoning: { effort: "low" } } },
        })
        expect(SessionRunnerModel.supported(catalog)).toBe(true)
        const resolved = yield* SessionRunnerModel.fromCatalogModel(catalog, { type: "key", key: "test-only" })
        const prepared = yield* LLMClient.prepare(
          LLM.request({
            model: resolved,
            messages: [
              Message.assistant([
                {
                  type: "reasoning",
                  text: "Thought",
                  providerMetadata: {
                    openrouter: { reasoning_details: [{ type: "reasoning.text", text: "Thought", signature: "sig" }] },
                  },
                },
              ]),
            ],
          }),
        )
        expect(resolved.route.id).toBe("openrouter")
        expect(prepared.body).toMatchObject({
          messages: [
            { role: "assistant", reasoning_details: [{ type: "reasoning.text", text: "Thought", signature: "sig" }] },
          ],
        })
        expect(resolved.route.endpoint).toMatchObject({ baseURL: url ?? "https://openrouter.ai/api/v1" })
        expect(prepared.body).toMatchObject({ model: "vendor/model" })
        expect(resolved.route.defaults.http?.body).toEqual({ reasoning: { effort: "low" } })
        const headers = yield* resolved.route.auth.apply({
          request: LLM.request({ model: resolved, prompt: "Hello" }),
          method: "POST",
          url: `${url ?? "https://openrouter.ai/api/v1"}/chat/completions`,
          body: "{}",
          headers: Headers.empty,
        })
        expect(headers.authorization).toBe("Bearer test-only")
        expect(JSON.stringify(prepared.body)).not.toContain("test-only")
      }),
    )
  }

  for (const url of [undefined, "https://proxy.example/v1beta"]) {
    it.effect(`routes Gemini with header authentication at ${url ?? "the default endpoint"}`, () =>
      Effect.gen(function* () {
        const catalog = model({ type: "aisdk", package: "@ai-sdk/google", url })
        expect(SessionRunnerModel.supported(catalog)).toBe(true)
        const resolved = yield* SessionRunnerModel.fromCatalogModel(catalog, { type: "key", key: "test-only" })
        expect(resolved.route.endpoint).toMatchObject({
          baseURL: url ?? "https://generativelanguage.googleapis.com/v1beta",
        })
        const request = LLM.request({ model: resolved, prompt: "Hello" })
        const prepared = yield* LLMClient.prepare(request)
        const headers = yield* resolved.route.auth.apply({
          request,
          method: "POST",
          url: "https://proxy.example",
          body: "{}",
          headers: Headers.empty,
        })
        expect(headers["x-goog-api-key"]).toBe("test-only")
        expect(headers.authorization).toBeUndefined()
        expect(JSON.stringify(prepared.body)).not.toContain("test-only")
        expect(prepared.body).toHaveProperty("contents")
      }),
    )
  }

  it.effect("enables native PDF input for a configured Claude alias without changing the catalog", () =>
    Effect.gen(function* () {
      const configured = ModelV2.Info.make({
        ...model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://offline.example.test/v1" }),
        api: {
          id: ModelV2.ID.make("claude-haiku-5-5"),
          type: "aisdk",
          package: "@ai-sdk/anthropic",
          url: "https://offline.example.test/v1",
        },
      })
      const original = JSON.stringify(configured)
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_pdf_alias"),
        projectID: ProjectV2.ID.global,
        title: "PDF alias",
        model: { id: configured.id, providerID: configured.providerID },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })
      const resolved = yield* SessionRunnerModel.resolve(session, configured)
      expect(resolved.inputModalities).toEqual(["text", "pdf"])
      expect(resolved.catalogModel).toEqual({ id: configured.id, providerID: configured.providerID })
      expect(JSON.stringify(configured)).toBe(original)
    }),
  )

  it.effect("only explicit loopback models can opt into a bounded longer first response", () =>
    Effect.gen(function* () {
      for (const [url, value, expected] of [
        ["http://127.0.0.1:8181/v1", 600_000, 600_000],
        ["http://[::1]:8181/v1", 900_000, 900_000],
        ["https://localhost/v1", 400_000, 400_000],
        ["http://localhost.example/v1", 600_000, undefined],
        ["https://localhost@external.invalid", 600_000, undefined],
        ["https://remote.invalid/v1", 600_000, undefined],
        ["http://127.0.0.1/v1", 900_001, undefined],
        ["http://127.0.0.1/v1", "600000", undefined],
        ["http://127.0.0.1/v1", 0, undefined],
      ] as const) {
        const configured = model({
          type: "aisdk",
          package: "@ai-sdk/openai-compatible",
          url,
          settings: { localFirstEventTimeoutMs: value },
        })
        const session = SessionV2.Info.make({
          id: SessionV2.ID.make("ses_local_timeout"),
          projectID: ProjectV2.ID.global,
          title: "cold local model",
          model: { id: configured.id, providerID: configured.providerID },
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
          location: { directory: AbsolutePath.make("/project") },
        })
        const resolved = yield* SessionRunnerModel.resolve(session, configured)
        expect(resolved.localFirstEventTimeoutMs).toBe(expected)
        const request = LLM.request({ model: resolved, prompt: "hello" })
        const prepared = yield* LLMClient.prepare(request)
        expect(JSON.stringify(prepared.body)).not.toContain("localFirstEventTimeoutMs")
        expect(JSON.stringify(resolved.pricing)).not.toContain("localFirstEventTimeoutMs")
      }
    }),
  )

  it.effect("retains catalog visual capabilities when the API model name is an alias", () =>
    Effect.gen(function* () {
      const configured = ModelV2.Info.make({
        ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
        cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 1 } }],
      })
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_alias"),
        projectID: ProjectV2.ID.global,
        title: "alias",
        model: { id: configured.id, providerID: configured.providerID },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })
      const resolved = yield* SessionRunnerModel.resolve(session, configured)
      expect(configured.id).not.toBe(resolved.id)
      expect(resolved.inputModalities).toEqual(["text", "image"])
      expect(resolved.catalogModel).toEqual({ id: configured.id, providerID: configured.providerID })
      expect(resolved.pricing?.cost).toEqual(configured.cost)
      expect(resolved.pricing?.api.id).toBe(configured.api.id)
      expect(resolved.pricing?.request.body).toEqual({})
      expect(resolved.pricing?.request.headers).toEqual({})
      expect(JSON.stringify(resolved.pricing)).not.toContain("secret")
    }),
  )

  it.effect("maps catalog OpenAI AI SDK models into native Responses routes", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
      )

      expect(resolved).toMatchObject({ id: "api-test-model", provider: "test-provider" })
      expect(resolved.route).toMatchObject({
        id: "openai-responses",
        endpoint: { baseURL: "https://openai.example/v1" },
        defaults: {
          headers: { "x-test": "header" },
          limits: { context: 100, output: 20 },
          http: { body: { custom_extension: { enabled: true } } },
        },
      })
    }),
  )

  it.effect("keeps catalog apiKey credentials out of provider JSON", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
      )
      const prepared = yield* LLMClient.prepare(LLM.request({ model: resolved, prompt: "Hello" }))

      expect(JSON.stringify(prepared.body)).not.toContain("apiKey")
      expect(JSON.stringify(prepared.body)).not.toContain("secret")
    }),
  )

  it.effect("uses merged API settings for OpenAI-compatible auth and request defaults", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({
            type: "aisdk",
            package: "@ai-sdk/openai-compatible",
            url: "https://compatible.example/v1",
            settings: { apiKey: "settings-secret", compatibility: "strict" },
          }),
          request: { headers: {}, body: {} },
        }),
      )
      const request = LLM.request({ model: resolved, prompt: "Hello" })
      const headers = yield* resolved.route.auth.apply({
        request,
        method: "POST",
        url: "https://compatible.example/v1/chat/completions",
        body: "{}",
        headers: Headers.empty,
      })

      expect(headers.authorization).toBe("Bearer settings-secret")
      expect(resolved.route.defaults.http?.body).toEqual({})
    }),
  )

  it.effect("overlays selected OpenAI Session variant bodies", () =>
    Effect.gen(function* () {
      const catalog = model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }, [
        {
          id: ModelV2.VariantID.make("high"),
          headers: { "x-variant": "high" },
          body: {
            store: false,
            service_tier: "priority",
            temperature: 0.2,
            reasoning: { effort: "high" },
          },
        },
      ])
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_model_variant"),
        projectID: ProjectV2.ID.global,
        title: "test",
        model: {
          id: catalog.id,
          providerID: catalog.providerID,
          variant: ModelV2.VariantID.make("high"),
        },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })

      const resolved = yield* SessionRunnerModel.resolve(session, catalog)

      expect(resolved.inputModalities).toEqual(catalog.capabilities.input)
      expect(String(resolved.id)).toBe(String(catalog.api.id))

      expect(resolved.route.defaults.headers).toMatchObject({ "x-test": "header", "x-variant": "high" })
      expect(resolved.route.defaults.http?.body).toEqual({
        custom_extension: { enabled: true },
        store: false,
        service_tier: "priority",
        reasoning: { effort: "high" },
      })
      const prepared = yield* LLMClient.prepare(LLM.request({ model: resolved, prompt: "Hello" }))
      expect(prepared.body).toMatchObject({ temperature: 0.2 })
    }),
  )

  it.effect("overlays selected OpenAI-compatible Session variant bodies", () =>
    Effect.gen(function* () {
      const catalog = model(
        { type: "aisdk", package: "@ai-sdk/openai-compatible", url: "https://compatible.example/v1" },
        [
          {
            id: ModelV2.VariantID.make("high"),
            headers: {},
            body: { store: false, reasoning_effort: "high" },
          },
        ],
      )
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_compatible_variant"),
        projectID: ProjectV2.ID.global,
        title: "test",
        model: { id: catalog.id, providerID: catalog.providerID, variant: ModelV2.VariantID.make("high") },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })

      const resolved = yield* SessionRunnerModel.resolve(session, catalog)

      expect(resolved.route.defaults.http?.body).toEqual({
        custom_extension: { enabled: true },
        store: false,
        reasoning_effort: "high",
      })
    }),
  )

  it.effect("rejects an explicit unavailable Session variant during model resolution", () =>
    Effect.gen(function* () {
      const catalog = model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" })
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_model_variant_unavailable"),
        projectID: ProjectV2.ID.global,
        title: "test",
        model: {
          id: catalog.id,
          providerID: catalog.providerID,
          variant: ModelV2.VariantID.make("unknown"),
        },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })

      const failure = yield* SessionRunnerModel.resolve(session, catalog).pipe(Effect.flip)

      expect(failure).toMatchObject({
        _tag: "SessionRunnerModel.VariantUnavailableError",
        providerID: "test-provider",
        modelID: "test-model",
        variant: "unknown",
      })
      expect(failure.message).toBe("Variant unavailable for test-provider/test-model: unknown")
    }),
  )

  it.effect("overlays selected Anthropic Session variant bodies", () =>
    Effect.gen(function* () {
      const catalog = model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://anthropic.example/v1" }, [
        {
          id: ModelV2.VariantID.make("high"),
          headers: {},
          body: { thinking: { type: "enabled", budget_tokens: 12000 } },
        },
      ])
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_anthropic_variant"),
        projectID: ProjectV2.ID.global,
        title: "test",
        model: { id: catalog.id, providerID: catalog.providerID, variant: ModelV2.VariantID.make("high") },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })

      const resolved = yield* SessionRunnerModel.resolve(session, catalog)

      expect(resolved.route.defaults.http?.body).toEqual({
        custom_extension: { enabled: true },
      })
      const prepared = yield* LLMClient.prepare(
        LLM.request({ model: resolved, prompt: "Hello", generation: { maxTokens: 16000 } }),
      )
      expect(prepared.body).toMatchObject({ thinking: { type: "enabled", budget_tokens: 12000 } })
    }),
  )

  it.effect("maps catalog Anthropic AI SDK models into native routes", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://anthropic.example/v1" }),
      )

      expect(resolved.route).toMatchObject({
        id: "anthropic-messages",
        endpoint: { baseURL: "https://anthropic.example/v1" },
      })
    }),
  )

  it.effect("uses resolved credentials for bearer auth", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          request: { headers: {}, body: {} },
        }),
        Credential.Key.make({ type: "key", key: "secret" }),
      )
      const request = LLM.request({ model: resolved, prompt: "Hello" })
      const headers = yield* resolved.route.auth.apply({
        request,
        method: "POST",
        url: "https://openai.example/v1/responses",
        body: "{}",
        headers: Headers.empty,
      })

      expect(headers.authorization).toBe("Bearer secret")
    }),
  )

  it.effect("prefers stored credentials over configured auth", () =>
    Effect.gen(function* () {
      const credential = Credential.Key.make({ type: "key", key: "stored-secret", metadata: { tenant: "work" } })
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          request: { headers: {}, body: { apiKey: "configured-secret" } },
        }),
        credential,
      )
      const headers = yield* resolved.route.auth.apply({
        request: LLM.request({ model: resolved, prompt: "Hello" }),
        method: "POST",
        url: "https://openai.example/v1/responses",
        body: "{}",
        headers: Headers.empty,
      })

      expect(headers.authorization).toBe("Bearer stored-secret")
      expect(resolved.route.defaults.http?.body).toEqual({ tenant: "work" })
    }),
  )

  it.effect("does not project OAuth account metadata into the request body", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          request: { headers: {}, body: {} },
        }),
        Credential.OAuth.make({
          type: "oauth",
          methodID: Integration.MethodID.make("device"),
          access: "secret",
          refresh: "refresh",
          expires: Date.now() + 60_000,
          metadata: { server: "https://console.example", orgID: "org_123" },
        }),
      )

      expect(resolved.route.defaults.http?.body).toEqual({})
    }),
  )

  it.effect("rejects catalog APIs without a native route", () =>
    Effect.gen(function* () {
      const failure = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/not-supported", url: "https://google.example/v1" }),
      ).pipe(Effect.flip)

      expect(failure).toMatchObject({
        _tag: "SessionRunnerModel.UnsupportedApiError",
        providerID: "test-provider",
        modelID: "test-model",
        api: "aisdk:@ai-sdk/not-supported",
      })
      expect(failure.message).toBe("Unsupported API for test-provider/test-model: aisdk:@ai-sdk/not-supported")
    }),
  )

  it.effect("reports whether a catalog model has a supported native route", () =>
    Effect.sync(() => {
      expect(
        SessionRunnerModel.supported(
          model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
        ),
      ).toBe(true)
      expect(
        SessionRunnerModel.supported(
          model({ type: "aisdk", package: "@ai-sdk/not-supported", url: "https://google.example/v1" }),
        ),
      ).toBe(false)
      expect(SessionRunnerModel.supported(model({ type: "native", settings: {} }))).toBe(false)
    }),
  )
})

it.effect("retains the official OpenAI default endpoint only for the canonical provider", () =>
  Effect.gen(function* () {
    const official = yield* SessionRunnerModel.fromCatalogModel(
      ModelV2.Info.make({
        ...model({ type: "aisdk", package: "@ai-sdk/openai" }),
        providerID: ProviderV2.ID.make("openai"),
      }),
    )
    const prepared = yield* LLMClient.prepare(LLM.request({ model: official, prompt: "test" }))
    expect(prepared.model.route.endpoint).toMatchObject({ baseURL: "https://api.openai.com/v1", path: "/responses" })
    const error = yield* SessionRunnerModel.fromCatalogModel(
      model({
        type: "aisdk",
        package: "@ai-sdk/openai",
        url: " ",
      }),
    ).pipe(Effect.flip)
    expect(error).toBeInstanceOf(SessionRunnerModel.MissingEndpointError)
  }),
)

for (const thinking of [{ type: "adaptive" }, { type: "disabled" }, { type: "enabled", budget_tokens: 12000 }]) {
  it.effect(`302 N7 catalog thinking reaches wire: ${thinking.type}`, () =>
    Effect.gen(function* () {
      const catalog = ModelV2.Info.make({
        ...model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://offline.invalid" }),
        limit: { context: 200000, output: 16000 },
        request: { headers: {}, body: { thinking } },
      })
      const resolved = yield* SessionRunnerModel.fromCatalogModel(catalog, { type: "key", key: "offline" })
      const prepared = yield* LLMClient.prepare(LLM.request({ model: resolved, prompt: "hello" }))
      expect(prepared.body).toMatchObject({ thinking })
    }),
  )
  it.effect(`302 N9 summary thinking budget is legal: ${thinking.type}`, () =>
    Effect.gen(function* () {
      const catalog = ModelV2.Info.make({
        ...model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://offline.invalid" }),
        limit: { context: 200000, output: 16000 },
        request: { headers: {}, body: { thinking } },
      })
      const resolved = yield* SessionRunnerModel.fromCatalogModel(catalog, { type: "key", key: "offline" })
      const prepared = yield* LLMClient.prepare(
        SessionCompaction.summaryRequest({ model: resolved, prompt: "summarize", maxTokens: 4096 }),
      )
      const body = prepared.body as { max_tokens: number; thinking?: { type: string; budget_tokens?: number } }
      expect(body.max_tokens).toBe(4096)
      expect(body.thinking?.type).toBe(thinking.type)
      if (body.thinking?.type === "enabled") expect(body.thinking.budget_tokens).toBeLessThan(4096)
    }),
  )
}

for (const maxTokens of [512, 1024, 1025, 1280, 4096, 16000])
  it.effect(`302 N9 summary cap ${maxTokens} leaves answer space`, () =>
    Effect.gen(function* () {
      const catalog = ModelV2.Info.make({
        ...model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://offline.invalid" }),
        limit: { context: 200000, output: 16000 },
        request: { headers: {}, body: { thinking: { type: "enabled", budget_tokens: 12000 } } },
      })
      const resolved = yield* SessionRunnerModel.fromCatalogModel(catalog, { type: "key", key: "offline" })
      const prepared = yield* LLMClient.prepare(
        SessionCompaction.summaryRequest({ model: resolved, prompt: "summary", maxTokens }),
      )
      const body = prepared.body as { max_tokens: number; thinking: { type: string; budget_tokens?: number } }
      expect(body.max_tokens).toBe(maxTokens)
      if (maxTokens < 1280) expect(body.thinking.type).toBe("disabled")
      else {
        expect(body.thinking.budget_tokens).toBeGreaterThanOrEqual(1024)
        expect(body.thinking.budget_tokens).toBeLessThanOrEqual(maxTokens - 256)
      }
    }),
  )

for (const capability of [true, false, undefined])
  it.effect("306 catalog interleaved capability reaches protocol: " + capability, () =>
    Effect.gen(function* () {
      const base = model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://offline.invalid" })
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...base,
          capabilities: {
            ...base.capabilities,
            ...(capability === undefined ? {} : { interleavedThinking: capability }),
          },
          request: {
            headers: { "anthropic-beta": "interleaved-thinking-2025-05-14" },
            body: { thinking: { type: "enabled", budget_tokens: 12000 } },
          },
        }),
      )
      expect(resolved.route.defaults.providerOptions?.anthropic?.interleavedThinking).toBe(capability === true)
      const request = LLM.request({
        model: resolved,
        prompt: "hi",
        generation: { maxTokens: 4096 },
        tools: [{ name: "lookup", description: "Lookup", inputSchema: { type: "object" } }],
      })
      if (capability === true) {
        const prepared = yield* LLMClient.prepare(request)
        expect(prepared.body).toMatchObject({ thinking: { budget_tokens: 12000 } })
        return
      }
      const failure = yield* LLMClient.prepare(request).pipe(Effect.flip)
      expect(failure.reason._tag).toBe("InvalidRequest")
    }),
  )
