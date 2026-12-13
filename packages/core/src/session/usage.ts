export * as SessionUsageQuery from "./usage"

import { Effect, Schema } from "effect"
import { and, eq, inArray, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/sqlite-core"
import { SessionUsage } from "@zaovra-ai/schema/session-usage"
import { SessionEvent } from "@zaovra-ai/schema/session-event"
import { Event } from "@zaovra-ai/schema/event"
import { Database } from "../database/database"
import { EventTable } from "../event/sql"
import { Model } from "@zaovra-ai/schema/model"
import { SessionCache } from "./cache"
import { SessionAttempt } from "./attempt"
import { SessionSchema } from "./schema"
import { MemoryTidyStore } from "../memory/tidy-store"
import { MemoryTidyRunTable } from "../memory/tidy.sql"

const definitions = [
  SessionEvent.Step.Started,
  SessionEvent.Step.Ended,
  SessionEvent.Step.Failed,
  SessionEvent.Compaction.Ended,
  SessionEvent.Compaction.Failed,
  SessionEvent.Prompted,
  SessionEvent.QualityProgress,
]
const types = definitions.map((item) => Event.versionedType(item.type, item.durable?.version ?? 1))

const sessionCreated = Event.versionedType(SessionEvent.Created.type, SessionEvent.Created.durable?.version ?? 1)
const promptAdmitted = Event.versionedType(
  SessionEvent.PromptAdmitted.type,
  SessionEvent.PromptAdmitted.durable?.version ?? 1,
)

function tidyLifetimes(db: Database.Interface["db"], sessionID?: string) {
  const creation = alias(EventTable, "tidy_creation")
  const admission = alias(EventTable, "tidy_admission")
  const nextCreation = alias(EventTable, "tidy_next_creation")
  const run = MemoryTidyRunTable
  // Use the durable admission for current runs. Older grants had no admission
  // binding, so use their Session creation record at the time of the grant.
  const legacyStart = db
    .select({ seq: sql`max(${creation.seq})` })
    .from(creation)
    .where(
      and(
        eq(creation.aggregate_id, run.session_id),
        eq(creation.type, sessionCreated),
        sql`json_extract(${creation.data}, '$.timestamp') <= ${run.time_created}`,
      ),
    )
  const boundStart = db
    .select({ seq: admission.seq })
    .from(admission)
    .where(
      and(
        eq(admission.aggregate_id, run.session_id),
        eq(admission.type, promptAdmitted),
        sql`${admission.seq} = json_extract(${run.input}, '$.seq')`,
        sql`json_extract(${admission.data}, '$.messageID') = json_extract(${run.input}, '$.id')`,
      ),
    )
  const start = sql<number | null>`case when ${run.input} is null then (${legacyStart}) else (${boundStart}) end`
  const end = db
    .select({ seq: sql`min(${nextCreation.seq})` })
    .from(nextCreation)
    .where(
      and(
        eq(nextCreation.aggregate_id, run.session_id),
        eq(nextCreation.type, sessionCreated),
        sql`${nextCreation.seq} > (${start})`,
      ),
    )
  return db
    .select({
      id: run.session_id,
      start,
      end: sql<number | null>`(${end})`,
    })
    .from(run)
    .where(sessionID ? eq(run.session_id, SessionSchema.ID.make(sessionID)) : undefined)
    .all()
}

/** Budget checks need settlements and transport boundaries, never full prompt or cache snapshots. */
export const readTotal = Effect.fn("SessionUsage.readTotal")(function* (sessionID: string) {
  const database = yield* Database.Service
  const rows = yield* database.db
    .select({
      aggregate_id: EventTable.aggregate_id,
      seq: EventTable.seq,
      type: EventTable.type,
      data: sql`json_remove(${EventTable.data}, '$.text', '$.recent', '$.prompt', '$.files', '$.snapshot', '$.details.snapshot')`.mapWith(
        EventTable.data,
      ),
    })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, sessionID),
        or(inArray(EventTable.type, types.slice(0, 6)), SessionAttempt.history),
      ),
    )
    .all()
    .pipe(Effect.orDie)
  return summarize(rows).total
})

