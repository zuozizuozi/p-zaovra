import { expect } from "bun:test"
import { Effect, Fiber, Stream } from "effect"
import { adjust } from "effect/testing/TestClock"
import { FetchHttpClient } from "effect/unstable/http"
import { LLM, LLMError, QuotaExceededReason } from "../src"
import { configure } from "../src/providers/google"
import { route } from "../src/protocols/openai-chat"
import { RequestExecutor } from "../src/route"
import { it, testEffect } from "./lib/effect"
import { dynamicResponse, runtimeLayer } from "./lib/http"
import { sseEvents } from "./lib/sse"

const request = LLM.request({ model: configure({ apiKey: "fixture-only" }).model("gemini-test"), prompt: "hello" })
const minute = { quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }
const second = { quotaId: "GenerateRequestsPerSecondPerProjectPerModel" }
const day = { quotaId: "GenerateRequestsPerDayPerProjectPerModel" }
const failure = (...violations: unknown[]) => ({ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations })
const retry = (retryDelay: string) => ({ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay })
const quota = (details: unknown[], message = "Quota exceeded for metric: requests, limit: 15") => ({
  error: { code: 429, status: "RESOURCE_EXHAUSTED", message, details },
})
const limit = quota([failure({ ...minute, quotaValue: "15" }), retry("23s")])
const ok = sseEvents({ candidates: [{ content: { role: "model", parts: [{ text: "done" }] }, finishReason: "STOP" }] })

for (const [name, body, tag, delay, header] of [
  ["minute", limit, "RateLimit", 23000],
  [
    "array with long body",
    [quota([failure(minute), retry("12.345s")], "x".repeat(18000) + " Quota exceeded, limit: 15")],
    "RateLimit",
    12345,
  ],
  ["second", quota([failure(second), retry("500ms")]), "RateLimit", 500],
  ["header wins", limit, "RateLimit", 5000, "5"],
  ["all limits short", quota([failure(minute, second), retry("0.125s")]), "RateLimit", 125],
  ["bad duration", quota([failure(minute), retry("-100s")]), "RateLimit", undefined],
  ["oversized duration", quota([failure(minute), retry("99999999999s")]), "RateLimit", undefined],
  ["daily", quota([failure(day), retry("10s")]), "QuotaExceeded"],
  ["mixed", quota([failure(minute), failure(day)]), "QuotaExceeded"],
  ["missing period", quota([failure(minute, {})]), "QuotaExceeded"],
  ["malformed", quota([failure(minute, null)]), "QuotaExceeded"],
  ["unknown window", quota([failure({ quotaId: "Other" })]), "QuotaExceeded"],
  ["empty violations", quota([failure(), retry("1s")]), "QuotaExceeded"],
  ["missing limit", quota([failure(minute)], "Quota exceeded"), "QuotaExceeded"],
  ["zero in text", quota([failure(minute)], "Quota exceeded, limit: 0"), "QuotaExceeded"],
  ["zero in field", quota([failure({ ...minute, quotaValue: "0" })]), "QuotaExceeded"],
  [
    "zero in padded array",
    [quota([failure({ ...minute, quotaValue: 0 })], "x".repeat(700) + " Quota exceeded, limit: 15")],
    "QuotaExceeded",
  ],
  ["permanent", quota([failure(minute)], "insufficient_quota, limit: 15"), "QuotaExceeded"],
  ["contradictory daily", quota([failure(minute)], "Daily quota exceeded, limit: 15"), "QuotaExceeded"],
  [
    "zero wins over positive",
    quota([failure({ ...minute, quotaValue: 15 })], "Quota exceeded, limit: 0"),
    "QuotaExceeded",
  ],
  ["only retry info", quota([retry("3s")]), "QuotaExceeded"],
  ["ordinary HTTP 429", { error: { message: "Too many requests" } }, "RateLimit"],
] as const) {
  it.effect("Gemini HTTP quota: " + name, () =>
    Effect.gen(function* () {
      let calls = 0
      const error = yield* LLM.stream(request).pipe(
        Stream.runDrain,
        Effect.flip,
        Effect.provideService(RequestExecutor.AutomaticRetries, false),
        Effect.provide(
          dynamicResponse((input) =>
            Effect.sync(() => {
              calls++
              return input.respond(JSON.stringify(body), {
                status: 429,
                headers: header ? { "Retry-After": header } : {},
              })
            }),
          ),
        ),
      )
      expect(error.reason._tag).toBe(tag)
      expect(error.retryable).toBe(tag === "RateLimit")
      expect(error.retryAfterMs).toBe(delay)
      expect(error.reason.message).not.toContain("fixture-only")
      if (delay !== undefined) {
        expect(error.reason.message).toContain("限流")
        expect(error.reason._tag === "RateLimit" && error.reason.rateLimit?.retryAfterMs).toBe(delay)
      }
      expect(calls).toBe(1)
    }),
  )
}

