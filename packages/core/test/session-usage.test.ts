import { expect, test } from "bun:test"
import { DateTime, Effect } from "effect"
import { SessionUsageQuery } from "@zaovra-ai/core/session/usage"
import { SessionAttempt } from "@zaovra-ai/core/session/attempt"
import { usageTokens, usageReported } from "@zaovra-ai/core/session/usage-tokens"
import { Usage } from "@zaovra-ai/llm"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { Database } from "@zaovra-ai/core/database/database"
import { MemoryTidyAttemptTable, MemoryTidyDayTable, MemoryTidyRunTable } from "@zaovra-ai/core/memory/tidy.sql"
import { EventV2 } from "@zaovra-ai/core/event"
import { SessionEvent } from "@zaovra-ai/schema/session-event"
import { Session } from "@zaovra-ai/schema/session"
import { SessionMessage } from "@zaovra-ai/schema/session-message"
import { Model } from "@zaovra-ai/schema/model"
import { Memory } from "@zaovra-ai/schema/memory"
import { Project } from "@zaovra-ai/schema/project"
import { Provider } from "@zaovra-ai/schema/provider"
import { AbsolutePath } from "@zaovra-ai/schema/schema"
import { testEffect } from "./lib/effect"

const tokens = { input: 100, output: 20, reasoning: 5, cache: { read: 30, write: 10 } }
const row = (type: string, seq: number, data: Record<string, unknown> = {}) => ({
  aggregate_id: "ses_usage",
  seq,
  type,
  data: { sessionID: "ses_usage", assistantMessageID: "msg_one", timestamp: seq, ...data },
})
const start = (seq: number, id: string, provider = "openai", inputSequence = 1) =>
  row("session.next.step.started.1", seq, {
    assistantMessageID: id,
    model: { id: "test", providerID: provider },
    agent: "build",
    inputSequence,
  })
const end = (seq: number, id: string, data: Record<string, unknown> = {}) =>
  row("session.next.step.ended.2", seq, {
    assistantMessageID: id,
    finish: "stop",
    cost: 0,
    tokens,
    usageReported: true,
    ...data,
  })

test("catalog identity prices wire aliases and leaves ambiguous historical IDs unpriced", () => {
  const base = Model.Info.empty(Provider.ID.make("openai"), Model.ID.make("catalog-name"))
  const model = {
    ...base,
    api: { ...base.api, id: Model.ID.make("test") },
    cost: [{ input: 2, output: 4, cache: { read: 1, write: 3 } }],
  }
  const collision = { ...model, id: Model.ID.make("test"), api: { ...model.api, id: Model.ID.make("other-wire") } }
  const rows = [start(1, "msg_one"), end(2, "msg_one")]
  expect(SessionUsageQuery.summarize(rows, new Map([["ses_usage", [model]]])).models[0].estimate).toBeCloseTo(0.00036)
  expect(SessionUsageQuery.summarize(rows, new Map([["ses_usage", [model, collision]]])).models[0].estimate).toBeNull()
  const explicit = [
    { ...rows[0], data: { ...rows[0].data, catalogModel: { id: model.id, providerID: model.providerID } } },
    rows[1],
  ]
  const result = SessionUsageQuery.summarize(explicit, new Map([["ses_usage", [model, collision]]]))
  expect(result.models[0].modelID).toBe("catalog-name")
  expect(result.models[0].estimate).toBeCloseTo(0.00036)
})

test("one user turn sums tool continuations, separates sources and deduplicates settlements", () => {
  const last = end(6, "msg_three")
  const result = SessionUsageQuery.summarize([
    start(1, "msg_one"),
    end(2, "msg_one"),
    start(3, "msg_two"),
    end(4, "msg_two"),
    start(5, "msg_three", "zaovra-pool", 2),
    last,
    last,
  ])
  expect(result.total.total).toBe(495)
  expect(result.own.total).toBe(330)
  expect(result.official.total).toBe(165)
  expect(result.lastTurn?.total).toBe(165)
  expect(result.total.calls).toBe(3)
  expect(
    SessionUsageQuery.summarize([start(1, "msg_one"), end(2, "msg_one"), start(3, "msg_two"), end(4, "msg_two")])
      .lastTurn?.total,
  ).toBe(330)
})

