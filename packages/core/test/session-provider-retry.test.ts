import { expect } from "bun:test"
import { LLMError, TransportReason } from "@zaovra-ai/llm"
import { RequestExecutor } from "@zaovra-ai/llm/route"
import { SessionRetry } from "@zaovra-ai/core/session/retry"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http"
import throttle from "../../llm/test/fixture/cerebras-throttle.json"
import { it } from "./lib/effect"

for (const [kind, phase, causeCode, safe] of [
  ["TransportError", "request", "ECONNREFUSED", true],
  ["TransportError", "request", "ENOTFOUND", true],
  ["TransportError", "request", "UND_ERR_CONNECT_TIMEOUT", true],
  ["TransportError", "request", "UND_ERR_SOCKET", false],
  ["TransportError", "request", "ECONNRESET", false],
  ["TransportError", "request", "EPIPE", false],
  ["TransportError", "request", undefined, false],
  ["Timeout", "request", undefined, false],
  ["StreamReadError", "stream", "ECONNRESET", false],
  ["StreamReadError", "stream", "ECONNREFUSED", false],
  ["StreamIdle", "stream", undefined, false],
  ["FirstEventTimeout", "stream", undefined, false],
] as const)
  it.effect("physical request replay policy " + kind + "/" + (causeCode ?? "unknown"), () =>
    Effect.sync(() => {
      const error = new LLMError({
        module: "transport",
        method: "request",
        reason: new TransportReason({ message: "offline", kind, diagnostics: { phase, causeCode } }),
      })
      const input = { error, attempt: 0, cancelled: false, committed: false, operations: "settled" as const }
      expect(SessionRetry.decide(input)).toMatchObject(
        safe ? { action: "retry", delayMs: 5000 } : { action: "stop", category: "request-unknown" },
      )
      expect(SessionRetry.decide({ ...input, newToolResult: true, operations: "unknown" }).action).toBe("stop")
    }),
  )

for (const status of [500, 502, 504])
  it.effect("a gateway error cannot confirm upstream delivery " + status, () =>
    Effect.gen(function* () {
      const error = yield* providerError({ error: { message: "gateway timeout" } }, status)
      expect(
        SessionRetry.decide({ error, attempt: 0, committed: false, operations: "settled", cancelled: false }),
      ).toMatchObject({ action: "stop", category: "request-unknown" })
    }),
  )

// Official captured response: anomalyco/opencode@618b89066773e707601577230ba7211605c8b569.
it.effect("84-R1 keeps captured Cerebras throughput throttles retryable through the real executor", () =>
  Effect.gen(function* () {
    const error = yield* providerError(throttle, 429)
    expect(error.reason._tag).toBe("RateLimit")
    expect(error.retryAfterMs).toBe(60_000)
    const input = {
      error,
      attempt: 0,
      committed: true,
      operations: "settled" as const,
      cancelled: false,
      remainingMs: 120_000,
    }
    expect(SessionRetry.decide(input)).toMatchObject({
      action: "retry",
      category: "RateLimit",
      delayMs: 60_000,
      committed: true,
    })
    expect(SessionRetry.decide({ ...input, cancelled: true })).toMatchObject({ action: "stop", category: "cancelled" })
    expect(SessionRetry.decide({ ...input, retryForbidden: true })).toMatchObject({
      action: "stop",
      category: "no-retry",
    })
    expect(SessionRetry.decide({ ...input, responseStarted: true })).toMatchObject({
      action: "stop",
      category: "request-unknown",
    })
    expect(SessionRetry.decide({ ...input, operations: "unknown" })).toMatchObject({
      action: "stop",
      category: "operation",
    })
    expect(SessionRetry.decide({ ...input, remainingMs: 59_999 })).toMatchObject({ action: "stop", category: "budget" })
  }),
)

