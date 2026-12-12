import { describe, expect } from "bun:test"
import { Effect, Fiber, Layer, Random, Ref } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { Headers, HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/unstable/http"
import { LLM, LLMError } from "../src"
import { LLMClient, RequestExecutor } from "../src/route"
import * as OpenAIChat from "../src/protocols/openai-chat"
import { dynamicResponse } from "./lib/http"
import { deltaChunk } from "./lib/openai-chunks"
import { sseRaw } from "./lib/sse"
import { it } from "./lib/effect"
import cerebrasThrottle from "./fixture/cerebras-throttle.json"

const request = HttpClientRequest.post("https://provider.test/v1/chat?api_key=secret&key=secret&debug=1").pipe(
  HttpClientRequest.setHeaders(Headers.fromInput({ authorization: "Bearer secret", "x-safe": "visible" })),
)

const secretRequest = HttpClientRequest.post("https://provider.test/v1/chat?api_key=query-secret-123&debug=1").pipe(
  HttpClientRequest.setHeaders(Headers.fromInput({ authorization: "Bearer header-secret-456" })),
)

for (const [url, allowance, expected] of [
  ["http://127.0.0.1:9898/v1", 300_000, "Success"],
  ["http://127.0.0.1:9898/v1", undefined, "Failure"],
  ["https://provider.test/v1", 300_000, "Failure"],
] as const) {
  it.effect(`bounded local prefill at header time: ${url} with ${allowance}`, () =>
    Effect.gen(function* () {
      let attempts = 0
      const client = HttpClient.make((input) =>
        Effect.gen(function* () {
          attempts++
          yield* Effect.sleep("240 seconds")
          return HttpClientResponse.fromWeb(input, new Response("ok"))
        }),
      )
      const run = yield* RequestExecutor.Service.use((executor) => executor.execute(HttpClientRequest.post(url))).pipe(
        Effect.provide(RequestExecutor.layer.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client)))),
        Effect.provideService(RequestExecutor.LocalFirstEventTimeout, allowance),
        Effect.provideService(RequestExecutor.AutomaticRetries, false),
        Effect.exit,
        Effect.forkChild,
      )
      yield* TestClock.adjust("240 seconds")
      expect((yield* Fiber.join(run))._tag).toBe(expected)
      expect(attempts).toBe(1)
    }),
  )
}

const responsesLayer = (responses: ReadonlyArray<Response>) =>
  RequestExecutor.layer.pipe(
    Layer.provide(
      Layer.unwrap(
        Effect.gen(function* () {
          const cursor = yield* Ref.make(0)
          return Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.gen(function* () {
                const index = yield* Ref.getAndUpdate(cursor, (value) => value + 1)
                return HttpClientResponse.fromWeb(request, responses[index] ?? responses[responses.length - 1])
              }),
            ),
          )
        }),
      ),
    ),
  )

const countedResponsesLayer = (attempts: Ref.Ref<number>, responses: ReadonlyArray<Response>) =>
  RequestExecutor.layer.pipe(
    Layer.provide(
      Layer.unwrap(
        Effect.gen(function* () {
          const cursor = yield* Ref.make(0)
          return Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.gen(function* () {
                yield* Ref.update(attempts, (value) => value + 1)
                const index = yield* Ref.getAndUpdate(cursor, (value) => value + 1)
                return HttpClientResponse.fromWeb(request, responses[index] ?? responses[responses.length - 1])
              }),
            ),
          )
        }),
      ),
    ),
  )

const randomMidpoint = {
  nextDoubleUnsafe: () => 0.5,
  nextIntUnsafe: () => 0,
}

const expectLLMError = (error: unknown) => {
  expect(error).toBeInstanceOf(LLMError)
  if (!(error instanceof LLMError)) throw new Error("expected LLMError")
  return error
}

const errorHttp = (error: LLMError) => ("http" in error.reason ? error.reason.http : undefined)

it.effect("84-R1 retries the official Cerebras token throttle only after Retry-After", () =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)
    return yield* Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const fiber = yield* executor.execute(request).pipe(Effect.forkChild)
      yield* Effect.yieldNow
      expect(yield* Ref.get(attempts)).toBe(1)
      yield* TestClock.adjust(1_999)
      yield* Effect.yieldNow
      expect(yield* Ref.get(attempts)).toBe(1)
      yield* TestClock.adjust(1)
      expect((yield* Fiber.join(fiber)).status).toBe(200)
      expect(yield* Ref.get(attempts)).toBe(2)
    }).pipe(
      Effect.provide(
        countedResponsesLayer(attempts, [
          new Response(JSON.stringify(cerebrasThrottle), { status: 429, headers: { "retry-after": "2" } }),
          new Response("ok", { status: 200 }),
        ]),
      ),
    )
  }),
)