test("368 repair allowance credits known priced requests only, using real cache rates and context tiers", () => {
  const model = {
    ...Model.Info.empty(Provider.ID.make("openai"), Model.ID.make("test")),
    cost: [
      { input: 1, output: 2, cache: { read: 0.1, write: 1 } },
      { tier: { type: "context" as const, size: 50_000 }, input: 2, output: 4, cache: { read: 0.2, write: 2 } },
    ],
  }
  const cached = { input: 2_000, output: 100, reasoning: 0, cache: { read: 58_000, write: 0 } }
  const rows = [
    start(1, "msg_a"),
    end(2, "msg_a", { tokens: cached }),
    start(3, "msg_b"),
    end(4, "msg_b", { tokens: cached }),
    start(5, "msg_unknown"),
    end(6, "msg_unknown", { tokens: cached, usageReported: false }),
  ]
  const result = SessionUsageQuery.requestUsage(rows, model)
  expect(result.amount).toBeCloseTo(0.032)
  expect(result.calls).toBe(3)
  expect(result.unreported).toBe(1)
  expect(result.cacheRead).toBe(0)
  expect(SessionUsageQuery.requestUsage(rows.slice(0, 4), model).cacheRead).toBe(58_000)
  expect(SessionUsageQuery.requestUsage(rows, undefined).amount).toBe(0)
})

test("missing usage, interrupted calls and synthetic delegation are not represented as free calls", () => {
  const result = SessionUsageQuery.summarize([
    start(1, "msg_one"),
    end(2, "msg_one", { usageReported: false }),
    start(3, "msg_two"),
    row("session.next.step.failed.2", 4, { assistantMessageID: "msg_two" }),
    start(5, "msg_three"),
    end(6, "msg_three", { requestPerformed: false }),
  ])
  expect(result.total.calls).toBe(2)
  expect(result.total.unreported).toBe(2)
  expect(result.total.total).toBe(165)
  expect(result.billing).toBe("unavailable")
})

test("lost provider attempts are unknown before the first assistant event and settle once after recovery", () => {
  const trace = (seq: number, id: string, phase: "start" | "headers" | "usage") =>
    row("session.next.quality.progress.1", seq, {
      category: "cache",
      details:
        phase === "usage"
          ? { phase, requestID: id }
          : { phase: "attempt", requestID: id, attempt: { id: "wire-" + id, phase } },
    })
  const lost = [trace(1, "req1", "start"), trace(2, "req1", "headers")]
  const live = row("session.next.quality.progress.1", 4, {
    category: "cache",
    details: { phase: "attempt", requestID: "active", owner: SessionAttempt.owner, attempt: { phase: "start" } },
  })
  expect(SessionUsageQuery.summarize([live]).total).toMatchObject({ calls: 0, unreported: 0 })
  expect(SessionUsageQuery.summarize([...lost, live]).total).toMatchObject({ calls: 1, unreported: 1 })
  const pending = [...lost, start(3, "msg_1")]
  const interrupted = end(4, "msg_1", {
    finish: "interrupted",
    usageReported: false,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  })
  for (const rows of [[lost[0]], lost, pending, [...pending, interrupted]]) {
    expect(SessionUsageQuery.summarize(rows.toReversed()).total).toMatchObject({ calls: 1, unreported: 1, total: 0 })
    expect(SessionUsageQuery.requestUsage(rows, undefined).unreported).toBe(1)
  }
  expect(SessionUsageQuery.summarize([...lost, trace(3, "req1", "usage")]).total.calls).toBe(0)
  const next = [
    row("session.next.prompted.1", 5),
    trace(6, "req2", "start"),
    start(7, "msg_2"),
    trace(8, "req2", "usage"),
    end(9, "msg_2"),
  ]
  for (const rows of [lost, [...pending, interrupted]]) {
    expect(SessionUsageQuery.summarize([...rows, ...next]).total).toMatchObject({ calls: 2, unreported: 1, total: 165 })
  }
  expect(SessionUsageQuery.summarize([...lost, trace(5, "req2", "start")]).total.unreported).toBe(2)
  // Explicit resume may create a request without a new Prompted event. A
  // response without transport telemetry belongs to that new request.
  const resumed = row("session.next.quality.progress.1", 3, {
    category: "cache",
    details: { phase: "request", requestID: "resumed" },
  })
  expect(SessionUsageQuery.summarize([...lost, resumed]).total).toMatchObject({ calls: 1, unreported: 1 })
  const finished = [start(4, "msg_after"), trace(5, "resumed", "usage"), end(6, "msg_after")]
  expect(SessionUsageQuery.summarize([...lost, resumed, ...finished]).total).toMatchObject({
    calls: 2,
    unreported: 1,
    total: 165,
  })
  expect(
    SessionUsageQuery.summarize([...lost, ...lost.map((item) => ({ ...item, aggregate_id: "ses_other" }))]).total
      .unreported,
  ).toBe(2)
})

