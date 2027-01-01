import { expect } from "bun:test"
import { Deferred, Effect, Fiber, Stream } from "effect"
import { adjust, setTime } from "effect/testing/TestClock"
import { FetchHttpClient, HttpClientRequest } from "effect/unstable/http"
import { LLM } from "../src"
import { configure } from "../src/providers/anthropic"
import { RequestExecutor } from "../src/route"
import { it, testEffect } from "./lib/effect"
import { fixedResponse, runtimeLayer } from "./lib/http"

const request = HttpClientRequest.post("https://fixture.invalid/messages")
const cap = (error_code: string) => ({
  type: "error",
  error: { type: "rate_limit_error", message: "Usage limits reached", details: { error_code } },
})
const http = testEffect(runtimeLayer(FetchHttpClient.layer))

for (const code of ["contract_spend_limit_reached", "enforced_spend_limit_reached"]) {
  http.live("Anthropic Messages refuses to resend after " + code, () =>
    Effect.gen(function* () {
      let calls = 0
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch() {
              calls++
              return Response.json(cap(code), { status: 429, headers: { "retry-after-ms": "0" } })
            },
          }),
        ),
        (server) => Effect.sync(() => server.stop(true)),
      )
      const model = configure({ apiKey: "fixture", baseURL: server.url.href }).model("claude-test")
      const error = yield* LLM.stream(LLM.request({ model, prompt: "hello" })).pipe(Stream.runDrain, Effect.flip)
      expect(calls).toBe(1)
      expect(error.reason._tag).toBe("QuotaExceeded")
      expect(error.retryable).toBe(false)
    }),
  )
}

for (const [name, protocol, body, expected] of [
  [
    "ordinary",
    "anthropic-messages",
    { error: { type: "rate_limit_error", message: "contract_spend_limit_reached" } },
    "RateLimit",
  ],
  ["ramp", "anthropic-messages", cap("ramp_limit_exceeded"), "RateLimit"],
  ["schema", "anthropic-messages", cap("schema_compilation_rate_limit_exceeded"), "RateLimit"],
  ["foreign protocol", "openai-chat", cap("contract_spend_limit_reached"), "RateLimit"],
  ["unknown", "anthropic-messages", cap("unexpected_spend_limit_reached"), "RateLimit"],
  [
    "malformed",
    "anthropic-messages",
    { error: { type: "rate_limit_error", details: ["enforced_spend_limit_reached"] } },
    "RateLimit",
  ],
  [
    "long body",
    "anthropic-messages",
    { padding: "x".repeat(40000), ...cap("enforced_spend_limit_reached") },
    "QuotaExceeded",
  ],
] as const)
  it.effect("spend caps require exact nested protocol evidence: " + name, () =>
    Effect.gen(function* () {
      const error = yield* RequestExecutor.Service.use((executor) => executor.executeAttempt(request, protocol)).pipe(
        Effect.flip,
        Effect.provideService(RequestExecutor.AutomaticRetries, false),
        Effect.provide(fixedResponse(JSON.stringify(body), { status: 429 })),
      )
      expect(error.reason._tag).toBe(expected)
      expect(error.retryable).toBe(expected === "RateLimit")
    }),
  )

for (const [ms, seconds, expected] of [
  ["-1", "60", 60000],
  ["", "60", 60000],
  ["   ", "60", 60000],
  ["0x10", "60", 60000],
  ["3e1", "60", 60000],
  ["NaN", "60", 60000],
  ["Infinity", "60", 60000],
  ["-1", undefined, undefined],
  ["0", "60", 0],
  [" 00500 ", "60", 500],
  ["12.5", "60", 13],
  [undefined, "0", 0],
  [undefined, "00060", 60000],
  [undefined, "0x10", undefined],
  [undefined, "3e1", undefined],
  [undefined, "-5", undefined],
  [undefined, "+6", undefined],
  [undefined, "  ", undefined],
  [undefined, "1.5", undefined],
  [undefined, "2026-12-30T11:38:00Z", undefined],
  [undefined, "Wed, 30 Dec 2026 11:38:00 GMT", 60000],
  ["-3", "Wednesday, 30-Dec-26 11:38:00 GMT", 60000],
  [undefined, "Wed Dec 30 11:38:00 2026", 60000],
  [undefined, "Sun Nov  6 08:49:37 1994", 0],
  [undefined, "Sun, 06 Nov 1994 08:49:37 GMT", 0],
  [undefined, "Sat, 31 Feb 2029 10:05:00 GMT", undefined],
  [undefined, undefined, undefined],
] as const)
  it.effect("retry hint ms=" + ms + " s=" + seconds, () =>
    Effect.gen(function* () {
      yield* setTime(Date.UTC(2026, 11, 30, 11, 37))
      const headers = new Headers()
      if (ms !== undefined) headers.set("retry-after-ms", ms)
      if (seconds !== undefined) headers.set("retry-after", seconds)
      const error = yield* RequestExecutor.Service.use((executor) => executor.execute(request)).pipe(
        Effect.flip,
        Effect.provideService(RequestExecutor.AutomaticRetries, false),
        Effect.provide(fixedResponse("busy", { status: 429, headers })),
      )
      expect(error.retryAfterMs).toBe(expected)
    }),
  )

for (const header of ["retry-after-ms", "retry-after"]) {
  for (const status of [429, 503]) {
    it.effect("HTTP " + status + " with excessive " + header + " cannot schedule a timer or resend", () =>
      Effect.gen(function* () {
        let calls = 0
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch() {
                calls++
                return new Response("busy", { status, headers: { "retry-after": "1", [header]: "9".repeat(308) } })
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )
        const error = yield* RequestExecutor.Service.use((executor) =>
          executor.execute(HttpClientRequest.post(server.url.href)),
        ).pipe(
          Effect.flip,
          Effect.provideService(RequestExecutor.RetryObserver, () => Effect.die("unexpected retry")),
          Effect.provide(RequestExecutor.fetchLayer),
        )
        expect(error.retryable).toBe(false)
        expect(calls).toBe(1)
        expect(Number.isSafeInteger(error.retryAfterMs)).toBe(true)
      }),
    )
  }
}

for (const status of [429, 503]) {
  for (const cancel of [true, false]) {
    it.effect("real HTTP " + status + " respects valid seconds after a negative ms hint, cancel=" + cancel, () =>
      Effect.gen(function* () {
        let count = 0
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch() {
                count++
                if (count === 1)
                  return new Response("busy", { status, headers: { "Retry-After-Ms": "-1", "Retry-After": "60" } })
                return new Response("ok")
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )
        const signal = yield* Deferred.make<number>()
        const waits: number[] = []
        const fiber = yield* RequestExecutor.Service.use((executor) =>
          executor.execute(HttpClientRequest.post(server.url.href)),
        ).pipe(
          Effect.provideService(RequestExecutor.RetryObserver, ({ delayMs }) =>
            Effect.gen(function* () {
              waits.push(delayMs)
              yield* Deferred.succeed(signal, delayMs)
            }),
          ),
          Effect.provide(RequestExecutor.fetchLayer),
          Effect.forkChild,
        )
        expect(yield* Deferred.await(signal)).toBe(60000)
        yield* adjust(59999)
        expect(count).toBe(1)
        if (cancel) yield* Fiber.interrupt(fiber)
        yield* adjust(1)
        if (!cancel) expect((yield* Fiber.join(fiber)).status).toBe(200)
        expect(count).toBe(cancel ? 1 : 2)
        expect(waits).toEqual([60000])
      }),
    )
  }
}