for (const [code, category] of [
  ["insufficient_quota", "QuotaExceeded"],
  ["invalid_request_error", "InvalidRequest"],
  ["authentication_error", "Authentication"],
] as const)
  for (const length of [0, 16_000, 20_000])
    it.effect(`346 classifies ${code} before bounding ${length} bytes of diagnostics`, () =>
      Effect.gen(function* () {
        const attempts = yield* Ref.make(0)
        const result = yield* RequestExecutor.Service.use((executor) => executor.execute(secretRequest)).pipe(
          Effect.provide(
            countedResponsesLayer(attempts, [
              new Response(
                JSON.stringify({
                  error: { code, message: "Limit reached", details: "x".repeat(length) },
                  api_key: "header-secret-456",
                }),
                { status: 429 },
              ),
            ]),
          ),
          Effect.flip,
        )
        expect(result.reason._tag).toBe(category)
        expect(yield* Ref.get(attempts)).toBe(1)
        const http = errorHttp(result)
        expect(http?.body?.length ?? 0).toBeLessThanOrEqual(16_384)
        expect(JSON.stringify(result)).not.toContain("header-secret-456")
        expect(JSON.stringify(result)).not.toContain("query-secret-123")
        expect(http?.bodyTruncated ?? false).toBe(length === 20_000)
      }),
    )

for (const error of [
  { type: "error", error: { message: "Rate limit exceeded: free-models-per-day" } },
  {
    type: "error",
    error: { message: "Rate limit exceeded", metadata: { limit_source: "openrouter_free_tier_daily" } },
  },
  { error: { message: "Rate limit exceeded" }, metadata: { limit_source: "openrouter_free_tier_daily" } },
  { type: "error", error: { message: "x".repeat(20_000) + " insufficient_quota" } },
])
  it.effect(`346 does not hide quota behind wrapper or metadata ${JSON.stringify(error).slice(0, 180)}`, () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      const result = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
        Effect.provide(countedResponsesLayer(attempts, [new Response(JSON.stringify(error), { status: 429 })])),
        Effect.flip,
      )
      expect(result.reason._tag).toBe("QuotaExceeded")
      expect(yield* Ref.get(attempts)).toBe(1)
    }),
  )

for (const [code, status] of [
  ["rate_limit_exceeded", 429],
  ["overloaded", 503],
] as const)
  it.effect(`346 still retries long ${code} responses`, () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      const result = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
        Effect.provide(
          countedResponsesLayer(attempts, [
            new Response(JSON.stringify({ error: { code, message: "Wait", details: "x".repeat(20_000) } }), {
              status,
              headers: { "retry-after-ms": "0" },
            }),
            new Response("ok"),
          ]),
        ),
      )
      expect(result.status).toBe(200)
      expect(yield* Ref.get(attempts)).toBe(2)
    }),
  )

it.effect("S2 delegates HTTP recovery with exactly one physical attempt", () =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)
    const observed: RequestExecutor.Attempt[] = []
    const result = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
      Effect.provide(
        countedResponsesLayer(attempts, [new Response('{"error":{"code":"rate_limit_exceeded"}}', { status: 429 })]),
      ),
      Effect.provideService(RequestExecutor.AutomaticRetries, false),
      Effect.provideService(RequestExecutor.AttemptObserver, (attempt) =>
        Effect.sync(() => {
          observed.push(attempt)
        }),
      ),
      Effect.flip,
    )
    expect(result.reason._tag).toBe("RateLimit")
    expect(yield* Ref.get(attempts)).toBe(1)
    expect(observed.filter((attempt) => attempt.phase === "start")).toHaveLength(1)
    expect(observed.filter((attempt) => attempt.phase === "headers")).toHaveLength(1)
  }),
)