test("a completed transport without a bubble is replaced once by its own terminal event", () => {
  const progress = (seq: number, details: Record<string, unknown>) =>
    row("session.next.quality.progress.1", seq, { category: "cache", details })
  const model = { id: "test", providerID: "openai" }
  const turn = row("session.next.prompted.1", 1)
  const rejected = [
    progress(2, { phase: "attempt", requestID: "r1", attempt: { phase: "start" } }),
    progress(3, {
      phase: "usage",
      requestID: "r1",
      provisional: {
        purpose: "execution",
        messageID: "msg_overflow",
        model,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        usageReported: false,
      },
    }),
  ]
  const summary = [
    progress(4, { phase: "attempt", requestID: "r2", attempt: { phase: "start" } }),
    progress(5, {
      phase: "usage",
      requestID: "r2",
      provisional: {
        purpose: "summary",
        messageID: "msg_summary",
        model,
        catalogModel: model,
        tokens,
        usageReported: true,
      },
    }),
  ]
  const closed = row("session.next.compaction.failed.1", 6, {
    messageID: "msg_summary",
    reason: "auto",
    sourceSequence: 1,
    error: { type: "unknown", message: "interrupted" },
    usage: { providerID: model.providerID, catalogModel: model, tokens, reported: true },
  })
  const failed = row("session.next.step.failed.2", 8, { assistantMessageID: "msg_overflow" })
  const expected = { calls: 2, unreported: 1, total: 165 }
  for (const tail of [[], [closed], [closed, start(7, "msg_overflow"), failed]]) {
    const rows = [turn, ...rejected, ...summary, ...tail]
    const result = SessionUsageQuery.summarize(rows.toReversed())
    expect(result.total).toMatchObject(expected)
    expect(result.lastTurn).toMatchObject(expected)
    expect(result.own).toMatchObject(expected)
    expect(result.models).toHaveLength(1)
    expect(SessionUsageQuery.requestUsage(rows, undefined)).toMatchObject({ amount: 0, calls: 2, unreported: 1 })
  }
  // Never accept a receipt from a different session or without a real attempt.
  expect(SessionUsageQuery.summarize([turn, rejected[1], summary[1]]).total.calls).toBe(0)
  expect(SessionUsageQuery.summarize([rejected[0], { ...rejected[1], aggregate_id: "ses_other" }]).total.calls).toBe(1)
  const continued = SessionUsageQuery.summarize([
    turn,
    ...rejected,
    ...summary,
    closed,
    start(7, "msg_final"),
    end(8, "msg_final"),
  ])
  expect(continued.total).toMatchObject({ calls: 3, unreported: 1, total: 330 })
})

