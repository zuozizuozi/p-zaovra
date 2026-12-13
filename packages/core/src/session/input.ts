export * as SessionInput from "./input"

import { and, asc, eq, isNull, lte } from "drizzle-orm"
import { DateTime, Effect, Schema } from "effect"
import { Admitted, Delivery } from "@zaovra-ai/schema/session-input"
import type { Database } from "../database/database"
import type { EventV2 } from "../event"
import { SessionEvent } from "./event"
import { SessionMessage } from "./message"
import { Prompt } from "./prompt"
import { SessionSchema } from "./schema"
import { SessionOutcome } from "./outcome"
import { SessionInputTable, SessionMessageTable } from "./sql"
import { SessionMessageTurn } from "./message-turn"

type DatabaseService = Database.Interface["db"]

export { Admitted, Delivery }

const decodePrompt = Schema.decodeUnknownSync(Prompt)
const encodePrompt = Schema.encodeSync(Prompt)

const fromRow = (row: typeof SessionInputTable.$inferSelect): Admitted =>
  Admitted.make({
    admittedSeq: row.admitted_seq,
    id: SessionMessage.ID.make(row.id),
    sessionID: SessionSchema.ID.make(row.session_id),
    prompt: decodePrompt(row.prompt),
    delivery: row.delivery,
    ...(row.completion ? { completion: row.completion } : {}),
    timeCreated: DateTime.makeUnsafe(row.time_created),
    ...(row.promoted_seq === null ? {} : { promotedSeq: row.promoted_seq }),
    ...(row.cancelled_seq === null ? {} : { cancelledSeq: row.cancelled_seq }),
  })

export const find = Effect.fn("SessionInput.find")(function* (db: DatabaseService, id: SessionMessage.ID) {
  const row = yield* db.select().from(SessionInputTable).where(eq(SessionInputTable.id, id)).get().pipe(Effect.orDie)
  return row === undefined ? undefined : fromRow(row)
})

export class LifecycleConflict extends Schema.TaggedErrorClass<LifecycleConflict>()("SessionInput.LifecycleConflict", {
  id: SessionMessage.ID,
}) {}

export class CompletionExpired extends Schema.TaggedErrorClass<CompletionExpired>()("SessionInput.CompletionExpired", {
  id: SessionMessage.ID,
}) {}

export const admit = Effect.fn("SessionInput.admit")(function* (
  db: DatabaseService,
  events: EventV2.Interface,
  input: {
    readonly id: SessionMessage.ID
    readonly sessionID: SessionSchema.ID
    readonly prompt: Prompt
    readonly delivery: Delivery
    readonly completion?: SessionMessage.HostCompletion
  },
) {
  const existing = yield* find(db, input.id)
  if (existing !== undefined) return existing
  const timestamp = yield* DateTime.now
  return yield* events
    .publish(SessionEvent.PromptAdmitted, {
      messageID: input.id,
      sessionID: input.sessionID,
      timestamp,
      prompt: input.prompt,
      delivery: input.delivery,
      completion: input.completion,
    })
    .pipe(
      Effect.flatMap((event) =>
        event.durable === undefined
          ? Effect.die("Prompt admission event is missing aggregate sequence")
          : Effect.succeed(
              Admitted.make({
                admittedSeq: event.durable.seq,
                id: input.id,
                sessionID: input.sessionID,
                prompt: input.prompt,
                delivery: input.delivery,
                completion: input.completion,
                timeCreated: timestamp,
              }),
            ),
      ),
      Effect.catchDefect((defect) =>
        find(db, input.id).pipe(Effect.flatMap((stored) => (stored ? Effect.succeed(stored) : Effect.die(defect)))),
      ),
    )
})

export const projectAdmitted = Effect.fn("SessionInput.projectAdmitted")(function* (
  db: DatabaseService,
  input: {
    readonly admittedSeq: number
    readonly cancelled?: true
    readonly id: SessionMessage.ID
    readonly sessionID: SessionSchema.ID
    readonly prompt: Prompt
    readonly delivery: Delivery
    readonly completion?: SessionMessage.HostCompletion
    readonly timeCreated: DateTime.Utc
  },
) {
  const message = yield* db
    .select({ id: SessionMessageTable.id })
    .from(SessionMessageTable)
    .where(eq(SessionMessageTable.id, input.id))
    .get()
    .pipe(Effect.orDie)
  if (message !== undefined) return yield* Effect.die(new LifecycleConflict({ id: input.id }))
  const stored = yield* db
    .insert(SessionInputTable)
    .values({
      id: input.id,
      session_id: input.sessionID,
      admitted_seq: input.admittedSeq,
      cancelled_seq: input.cancelled ? input.admittedSeq : undefined,
      prompt: encodePrompt(input.prompt),
      delivery: input.delivery,
      completion: input.completion,
      time_created: DateTime.toEpochMillis(input.timeCreated),
    })
    .onConflictDoNothing()
    .returning({ id: SessionInputTable.id })
    .get()
    .pipe(Effect.orDie)
  if (!stored) return yield* Effect.die(new LifecycleConflict({ id: input.id }))
})