it.effect("S2 preserves a permanent nested error type even when its detailed code is generic", () =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)
    const result = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
      Effect.provide(
        countedResponsesLayer(attempts, [
          new Response(
            JSON.stringify({
              error: { code: "invalid_value", type: "invalid_request_error", message: "unsupported input" },
            }),
            { status: 500 },
          ),
        ]),
      ),
      Effect.flip,
    )
    expect(result.reason._tag).toBe("InvalidRequest")
    expect(yield* Ref.get(attempts)).toBe(1)
  }),
)

for (const status of [401, 402, 403])
  it.effect(`S1 HTTP ${status} transient body is retried`, () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      const result = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
        Effect.provide(
          countedResponsesLayer(attempts, [
            new Response('{"error":{"code":"rate_limit_exceeded","message":"Too many requests"}}', {
              status,
              headers: { "retry-after-ms": "0" },
            }),
            new Response("ok"),
          ]),
        ),
        Effect.exit,
      )
      expect(result._tag).toBe("Success")
      expect(yield* Ref.get(attempts)).toBe(2)
    }),
  )

for (const [status, message] of [
  [401, "Invalid API key"],
  [402, "Insufficient balance"],
  [403, "Service order expired"],
] as const) {
  it.effect(`retains bounded redacted provider reasons for HTTP ${status} without retrying`, () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      const error = yield* Effect.gen(function* () {
        const executor = yield* RequestExecutor.Service
        return yield* executor.execute(secretRequest).pipe(Effect.flip)
      }).pipe(
        Effect.provide(
          countedResponsesLayer(attempts, [
            new Response(
              JSON.stringify({
                padding: "x".repeat(20_000),
                error: { message: `${message}: header-secret-456`, remedy_hint: "Renew the service order" },
                message: "Contact your provider",
              }),
              { status },
            ),
          ]),
        ),
      )
      expect(error.reason.message).toContain(message)
      expect(error.reason.message).toContain("Renew the service order")
      expect(error.reason.message).toContain("Contact your provider")
      expect(error.reason.message).toContain("<redacted>")
      expect(error.reason.message).not.toContain("header-secret-456")
      expect(error.reason.message.length).toBeLessThan(1024)
      expect(errorHttp(error)?.bodyTruncated).toBe(true)
      expect(yield* Ref.get(attempts)).toBe(1)
    }),
  )
}

it.effect("bounds decoded error fields and removes escaped request secrets", () =>
  Effect.gen(function* () {
    const executor = yield* RequestExecutor.Service
    const error = yield* executor.execute(secretRequest).pipe(Effect.flip)
    expect(error.reason.message).not.toContain("header-secret-456")
    expect(error.reason.message).toContain("<redacted>")
    expect(error.reason.message).toContain("Renew subscription")
    expect(error.reason.message.length).toBeLessThan(1024)
  }).pipe(
    Effect.provide(
      responsesLayer([
        new Response(
          JSON.stringify({
            error: { message: "header-secret-456 " + "x".repeat(2000) },
            remedy_hint: "Renew subscription",
          }).replace("header-secret-456", "header-\\u0073ecret-456"),
          { status: 402 },
        ),
      ]),
    ),
  ),
)

it.effect("retains safe transport cause identifiers after bounded retries", () =>
  Effect.gen(function* () {
    const layer = RequestExecutor.layer.pipe(
      Layer.provide(
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  request,
                  cause: new TypeError("fetch failed with secret", {
                    cause: Object.assign(new Error("private credential"), { code: "ECONNRESET" }),
                  }),
                }),
              }),
            ),
          ),
        ),
      ),
    )
    const run = yield* RequestExecutor.Service.use((service) => service.execute(request)).pipe(
      Effect.provide(layer),
      Effect.flip,
      Effect.forkChild,
    )
    yield* TestClock.adjust("70 seconds")
    const error = yield* Fiber.join(run)
    expect(error.reason).toMatchObject({
      _tag: "Transport",
      diagnostics: { phase: "request", errorName: "HttpClientError", causeName: "Error", causeCode: "ECONNRESET" },
    })
    expect(JSON.stringify(error.reason)).not.toContain("private credential")
    expect(JSON.stringify(error.reason)).not.toContain("fetch failed with secret")
  }),
)