test("a provider receipt survives an unfinished tool and is replaced exactly once by settlement", () => {
  const model = {
    ...Model.Info.empty(Provider.ID.make("openai"), Model.ID.make("test")),
    cost: [{ input: 2, output: 4, cache: { read: 1, write: 3 } }],
  }
  const request = (owner?: string) =>
    row("session.next.quality.progress.1", 2, {
      category: "cache",
      details: { phase: "attempt", requestID: "req1", owner, attempt: { phase: "start" } },
    })
  const receipt = (assistantMessageID: string, usageReported = true) =>
    row("session.next.quality.progress.1", 4, {
      category: "cache",
      details: { phase: "usage", requestID: "req1", receipt: { assistantMessageID, usageReported, tokens } },
    })
  const prompt = row("session.next.prompted.1", 1)
  const response = start(3, "msg_billed")
  const received = receipt("msg_billed")
  const pending = [prompt, request("old"), response, received]
  const done = end(5, "msg_billed", { finish: "interrupted" })
  for (const rows of [
    [prompt, request(SessionAttempt.owner), response, received],
    pending,
    [...pending, received],
    [...pending, done, done],
  ]) {
    const result = SessionUsageQuery.summarize(rows.toReversed())
    expect(result.total).toMatchObject({
      calls: 1,
      unreported: 0,
      total: 165,
      cacheRead: 30,
      cacheWrite: 10,
      reasoning: 5,
    })
    expect(result.own.total).toBe(165)
    expect(result.lastTurn?.total).toBe(165)
    const allowance = SessionUsageQuery.requestUsage(rows, model)
    expect(allowance.amount).toBeCloseTo(0.00036, 8)
    expect(allowance.cacheRead).toBe(30)
  }
  const revised = end(6, "msg_billed", { tokens: { ...tokens, input: 105 } })
  expect(SessionUsageQuery.summarize([...pending, revised]).total).toMatchObject({ total: 170, calls: 1 })
  expect(SessionUsageQuery.summarize([received]).total.calls).toBe(0)
  expect(SessionUsageQuery.summarize([response, receipt("msg_elsewhere")]).total.calls).toBe(0)
  expect(SessionUsageQuery.summarize([response, { ...received, aggregate_id: "ses_other" }]).total.calls).toBe(0)
  expect(
    SessionUsageQuery.summarize([response, received, end(5, "msg_billed", { requestPerformed: false })]).total.calls,
  ).toBe(0)
  const incomplete = [prompt, request("old"), response, receipt("msg_billed", false)]
  expect(SessionUsageQuery.summarize(incomplete).total).toMatchObject({ total: 165, calls: 1, unreported: 1 })
  expect(SessionUsageQuery.requestUsage(incomplete, model)).toMatchObject({ amount: 0, cacheRead: 0, unreported: 1 })
  const legacy = row("session.next.quality.progress.1", 4, {
    category: "cache",
    details: { phase: "usage", requestID: "req1" },
  })
  expect(SessionUsageQuery.summarize([prompt, request("old"), response, legacy]).total).toMatchObject({
    calls: 1,
    unreported: 1,
    total: 0,
  })
})

test("advancing context inputSequence during tool execution does not split a user turn", () => {
  const result = SessionUsageQuery.summarize([
    row("session.next.prompted.1", 1),
    start(2, "msg_one", "openai", 1),
    end(3, "msg_one"),
    start(4, "msg_two", "openai", 3),
    end(5, "msg_two"),
  ])
  expect(result.lastTurn?.total).toBe(330)
  expect(result.lastTurn?.calls).toBe(2)
})

test("compaction usage belongs to its conversation and preceding user turn", () => {
  const result = SessionUsageQuery.summarize([
    start(1, "msg_one"),
    end(2, "msg_one"),
    row("session.next.compaction.ended.1", 3, {
      messageID: "msg_compact",
      reason: "auto",
      text: "summary",
      recent: "recent",
      usage: { providerID: "openai", tokens, reported: true },
    }),
  ])
  expect(result.total.total).toBe(330)
  expect(result.lastTurn?.total).toBe(330)
  expect(result.own.calls).toBe(2)
})

test("a summary refused locally is not a generation, while legacy and provider failures stay unknown", () => {
  const refused = row("session.next.compaction.failed.1", 2, {
    messageID: "msg_refused",
    reason: "manual",
    sourceSequence: 1,
    error: { type: "unknown", message: "permission revoked" },
    requestPerformed: false,
  })
  const failure = (seq: number) =>
    row("session.next.compaction.failed.1", seq, {
      messageID: "msg_failed_" + seq,
      reason: "auto",
      sourceSequence: 1,
      error: { type: "unknown", message: "transport" },
    })
  const absent = SessionUsageQuery.summarize([refused])
  expect(absent.total).toMatchObject({ calls: 0, unreported: 0, total: 0 })
  expect(absent.lastTurn).toBeNull()
  expect(absent.models).toEqual([])
  const sent = failure(4)
  const mixed = [refused, failure(3), { ...sent, data: { ...sent.data, requestPerformed: true } }]
  expect(SessionUsageQuery.summarize(mixed).total).toMatchObject({ calls: 2, unreported: 2, total: 0 })
  expect(SessionUsageQuery.requestUsage(mixed, undefined)).toMatchObject({ calls: 2, unreported: 2, amount: 0 })
})