export const projectPrompted = Effect.fn("SessionInput.projectPrompted")(function* (
  db: DatabaseService,
  input: {
    readonly id: SessionMessage.ID
    readonly sessionID: SessionSchema.ID
    readonly prompt: Prompt
    readonly delivery: Delivery
    readonly completion?: SessionMessage.HostCompletion
    readonly timeCreated: DateTime.Utc
    readonly promotedSeq: number
  },
) {
  const updated = yield* db
    .update(SessionInputTable)
    .set({ promoted_seq: input.promotedSeq })
    .where(
      and(
        eq(SessionInputTable.id, input.id),
        eq(SessionInputTable.session_id, input.sessionID),
        isNull(SessionInputTable.promoted_seq),
        isNull(SessionInputTable.cancelled_seq),
      ),
    )
    .returning()
    .get()
    .pipe(Effect.orDie)
  if (updated) {
    const stored = fromRow(updated)
    if (!matchesProjection(stored, input)) return yield* Effect.die(new LifecycleConflict({ id: input.id }))
    // The event transaction rolls back this promotion if a newer User changed the task root.
    const messages = input.completion ? yield* SessionOutcome.history(db, input.sessionID) : []
    if (
      input.completion &&
      (SessionOutcome.requested(messages).sourceMessageID !== input.completion.sourceMessageID ||
        SessionOutcome.deliveredBackgroundResult(messages, input.completion.jobID))
    )
      return yield* Effect.die(new CompletionExpired({ id: input.id }))
    return
  }

  const stored = yield* find(db, input.id)
  if (stored) {
    if (!matchesProjection(stored, input) || stored.promotedSeq !== input.promotedSeq)
      return yield* Effect.die(new LifecycleConflict({ id: input.id }))
    return
  }

  const messages = input.completion ? yield* SessionOutcome.history(db, input.sessionID) : []
  if (
    input.completion &&
    (SessionOutcome.requested(messages).sourceMessageID !== input.completion.sourceMessageID ||
      SessionOutcome.deliveredBackgroundResult(messages, input.completion.jobID))
  )
    return yield* Effect.die(new CompletionExpired({ id: input.id }))
  yield* db
    .insert(SessionInputTable)
    .values({
      id: input.id,
      session_id: input.sessionID,
      prompt: encodePrompt(input.prompt),
      delivery: input.delivery,
      completion: input.completion,
      admitted_seq: input.promotedSeq,
      promoted_seq: input.promotedSeq,
      time_created: DateTime.toEpochMillis(input.timeCreated),
    })
    .run()
    .pipe(Effect.orDie)
})

export const projectCancelled = Effect.fn("SessionInput.projectCancelled")(function* (
  db: DatabaseService,
  input: {
    readonly id: SessionMessage.ID
    readonly sessionID: SessionSchema.ID
    readonly cancelledSeq: number
    readonly reserveAt?: DateTime.Utc
  },
) {
  const updated = yield* db
    .update(SessionInputTable)
    .set({ cancelled_seq: input.cancelledSeq })
    .where(
      and(
        eq(SessionInputTable.id, input.id),
        eq(SessionInputTable.session_id, input.sessionID),
        isNull(SessionInputTable.promoted_seq),
        isNull(SessionInputTable.cancelled_seq),
      ),
    )
    .returning()
    .get()
    .pipe(Effect.orDie)
  if (updated) return
  const stored = yield* find(db, input.id)
  if (stored?.sessionID === input.sessionID && stored.cancelledSeq === input.cancelledSeq) return
  // A lost request may still arrive. Reserve its ID in one already-cancelled
  // row, with no draft content and no admission event for a drain to promote.
  if (!stored && input.reserveAt)
    return yield* projectAdmitted(db, {
      id: input.id,
      sessionID: input.sessionID,
      timeCreated: input.reserveAt,
      admittedSeq: input.cancelledSeq,
      cancelled: true,
      prompt: Prompt.make({ text: "" }),
      delivery: "queue",
    })
  return yield* Effect.die(new LifecycleConflict({ id: input.id }))
})

export const hasPending = Effect.fn("SessionInput.hasPending")(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  delivery: Delivery,
) {
  const row = yield* db
    .select({ id: SessionInputTable.id })
    .from(SessionInputTable)
    .where(
      and(
        eq(SessionInputTable.session_id, sessionID),
        isNull(SessionInputTable.promoted_seq),
        isNull(SessionInputTable.cancelled_seq),
        eq(SessionInputTable.delivery, delivery),
      ),
    )
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return row !== undefined
})

export const pending = Effect.fn("SessionInput.pending")(function* (db: DatabaseService, sessionID: SessionSchema.ID) {
  return yield* db
    .select()
    .from(SessionInputTable)
    .where(
      and(
        eq(SessionInputTable.session_id, sessionID),
        isNull(SessionInputTable.promoted_seq),
        isNull(SessionInputTable.cancelled_seq),
      ),
    )
    .orderBy(asc(SessionInputTable.admitted_seq))
    .all()
    .pipe(
      Effect.orDie,
      Effect.map((rows) => rows.map(fromRow)),
    )
})