describe("RequestExecutor", () => {
  for (const value of [0, 0.999999]) {
    it.effect(`bounds the full jittered retry window at random ${value}`, () =>
      Effect.gen(function* () {
        const delays = yield* Ref.make<number[]>([])
        const attempts = yield* Ref.make(0)
        const run = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
          Effect.provide(
            countedResponsesLayer(
              attempts,
              Array.from({ length: 6 }, () => new Response("busy", { status: 502 })),
            ),
          ),
          Effect.provideService(Random.Random, { nextDoubleUnsafe: () => value, nextIntUnsafe: () => 0 }),
          Effect.provideService(RequestExecutor.RetryObserver, ({ delayMs }) =>
            Ref.update(delays, (all) => [...all, delayMs]),
          ),
          Effect.flip,
          Effect.forkChild,
        )
        yield* TestClock.adjust(66_000)
        yield* Fiber.join(run)
        const actual = yield* Ref.get(delays)
        expect(actual).toHaveLength(5)
        expect(actual.every((delay) => delay <= 30_000)).toBe(true)
        expect(actual.reduce((sum, delay) => sum + delay, 0)).toBe(value === 0 ? 49_600 : 66_000)
        expect(yield* Ref.get(attempts)).toBe(6)
      }),
    )
  }

  for (const code of ["UND_ERR_CONNECT_TIMEOUT", "ECONNRESET", "EAI_AGAIN", "ENETUNREACH"]) {
    it.effect(`recovers pre-response ${code} on the sixth attempt`, () =>
      Effect.gen(function* () {
        const attempts = yield* Ref.make(0)
        const run = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
          Effect.provide(
            RequestExecutor.layer.pipe(
              Layer.provide(
                Layer.succeed(
                  HttpClient.HttpClient,
                  HttpClient.make((input) =>
                    Effect.gen(function* () {
                      const count = yield* Ref.updateAndGet(attempts, (count) => count + 1)
                      if (count === 6) return HttpClientResponse.fromWeb(input, new Response("ok"))
                      return yield* new HttpClientError.HttpClientError({
                        reason: new HttpClientError.TransportError({
                          request: input,
                          cause: Object.assign(new Error("network"), { code }),
                        }),
                      })
                    }),
                  ),
                ),
              ),
            ),
          ),
          Effect.forkChild,
        )
        yield* TestClock.adjust(70_000)
        expect((yield* Fiber.join(run)).status).toBe(200)
        expect(yield* Ref.get(attempts)).toBe(6)
      }),
    )
  }

  it.effect("reports each bounded retry through the caller's observer", () =>
    Effect.gen(function* () {
      const notices = yield* Ref.make<number[]>([])
      const response = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
        Effect.provide(
          responsesLayer([
            new Response("busy", { status: 503, headers: { "retry-after-ms": "0" } }),
            new Response("ok"),
          ]),
        ),
        Effect.provideService(RequestExecutor.RetryObserver, ({ attempt }) =>
          Ref.update(notices, (values) => [...values, attempt]),
        ),
      )
      expect(response.status).toBe(200)
      expect(yield* Ref.get(notices)).toEqual([2])
    }),
  )
  it.effect("K3 observes unique physical attempts across a status retry", () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make<RequestExecutor.Attempt[]>([])
      yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
        Effect.provide(
          responsesLayer([
            new Response("busy", { status: 503, headers: { "retry-after-ms": "0" } }),
            new Response("ok"),
          ]),
        ),
        Effect.provideService(RequestExecutor.AttemptObserver, (attempt) =>
          Ref.update(attempts, (values) => [...values, attempt]),
        ),
      )
      const observed = yield* Ref.get(attempts)
      const starts = observed.filter((item) => item.phase === "start")
      expect(starts).toHaveLength(2)
      expect(new Set(starts.map((item) => item.id)).size).toBe(2)
      expect(observed.filter((item) => item.phase === "headers").map((item) => item.status)).toEqual([503, 200])
      expect(observed.every((item) => starts.some((start) => start.id === item.id))).toBe(true)
    }),
  )
  it.effect("S1 honors a long Retry-After without truncating its delay", () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      const run = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
        Effect.provide(
          countedResponsesLayer(attempts, [
            new Response("busy", {
              status: 429,
              headers: { "retry-after": "60" },
            }),
          ]),
        ),
        Effect.flip,
        Effect.forkChild,
      )
      yield* TestClock.adjust(59_999)
      expect(yield* Ref.get(attempts)).toBe(1)
      yield* TestClock.adjust(1)
      expect(yield* Ref.get(attempts)).toBe(2)
      yield* TestClock.adjust(240_000)
      const error = yield* Fiber.join(run)
      expect(error.retryAfterMs).toBe(60_000)
      expect(yield* Ref.get(attempts)).toBe(6)
    }),
  )
  it.effect("cancels retry backoff without sending another request", () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      const run = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
        Effect.provide(
          countedResponsesLayer(attempts, [
            new Response("busy", {
              status: 503,
              headers: { "retry-after": "2" },
            }),
          ]),
        ),
        Effect.forkChild,
      )
      yield* TestClock.adjust(1_000)
      expect(yield* Ref.get(attempts)).toBe(1)
      yield* Fiber.interrupt(run)
      yield* TestClock.adjust(10_000)
      expect(yield* Ref.get(attempts)).toBe(1)
    }),
  )
  it.effect("classifies context overflow responses", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "InvalidRequest", classification: "context-overflow" })
    }).pipe(
      Effect.provide(
        responsesLayer([
          new Response('{"error":{"code":"context_length_exceeded","message":"prompt too long"}}', {
            status: 400,
          }),
        ]),
      ),
    ),
  )

  it.effect("does not classify generic HTTP 413 payload errors as context overflow", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "InvalidRequest" })
      expect("classification" in error.reason ? error.reason.classification : undefined).toBeUndefined()
    }).pipe(Effect.provide(responsesLayer([new Response("request too large", { status: 413 })]))),
  )

  it.effect("does not classify ordinary invalid requests as context overflow", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "InvalidRequest" })
      expect("classification" in error.reason ? error.reason.classification : undefined).toBeUndefined()
    }).pipe(Effect.provide(responsesLayer([new Response("invalid parameter", { status: 400 })]))),
  )

  it.effect("does not retry an exhausted daily free-model quota", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)
      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "QuotaExceeded" })
      expect(error.retryable).toBe(false)
    }).pipe(
      Effect.provide(
        responsesLayer([
          new Response(
            '{"error":{"message":"Rate limit exceeded: free-models-per-day","metadata":{"limit_source":"openrouter_free_tier_daily"}}}',
            { status: 429 },
          ),
        ]),
      ),
    ),
  )

  it.effect("returns redacted diagnostics for retryable rate limits", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(error).toMatchObject({
        retryable: true,
        retryAfterMs: 0,
        reason: {
          _tag: "RateLimit",
          rateLimit: { retryAfterMs: 0 },
          http: {
            requestId: "req_123",
            request: {
              method: "POST",
              url: "https://provider.test/v1/chat?api_key=%3Credacted%3E&key=%3Credacted%3E&debug=1",
              headers: { authorization: "<redacted>", "x-safe": "visible" },
            },
            response: {
              status: 429,
              headers: {
                "retry-after-ms": "0",
                "x-request-id": "req_123",
                "x-api-key": "<redacted>",
              },
            },
          },
        },
      })
      expect(errorHttp(error)?.body).toBe("rate limited")
    }).pipe(
      Effect.provide(
        responsesLayer(
          Array.from(
            { length: 6 },
            () =>
              new Response("rate limited", {
                status: 429,
                headers: { "retry-after-ms": "0", "x-request-id": "req_123", "x-api-key": "secret" },
              }),
          ),
        ),
      ),
    ),
  )

  it.effect("honors current redacted header names in diagnostics", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(errorHttp(error)?.request.headers["x-safe"]).toBe("<redacted>")
      expect(errorHttp(error)?.response?.headers["x-safe"]).toBe("<redacted>")
    }).pipe(
      Effect.provide(responsesLayer([new Response("bad", { status: 400, headers: { "x-safe": "response-secret" } })])),
      Effect.provideService(Headers.CurrentRedactedNames, ["x-safe"]),
    ),
  )

  it.effect("extracts OpenAI-style rate-limit diagnostics", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "RateLimit" })
      expect(error.reason._tag === "RateLimit" ? error.reason.rateLimit : undefined).toEqual({
        retryAfterMs: 0,
        limit: { requests: "500", tokens: "30000" },
        remaining: { requests: "499", tokens: "29900" },
        reset: { requests: "1s", tokens: "10s" },
      })
    }).pipe(
      Effect.provide(
        responsesLayer(
          Array.from(
            { length: 6 },
            () =>
              new Response("rate limited", {
                status: 429,
                headers: {
                  "retry-after-ms": "0",
                  "x-ratelimit-limit-requests": "500",
                  "x-ratelimit-limit-tokens": "30000",
                  "x-ratelimit-remaining-requests": "499",
                  "x-ratelimit-remaining-tokens": "29900",
                  "x-ratelimit-reset-requests": "1s",
                  "x-ratelimit-reset-tokens": "10s",
                },
              }),
          ),
        ),
      ),
    ),
  )

  it.effect("extracts Anthropic-style rate-limit diagnostics", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "ProviderInternal" })
      expect(errorHttp(error)?.rateLimit).toEqual({
        retryAfterMs: 0,
        limit: { requests: "100", "input-tokens": "10000" },
        remaining: { requests: "12", "input-tokens": "9000" },
        reset: { requests: "2026-05-06T12:00:00Z", "input-tokens": "2026-05-06T12:00:10Z" },
      })
    }).pipe(
      Effect.provide(
        responsesLayer(
          Array.from(
            { length: 6 },
            () =>
              new Response("overloaded", {
                status: 529,
                headers: {
                  "retry-after-ms": "0",
                  "anthropic-ratelimit-requests-limit": "100",
                  "anthropic-ratelimit-requests-remaining": "12",
                  "anthropic-ratelimit-requests-reset": "2026-05-06T12:00:00Z",
                  "anthropic-ratelimit-input-tokens-limit": "10000",
                  "anthropic-ratelimit-input-tokens-remaining": "9000",
                  "anthropic-ratelimit-input-tokens-reset": "2026-05-06T12:00:10Z",
                },
              }),
          ),
        ),
      ),
    ),
  )

  it.effect("retries retryable status responses before returning the stream", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const response = yield* executor.execute(request)

      expect(response.status).toBe(200)
      expect(yield* response.text).toBe("ok")
    }).pipe(
      Effect.provide(
        responsesLayer([
          new Response("busy", { status: 503, headers: { "retry-after-ms": "0" } }),
          new Response("ok", { status: 200 }),
        ]),
      ),
    ),
  )

  it.effect("marks server status responses retryable", () =>
    Effect.gen(function* () {
      const failWith = (status: number) =>
        Effect.gen(function* () {
          const executor = yield* RequestExecutor.Service
          const error = yield* executor.execute(request).pipe(Effect.flip)

          expectLLMError(error)
          expect(error.reason).toMatchObject({ _tag: "ProviderInternal", status })
          expect(error.retryable).toBe(true)
        }).pipe(
          Effect.provide(
            responsesLayer(
              Array.from(
                { length: 6 },
                () =>
                  new Response("retry", {
                    status,
                    headers: { "retry-after-ms": "0" },
                  }),
              ),
            ),
          ),
        )

      yield* failWith(500)
      yield* failWith(502)
      yield* failWith(504)
      yield* failWith(529)
    }),
  )

  it.effect("does not retry non-retryable status responses and truncates large bodies", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "Authentication" })
      expect(error.retryable).toBe(false)
      expect(errorHttp(error)?.bodyTruncated).toBe(true)
      expect(errorHttp(error)?.body).toHaveLength(16_384)
    }).pipe(
      Effect.provide(
        responsesLayer([
          new Response("x".repeat(20_000), { status: 401 }),
          new Response("should not retry", { status: 200 }),
        ]),
      ),
    ),
  )

  it.effect("redacts common secret fields in response bodies", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(request).pipe(Effect.flip)

      expectLLMError(error)
      expect(errorHttp(error)?.body).toContain('"key":"<redacted>"')
      expect(errorHttp(error)?.body).toContain("api_key=<redacted>")
      expect(errorHttp(error)?.body).not.toContain("body-secret")
      expect(errorHttp(error)?.body).not.toContain("query-secret")
    }).pipe(
      Effect.provide(
        responsesLayer([
          new Response('{"error":{"message":"bad","key":"body-secret","detail":"api_key=query-secret"}}', {
            status: 400,
          }),
        ]),
      ),
    ),
  )

  it.effect("redacts echoed request secret values in response bodies", () =>
    Effect.gen(function* () {
      const executor = yield* RequestExecutor.Service
      const error = yield* executor.execute(secretRequest).pipe(Effect.flip)

      expectLLMError(error)
      expect(errorHttp(error)?.body).toContain("provider echoed <redacted>")
      expect(errorHttp(error)?.body).toContain("authorization <redacted>")
      expect(errorHttp(error)?.body).not.toContain("query-secret-123")
      expect(errorHttp(error)?.body).not.toContain("header-secret-456")
    }).pipe(
      Effect.provide(
        responsesLayer([
          new Response("provider echoed query-secret-123 and authorization header-secret-456", { status: 400 }),
        ]),
      ),
    ),
  )

  it.effect("honors Retry-After delta seconds before retrying", () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      return yield* Effect.gen(function* () {
        const executor = yield* RequestExecutor.Service
        const fiber = yield* executor.execute(request).pipe(Effect.forkChild)

        yield* Effect.yieldNow
        expect(yield* Ref.get(attempts)).toBe(1)

        yield* TestClock.adjust(1_999)
        yield* Effect.yieldNow
        expect(yield* Ref.get(attempts)).toBe(1)

        yield* TestClock.adjust(1)
        const response = yield* Fiber.join(fiber)

        expect(response.status).toBe(200)
        expect(yield* Ref.get(attempts)).toBe(2)
      }).pipe(
        Effect.provide(
          countedResponsesLayer(attempts, [
            new Response("busy", { status: 503, headers: { "retry-after": "2" } }),
            new Response("ok", { status: 200 }),
          ]),
        ),
      )
    }),
  )

  it.effect("uses exponential jittered delay when retry-after is absent", () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      return yield* Effect.gen(function* () {
        const executor = yield* RequestExecutor.Service
        const fiber = yield* executor.execute(request).pipe(Effect.flip, Effect.forkChild)

        yield* Effect.yieldNow
        expect(yield* Ref.get(attempts)).toBe(1)

        yield* TestClock.adjust(1_999)
        yield* Effect.yieldNow
        expect(yield* Ref.get(attempts)).toBe(1)

        yield* TestClock.adjust(1)
        yield* Effect.yieldNow
        expect(yield* Ref.get(attempts)).toBe(2)

        yield* TestClock.adjust(3_999)
        yield* Effect.yieldNow
        expect(yield* Ref.get(attempts)).toBe(2)

        yield* TestClock.adjust(1)
        expect(yield* Ref.get(attempts)).toBe(3)
        yield* TestClock.adjust(8_000)
        expect(yield* Ref.get(attempts)).toBe(4)
        yield* TestClock.adjust(16_000)
        expect(yield* Ref.get(attempts)).toBe(5)
        // Midpoint of the capped jitter range [25.6s, 30s].
        yield* TestClock.adjust(27_799)
        expect(yield* Ref.get(attempts)).toBe(5)
        yield* TestClock.adjust(1)
        const error = yield* Fiber.join(fiber)

        expectLLMError(error)
        expect(error.reason).toMatchObject({ _tag: "ProviderInternal" })
        expect(yield* Ref.get(attempts)).toBe(6)
      }).pipe(
        Effect.provide(
          countedResponsesLayer(attempts, [
            new Response("busy", { status: 503 }),
            new Response("still busy", { status: 503 }),
            new Response("done retrying", { status: 503 }),
          ]),
        ),
      )
    }).pipe(Effect.provideService(Random.Random, randomMidpoint)),
  )

  it.effect("does not retry after a successful response reaches stream parsing", () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      const model = OpenAIChat.route
        .with({ endpoint: { baseURL: "https://api.openai.test/v1" } })
        .model({ id: "gpt-4o-mini" })
      const error = yield* LLMClient.generate(LLM.request({ model, prompt: "Say hello." })).pipe(
        Effect.provide(
          dynamicResponse((input) =>
            Ref.update(attempts, (value) => value + 1).pipe(
              Effect.as(
                input.respond(
                  sseRaw(
                    `data: ${JSON.stringify(deltaChunk({ role: "assistant", content: "Hello" }))}`,
                    "data: not-json",
                  ),
                  { headers: { "content-type": "text/event-stream" } },
                ),
              ),
            ),
          ),
        ),
        Effect.flip,
      )

      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "InvalidProviderOutput" })
      expect(yield* Ref.get(attempts)).toBe(1)
    }),
  )
})

