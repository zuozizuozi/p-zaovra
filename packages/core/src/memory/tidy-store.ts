export * as MemoryTidyStore from "./tidy-store"

import { randomUUID } from "node:crypto"
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm"
import { Cause, Clock, Context, Effect, Layer, Schema } from "effect"
import { isSqlError, type SqlError } from "effect/unstable/sql/SqlError"
import { EffectDrizzleQueryError } from "drizzle-orm/effect-core/errors"
import { Memory } from "@zaovra-ai/schema/memory"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import type { ModelV2 } from "../model"
import { SessionSchema } from "../session/schema"
import { SessionInputTable, SessionTable } from "../session/sql"
import { MemoryTidyAttemptTable, MemoryTidyDayTable, MemoryTidyRunTable } from "./tidy.sql"
import { MemoryStore } from "./store"
import { MemoryAutomaticRunTable, MemoryAutomaticTable } from "./automatic.sql"
import { MemoryTidyCount } from "./tidy-count"

export const defaults = { tokens: 200_000, dailyTokens: 1_000_000 } as const
export type Run = typeof MemoryTidyRunTable.$inferSelect
export type Usage = { known: number; reserved: number; charged: number; unknown: number }
type UsageScope = { runID: string } | { day: string }
export type Request = {
  requestID: string
  scope: Memory.Scope
  directory: string
  model: ModelV2.Ref
  tokens: number
  dailyTokens: number
}
export type Authority = { sessionID: SessionSchema.ID; scope: Memory.Scope; enabled: boolean }
export type Resume = { checkpoint: string; tokens?: number }
export type Dispatch = { id: string; checkpoint?: string; tokens?: number }

export class Rejected extends Schema.TaggedErrorClass<Rejected>()("MemoryTidy.Rejected", {
  reason: Schema.Literals(["invalid", "conflict", "unauthorized", "limit", "duplicate", "missing", "busy", "count"]),
  budget: Schema.optional(Schema.Literals(["run", "day"])),
  utcDay: Schema.optional(Schema.String),
  minimumTokens: Schema.optional(Schema.Number),
}) {}

export interface Interface {
  readonly create: (
    input: Request,
    createSession: (id: SessionSchema.ID) => Effect.Effect<NonNullable<Run["input"]>, Rejected>,
  ) => Effect.Effect<Run, Rejected>
  readonly get: (id: string) => Effect.Effect<Run | undefined>
  readonly forSession: (sessionID: SessionSchema.ID) => Effect.Effect<Run | undefined>
  readonly list: (scope: Memory.Scope) => Effect.Effect<Run[]>
  readonly ownsSession: (run: Run) => Effect.Effect<boolean>
  readonly authorize: (input: Authority) => Effect.Effect<Run, Rejected>
  readonly guarded: <A, E>(input: Authority, operation: Effect.Effect<A, E>) => Effect.Effect<A, E | Rejected>
  readonly reserve: (
    input: Authority & { attemptID: string; tokens: number; dispatch?: Dispatch },
  ) => Effect.Effect<void, Rejected>
  readonly pauseBudget: (
    input: Authority & { budget: "run" | "day"; utcDay?: string; minimumTokens?: number; dispatch?: Dispatch },
  ) => Effect.Effect<void, Rejected>
  readonly settle: (attemptID: string, actual: number) => Effect.Effect<{ exceeded: boolean }, Rejected>
  readonly finish: (id: string, state: "completed" | "cancelled" | "failed") => Effect.Effect<void, Rejected>
  readonly usage: (input: UsageScope) => Effect.Effect<Usage>
}

export class Service extends Context.Service<Service, Interface>()("@zaovra/MemoryTidyStore") {}

const integer = (value: number) => Number.isSafeInteger(value) && value >= 0
const modelKey = (model: { id: string; providerID: string; variant?: string }) =>
  JSON.stringify([model.providerID, model.id, model.variant ?? "default"])