test("summary estimates use their own exact model even on retries and never guess from a nearby step", () => {
  const model = {
    ...Model.Info.empty(Provider.ID.make("openai"), Model.ID.make("summary-catalog")),
    cost: [{ input: 2, output: 4, cache: { read: 1, write: 3 } }],
  }
  const catalogModel = { id: model.id, providerID: model.providerID }
  const catalogs = new Map([["ses_usage", [model]]])
  const usage = { providerID: model.providerID, tokens, reported: true }
  const summary = (seq: number, ref?: typeof catalogModel) =>
    row("session.next.compaction.ended.1", seq, {
      messageID: "msg_summary_" + seq,
      reason: "auto",
      text: "summary",
      recent: "",
      usage: { ...usage, ...(ref ? { catalogModel: ref } : {}) },
    })
  const failed = row("session.next.compaction.failed.1", 3, {
    messageID: "msg_first",
    reason: "auto",
    sourceSequence: 1,
    error: { type: "unknown", message: "malformed output" },
    usage: { ...usage, catalogModel },
  })
  const done = summary(4, catalogModel)
  const result = SessionUsageQuery.summarize([failed, done, done], catalogs)
  expect(result.total).toMatchObject({ calls: 2, total: 330, unreported: 0 })
  expect(result.models).toHaveLength(1)
  expect(result.models[0]).toMatchObject({ providerID: "openai", modelID: "summary-catalog" })
  expect(result.models[0].estimate).toBeCloseTo(0.00072, 8)
  expect(SessionUsageQuery.requestUsage([failed, done], model)).toMatchObject({ amount: 0, calls: 2, cacheRead: 0 })
  for (const legacy of [summary(5), summary(6, { ...catalogModel, providerID: Provider.ID.make("other") })]) {
    const prior = start(1, "msg_prior")
    const historical = SessionUsageQuery.summarize(
      [{ ...prior, data: { ...prior.data, catalogModel } }, end(2, "msg_prior"), legacy],
      catalogs,
    )
    expect(historical.models).toHaveLength(2)
    expect(historical.models[1]).toMatchObject({ modelID: null, estimate: null })
  }
  expect(SessionUsageQuery.summarize([done]).models[0]).toMatchObject({ modelID: "summary-catalog", estimate: null })
})

test("normalized inclusive usage counts cache and reasoning only once", () => {
  const usage = Usage.from({
    inputTokens: 140,
    nonCachedInputTokens: 100,
    cacheReadInputTokens: 30,
    cacheWriteInputTokens: 10,
    outputTokens: 25,
    reasoningTokens: 5,
  })
  expect(usageTokens(usage)).toEqual(tokens)
  expect(usageReported(usage)).toBe(true)
  expect(usageReported(Usage.from({}))).toBe(false)
})

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Database.node, EventV2.node])))

test("missing cache price retains the known portion and repricing fills exactly that gap", () => {
  const usage = {
    input: 4599,
    output: 20,
    reasoning: 5,
    cacheRead: 4501,
    cacheWrite: 0,
    total: 9125,
    calls: 1,
    unreported: 0,
  }
  const base = {
    input: 2,
    output: 4,
    cache: { read: 0, write: 0 },
    configured: { input: true, output: true, cacheRead: false, cacheWrite: false },
  }
  const partial = SessionUsageQuery.estimateRequest(usage, [base])
  expect(partial.amount).toBeNull()
  expect(partial.pricedAmount).toBeCloseTo(0.009298)
  expect(partial.unpriced).toEqual({ input: 0, output: 0, cacheRead: 4501, cacheWrite: 0 })
  const complete = SessionUsageQuery.estimateRequest(usage, [
    { ...base, cache: { read: 0.2, write: 0 }, configured: { ...base.configured, cacheRead: true } },
  ])
  expect(complete.amount).toBeCloseTo(0.0101982)
  expect(complete.unpriced.cacheRead).toBe(0)
  expect(SessionUsageQuery.estimateRequest({ ...usage, unreported: 1 }, [base]).pricedAmount).toBeCloseTo(
    partial.pricedAmount,
  )
})