// Original Gravitex Luna error from the 2026-10-01 commercial task, no credentials.
const lunaProtocolError =
  "Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'."
for (const test of [
  {
    path: "/responses",
    status: 500,
    code: "convert_request_failed",
    message: "status_code=500, not implemented",
    hint: true,
  },
  { path: "/responses", status: 501, code: "convert_request_failed", message: "not implemented", hint: true },
  { path: "/chat/completions", status: 500, code: "convert_request_failed", message: "not implemented", hint: false },
  {
    path: "/responses",
    status: 500,
    code: "convert_request_failed",
    message: "Context length exceeded, not implemented",
    hint: false,
  },
  { path: "/responses", status: 401, code: "convert_request_failed", message: "not implemented", hint: false },
  { path: "/responses", status: 500, code: "internal_error", message: "not implemented", hint: false },
  { path: "/responses", status: 500, code: "convert_request_failed", message: "invalid tool schema", hint: false },

  { path: "/gateway/openai/chat/completions", status: 400, message: lunaProtocolError, hint: true },
  { path: "/chat/completions", status: 400, message: "This model requires the Responses API.", hint: true },
  { path: "/chat/completions", status: 400, message: "Invalid tool schema for reasoning tool.", hint: false },
  { path: "/chat/completions", status: 400, message: "Context length exceeded. Use Responses API.", hint: false },
  { path: "/responses", status: 400, message: lunaProtocolError, hint: false },
  { path: "/chat/completions", status: 401, message: lunaProtocolError, hint: false },
  { path: "/chat/completions", status: 400, message: "Responses are not supported.", hint: false },
  { path: "/chat/completions", status: 400, message: "Do not use Responses API with this model.", hint: false },
  { path: "/chat/completions", status: 400, message: "This model does not require Responses API.", hint: false },
  { path: "/chat/completions", status: 400, message: "Use responses field to specify your schema.", hint: false },
]) {
  it.effect(
    `adds protocol guidance only for explicit Chat incompatibility: ${test.path} ${test.status} ${test.message}`,
    () =>
      Effect.gen(function* () {
        const attempts = yield* Ref.make(0)
        const run = yield* Effect.gen(function* () {
          const executor = yield* RequestExecutor.Service
          return yield* executor
            .execute(
              HttpClientRequest.post(`https://fixture.test${test.path}`).pipe(
                HttpClientRequest.setHeader("authorization", "Bearer fixture-secret"),
              ),
            )
            .pipe(Effect.flip)
        }).pipe(
          Effect.provide(
            countedResponsesLayer(
              attempts,
              Array.from(
                { length: 6 },
                () =>
                  new Response(
                    JSON.stringify({
                      error: {
                        message: test.message + " fixture-secret",
                        code: "code" in test ? test.code : undefined,
                      },
                    }),
                    {
                      status: test.status,
                    },
                  ),
              ),
            ),
          ),
          Effect.forkChild,
        )
        yield* TestClock.adjust(180_000)
        const error = yield* Fiber.join(run)
        expect(error.reason.message.includes("Protocol settings")).toBe(test.hint)
        expect(error.reason.message).not.toContain("fixture-secret")
        expect(error.reason.message).toContain("<redacted>")
        expect(yield* Ref.get(attempts)).toBe(test.status >= 500 ? 6 : 1)
      }),
  )
}

for (const status of [400, 422, 502])
  it.effect("683 classifies complete nested parameter evidence before truncation / " + status, () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)
      const error = yield* RequestExecutor.Service.use((executor) => executor.execute(secretRequest)).pipe(
        Effect.flip,
        Effect.provide(
          countedResponsesLayer(attempts, [
            new Response(
              JSON.stringify({
                padding: "x".repeat(20_000),
                error: {
                  message: "padding ".repeat(60) + "thinking_budget must not be greater than 131072; header-secret-456",
                  type: "server_error",
                },
              }),
              { status, headers: { "x-request-id": "req_constraint_683" } },
            ),
          ]),
        ),
      )
      expectLLMError(error)
      expect(error.reason).toMatchObject({ _tag: "InvalidRequest", parameter: "thinking_budget", retryable: false })
      expect(error.reason.message).toContain("请降一档")
      expect(error.reason.message).not.toContain("header-secret-456")
      expect(errorHttp(error)).toMatchObject({
        requestId: "req_constraint_683",
        response: { status },
        bodyTruncated: true,
      })
      expect(yield* Ref.get(attempts)).toBe(1)
    }),
  )