it.effect("invalid Retry-After headers leave Gemini RetryInfo in control", () =>
  Effect.gen(function* () {
    const error = yield* LLM.stream(request).pipe(
      Stream.runDrain,
      Effect.flip,
      Effect.provideService(RequestExecutor.AutomaticRetries, false),
      Effect.provide(
        dynamicResponse((input) =>
          Effect.succeed(
            input.respond(JSON.stringify(limit), {
              status: 429,
              headers: { "Retry-After-Ms": "  ", "Retry-After": "-5" },
            }),
          ),
        ),
      ),
    )
    expect(error.reason._tag).toBe("RateLimit")
    expect(error.retryAfterMs).toBe(23000)
  }),
)

it.effect("a non-Gemini route must not promote quota failures to retries", () =>
  Effect.gen(function* () {
    const model = route.model({ id: "other-test", provider: "other" })
    const error = yield* LLM.stream(LLM.request({ model, prompt: "hello" })).pipe(
      Stream.runDrain,
      Effect.flip,
      Effect.provideService(RequestExecutor.AutomaticRetries, false),
      Effect.provide(dynamicResponse((input) => Effect.succeed(input.respond(JSON.stringify(limit), { status: 429 })))),
    )
    expect(error.reason._tag).toBe("QuotaExceeded")
  }),
)

const http = testEffect(runtimeLayer(FetchHttpClient.layer))
for (const scenario of ["recover", "budget", "auth"] as const) {
  http.live("Gemini loopback HTTP: " + scenario, () =>
    Effect.gen(function* () {
      let calls = 0
      let admissions = 0
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch() {
              calls++
              if (scenario === "auth")
                return Response.json({ error: { code: 403, message: "Forbidden" } }, { status: 403 })
              if (calls === 1) return Response.json([limit], { status: 429, headers: { "Retry-After": "0" } })
              return new Response(ok, { headers: { "content-type": "text/event-stream" } })
            },
          }),
        ),
        (server) => Effect.sync(() => server.stop(true)),
      )
      const model = configure({ apiKey: "local-only", baseURL: server.url.href }).model("gemini-test")
      const stream = LLM.stream(LLM.request({ model, prompt: "hello" })).pipe(
        Stream.runCollect,
        Effect.provideService(RequestExecutor.RequestAdmission, () => {
          admissions++
          if (scenario !== "budget" || admissions === 1) return Effect.void
          return Effect.fail(
            new LLMError({
              module: "fixture",
              method: "admit",
              reason: new QuotaExceededReason({ message: "No budget" }),
            }),
          )
        }),
      )
      if (scenario === "recover") {
        expect((yield* stream).filter((event) => event.type === "finish")).toHaveLength(1)
      } else {
        const error = yield* Effect.flip(stream)
        expect(error.reason._tag).toBe(scenario === "auth" ? "Authentication" : "QuotaExceeded")
      }
      expect(calls).toBe(scenario === "recover" ? 2 : 1)
      expect(admissions).toBe(scenario === "auth" ? 1 : 2)
    }),
  )
}

for (const cancel of [true, false]) {
  it.effect("Gemini delay respects Stop and existing retry ownership, cancel=" + cancel, () =>
    Effect.gen(function* () {
      const admissions: string[] = []
      const receipts: string[] = []
      let calls = 0
      const task = yield* LLM.stream(request).pipe(
        Stream.runDrain,
        Effect.provideService(RequestExecutor.RequestAdmission, ({ id }) =>
          Effect.sync(() => {
            admissions.push(id)
          }),
        ),
        Effect.provideService(RequestExecutor.RequestCompletion, ({ id }) =>
          Effect.sync(() => {
            receipts.push(id)
          }),
        ),
        Effect.provide(
          dynamicResponse((input) =>
            Effect.sync(() =>
              ++calls === 1
                ? input.respond(JSON.stringify(limit), { status: 429 })
                : input.respond(ok, { headers: { "content-type": "text/event-stream" } }),
            ),
          ),
        ),
        Effect.forkChild,
      )
      yield* adjust(22_999)
      expect(calls).toBe(1)
      if (cancel) yield* Fiber.interrupt(task)
      yield* adjust(1)
      if (!cancel) yield* Fiber.join(task)
      expect(calls).toBe(cancel ? 1 : 2)
      expect(admissions).toHaveLength(calls)
      expect(receipts).toEqual(cancel ? [] : [admissions[1]])
    }),
  )
}
