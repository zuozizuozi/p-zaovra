export * as SessionAttempt from "./attempt"

import { randomUUID } from "node:crypto"
import { and, desc, eq, inArray, or, sql } from "drizzle-orm"
import { Effect, Option, Schema } from "effect"
import { Event } from "@zaovra-ai/schema/event"
import { SessionEvent } from "@zaovra-ai/schema/session-event"
import type { Database } from "../database/database"
import { EventTable } from "../event/sql"

// Local to this backend. A live transport without a response isn't a crash.
export const owner = randomUUID()

const types = [
  SessionEvent.QualityProgress,
  SessionEvent.Step.Started,
  SessionEvent.Prompted,
  SessionEvent.Step.Ended,
  SessionEvent.Step.Failed,
  SessionEvent.Compaction.Ended,
  SessionEvent.Compaction.Failed,
].map((item) => Event.versionedType(item.type, item.durable?.version ?? 1))
const [progress, started, prompted, ended, failed] = types
const terminals = types.slice(3)
const synthetic = Event.versionedType(SessionEvent.Synthetic.type, SessionEvent.Synthetic.durable?.version ?? 1)

export const trace = and(
  eq(EventTable.type, progress),
  sql`json_extract(${EventTable.data}, '$.category') = 'cache'`,
  or(
    sql`json_extract(${EventTable.data}, '$.details.phase') = 'usage'`,
    and(
      sql`json_extract(${EventTable.data}, '$.details.phase') = 'attempt'`,
      sql`json_extract(${EventTable.data}, '$.details.attempt.phase') = 'start'`,
    ),
  ),
)

type Row = { aggregate_id: string; seq: number; type: string; data: Record<string, unknown> }

// A request boundary separates owners in replay, but is not an attempt and
// must not by itself change whether an interrupted session can be resumed.
export const history = or(
  trace,
  and(
    eq(EventTable.type, progress),
    sql`json_extract(${EventTable.data}, '$.category') = 'cache'`,
    sql`json_extract(${EventTable.data}, '$.details.phase') = 'request'`,
  ),
)
type Lost = { session: string; seq: number; requestID: string; assistant?: string; round?: number }

// The provider can finish minutes before a local tool. Keep the token split
// with the original assistant ID, without declaring the step or tool complete.
const Receipt = Schema.Struct({
  assistantMessageID: SessionEvent.Step.Ended.data.fields.assistantMessageID,
  tokens: SessionEvent.Step.Ended.data.fields.tokens,
  usageReported: Schema.Boolean,
})
const decodeReceipt = Schema.decodeUnknownOption(Receipt)

const decodeProvisional = Schema.decodeUnknownOption(
  Schema.Struct({
    purpose: Schema.Literals(["execution", "summary"]),
    messageID: SessionEvent.Compaction.Ended.data.fields.messageID,
    model: SessionEvent.Step.Started.data.fields.model,
    catalogModel: SessionEvent.Step.Started.data.fields.catalogModel,
    tokens: Receipt.fields.tokens,
    usageReported: Receipt.fields.usageReported,
  }),
)

// Match the finalizer to a real start in this session. A request snapshot
// alone is not a provider attempt, and old finalizers may lack a receipt.
export function provisional(row: Row, attempts: Set<string>) {
  if (row.type !== progress || row.data.category !== "cache") return
  const detail = row.data.details as
    | { phase?: string; requestID?: string; attempt?: { phase?: string }; provisional?: unknown }
    | undefined
  if (typeof detail?.requestID !== "string" || !detail.requestID) return
  const key = row.aggregate_id + ":" + detail.requestID
  if (detail.phase === "attempt" && detail.attempt?.phase === "start") attempts.add(key)
  if (detail.phase !== "usage" || !attempts.delete(key) || !detail.provisional) return
  const value = Option.getOrUndefined(decodeProvisional(detail.provisional))
  if (value?.catalogModel && value.catalogModel.providerID !== value.model.providerID) return
  return value
}

export function receipt(row: Pick<Row, "type" | "data">) {
  if (row.type !== progress || row.data.category !== "cache") return
  const detail = row.data.details as { phase?: string; receipt?: unknown } | undefined
  if (detail?.phase === "usage" && detail.receipt) return Option.getOrUndefined(decodeReceipt(detail.receipt))
}

export const readReceipt = Effect.fn("SessionAttempt.readReceipt")(function* (
  db: Database.Interface["db"],
  session: string,
  assistant: string,
) {
  const row = yield* db
    .select({ type: EventTable.type, data: EventTable.data })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, session),
        eq(EventTable.type, progress),
        sql`json_extract(${EventTable.data}, '$.category') = 'cache'`,
        sql`json_extract(${EventTable.data}, '$.details.phase') = 'usage'`,
        sql`json_extract(${EventTable.data}, '$.details.receipt.assistantMessageID') = ${assistant}`,
      ),
    )
    .orderBy(desc(EventTable.seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return row && receipt(row)
})