export const read = Effect.fn("SessionUsage.read")(function* (
  sessionID?: string,
  catalogs?: (sessions: string[]) => Effect.Effect<ReadonlyMap<string, readonly Model.Info[]>>,
  separateMemoryTidy = false,
) {
  const database = yield* Database.Service
  const db = database.db
  // Read settlements, not projected messages: copied fork history is not another request,
  // and reverting or deleting a conversation must not refund its recorded usage.
  const readRows = () =>
    db
      .select({
        aggregate_id: EventTable.aggregate_id,
        seq: EventTable.seq,
        type: EventTable.type,
        // Never load prompts, attachments or summary text just to count usage.
        data: sql`json_remove(${EventTable.data}, '$.prompt', '$.text', '$.recent')`.mapWith(EventTable.data),
      })
      .from(EventTable)
      .where(and(inArray(EventTable.type, types), sessionID ? eq(EventTable.aggregate_id, sessionID) : undefined))
      .all()
  const { rows, memoryTidy, memoryTidySession } = yield* (
    separateMemoryTidy
      ? db.transaction(() =>
          Effect.gen(function* () {
            const lifetimes = yield* tidyLifetimes(db, sessionID)
            const entries = yield* readRows()
            if (sessionID && lifetimes.some((item) => item.start !== null && item.end === null))
              return { rows: entries, memoryTidySession: true }
            const bySession = new Map<string, (typeof lifetimes)[number]>(lifetimes.map((item) => [item.id, item]))
            const rows = entries.filter((row) => {
              const lifetime = bySession.get(row.aggregate_id)
              return (
                !lifetime ||
                lifetime.start === null ||
                row.seq < lifetime.start ||
                (lifetime.end !== null && row.seq >= lifetime.end)
              )
            })
            if (sessionID) return { rows }
            const usage = yield* MemoryTidyStore.readUsage(db)
            return {
              rows,
              memoryTidy: {
                known: usage.known,
                reserved: usage.reserved,
                unknown: usage.unknown,
                countBilling: "unavailable" as const,
              },
            }
          }),
        )
      : readRows().pipe(Effect.map((rows) => ({ rows, memoryTidy: undefined, memoryTidySession: undefined })))
  ).pipe(Effect.orDie)
  const prices = catalogs ? yield* catalogs([...new Set(rows.map((row) => row.aggregate_id))]) : undefined
  const summary = summarize(rows, prices)
  return {
    ...summary,
    lastTurn: sessionID ? summary.lastTurn : null,
    ...(memoryTidy ? { memoryTidy } : {}),
    ...(memoryTidySession ? { memoryTidySession: true as const } : {}),
  }
})

/** Price only known settlements belonging to this original user request. A
 * continuation is not a fresh allowance, and an unknown call earns no credit. */
export const readRequest = Effect.fn("SessionUsage.readRequest")(function* (
  sessionID: string,
  source: string | undefined,
  model: Model.Info | undefined,
  before?: string,
) {
  const database = yield* Database.Service
  const rows = yield* database.db
    .select({
      aggregate_id: EventTable.aggregate_id,
      seq: EventTable.seq,
      type: EventTable.type,
      data: sql`json_remove(${EventTable.data}, '$.prompt', '$.text', '$.recent', '$.files')`.mapWith(EventTable.data),
    })
    .from(EventTable)
    .where(
      and(eq(EventTable.aggregate_id, sessionID), inArray(EventTable.type, [...types, "session.next.synthetic.1"])),
    )
    .all()
    .pipe(Effect.orDie)
  const start = rows.find((row) => row.type === types[5] && row.data.messageID === source)?.seq
  const end = before ? rows.find((row) => row.data.messageID === before)?.seq : undefined
  if (start === undefined || (before && end === undefined)) return { amount: 0, calls: 0, unreported: 1, cacheRead: 0 }
  return requestUsage(
    rows.filter((row) => row.seq > start && (end === undefined || row.seq < end)),
    model,
  )
})