/** A historical tidy session never falls back to ordinary cross-layer reads. */
export function readScoped<A>(
  store: Interface,
  input: {
    sessionID: SessionSchema.ID
    directory: string
    project: Memory.Scope
    target?: Memory.Scope
  },
  read: (only: Memory.Scope | undefined) => Effect.Effect<A>,
) {
  return Effect.gen(function* () {
    const run = yield* store.forSession(input.sessionID)
    if (!run) return yield* read(undefined)
    if (
      run.directory !== input.directory ||
      (run.scope !== input.project && run.scope !== Memory.Scope.user) ||
      (input.target !== undefined && input.target !== run.scope)
    )
      return yield* new Rejected({ reason: "unauthorized" })
    return yield* store.guarded(
      { sessionID: input.sessionID, scope: run.scope, enabled: true },
      read(run.scope),
    )
  })
}

export const tokenLimit = (run: Run) => run.budget_resume?.tokens ?? run.token_limit
export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10)

/** A checkpoint is consumed by the first successful reservation, never by a read or a start click. */
export function dispatchLimit(run: Run, dispatch?: Dispatch) {
  const limit = tokenLimit(run)
  const pause = run.budget_pause
  if (!pause) return !run.budget_resume || run.budget_resume.owner === dispatch?.id ? limit : undefined
  if (!dispatch || dispatch.checkpoint !== pause.id) return undefined
  if (pause.budget === "day") return dispatch.tokens === undefined ? limit : undefined
  const tokens = dispatch.tokens
  if (!tokens || !integer(tokens) || tokens <= limit || tokens < (pause.minimumTokens ?? 0)) return undefined
  return tokens
}