test("estimates preserve missing prices, explicit free rates, cache prices and per-request tiers", () => {
  const usage = {
    input: 100,
    output: 20,
    reasoning: 5,
    cacheRead: 30,
    cacheWrite: 10,
    total: 165,
    calls: 1,
    unreported: 0,
  }
  const price = {
    input: 2,
    output: 4,
    cache: { read: 1, write: 3 },
    configured: { input: true, output: true, cacheRead: true, cacheWrite: true },
  }
  expect(SessionUsageQuery.estimateRequest(usage, [price]).amount).toBeCloseTo(0.00036)
  expect(SessionUsageQuery.estimateRequest(usage, []).amount).toBeNull()
  expect(
    SessionUsageQuery.estimateRequest(usage, [{ input: 0, output: 0, cache: { read: 0, write: 0 } }]).priceConfigured,
  ).toBe(false)
  expect(
    SessionUsageQuery.estimateRequest(usage, [{ ...price, input: 0, output: 0, cache: { read: 0, write: 0 } }]).amount,
  ).toBe(0)
  expect(
    SessionUsageQuery.estimateRequest(usage, [{ ...price, configured: { ...price.configured, cacheWrite: false } }])
      .amount,
  ).toBeNull()
  expect(SessionUsageQuery.estimateRequest({ ...usage, unreported: 1 }, [price])).toMatchObject({
    priceConfigured: true,
    amount: null,
  })
  const tiers = [price, { ...price, tier: { type: "context" as const, size: 150 }, input: 10 }]
  expect(SessionUsageQuery.estimateRequest(usage, tiers).amount).toBeCloseTo(0.00036)
  expect(SessionUsageQuery.estimateRequest({ ...usage, input: 111 }, tiers).amount).toBeCloseTo(0.00127)
})

test("mixed models, unknown historical models and price changes use the same deduplicated ledger", () => {
  const price = { input: 2, output: 4, cache: { read: 1, write: 3 } }
  const model = { ...Model.Info.empty(Provider.ID.make("openai"), Model.ID.make("test")), cost: [price] }
  const rows = [
    start(1, "msg_one"),
    end(2, "msg_one"),
    end(2, "msg_one"),
    start(3, "msg_two", "other"),
    end(4, "msg_two"),
    end(5, "msg_old"),
  ]
  const result = SessionUsageQuery.summarize(rows, new Map([["ses_usage", [model]]]))
  expect(result.models).toHaveLength(3)
  expect(result.models[0].tokens.calls).toBe(1)
  expect(result.models[0].estimate).toBeCloseTo(0.00036)
  expect(result.models[1].estimate).toBeNull()
  expect(result.models[2].modelID).toBeNull()
  const repriced = SessionUsageQuery.summarize(
    rows,
    new Map([["ses_usage", [{ ...model, cost: [{ ...price, input: 4 }] }]]]),
  )
  expect(repriced.total).toEqual(result.total)
  expect(repriced.models[0].estimate).toBeCloseTo(0.00056)
})
it.effect("queries durable SQLite settlements across conversations and retains deleted-session usage", () =>
  Effect.gen(function* () {
    const events = yield* EventV2.Service
    const first = Session.ID.make("ses_usage_db_one")
    const second = Session.ID.make("ses_usage_db_two")
    const timestamp = DateTime.makeUnsafe(1)
    for (const sessionID of [first, second]) {
      const assistantMessageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Step.Started, {
        sessionID,
        assistantMessageID,
        timestamp,
        agent: "build",
        inputSequence: 1,
        model: { id: Model.ID.make("test"), providerID: Provider.ID.make(sessionID === first ? "openai" : "zaovra") },
      })
      yield* events.publish(SessionEvent.Step.Ended, {
        sessionID,
        assistantMessageID,
        timestamp,
        finish: "stop",
        cost: 0,
        tokens,
        usageReported: true,
      })
    }
    yield* events.publish(SessionEvent.Deleted, { sessionID: first, timestamp })
    expect((yield* SessionUsageQuery.read(first)).total.total).toBe(165)
    expect(yield* SessionUsageQuery.readTotal(first)).toEqual((yield* SessionUsageQuery.read(first)).total)
    yield* events.publish(SessionEvent.Compaction.Failed, {
      sessionID: first,
      messageID: SessionMessage.ID.create(),
      timestamp,
      reason: "auto",
      sourceSequence: 0,
      error: { type: "unknown", message: "fixture interruption" },
      usage: { providerID: "openai", tokens, reported: false },
    })
    expect(yield* SessionUsageQuery.readTotal(first)).toEqual((yield* SessionUsageQuery.read(first)).total)
    const all = yield* SessionUsageQuery.read()
    expect(all.total.total).toBe(495)
    expect(all.official.total).toBe(165)
    expect((yield* SessionUsageQuery.read("ses_new_fork_without_requests")).total.total).toBe(0)
    expect((yield* SessionUsageQuery.readTotal("ses_new_fork_without_requests")).total).toBe(0)
  }),
)