export const equivalent = (
  input: Admitted,
  expected: {
    readonly sessionID: SessionSchema.ID
    readonly prompt: Prompt
    readonly delivery: Delivery
    readonly completion?: SessionMessage.HostCompletion
  },
) =>
  input.delivery === expected.delivery &&
  JSON.stringify(input.completion) === JSON.stringify(expected.completion) &&
  matchesPrompt(input, expected)

const matchesPrompt = (input: Admitted, expected: { readonly sessionID: SessionSchema.ID; readonly prompt: Prompt }) =>
  input.sessionID === expected.sessionID &&
  JSON.stringify(encodePrompt(input.prompt)) === JSON.stringify(encodePrompt(expected.prompt))

const matchesProjection = (
  input: Admitted,
  expected: {
    readonly sessionID: SessionSchema.ID
    readonly prompt: Prompt
    readonly delivery: Delivery
    readonly completion?: SessionMessage.HostCompletion
    readonly timeCreated: DateTime.Utc
  },
) =>
  equivalent(input, expected) &&
  DateTime.toEpochMillis(input.timeCreated) === DateTime.toEpochMillis(expected.timeCreated)

const publish = Effect.fn("SessionInput.publish")(function* (
  db: DatabaseService,
  events: EventV2.Interface,
  sessionID: SessionSchema.ID,
  rows: ReadonlyArray<typeof SessionInputTable.$inferSelect>,
) {
  let promoted = 0
  for (const row of rows) {
    const id = SessionMessage.ID.make(row.id)
    const turn = row.completion
      ? yield* SessionMessageTurn.of(db, sessionID, SessionMessage.ID.make(row.completion.sourceMessageID))
      : undefined
    const completed = yield* events
      .publish(SessionEvent.Prompted, {
        sessionID,
        timestamp: DateTime.makeUnsafe(row.time_created),
        promotedAt: yield* DateTime.now,
        messageID: id,
        prompt: decodePrompt(row.prompt),
        delivery: row.delivery,
        completion: row.completion ?? undefined,
        ...(turn ? { turn } : {}),
      })
      .pipe(
        Effect.as(true),
        Effect.catchDefect((defect) =>
          defect instanceof CompletionExpired
            ? events
                .publish(SessionEvent.PromptCancelled, { sessionID, messageID: id, timestamp: DateTime.nowUnsafe() })
                .pipe(Effect.as(false))
            : Effect.die(defect),
        ),
        Effect.catchDefect((defect) =>
          defect instanceof LifecycleConflict
            ? find(db, id).pipe(
                Effect.flatMap((stored) => {
                  if (stored?.cancelledSeq !== undefined) return Effect.succeed(false)
                  if (stored?.promotedSeq !== undefined) return Effect.succeed(false)
                  return Effect.die(defect)
                }),
              )
            : Effect.die(defect),
        ),
      )
    if (completed) promoted++
  }
  return promoted
})

export const promoteSteers = Effect.fn("SessionInput.promoteSteers")(function* (
  db: DatabaseService,
  events: EventV2.Interface,
  sessionID: SessionSchema.ID,
  cutoff: number,
) {
  const rows = yield* db
    .select()
    .from(SessionInputTable)
    .where(
      and(
        eq(SessionInputTable.session_id, sessionID),
        isNull(SessionInputTable.promoted_seq),
        isNull(SessionInputTable.cancelled_seq),
        eq(SessionInputTable.delivery, "steer"),
        lte(SessionInputTable.admitted_seq, cutoff),
      ),
    )
    .orderBy(asc(SessionInputTable.admitted_seq))
    .all()
    .pipe(Effect.orDie)
  return yield* publish(db, events, sessionID, rows)
})

export const promoteNextQueued = Effect.fn("SessionInput.promoteNextQueued")(function* (
  db: DatabaseService,
  events: EventV2.Interface,
  sessionID: SessionSchema.ID,
) {
  let promoted = 0
  while (true) {
    const row = yield* db
      .select()
      .from(SessionInputTable)
      .where(
        and(
          eq(SessionInputTable.session_id, sessionID),
          isNull(SessionInputTable.promoted_seq),
          isNull(SessionInputTable.cancelled_seq),
          eq(SessionInputTable.delivery, "queue"),
        ),
      )
      .orderBy(asc(SessionInputTable.admitted_seq))
      .limit(1)
      .get()
      .pipe(Effect.orDie)
    if (row === undefined) return promoted > 0
    // A queued host result cannot overtake a newly admitted steer at this idle boundary.
    if (row.completion) promoted += yield* promoteSteers(db, events, sessionID, Number.MAX_SAFE_INTEGER)
    if ((yield* publish(db, events, sessionID, [row])) > 0) return true
  }
})