export function requestUsage(rows: Parameters<typeof summarize>[0], model: Model.Info | undefined) {
  const catalogs = new Map([[rows[0]?.aggregate_id ?? "", model ? [model] : []]])
  const starts = [
    ...new Map(
      rows
        .filter((row) => row.type === types[0])
        .toSorted((a, b) => a.seq - b.seq)
        .map((row) => [row.data.assistantMessageID, row]),
    ).values(),
  ]
  const byAssistant = new Map<unknown, (typeof rows)[number][]>()
  for (const row of rows) {
    const id = SessionAttempt.receipt(row)?.assistantMessageID ?? row.data.assistantMessageID
    if (!id) continue
    const entries = byAssistant.get(id) ?? []
    entries.push(row)
    byAssistant.set(id, entries)
  }
  // Only assistant work earns automatic repair allowance. Summary costs
  // belong in the session estimate, never in the allowance for more calls.
  const requests = starts.map((start) => {
    const result = summarize(byAssistant.get(start.data.assistantMessageID) ?? [], catalogs)
    return {
      amount: result.models.reduce((sum, bucket) => sum + (bucket.estimate ?? 0), 0),
      known:
        result.total.unreported === 0 &&
        result.models.length > 0 &&
        result.models.every((bucket) => bucket.estimate !== null),
      tokens: result.total,
    }
  })
  const totals = summarize(rows).total
  return {
    amount: requests.reduce((sum, request) => sum + (request.known ? request.amount : 0), 0),
    calls: totals.calls,
    unreported:
      totals.unreported +
      requests.filter((request) => request.tokens.calls > 0 && !request.known && !request.tokens.unreported).length,
    // An admission estimate may reuse only the last actually reported cache
    // count, never an assumed future hit ratio or an unknown request's usage.
    cacheRead: requests.at(-1)?.known ? requests.at(-1)!.tokens.cacheRead : 0,
  }
}

type MutableTotals = { -readonly [Key in keyof SessionUsage.Totals]: SessionUsage.Totals[Key] }
const empty = (): MutableTotals => ({
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total: 0,
  calls: 0,
  unreported: 0,
})

function settledUsage(data: Pick<typeof SessionEvent.Step.Ended.data.Type, "tokens" | "usageReported">) {
  const safe = (value: number) => Math.max(0, Number.isFinite(value) ? value : 0)
  const values = {
    input: safe(data.tokens.input),
    output: safe(data.tokens.output),
    reasoning: safe(data.tokens.reasoning),
    cacheRead: safe(data.tokens.cache.read),
    cacheWrite: safe(data.tokens.cache.write),
  }
  const total = Object.values(values).reduce((sum, value) => sum + value, 0)
  return {
    ...values,
    total,
    calls: 1,
    unreported: data.usageReported === false || (data.usageReported === undefined && total === 0) ? 1 : 0,
  }
}