it.effect("separates the tidy ledger from session estimates across deletion and ID reuse", () =>
  Effect.gen(function* () {
    const events = yield* EventV2.Service
    const database = yield* Database.Service
    const tidy = Session.ID.make("ses_usage_tidy")
    const legacy = Session.ID.make("ses_usage_tidy_legacy")
    const ordinary = Session.ID.make("ses_usage_ordinary")
    const directory = AbsolutePath.make("/")
    const timestamp = DateTime.makeUnsafe(1)
    const model = { id: Model.ID.make("test"), providerID: Provider.ID.make("openai") }
    const create = (sessionID: Session.ID) =>
      events.publish(SessionEvent.Created, {
        sessionID,
        timestamp,
        projectID: Project.ID.global,
        location: { directory },
        title: "Fixture",
        slug: "fixture",
        version: "fixture",
      })
    const record = (sessionID: Session.ID) =>
      Effect.gen(function* () {
        const assistantMessageID = SessionMessage.ID.create()
        yield* events.publish(SessionEvent.Step.Started, {
          sessionID,
          assistantMessageID,
          timestamp,
          agent: "build",
          inputSequence: 1,
          model,
        })
        yield* events.publish(SessionEvent.Step.Ended, {
          sessionID,
          assistantMessageID,
          timestamp,
          finish: "stop",
          cost: 0,
          tokens,
          usageReported: true,
        })
      })
    yield* create(tidy)
    const messageID = SessionMessage.ID.create()
    const admission = yield* events.publish(SessionEvent.PromptAdmitted, {
      sessionID: tidy,
      messageID,
      timestamp,
      prompt: { text: "Tidy fixture" },
      delivery: "steer",
    })
    yield* create(legacy)
    yield* record(tidy)
    yield* record(legacy)
    yield* record(ordinary)
    const grant = {
      scope: Memory.Scope.make("usage-tidy-fixture"),
      directory,
      model,
      token_limit: 500,
      daily_limit: 1000,
      state: "completed" as const,
      time_created: 1,
    }
    yield* database.db
      .insert(MemoryTidyRunTable)
      .values([
        {
          ...grant,
          id: "usage-tidy",
          request_id: "request-tidy",
          session_id: tidy,
          input: { id: messageID, seq: admission.durable!.seq },
        },
        { ...grant, id: "usage-legacy", request_id: "request-legacy", session_id: legacy },
      ])
      .run()
    const day = "2026-11-19"
    yield* database.db.insert(MemoryTidyDayTable).values({ day, token_limit: 1000 }).run()
    yield* database.db
      .insert(MemoryTidyAttemptTable)
      .values([
        { id: "tidy-settled", run_id: "usage-tidy", day, reserved: 90, actual: 37, time_created: 1 },
        { id: "tidy-unknown", run_id: "usage-tidy", day, reserved: 100, time_created: 1 },
        { id: "tidy-legacy-settled", run_id: "usage-legacy", day, reserved: 90, actual: 9, time_created: 1 },
      ])
      .run()
    const original = yield* SessionUsageQuery.read()
    expect(original.total).toMatchObject({ total: 495, calls: 3 })
    expect(original.memoryTidy).toBeUndefined()
    const initial = yield* SessionUsageQuery.read(undefined, undefined, true)
    expect(initial.total).toMatchObject({ total: 165, calls: 1 })
    expect(initial.models[0]?.tokens.total).toBe(165)
    expect(initial.memoryTidy).toEqual({ known: 46, reserved: 100, unknown: 1, countBilling: "unavailable" })
    expect(yield* SessionUsageQuery.read(tidy, undefined, true)).toMatchObject({
      total: { total: 165 },
      memoryTidySession: true,
    })
    expect((yield* SessionUsageQuery.read(legacy, undefined, true)).memoryTidySession).toBe(true)

    yield* events.publish(SessionEvent.Deleted, { sessionID: tidy, timestamp })
    const recreated = yield* create(tidy)
    expect(recreated.durable!.seq).toBeGreaterThan(admission.durable!.seq)
    yield* record(tidy)
    const reused = yield* SessionUsageQuery.read(tidy, undefined, true)
    expect(reused.total.total).toBe(165)
    expect(reused.memoryTidySession).toBeUndefined()
    const after = yield* SessionUsageQuery.read(undefined, undefined, true)
    expect(after.total).toMatchObject({ total: 330, calls: 2 })
    expect(after.memoryTidy).toEqual(initial.memoryTidy)
  }),
)