for (const sample of [
  { status: 429, code: "insufficient_quota", category: "QuotaExceeded" },
  { status: 429, code: "token_quota_exceeded", message: "insufficient_quota", category: "QuotaExceeded" },
  { status: 429, code: "billing_hard_limit_reached", category: "QuotaExceeded" },
  { status: 402, code: "insufficient_balance", category: "QuotaExceeded" },
  // This 403 already stops as Authentication; preserve its classification and permanent stop.
  { status: 403, code: "insufficient_user_quota", category: "Authentication" },
  { status: 400, code: "context_length_exceeded", category: "InvalidRequest" },
] as const)
  it.effect(`84-R1 retains permanent ${sample.code} despite Retry-After`, () =>
    Effect.gen(function* () {
      const error = yield* providerError(
        { error: { code: sample.code, message: "message" in sample ? sample.message : sample.code } },
        sample.status,
      )
      expect(error.reason._tag).toBe(sample.category)
      expect(
        SessionRetry.decide({
          error,
          attempt: 0,
          committed: false,
          operations: "settled",
          cancelled: false,
          remainingMs: 120_000,
        }),
      ).toMatchObject({ action: "stop", category: sample.category })
    }),
  )

for (const [code, category] of [
  ["enforced_spend_limit_reached", "QuotaExceeded"],
  ["contract_spend_limit_reached", "QuotaExceeded"],
  ["ramp_limit_exceeded", "RateLimit"],
  ["schema_compilation_rate_limit_exceeded", "RateLimit"],
] as const)
  it.effect("session recovery respects Anthropic " + code, () =>
    Effect.gen(function* () {
      const error = yield* providerError(
        { error: { type: "rate_limit_error", message: "Usage limit", details: { error_code: code } } },
        429,
        { "retry-after-ms": "-1", "retry-after": "60" },
        "anthropic-messages",
      )
      const input = { error, attempt: 0, committed: false, operations: "settled" as const, cancelled: false }
      expect(SessionRetry.decide(input)).toMatchObject(
        category === "RateLimit" ? { action: "retry", category, delayMs: 60000 } : { action: "stop", category },
      )
      expect(SessionRetry.decide({ ...input, remainingMs: 59999 }).action).toBe("stop")
      expect(SessionRetry.decide({ ...input, operations: "unknown" }).action).toBe("stop")
    }),
  )

for (const seconds of ["2147484", "9".repeat(308)]) {
  it.effect("session never shortens an out-of-range Retry-After (" + seconds.length + " digits)", () =>
    Effect.gen(function* () {
      const error = yield* providerError({ error: { type: "rate_limit_error" } }, 429, { "retry-after": seconds })
      const input = { error, attempt: 0, committed: false, operations: "settled" as const, cancelled: false }
      expect(SessionRetry.decide(input).action).toBe("stop")
      expect(SessionRetry.decide({ ...input, remainingMs: 120000 }).action).toBe("stop")
    }),
  )
}

function providerError(
  body: unknown,
  status: number,
  headers: Record<string, string> = { "retry-after": "60" },
  protocol?: string,
) {
  return RequestExecutor.Service.use((executor) =>
    executor.executeAttempt(HttpClientRequest.post("https://provider.test/v1/chat/completions"), protocol),
  ).pipe(
    Effect.provide(
      RequestExecutor.layer.pipe(
        Layer.provide(
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, new Response(JSON.stringify(body), { status, headers })),
              ),
            ),
          ),
        ),
      ),
    ),
    Effect.provideService(RequestExecutor.AutomaticRetries, false),
    Effect.flip,
  )
}

// A wrong base URL or a gateway that stays down must not retry every minute forever.
it.effect("an interactive session stops retrying a transient failure after a bounded number of attempts", () =>
  Effect.gen(function* () {
    const error = yield* providerError(throttle, 429)
    const input = { error, committed: false, operations: "settled" as const, cancelled: false }
    expect(SessionRetry.decide({ ...input, attempt: SessionRetry.interactiveAttempts - 1 })).toMatchObject({
      action: "retry",
    })
    expect(SessionRetry.decide({ ...input, attempt: SessionRetry.interactiveAttempts })).toMatchObject({
      action: "stop",
      category: "network",
    })
    // A run with an explicit wall-clock budget keeps retrying until that budget, as before.
    expect(
      SessionRetry.decide({ ...input, attempt: SessionRetry.interactiveAttempts + 5, remainingMs: 3_600_000 }),
    ).toMatchObject({ action: "retry" })
  }),
)