export function summarize(
  rows: ReadonlyArray<{ aggregate_id: string; seq: number; type: string; data: Record<string, unknown> }>,
  catalogs: ReadonlyMap<string, readonly Model.Info[]> = new Map(),
): SessionUsage.Summary {
  type Start = Pick<typeof SessionEvent.Step.Started.data.Type, "model" | "catalogModel" | "inputSequence">
  const starts = new Map<string, Start>()
  const attempts = new Set<string>()
  const prompts = new Map<string, number>()
  const callRounds = new Map<string, string>()
  const settlements = new Map<string, { session: string; seq: number; tokens: SessionUsage.Totals }>()
  const pending = new Map<string, { session: string; seq: number; tokens: SessionUsage.Totals }>()
  const ordered = rows.toSorted((a, b) => a.seq - b.seq)
  ordered.forEach((row) => {
    if (row.type === types[5]) {
      prompts.set(row.aggregate_id, row.seq)
      return
    }
    if (row.type === types[6]) {
      const provisional = SessionAttempt.provisional(row, attempts)
      if (provisional) {
        const key =
          row.aggregate_id + (provisional.purpose === "summary" ? ":compaction:" : ":") + provisional.messageID
        if (starts.has(key) || settlements.has(key)) return
        starts.set(key, provisional)
        pending.set(key, { session: row.aggregate_id, seq: row.seq, tokens: settledUsage(provisional) })
        if (prompts.has(row.aggregate_id)) callRounds.set(key, row.aggregate_id + ":" + prompts.get(row.aggregate_id))
        return
      }
      const receipt = SessionAttempt.receipt(row)
      if (!receipt) return
      const id = row.aggregate_id + ":" + receipt.assistantMessageID
      if (starts.has(id) && !settlements.has(id))
        pending.set(id, { session: row.aggregate_id, seq: row.seq, tokens: settledUsage(receipt) })
      return
    }
    const key = `${row.aggregate_id}:${row.data.assistantMessageID}`
    if (row.type === types[0]) {
      starts.set(key, Schema.decodeUnknownSync(SessionEvent.Step.Started.data)(row.data))
      callRounds.set(key, `${row.aggregate_id}:${prompts.get(row.aggregate_id) ?? row.data.inputSequence ?? key}`)
      return
    }
    if (row.type === types[3] || row.type === types[4]) {
      if (prompts.has(row.aggregate_id))
        callRounds.set(
          `${row.aggregate_id}:compaction:${row.data.messageID}`,
          `${row.aggregate_id}:${prompts.get(row.aggregate_id)}`,
        )
      return
    }
    const previous = settlements.get(key)
    if (previous && previous.seq <= row.seq) return
    pending.delete(key)
    if (row.type === types[2]) {
      settlements.set(key, {
        session: row.aggregate_id,
        seq: row.seq,
        tokens: { ...empty(), calls: 1, unreported: 1 },
      })
      return
    }
    if (row.type !== types[1]) return
    const data = Schema.decodeUnknownSync(SessionEvent.Step.Ended.data)(row.data)
    if (data.requestPerformed === false) return
    settlements.set(key, { session: row.aggregate_id, seq: row.seq, tokens: settledUsage(data) })
  })
  // Summary calls have no assistant bubble. Only a durable, explicit
  // preflight rejection can exclude a failed summary from the ledger.
  rows
    .filter((row) => row.type === types[3] || row.type === types[4])
    .forEach((row) => {
      const key = `${row.aggregate_id}:compaction:${row.data.messageID}`
      if (settlements.has(key)) return
      const data =
        row.type === types[3]
          ? Schema.decodeUnknownSync(SessionEvent.Compaction.Ended.data)({ ...row.data, text: "", recent: "" })
          : Schema.decodeUnknownSync(SessionEvent.Compaction.Failed.data)(row.data)
      if ("requestPerformed" in data && data.requestPerformed === false) return
      const tokens = data.usage?.tokens
      const values = {
        input: Math.max(0, tokens?.input ?? 0),
        output: Math.max(0, tokens?.output ?? 0),
        reasoning: Math.max(0, tokens?.reasoning ?? 0),
        cacheRead: Math.max(0, tokens?.cache.read ?? 0),
        cacheWrite: Math.max(0, tokens?.cache.write ?? 0),
      }
      settlements.set(key, {
        session: row.aggregate_id,
        seq: row.seq,
        tokens: {
          ...values,
          total: Object.values(values).reduce((sum, value) => sum + value, 0),
          calls: 1,
          unreported: data.usage?.reported ? 0 : 1,
        },
      })
      const preceding = rows
        .filter((item) => item.aggregate_id === row.aggregate_id && item.type === types[0] && item.seq < row.seq)
        .sort((a, b) => b.seq - a.seq)[0]
      if (data.usage)
        starts.set(
          key,
          Schema.decodeUnknownSync(SessionEvent.Step.Started.data)({
            sessionID: row.aggregate_id,
            assistantMessageID: row.data.messageID,
            timestamp: row.data.timestamp,
            agent: "compaction",
            model: { id: "compaction", providerID: data.usage.providerID },
            ...(data.usage.catalogModel?.providerID === data.usage.providerID
              ? { catalogModel: data.usage.catalogModel }
              : {}),
            ...(preceding?.data.inputSequence === undefined ? {} : { inputSequence: preceding.data.inputSequence }),
          }),
        )
    })
  // Step and summary terminals replace their own provisional usage, once.
  // Unfinished tools and recovered overflows can have no other receipt.
  for (const [key, receipt] of pending) if (!settlements.has(key)) settlements.set(key, receipt)
  for (const item of SessionAttempt.missing(ordered)) {
    const key = item.assistant ? item.session + ":" + item.assistant : item.session + ":attempt:" + item.requestID
    if (settlements.has(key)) continue
    settlements.set(key, { session: item.session, seq: item.seq, tokens: { ...empty(), calls: 1, unreported: 1 } })
    if (item.round !== undefined) callRounds.set(key, item.session + ":" + item.round)
  }
  const result = {
    total: empty(),
    own: empty(),
    official: empty(),
    unknown: empty(),
    updatedAt: Date.now(),
    billing: "unavailable" as const,
  }
  const rounds = new Map<string, { seq: number; tokens: MutableTotals }>()
  const buckets = new Map<
    string,
    {
      providerID: string | null
      modelID: string | null
      tokens: MutableTotals
      priceConfigured: boolean
      estimate: number | null
      pricedAmount: number
      unpriced: { input: number; output: number; cacheRead: number; cacheWrite: number }
      modelUnavailable: boolean
    }
  >()
  const add = (target: MutableTotals, value: SessionUsage.Totals) => {
    Object.keys(value).forEach((key) => {
      target[key as keyof SessionUsage.Totals] += value[key as keyof SessionUsage.Totals]
    })
  }
  settlements.forEach((settlement, key) => {
    const start = starts.get(key)
    const provider = start?.model.providerID
    const source = !provider ? "unknown" : provider === "zaovra" || provider.startsWith("zaovra-") ? "official" : "own"
    add(result.total, settlement.tokens)
    add(result[source], settlement.tokens)
    // Older summaries only recorded the provider. The previous turn may
    // use a different model, and "compaction" is not a wire model ID.
    const unknownSummary = key.includes(":compaction:") && !start?.catalogModel
    const candidates = unknownSummary
      ? []
      : (catalogs.get(settlement.session) ?? []).filter((model) =>
          start?.catalogModel
            ? model.providerID === start.catalogModel.providerID && model.id === start.catalogModel.id
            : model.providerID === provider && (model.id === start?.model.id || model.api.id === start?.model.id),
        )
    // Legacy events used the wire ID. Aliases or collisions must remain unpriced.
    const model = candidates.length === 1 ? candidates[0] : undefined
    const modelID = unknownSummary ? null : (start?.catalogModel?.id ?? model?.id ?? start?.model.id ?? null)
    const bucketKey = JSON.stringify([provider ?? null, modelID])
    const bucket = buckets.get(bucketKey) ?? {
      providerID: provider ?? null,
      modelID,
      tokens: empty(),
      priceConfigured: true,
      estimate: 0,
      pricedAmount: 0,
      unpriced: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      modelUnavailable: false,
    }
    const estimate = estimateRequest(settlement.tokens, model?.cost ?? [])
    bucket.modelUnavailable ||= !model
    bucket.pricedAmount += estimate.pricedAmount
    for (const field of ["input", "output", "cacheRead", "cacheWrite"] as const)
      bucket.unpriced[field] += estimate.unpriced[field]
    add(bucket.tokens, settlement.tokens)
    bucket.priceConfigured &&= estimate.priceConfigured
    bucket.estimate = bucket.estimate === null || estimate.amount === null ? null : bucket.estimate + estimate.amount
    buckets.set(bucketKey, bucket)
    const roundKey = callRounds.get(key) ?? `${settlement.session}:${start?.inputSequence ?? key}`
    const round = rounds.get(roundKey) ?? { seq: settlement.seq, tokens: empty() }
    add(round.tokens, settlement.tokens)
    round.seq = Math.max(round.seq, settlement.seq)
    rounds.set(roundKey, round)
  })
  // inputSequence advances after tool calls. The promoted user prompt is the turn boundary.
  const latest = [...rounds.values()].sort((a, b) => b.seq - a.seq)[0]
  const cache = SessionCache.report(rows)
  return { ...result, ...(cache ? { cache } : {}), models: [...buckets.values()], lastTurn: latest?.tokens ?? null }
}