export function readUsage(db: Database.Interface["db"], input?: UsageScope) {
  return db
    .select({
      known: sql<number>`coalesce(sum(${MemoryTidyAttemptTable.actual}), 0)`,
      reserved: sql<number>`coalesce(sum(case when ${MemoryTidyAttemptTable.actual} is null then ${MemoryTidyAttemptTable.reserved} else 0 end), 0)`,
      charged: sql<number>`coalesce(sum(coalesce(${MemoryTidyAttemptTable.actual}, ${MemoryTidyAttemptTable.reserved})), 0)`,
      unknown: sql<number>`coalesce(sum(case when ${MemoryTidyAttemptTable.actual} is null then 1 else 0 end), 0)`,
    })
    .from(MemoryTidyAttemptTable)
    .where(
      input &&
        ("runID" in input ? eq(MemoryTidyAttemptTable.run_id, input.runID) : eq(MemoryTidyAttemptTable.day, input.day)),
    )
    .get()
    .pipe(Effect.map((row) => row ?? { known: 0, reserved: 0, charged: 0, unknown: 0 }))
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const memory = yield* MemoryStore.Service
    const db = database.db
    const get = (id: string) => db.select().from(MemoryTidyRunTable).where(eq(MemoryTidyRunTable.id, id)).get()
    const authorize = Effect.fn("MemoryTidyStore.authorize")(function* (input: Authority) {
      if (!input.enabled) return yield* new Rejected({ reason: "unauthorized" })
      const run = yield* db
        .select()
        .from(MemoryTidyRunTable)
        .where(
          and(
            eq(MemoryTidyRunTable.session_id, input.sessionID),
            eq(MemoryTidyRunTable.scope, input.scope),
            eq(MemoryTidyRunTable.state, "active"),
          ),
        )
        .get()

      if (!run?.input) return yield* new Rejected({ reason: "unauthorized" })
      const automatic = yield* db
        .select()
        .from(MemoryAutomaticRunTable)
        .where(eq(MemoryAutomaticRunTable.run_id, run.id))
        .get()
      if (automatic) {
        const consent = yield* db
          .select()
          .from(MemoryAutomaticTable)
          .where(eq(MemoryAutomaticTable.directory, automatic.directory))
          .get()
        if (
          !consent?.enabled ||
          consent.generation !== automatic.generation ||
          consent.current_run !== run.id ||
          consent.scope !== run.scope ||
          consent.directory !== run.directory ||
          !consent.count_binding ||
          modelKey(consent.model) !== modelKey(run.model)
        )
          return yield* new Rejected({ reason: "unauthorized" })
        if (!(yield* MemoryTidyCount.verified(db, run.directory, consent.count_binding)))
          return yield* new Rejected({ reason: "unauthorized" })
      }
      const session = yield* db
        .select({ model: SessionTable.model, project: SessionTable.project_id, directory: SessionTable.directory })
        .from(SessionTable)
        .innerJoin(
          SessionInputTable,
          and(
            eq(SessionInputTable.session_id, SessionTable.id),
            eq(SessionInputTable.id, run.input.id),
            eq(SessionInputTable.admitted_seq, run.input.seq),
            isNull(SessionInputTable.cancelled_seq),
          ),
        )
        .where(and(eq(SessionTable.id, run.session_id), eq(SessionTable.directory, run.directory)))
        .get()

      if (!session?.model || modelKey(session.model) !== modelKey(run.model))
        return yield* new Rejected({ reason: "unauthorized" })
      const additionalInput = yield* db
        .select({ id: SessionInputTable.id })
        .from(SessionInputTable)
        .where(
          and(
            eq(SessionInputTable.session_id, run.session_id),
            gt(SessionInputTable.admitted_seq, run.input.seq),
            isNull(SessionInputTable.cancelled_seq),
          ),
        )
        .get()
      if (additionalInput) return yield* new Rejected({ reason: "unauthorized" })
      yield* memory.scope(session)
      if (!(yield* memory.canAutomate(run.scope))) return yield* new Rejected({ reason: "unauthorized" })
      return run
    })
    return Service.of({
      get: (id) => get(id).pipe(Effect.orDie),
      ownsSession: (run) =>
        run.input
          ? db
              .select({ id: SessionInputTable.id })
              .from(SessionInputTable)
              .where(
                and(
                  eq(SessionInputTable.session_id, run.session_id),
                  eq(SessionInputTable.id, run.input.id),
                  eq(SessionInputTable.admitted_seq, run.input.seq),
                ),
              )
              .get()
              .pipe(
                Effect.map((row) => row !== undefined),
                Effect.orDie,
              )
          : Effect.succeed(false),
      forSession: (sessionID) =>
        db
          .select()
          .from(MemoryTidyRunTable)
          .where(eq(MemoryTidyRunTable.session_id, sessionID))
          .get()
          .pipe(Effect.orDie),
      list: (scope) =>
        db
          .select()
          .from(MemoryTidyRunTable)
          .where(eq(MemoryTidyRunTable.scope, scope))
          .orderBy(desc(MemoryTidyRunTable.time_created), desc(MemoryTidyRunTable.id))
          .all()
          .pipe(Effect.orDie),
      usage: (input) => readUsage(db, input).pipe(Effect.orDie),
      authorize: (input) =>
        db
          .transaction(() => authorize(input))
          .pipe(Effect.catchTags({ SqlError: rejectSqlError, EffectDrizzleQueryError: rejectSqlError })),
      guarded: <A, E>(input: Authority, operation: Effect.Effect<A, E>) =>
        db
          .transaction(() =>
            Effect.gen(function* () {
              const run = yield* authorize(input)
              if (run.budget_pause) return yield* new Rejected({ reason: "unauthorized" })
              return yield* operation
            }),
          )
          .pipe(
            Effect.catch((error): Effect.Effect<never, E | Rejected> => {
              if (isSqlError(error) || error instanceof EffectDrizzleQueryError) return rejectSqlError(error)
              return Effect.fail(error)
            }),
          ),
      create: (input, createSession) =>
        db
          .transaction(() =>
            Effect.gen(function* () {
              if (
                !input.requestID.trim() ||
                input.requestID.length > 128 ||
                !input.directory ||
                !integer(input.tokens) ||
                !integer(input.dailyTokens) ||
                input.tokens === 0 ||
                input.dailyTokens === 0
              )
                return yield* new Rejected({ reason: "invalid" })
              // Acquire the SQLite writer role before entering the trusted host
              // callback, whose Session APIs turn their SQL errors into defects.
              // This no-row write also protects a nested, deferred transaction.
              yield* db
                .update(MemoryTidyRunTable)
                .set({ state: sql`${MemoryTidyRunTable.state}` })
                .where(sql`0`)
                .run()
              const previous = yield* db
                .select()
                .from(MemoryTidyRunTable)
                .where(eq(MemoryTidyRunTable.request_id, input.requestID))
                .get()

              if (previous) {
                if (
                  previous.scope !== input.scope ||
                  previous.directory !== input.directory ||
                  modelKey(previous.model) !== modelKey(input.model) ||
                  previous.token_limit !== input.tokens ||
                  previous.daily_limit !== input.dailyTokens
                )
                  return yield* new Rejected({ reason: "conflict" })
                // An exact retry returns the same task, including its terminal state. It never restarts it.
                return previous
              }
              // The writer role serializes this check with the grant. Never
              // replay the Session-creation callback on a lock failure.
              if (
                yield* db
                  .select({ id: MemoryTidyRunTable.id })
                  .from(MemoryTidyRunTable)
                  .where(and(eq(MemoryTidyRunTable.scope, input.scope), eq(MemoryTidyRunTable.state, "active")))
                  .get()
              )
                return yield* new Rejected({ reason: "busy" })
              const id = randomUUID()
              const sessionID = SessionSchema.ID.create()
              if (
                yield* db.select({ id: SessionTable.id }).from(SessionTable).where(eq(SessionTable.id, sessionID)).get()
              )
                return yield* new Rejected({ reason: "conflict" })
              // The host durably admits without waking and returns the original input identity.
              // The final authorization check rejects a missing or mismatched binding before commit.
              const inputBinding = yield* createSession(sessionID)
              const run = yield* db
                .insert(MemoryTidyRunTable)
                .values({
                  id,
                  request_id: input.requestID,
                  session_id: sessionID,
                  input: inputBinding,
                  scope: input.scope,
                  directory: input.directory,
                  model: input.model,
                  token_limit: input.tokens,
                  daily_limit: input.dailyTokens,
                  state: "active",
                  time_created: yield* Clock.currentTimeMillis,
                })
                .returning()
                .get()

              if (!run) return yield* Effect.die("Memory tidy grant insert returned no row")
              yield* authorize({ sessionID, scope: input.scope, enabled: true })
              return run
            }),
          )
          .pipe(Effect.catchTags({ SqlError: rejectSqlError, EffectDrizzleQueryError: rejectSqlError })),
      pauseBudget: (input) =>
        db
          .transaction(() =>
            Effect.gen(function* () {
              const run = yield* authorize(input)
              if (dispatchLimit(run, input.dispatch) === undefined)
                return yield* new Rejected({ reason: "unauthorized" })
              // An unresolved generation is never a replayable budget checkpoint.
              if ((yield* readUsage(db, { runID: run.id })).unknown > 0)
                return yield* new Rejected({ reason: "conflict" })
              const minimumTokens = input.minimumTokens
              yield* db
                .update(MemoryTidyRunTable)
                .set({
                  budget_pause: {
                    id: randomUUID(),
                    budget: input.budget,
                    utcDay: input.utcDay ?? utcDay(yield* Clock.currentTimeMillis),
                    ...(minimumTokens && integer(minimumTokens) ? { minimumTokens } : {}),
                  },
                })
                .where(eq(MemoryTidyRunTable.id, run.id))
                .run()
            }),
          )
          .pipe(Effect.catchTags({ SqlError: rejectSqlError, EffectDrizzleQueryError: rejectSqlError })),
      reserve: (input) =>
        db
          .transaction(() =>
            Effect.gen(function* () {
              if (!input.attemptID || !integer(input.tokens) || input.tokens === 0)
                return yield* new Rejected({ reason: "invalid" })
              const run = yield* authorize(input)
              const authorizedLimit = dispatchLimit(run, input.dispatch)
              if (authorizedLimit === undefined) return yield* new Rejected({ reason: "unauthorized" })
              if (
                yield* db
                  .select({ id: MemoryTidyAttemptTable.id })
                  .from(MemoryTidyAttemptTable)
                  .where(eq(MemoryTidyAttemptTable.id, input.attemptID))
                  .get()
              )
                return yield* new Rejected({ reason: "duplicate" })
              const now = yield* Clock.currentTimeMillis
              const day = utcDay(now)
              if (run.budget_pause?.budget === "day" && day <= run.budget_pause.utcDay)
                return yield* new Rejected({ reason: "conflict" })
              yield* db
                .insert(MemoryTidyDayTable)
                .values({ day, token_limit: run.daily_limit })
                .onConflictDoUpdate({
                  target: MemoryTidyDayTable.day,
                  set: { token_limit: sql`min(${MemoryTidyDayTable.token_limit}, ${run.daily_limit})` },
                })
                .run()

              const limit = yield* db.select().from(MemoryTidyDayTable).where(eq(MemoryTidyDayTable.day, day)).get()

              const total = yield* readUsage(db, { runID: run.id })
              const daily = yield* readUsage(db, { day })
              if (!limit) return yield* Effect.die("Missing daily allowance after upsert")
              // A new UTC day never restores this task's own allowance.
              if (run.budget_pause && total.unknown > 0) return yield* new Rejected({ reason: "conflict" })
              if (input.tokens > authorizedLimit - total.charged)
                return yield* new Rejected({
                  reason: "limit",
                  budget: "run",
                  utcDay: day,
                  minimumTokens: total.charged + input.tokens,
                })
              if (input.tokens > limit.token_limit - daily.charged)
                return yield* new Rejected({ reason: "limit", budget: "day", utcDay: day })
              if (run.budget_pause && input.dispatch)
                yield* db
                  .update(MemoryTidyRunTable)
                  .set({
                    budget_pause: null,
                    budget_resume: {
                      checkpoint: run.budget_pause.id,
                      owner: input.dispatch.id,
                      tokens: authorizedLimit,
                    },
                  })
                  .where(eq(MemoryTidyRunTable.id, run.id))
                  .run()
              yield* db
                .insert(MemoryTidyAttemptTable)
                .values({
                  id: input.attemptID,
                  run_id: run.id,
                  day,
                  reserved: input.tokens,
                  time_created: now,
                })
                .run()
            }),
          )
          .pipe(Effect.catchTags({ SqlError: rejectSqlError, EffectDrizzleQueryError: rejectSqlError })),
      settle: (attemptID, actual) =>
        db
          .transaction(() =>
            Effect.gen(function* () {
              if (!integer(actual)) return yield* new Rejected({ reason: "invalid" })
              const attempt = yield* db
                .select()
                .from(MemoryTidyAttemptTable)
                .where(eq(MemoryTidyAttemptTable.id, attemptID))
                .get()

              if (!attempt) return yield* new Rejected({ reason: "missing" })
              if (attempt.actual !== null && attempt.actual !== actual)
                return yield* new Rejected({ reason: "conflict" })
              const exceeded = actual > attempt.reserved
              if (attempt.actual !== null) return { exceeded }
              yield* db
                .update(MemoryTidyAttemptTable)
                .set({ actual, time_settled: yield* Clock.currentTimeMillis })
                .where(eq(MemoryTidyAttemptTable.id, attemptID))
                .run()

              // Never conceal a provider report above its reservation, even after cancellation.
              if (exceeded)
                yield* db
                  .update(MemoryTidyRunTable)
                  .set({ state: "failed", time_finished: yield* Clock.currentTimeMillis })
                  .where(eq(MemoryTidyRunTable.id, attempt.run_id))
                  .run()

              return { exceeded }
            }),
          )
          .pipe(Effect.catchTags({ SqlError: rejectSqlError, EffectDrizzleQueryError: rejectSqlError })),
      finish: (id, state) =>
        db
          .transaction(() =>
            Effect.gen(function* () {
              const run = yield* get(id)
              if (!run) return yield* new Rejected({ reason: "missing" })
              if (run.state !== "active") {
                if (run.state !== state) return yield* new Rejected({ reason: "conflict" })
                return
              }
              yield* db
                .update(MemoryTidyRunTable)
                .set({ state, time_finished: yield* Clock.currentTimeMillis })
                .where(eq(MemoryTidyRunTable.id, id))
                .run()
            }),
          )
          .pipe(Effect.catchTags({ SqlError: rejectSqlError, EffectDrizzleQueryError: rejectSqlError })),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, MemoryStore.node] })

// A competing connection can invalidate a read snapshot before its first write.
// Reject after rollback; never replay a host callback or a guarded mutation here.
function rejectSqlError(error: SqlError | EffectDrizzleQueryError) {
  const cause = isSqlError(error) ? Cause.fail(error) : error.cause
  return Cause.isCause(cause) &&
    cause.reasons.length > 0 &&
    cause.reasons.every(
      (reason) =>
        Cause.isFailReason(reason) && isSqlError(reason.error) && reason.error.reason._tag === "LockTimeoutError",
    )
    ? Effect.fail(new Rejected({ reason: "busy" }))
    : Effect.die(error)
}