// A request can reach a provider before Step.Started exists. The stream
// finalizer writes the matching cache usage record, even for handled errors.
// An earlier backend that died before that point left an unresolved attempt.
// Input rows must be in event order, independently for each session.
export function missing(rows: readonly Row[]) {
  const unresolved = new Map<string, Lost>()
  const active = new Map<string, string>()
  const prompts = new Map<string, number>()
  for (const row of rows) {
    const session = row.aggregate_id
    if (row.type === prompted) {
      active.delete(session)
      prompts.set(session, row.seq)
      continue
    }
    if (row.type === progress) {
      if (row.data.category !== "cache") continue
      const detail = row.data.details as {
        phase?: string
        requestID?: string
        owner?: string
        attempt?: { phase?: string }
      }
      if (!detail?.requestID) continue
      const key = session + ":" + detail.requestID
      if (detail.phase === "request" && active.get(session) !== key) {
        // An explicit resume can start a new stream without a new prompt or
        // attempt telemetry. Its first step cannot settle a previous request.
        active.delete(session)
        continue
      }
      if (detail.phase === "usage") {
        // A finalized stream isn't a settled assistant step. A legacy
        // interrupted tool without a receipt still represents one unknown.
        if (unresolved.get(key)?.assistant) continue
        unresolved.delete(key)
        if (active.get(session) === key) active.delete(session)
      }
      if (detail.phase !== "attempt" || detail.attempt?.phase !== "start") continue
      active.delete(session)
      if (detail.owner === owner) continue
      active.set(session, key)
      unresolved.set(key, { session, seq: row.seq, requestID: detail.requestID, round: prompts.get(session) })
      continue
    }
    const key = active.get(session)
    if (!key) continue
    const current = unresolved.get(key)
    if (current && row.type === started && typeof row.data.assistantMessageID === "string")
      current.assistant = row.data.assistantMessageID
    // Explicit continuation settles an existing partial response durably.
    // Its normal interrupted settlement replaces the provisional unknown.
    if (terminals.includes(row.type)) {
      active.delete(session)
      unresolved.delete(key)
    }
  }
  return [...unresolved.values()]
}

// Only the current durable tail can expose a recovery action. A historical
// unknown must not turn a later completed answer back into an interruption.
export const interrupted = Effect.fn("SessionAttempt.interrupted")(function* (
  db: Database.Interface["db"],
  session: string,
) {
  const last = yield* db
    .select({
      aggregate_id: EventTable.aggregate_id,
      seq: EventTable.seq,
      type: EventTable.type,
      data: EventTable.data,
    })
    .from(EventTable)
    .where(and(eq(EventTable.aggregate_id, session), or(trace, inArray(EventTable.type, [prompted, ...terminals]))))
    .orderBy(desc(EventTable.seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return !!last && missing([last]).length > 0
})

// A wake can outlive the drain that received it. Old inputs and job
// completions cannot authorize another request after a lost response or
// a paused summary, delivery repair or recovery with uncertain tool effects.
export const resumeBarrier = Effect.fn("SessionAttempt.resumeBarrier")(function* (
  db: Database.Interface["db"],
  session: string,
  timeoutReason: string,
) {
  const last = yield* db
    .select({
      seq: EventTable.seq,
      type: EventTable.type,
      outcome: sql<string | null>`json_extract(${EventTable.data}, '$.error.metadata.requestOutcome')`,
      // Recognize existing recovery stops without matching their localized message.
      blocked: sql<number | null>`json_extract(${EventTable.data}, '$.requestPerformed') = 0
        and json_extract(${EventTable.data}, '$.termination.category') = 'provider_output'`,
      phase: sql<string | null>`json_extract(${EventTable.data}, '$.termination.phase')`,
      messageID: sql<string | null>`json_extract(${EventTable.data}, '$.messageID')`,
    })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, session),
        or(
          inArray(EventTable.type, [prompted, ended, failed]),
          and(
            eq(EventTable.type, synthetic),
            sql`json_extract(${EventTable.data}, '$.host.kind') = 'delivery'`,
            sql`json_extract(${EventTable.data}, '$.host.receipt.decision') = 'unverified'`,
            sql`json_extract(${EventTable.data}, '$.host.receipt.reason') = ${timeoutReason}`,
          ),
        ),
      ),
    )
    .orderBy(desc(EventTable.seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  if (last?.type === failed && last.outcome === "unknown") return { seq: last.seq, steerOnly: false }
  if (last?.type === ended && (last.blocked || last.phase === "compaction" || last.phase === "delivery"))
    return { seq: last.seq, steerOnly: true }
  // A clock can expire between provider turns, without a new Step.Ended.
  // The runner checks that the host receipt belongs to the active request.
  if (last?.type === synthetic && last.messageID) return { seq: last.seq, steerOnly: true, review: last.messageID }
})