export function estimateRequest(tokens: SessionUsage.Totals, costs: readonly Model.Cost[]) {
  const context = tokens.input + tokens.cacheRead + tokens.cacheWrite
  const price = costs
    .filter((cost) => !cost.tier || context > cost.tier.size)
    .toSorted((a, b) => (b.tier?.size ?? 0) - (a.tier?.size ?? 0))[0]
  const fields = [
    { key: "input", count: tokens.input, rate: price?.input, known: price?.configured?.input },
    { key: "output", count: tokens.output + tokens.reasoning, rate: price?.output, known: price?.configured?.output },
    { key: "cacheRead", count: tokens.cacheRead, rate: price?.cache.read, known: price?.configured?.cacheRead },
    { key: "cacheWrite", count: tokens.cacheWrite, rate: price?.cache.write, known: price?.configured?.cacheWrite },
  ]
  const known = (field: (typeof fields)[number]) =>
    field.rate !== undefined && Number.isFinite(field.rate) && field.rate >= 0 && (field.known ?? field.rate > 0)
  const unpriced = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const field of fields) if (!known(field)) unpriced[field.key as keyof typeof unpriced] += field.count
  const pricedAmount = fields.reduce(
    (sum, field) => sum + (known(field) ? (field.count * field.rate!) / 1_000_000 : 0),
    0,
  )
  const priceConfigured =
    fields.every((field) => field.count === 0 || known(field)) && known(fields[0]) && known(fields[1])
  return {
    priceConfigured,
    pricedAmount,
    unpriced,
    amount: priceConfigured && !tokens.unreported && Number.isFinite(pricedAmount) ? pricedAmount : null,
  }
}
