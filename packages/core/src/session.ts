import { SessionOwnership } from "./session/ownership"
export * as SessionV2 from "./session"
export * from "./session/schema"

import { DateTime, Effect, Layer, Schema, Context, Stream, Cause, Exit, Deferred, RcMap } from "effect"
import { SessionOutcome } from "./session/outcome"
import { SessionAttempt } from "./session/attempt"
import type { Info } from "@zaovra-ai/schema/session-outcome"
import { Config } from "./config"
import { ListAnchor } from "@zaovra-ai/schema/session"
import { and, asc, desc, eq, gt, gte, isNull, like, lt, or, sql, type SQL } from "drizzle-orm"
import { ProjectV2 } from "./project"
import { WorkspaceV2 } from "./workspace"
import { ModelV2 } from "./model"
import { Location } from "./location"
import { SessionMessage } from "./session/message"
import { Prompt } from "./session/prompt"
import { PromptInput } from "@zaovra-ai/schema/prompt-input"
import { EventV2 } from "./event"
import { EventTable } from "./event/sql"
import { Database } from "./database/database"
import { SessionProjector } from "./session/projector"
import { SessionInputTable, SessionMessageTable, SessionTable } from "./session/sql"
import { SessionSchema } from "./session/schema"
import { AbsolutePath, PositiveInt, RelativePath } from "./schema"
import { AgentV2 } from "./agent"
import { InstallationVersion } from "./installation/version"
import { Slug } from "./util/slug"
import { ProjectTable } from "./project/sql"
import { ProjectDirectories } from "./project/directories"
import path from "path"
import { AppProcess } from "./process"
import { BackgroundJob } from "./background-job"
import { ToolOutputStore } from "./tool-output-store"
import { BrowserSession } from "./tool/browser-session"
import { PreviewProcess } from "./preview-process"
import { Global } from "./global"
import { KeyedMutex } from "./effect/keyed-mutex"
import { fromRow } from "./session/info"
import { SessionRunner } from "./session/runner/index"
import { SessionStore } from "./session/store"
import { SessionLive } from "./session/live"
import { SessionExecution } from "./session/execution"
import { makeGlobalNode } from "./effect/app-node"
import { LocationServiceMap } from "./location-service-map"
import { MessageDecodeError } from "./session/error"
import { SessionEvent } from "./session/event"
import { SessionInput } from "./session/input"
import { SessionBudget } from "./session/budget"
import { DeliveryAudit } from "./session/delivery-audit"
import { Snapshot } from "./snapshot"
import { SessionRevert } from "./session/revert"
import { SessionTurnDiff } from "./session/turn-diff"
import { Revert } from "@zaovra-ai/schema/revert"
import { FSUtil } from "./fs-util"
import { FileBackup } from "./file-backup"
import { SessionDurable } from "@zaovra-ai/schema/durable-event-manifest"
import { SessionTodo } from "./session/todo"
import { SessionUsage } from "@zaovra-ai/schema/session-usage"
import { SessionUsageQuery } from "./session/usage"
import { Catalog } from "./catalog"

export const RevertState = Revert.State
export type RevertState = Revert.State

// get project -> project.locations
//
// get all sessions
//

// - by project
//   - by subpath
// - by workspace (home is special)

export { ListAnchor }

const ListInputBase = {
  workspaceID: WorkspaceV2.ID.pipe(Schema.optional),
  search: Schema.String.pipe(Schema.optional),
  limit: PositiveInt.pipe(Schema.optional),
  order: Schema.Literals(["asc", "desc"]).pipe(Schema.optional),
  roots: Schema.Boolean.pipe(Schema.optional),
  anchor: ListAnchor.pipe(Schema.optional),
}

const ListDirectoryInput = Schema.Struct({
  ...ListInputBase,
  directory: AbsolutePath,
})

const ListProjectInput = Schema.Struct({
  ...ListInputBase,
  project: ProjectV2.ID,
  subpath: RelativePath.pipe(Schema.optional),
})

const ListAllInput = Schema.Struct(ListInputBase)

export const ListInput = Schema.Union([ListDirectoryInput, ListProjectInput, ListAllInput])
export type ListInput = typeof ListInput.Type

type CreateInput = {
  id?: SessionSchema.ID
  parentID?: SessionSchema.ID
  budgetMode?: "interactive" | "autonomous"
  budget?: { tokens?: number | null; durationMs?: number | null }
  /** Host-derived parent/Goal bound; never a model-supplied tool argument. */
  inheritedDeadline?: number
  agent?: AgentV2.ID
  model?: ModelV2.Ref
  location: Location.Ref
}

type CompactInput = {
  sessionID: SessionSchema.ID
}

type UpdateInput = {
  sessionID: SessionSchema.ID
  title?: string
  archived?: boolean
  budget?: { tokens?: number | null; durationMs?: number | null }
  /** Trusted host parent/Goal binding; not exposed by the HTTP update payload. */
  inheritedDeadline?: number | null
}

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("Session.NotFoundError", {
  sessionID: SessionSchema.ID,
}) {}

export class OperationUnavailableError extends Schema.TaggedErrorClass<OperationUnavailableError>()(
  "Session.OperationUnavailableError",
  {
    operation: Schema.Literals(["move", "shell", "skill", "switchAgent", "compact", "wait", "recover"]),
  },
) {}

export { ContextSnapshotDecodeError, MessageDecodeError } from "./session/error"

export class PromptConflictError extends Schema.TaggedErrorClass<PromptConflictError>()("Session.PromptConflictError", {
  sessionID: SessionSchema.ID,
  messageID: SessionMessage.ID,
}) {}
export const MessageNotFoundError = SessionRevert.MessageNotFoundError
export type MessageNotFoundError = SessionRevert.MessageNotFoundError
export const RevertPlanChangedError = SessionRevert.PlanChangedError
export type RevertPlanChangedError = SessionRevert.PlanChangedError

export type Error = NotFoundError | MessageDecodeError | OperationUnavailableError | PromptConflictError

export interface Interface {
  readonly recover: (input: {
    sessionID: SessionSchema.ID
    messageID: string
    action: "continue" | "retry" | "abandon"
  }) => Effect.Effect<Info, Error>

  readonly outcome: (sessionID: SessionSchema.ID) => Effect.Effect<Info, NotFoundError>

  readonly usage: (sessionID?: SessionSchema.ID, separateMemoryTidy?: boolean) => Effect.Effect<SessionUsage.Summary>
  readonly list: (input?: ListInput) => Effect.Effect<SessionSchema.Info[]>
  readonly create: (input: CreateInput) => Effect.Effect<SessionSchema.Info>
  readonly get: (sessionID: SessionSchema.ID) => Effect.Effect<SessionSchema.Info, NotFoundError>
  readonly deadline: (sessionID: SessionSchema.ID) => Effect.Effect<number | undefined, NotFoundError>
  readonly update: (input: UpdateInput) => Effect.Effect<SessionSchema.Info, NotFoundError>
  readonly remove: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError>
  readonly messages: (input: {
    sessionID: SessionSchema.ID
    limit?: number
    order?: "asc" | "desc"
    boundary?: "turn"
    cursor?: {
      id: SessionMessage.ID
      direction: "previous" | "next"
    }
  }) => Effect.Effect<SessionMessage.Message[], NotFoundError | MessageDecodeError>
  /**
   * One message page plus what a reader needs to follow the Session from there: the page reflects
   * exactly the durable events up to `watermark`, read in one transaction (specs/v2/desktop-sync.md).
   */
  readonly page: (input: Parameters<Interface["messages"]>[0]) => Effect.Effect<
    {
      messages: SessionMessage.Message[]
      watermark: number
      execution: { epoch: number; revision: number; active: boolean }
      pending: ReadonlyArray<SessionInput.Admitted>
    },
    NotFoundError | MessageDecodeError
  >
  readonly message: (input: {
    sessionID: SessionSchema.ID
    messageID: SessionMessage.ID
  }) => Effect.Effect<SessionMessage.Message | undefined>
  readonly context: (
    sessionID: SessionSchema.ID,
  ) => Effect.Effect<SessionMessage.Message[], NotFoundError | MessageDecodeError>
  readonly events: (input: {
    sessionID: SessionSchema.ID
    after?: number
  }) => Stream.Stream<SessionEvent.DurableEvent, NotFoundError>
  readonly history: (input: {
    sessionID: SessionSchema.ID
    after?: number
    limit: number
  }) => Effect.Effect<{ events: ReadonlyArray<SessionEvent.DurableEvent>; hasMore: boolean }, NotFoundError>
  readonly switchAgent: (input: { sessionID: SessionSchema.ID; agent: string }) => Effect.Effect<void, NotFoundError>
  readonly switchModel: (input: {
    sessionID: SessionSchema.ID
    model: ModelV2.Ref
  }) => Effect.Effect<void, NotFoundError>
  readonly prompt: (input: {
    id?: SessionMessage.ID
    sessionID: SessionSchema.ID
    prompt: PromptInput.Prompt
    delivery?: SessionInput.Delivery
    resume?: boolean
  }) => Effect.Effect<SessionInput.Admitted, NotFoundError | PromptConflictError>
  readonly pending: (sessionID: SessionSchema.ID) => Effect.Effect<boolean, NotFoundError>
  readonly pendingInputs: (
    sessionID: SessionSchema.ID,
  ) => Effect.Effect<ReadonlyArray<SessionInput.Admitted>, NotFoundError>
  readonly cancelInput: (input: {
    sessionID: SessionSchema.ID
    messageID: SessionMessage.ID
    ifMissing?: "reserve"
  }) => Effect.Effect<SessionInput.Admitted, NotFoundError | PromptConflictError>
  /** Cancel only the Session incarnation identified by its original durable admission. */
  readonly cancelPending: (input: {
    sessionID: SessionSchema.ID
    expected: { id: SessionMessage.ID; seq: number }
  }) => Effect.Effect<void>
  readonly todos: (sessionID: SessionSchema.ID) => Effect.Effect<ReadonlyArray<SessionTodo.Info>, NotFoundError>
  readonly shell: (input: {
    id?: EventV2.ID
    sessionID: SessionSchema.ID
    command: string
    resume?: boolean
  }) => Effect.Effect<void, NotFoundError | OperationUnavailableError>
  readonly skill: (input: {
    id?: EventV2.ID
    sessionID: SessionSchema.ID
    skill: string
    resume?: boolean
  }) => Effect.Effect<void, OperationUnavailableError>
  readonly compact: (input: CompactInput) => Effect.Effect<boolean, NotFoundError | SessionRunner.RunError>
  readonly wait: (id: SessionSchema.ID) => Effect.Effect<void, NotFoundError | SessionRunner.RunError>
  readonly active: Effect.Effect<ReadonlySet<SessionSchema.ID>>
  /** `active` with the version that orders it against `session.execution.status` events. */
  readonly status: Effect.Effect<{ epoch: number; revision: number; active: ReadonlySet<SessionSchema.ID> }>
  readonly resume: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError | SessionRunner.RunError>
  readonly interrupt: (sessionID: SessionSchema.ID) => Effect.Effect<void>
  readonly revert: {
    readonly plan: (input: {
      sessionID: SessionSchema.ID
      messageID: SessionMessage.ID
    }) => Effect.Effect<Revert.Plan, NotFoundError | MessageNotFoundError>
    readonly stage: (input: {
      sessionID: SessionSchema.ID
      messageID: SessionMessage.ID
      files?: boolean
      planToken?: string
    }) => Effect.Effect<Revert.State, NotFoundError | MessageNotFoundError | RevertPlanChangedError | Snapshot.Error>
    readonly clear: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError | Snapshot.Error>
    readonly commit: (sessionID: SessionSchema.ID) => Effect.Effect<void, NotFoundError>
  }
  readonly turnDiff: (input: {
    sessionID: SessionSchema.ID
    messageID: SessionMessage.ID
  }) => Effect.Effect<ReadonlyArray<Revert.FileDiff>, NotFoundError | MessageNotFoundError | Snapshot.Error>
}

export class Service extends Context.Service<Service, Interface>()("@zaovra/v2/Session") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const db = database.db
    const events = yield* EventV2.Service
    const projects = yield* ProjectV2.Service
    const projectDirectories = yield* ProjectDirectories.Service
    const execution = yield* SessionExecution.Service
    const store = yield* SessionStore.Service
    const live = yield* SessionLive.Service
    const locations = yield* LocationServiceMap.Service
    const appProcess = yield* AppProcess.Service
    const jobs = yield* BackgroundJob.Service
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const shellLocks = KeyedMutex.makeUnsafe<string>()
    const titleLocks = KeyedMutex.makeUnsafe<SessionSchema.ID>()
    const shells = new Map<SessionSchema.ID, Set<{ controller: AbortController; done: Deferred.Deferred<void> }>>()
    const interruptShells = (sessionID: SessionSchema.ID) =>
      Effect.suspend(() =>
        Effect.forEach(
          Array.from(shells.get(sessionID) ?? []),
          (shell) =>
            Effect.sync(() => shell.controller.abort(new Error("Command interrupted"))).pipe(
              Effect.andThen(Deferred.await(shell.done)),
            ),
          { concurrency: "unbounded", discard: true },
        ),
      )
    const decodeMessage = Schema.decodeUnknownEffect(SessionMessage.Message)
    const isDurableSessionEvent = Schema.is(SessionEvent.Durable)
    const decode = (row: typeof SessionMessageTable.$inferSelect) =>
      decodeMessage({ ...row.data, id: row.id, type: row.type, seq: row.seq }).pipe(
        Effect.mapError(
          () =>
            new MessageDecodeError({
              sessionID: SessionSchema.ID.make(row.session_id),
              messageID: SessionMessage.ID.make(row.id),
            }),
        ),
      )

    const backfillTitle = Effect.fn("V2Session.backfillTitle")(function* (session: SessionSchema.Info) {
      if (!/^New session - \d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(session.title)) return session
      return yield* titleLocks.withLock(session.id)(
        Effect.gen(function* () {
          const current = yield* store.get(session.id)
          if (!current || current.title !== session.title) return current ?? session
          const updates = yield* db
            .select({ data: EventTable.data })
            .from(EventTable)
            .where(
              and(
                eq(EventTable.aggregate_id, session.id),
                eq(EventTable.type, EventV2.versionedType(SessionEvent.Updated.type, 1)),
              ),
            )
            .all()
            .pipe(Effect.orDie)
          if (updates.some((event) => typeof event.data.title === "string")) return current
          const row = yield* db
            .select()
            .from(SessionMessageTable)
            .where(and(eq(SessionMessageTable.session_id, session.id), eq(SessionMessageTable.type, "user")))
            .orderBy(asc(SessionMessageTable.seq))
            .limit(1)
            .get()
            .pipe(Effect.orDie)
          if (!row) return current
          const message = yield* decode(row).pipe(Effect.orDie)
          if (message.type !== "user") return current
          const title = requirementTitle(message.invocation ?? message.text)
          if (!title) return current
          yield* events.publish(
            SessionEvent.Updated,
            { sessionID: session.id, timestamp: yield* DateTime.now, title },
            { location: current.location },
          )
          return { ...current, title }
        }),
      )
    })
    const readMessages = Effect.fnUntraced(function* (input: Parameters<Interface["messages"]>[0]) {
      const direction = input.cursor?.direction ?? "next"
      const requestedOrder = input.order ?? "desc"
      const order = direction === "previous" ? (requestedOrder === "asc" ? "desc" : "asc") : requestedOrder
      const anchor = input.cursor
        ? yield* db
            .select({ seq: SessionMessageTable.seq })
            .from(SessionMessageTable)
            .where(
              and(eq(SessionMessageTable.session_id, input.sessionID), eq(SessionMessageTable.id, input.cursor.id)),
            )
            .get()
            .pipe(Effect.orDie)
        : undefined
      if (input.cursor && !anchor) return []
      const boundary = anchor
        ? order === "asc"
          ? gt(SessionMessageTable.seq, anchor.seq)
          : lt(SessionMessageTable.seq, anchor.seq)
        : undefined
      const where = boundary
        ? and(eq(SessionMessageTable.session_id, input.sessionID), boundary)
        : eq(SessionMessageTable.session_id, input.sessionID)
      const query = db
        .select()
        .from(SessionMessageTable)
        .where(where)
        .orderBy(order === "asc" ? asc(SessionMessageTable.seq) : desc(SessionMessageTable.seq))
      const rows = yield* (input.limit === undefined ? query.all() : query.limit(input.limit).all()).pipe(Effect.orDie)
      const complete = yield* Effect.gen(function* () {
        const last = rows.at(-1)
        if (input.boundary !== "turn" || input.limit === undefined || !last || rows.length < input.limit) return rows
        if (order === "desc" && last.type === "user") return rows
        // A turn page is a contiguous timeline segment. Background messages keep their own causal turn.
        const user = yield* db
          .select({ seq: SessionMessageTable.seq })
          .from(SessionMessageTable)
          .where(
            and(
              where,
              eq(SessionMessageTable.type, "user"),
              order === "asc" ? gt(SessionMessageTable.seq, last.seq) : lt(SessionMessageTable.seq, last.seq),
            ),
          )
          .orderBy(order === "asc" ? asc(SessionMessageTable.seq) : desc(SessionMessageTable.seq))
          .get()
          .pipe(Effect.orDie)
        const rest = yield* db
          .select()
          .from(SessionMessageTable)
          .where(
            and(
              where,
              order === "asc" ? gt(SessionMessageTable.seq, last.seq) : lt(SessionMessageTable.seq, last.seq),
              user
                ? order === "asc"
                  ? lt(SessionMessageTable.seq, user.seq)
                  : gte(SessionMessageTable.seq, user.seq)
                : undefined,
            ),
          )
          .orderBy(order === "asc" ? asc(SessionMessageTable.seq) : desc(SessionMessageTable.seq))
          .all()
          .pipe(Effect.orDie)
        return [...rows, ...rest]
      })
      return yield* Effect.forEach(direction === "previous" ? complete.toReversed() : complete, decode)
    })
    const interruptResources = (sessionID: SessionSchema.ID) =>
      Effect.all(
        [
          interruptShells(sessionID),
          Effect.gen(function* () {
            const session = yield* store.get(sessionID)
            if (!session || !(yield* RcMap.has(locations.rcMap, session.location))) return
            yield* BrowserSession.Service.pipe(
              Effect.flatMap((browser) => browser.close(sessionID)),
              Effect.provide(locations.get(session.location)),
            )
          }).pipe(Effect.orDie),
          jobs.list().pipe(
            Effect.flatMap((items) =>
              Effect.forEach(
                items.filter(
                  (job) =>
                    job.type === "bash" &&
                    job.metadata?.sessionID === sessionID &&
                    job.status === "running" &&
                    job.metadata?.kind !== "preview",
                ),
                (job) => jobs.cancel(job.id),
                { discard: true },
              ),
            ),
          ),
        ],
        {
          concurrency: "unbounded",
          discard: true,
        },
      )

    const result = Service.of({
      usage: (sessionID, separateMemoryTidy) =>
        SessionUsageQuery.read(
          sessionID,
          (ids) =>
            Effect.gen(function* () {
              const catalogs = new Map<string, readonly ModelV2.Info[]>()
              const entries = yield* Effect.forEach(ids, (id) =>
                Effect.gen(function* () {
                  const session = yield* store.get(SessionSchema.ID.make(id))
                  if (!session) return [id, []] as const
                  const key = JSON.stringify(session.location)
                  const cached = catalogs.get(key)
                  if (cached) return [id, cached] as const
                  const models = yield* Effect.gen(function* () {
                    const catalog = yield* Catalog.Service
                    return yield* catalog.model.all()
                  }).pipe(
                    Effect.provide(locations.get(session.location)),
                    Effect.catch(() => Effect.succeed([])),
                  )
                  catalogs.set(key, models)
                  return [id, models] as const
                }),
              )
              return new Map<string, readonly ModelV2.Info[]>(entries)
            }),
          separateMemoryTidy,
        ).pipe(Effect.provideService(Database.Service, database)),
      create: Effect.fn("V2Session.create")(function* (input) {
        const sessionID = input.id ?? SessionSchema.ID.create()
        const recorded = yield* store.get(sessionID)
        if (recorded) return recorded
        const project = yield* projects.resolve(input.location.directory)
        yield* db
          .insert(ProjectTable)
          .values({ id: project.id, worktree: project.directory, vcs: project.vcs?.type, sandboxes: [] })
          .onConflictDoNothing()
          .run()
          .pipe(Effect.orDie)
        // V2 does not pass through the legacy project-opening registration path.
        if (project.id !== ProjectV2.ID.global)
          yield* projectDirectories.create({
            projectID: project.id,
            directory: AbsolutePath.make(yield* fs.resolve(project.directory)),
          })
        const now = Date.now()
        const projected = yield* events
          .publish(
            SessionEvent.Created,
            {
              sessionID,
              timestamp: DateTime.makeUnsafe(now),
              projectID: project.id,
              parentID: input.parentID,
              budgetMode: input.budgetMode ?? "interactive",
              budgetPolicy: 2,
              budget: input.budget,
              inheritedDeadline: input.inheritedDeadline,
              agent: input.agent,
              model: input.model,
              location: input.location,
              subpath: RelativePath.make(
                path.relative(project.directory, input.location.directory).replaceAll("\\", "/"),
              ),
              title: `New session - ${new Date(now).toISOString()}`,
              slug: Slug.create(),
              version: InstallationVersion,
            },
            { location: input.location },
          )
          .pipe(
            Effect.as({ type: "created" } as const),
            Effect.catchDefect((defect) => {
              if (!(defect instanceof SessionProjector.SessionAlreadyProjected)) {
                return Effect.die(defect)
              }
              // Concurrent creation lost the projection race. The existing Session identity wins.
              return store
                .get(sessionID)
                .pipe(
                  Effect.flatMap((session) =>
                    session ? Effect.succeed({ type: "existing", session } as const) : Effect.die(defect),
                  ),
                )
            }),
          )
        if (projected.type === "existing") return projected.session
        // TODO: Restore recorded sessions onto replacement synchronized workspaces in a future API slice.
        return yield* result.get(sessionID).pipe(Effect.orDie)
      }),
      deadline: Effect.fn("V2Session.deadline")(function* (sessionID) {
        const current = yield* result.get(sessionID)
        return yield* Effect.gen(function* () {
          const config = yield* Config.Service
          return SessionBudget.deadline(
            current,
            (yield* SessionBudget.read(db, config, sessionID)).duration,
            (yield* SessionBudget.requestPolicy(db, sessionID))?.policy?.deadline,
          )
        }).pipe(Effect.provide(locations.get(current.location)))
      }),
      recover: Effect.fn("V2Session.recover")(function* (input) {
        if (!execution.exclusive) return yield* new OperationUnavailableError({ operation: "recover" })
        // Recovery is explicit intent. Capture it before admission so it can
        // release the previous Stop, while a later Stop still invalidates it.
        const wake = yield* execution.prepareWake?.(input.sessionID) ?? Effect.succeed(execution.wake(input.sessionID))
        let completed: Exit.Exit<Info, Error> | undefined
        yield* execution
          .exclusive(
            input.sessionID,
            Effect.gen(function* () {
              completed = yield* Effect.exit(
                Effect.gen(function* () {
                  const session = yield* result.get(input.sessionID)
                  if (session.time.archived) return yield* new OperationUnavailableError({ operation: "recover" })
                  // Explicit continuation must see the same checks and durable
                  // tail as outcome(), even after context compaction.
                  const messages =
                    input.action === "continue"
                      ? yield* SessionOutcome.history(db, input.sessionID)
                      : yield* store.context(input.sessionID).pipe(Effect.orDie)
                  const background = (yield* jobs.list()).filter(
                    (job) => job.status === "running" && job.metadata?.sessionID === input.sessionID,
                  )
                  const previous = SessionOutcome.derive(
                    messages,
                    false,
                    undefined,
                    [],
                    undefined,
                    new Set(
                      background
                        .filter((job) => job.type === "bash" && job.metadata?.kind === "preview")
                        .map((job) => job.id),
                    ),
                    session.location.directory,
                  )
                  const canContinue =
                    input.action === "continue" && previous.runtime === "completed" && !previous.outcomeUnknown
                  const repair = canContinue && previous.verification === "failed"
                  const verify =
                    canContinue &&
                    previous.verification === "unverified" &&
                    previous.checks.findLast((check) => check.exit !== 0 && !check.supersededBy)?.notRunReason ===
                      "invalid-workdir"
                  if (
                    previous.messageID !== input.messageID ||
                    (!repair &&
                      !verify &&
                      previous.state !== "interrupted" &&
                      previous.state !== "failed" &&
                      previous.state !== "stopped") ||
                    background.some((job) => job.type !== "bash" || job.metadata?.kind !== "preview")
                  )
                    return yield* new OperationUnavailableError({ operation: "recover" })
                  if (input.action === "abandon") {
                    yield* Effect.promise(() =>
                      PreviewProcess.archive(
                        global.data,
                        input.sessionID,
                        session.location.directory,
                        session.location.workspaceID,
                      ),
                    )
                    for (const pending of yield* SessionInput.pending(db, input.sessionID))
                      yield* result.cancelInput({ sessionID: input.sessionID, messageID: pending.id })
                    // Recovery already owns the coordinator; interrupting it here would wait on itself.
                    yield* Effect.forEach(background, (job) => jobs.cancel(job.id), { discard: true })
                    yield* events.publish(SessionEvent.Updated, {
                      sessionID: input.sessionID,
                      timestamp: yield* DateTime.now,
                      archived: true,
                    })
                    return previous
                  }
                  const user = messages.findLast((message) => message.type === "user")
                  if (!user) return yield* new OperationUnavailableError({ operation: "recover" })
                  const prompt =
                    input.action === "retry"
                      ? Prompt.fromUserMessage(user)
                      : Prompt.make({
                          text: repair
                            ? SessionOutcome.REPAIR_PROMPT
                            : verify
                              ? SessionOutcome.CHECK_PROMPT
                              : SessionOutcome.RECOVERY_PROMPT,
                        })
                  yield* result.prompt({ sessionID: input.sessionID, prompt, resume: false })
                  return { ...previous, state: "running" as const, outcomeUnknown: previous.outcomeUnknown }
                }),
              )
            }),
          )
          .pipe(Effect.orDie)
        if (!completed) return yield* Effect.die("Recovery did not settle")
        const outcome = yield* completed
        if (input.action !== "abandon") yield* wake
        return outcome
      }),
      outcome: Effect.fn("V2Session.outcome")(function* (sessionID) {
        const session = yield* store.get(sessionID)
        if (!session) return yield* new NotFoundError({ sessionID })
        const messages = yield* SessionOutcome.history(db, sessionID)
        // A live preview server is not an unfinished model turn. Only process-local
        // ownership can exempt its shell row; after a crash it remains unknown.
        const background = (yield* jobs.list()).filter(
          (job) => job.status === "running" && job.metadata?.sessionID === sessionID,
        )
        const liveShells = yield* Effect.promise(() =>
          PreviewProcess.live(
            global.data,
            sessionID,
            session.location.directory,
            session.location.workspaceID,
            new Set(
              background.filter((job) => job.type === "bash" && job.metadata?.kind === "preview").map((job) => job.id),
            ),
          ),
        )
        const active =
          (yield* execution.active).has(sessionID) ||
          (shells.get(sessionID)?.size ?? 0) > 0 ||
          background.some((job) => job.type !== "bash" || job.metadata?.kind !== "preview")
        const preliminary = SessionOutcome.derive(
          messages,
          active,
          undefined,
          [],
          undefined,
          liveShells,
          session.location.directory,
        )
        if (active) return preliminary
        if (
          (preliminary.state === "failed" || preliminary.state === "interrupted") &&
          (yield* SessionAttempt.interrupted(db, sessionID))
        )
          return {
            ...preliminary,
            state: "interrupted" as const,
            runtime: "interrupted" as const,
            outcomeUnknown: true,
            termination: {
              category: "interrupted" as const,
              source: "process-exit" as const,
              message: "进程已中断，上次请求是否完成及用量未知。请核对现场后继续。",
            },
          }
        const required = yield* SessionOutcome.requirements(fs, session.location.directory)
        const artifacts = yield* DeliveryAudit.inspect(
          fs,
          session.location.directory,
          SessionOutcome.requested(messages).entries,
        )
        if (!preliminary.checks.length) {
          const outcome = SessionOutcome.derive(
            messages,
            false,
            undefined,
            [],
            required,
            liveShells,
            session.location.directory,
            artifacts,
          )
          const history = yield* SessionOutcome.history(db, sessionID, true)
          if (JSON.stringify(messages) !== JSON.stringify(SessionOutcome.acceptanceHistory(history))) return outcome
          const previous = SessionOutcome.previousChecks(history, session.location.directory)
          if (!previous.length) return outcome
          const targets = yield* SessionOutcome.fingerprint(
            fs,
            previous.flatMap(({ check }) =>
              [...(check.targets ?? []), ...(check.assertions ?? [])].map((target) => target.path),
            ),
          )
          const snapshot = previous.some(({ check }) => !check.targets?.length)
            ? yield* Snapshot.Service.use((service) => service.capture()).pipe(
                Effect.provide(locations.get(session.location)),
              )
            : undefined
          // A historical pass must not be attributed to a new or concurrently
          // running turn. These observations are display-only, never verdict inputs.
          const running =
            (yield* execution.active).has(sessionID) ||
            (shells.get(sessionID)?.size ?? 0) > 0 ||
            (yield* jobs.list()).some(
              (job) =>
                job.status === "running" &&
                job.metadata?.sessionID === sessionID &&
                (job.type !== "bash" || job.metadata?.kind !== "preview"),
            )
          if (running || JSON.stringify(history) !== JSON.stringify(yield* SessionOutcome.history(db, sessionID, true)))
            return outcome
          const { Evidence } = yield* Effect.promise(() => import("./evidence"))
          return {
            ...outcome,
            recentChecks: previous.map((item) => ({
              ...item,
              fresh: SessionOutcome.checkFreshness(item.check, targets, snapshot).fresh,
              check: {
                ...item.check,
                logs: item.check.logs?.map((file) =>
                  file.startsWith("ev_") ? file : Evidence.reference(sessionID, file),
                ),
              },
            })),
          }
        }
        const targets = yield* SessionOutcome.fingerprint(
          fs,
          preliminary.checks.flatMap((check) =>
            [...(check.targets ?? []), ...(check.assertions ?? [])].map((target) => target.path),
          ),
        )
        const snapshot = yield* Snapshot.Service.use((service) => service.capture()).pipe(
          Effect.provide(locations.get(session.location)),
        )
        const current = yield* SessionOutcome.history(db, sessionID)
        const currentBackground = (yield* jobs.list()).filter(
          (job) => job.status === "running" && job.metadata?.sessionID === sessionID,
        )
        const running =
          (yield* execution.active).has(sessionID) ||
          (shells.get(sessionID)?.size ?? 0) > 0 ||
          currentBackground.some((job) => job.type !== "bash" || job.metadata?.kind !== "preview")
        // A provider turn may settle while the workspace snapshot is being captured.
        const outcome = SessionOutcome.derive(
          current,
          running,
          JSON.stringify(current) === JSON.stringify(messages) ? snapshot : undefined,
          JSON.stringify(current) === JSON.stringify(messages) ? targets : [],
          required,
          yield* Effect.promise(() =>
            PreviewProcess.live(
              global.data,
              sessionID,
              session.location.directory,
              session.location.workspaceID,
              new Set(
                currentBackground
                  .filter((job) => job.type === "bash" && job.metadata?.kind === "preview")
                  .map((job) => job.id),
              ),
            ),
          ),
          session.location.directory,
          JSON.stringify(current) === JSON.stringify(messages) ? artifacts : [],
          JSON.stringify(current) === JSON.stringify(messages),
        )
        const { Evidence } = yield* Effect.promise(() => import("./evidence"))
        return {
          ...outcome,
          checks: outcome.checks.map((check) => ({
            ...check,
            logs: check.logs?.map((file) => (file.startsWith("ev_") ? file : Evidence.reference(sessionID, file))),
          })),
        }
      }),
      get: Effect.fn("V2Session.get")(function* (sessionID) {
        const session = yield* store.get(sessionID)
        if (!session) return yield* new NotFoundError({ sessionID })
        return yield* backfillTitle(session)
      }),
      update: Effect.fn("V2Session.update")(function* (input) {
        const session = yield* result.get(input.sessionID)
        yield* events
          .publish(
            SessionEvent.Updated,
            {
              sessionID: input.sessionID,
              timestamp: yield* DateTime.now,
              title: input.title,
              archived: input.archived,
              budget: input.budget,
              budgetUpdate: input.budget === undefined ? undefined : "patch",
              inheritedDeadline: input.inheritedDeadline,
            },
            { location: session.location },
          )
          .pipe(titleLocks.withLock(input.sessionID))
        if (input.archived) {
          yield* result.interrupt(input.sessionID)
          // Record cancellation before closing the OS owner; its poll may settle concurrently.
          yield* Effect.forEach(
            (yield* jobs.list()).filter(
              (job) => job.metadata?.sessionID === input.sessionID && job.status === "running",
            ),
            (job) => jobs.cancel(job.id),
            { discard: true },
          )
          yield* Effect.promise(() =>
            PreviewProcess.archive(
              global.data,
              input.sessionID,
              session.location.directory,
              session.location.workspaceID,
            ),
          )
          for (const pending of yield* SessionInput.pending(db, input.sessionID))
            yield* result
              .cancelInput({ sessionID: input.sessionID, messageID: pending.id })
              .pipe(Effect.catchTag("Session.PromptConflictError", () => Effect.void))
        }
        return yield* result.get(input.sessionID).pipe(Effect.orDie)
      }),
      remove: Effect.fn("V2Session.remove")(function* (sessionID) {
        const session = yield* result.get(sessionID)
        yield* result.interrupt(sessionID)
        yield* result.update({ sessionID, archived: true })
        yield* fs
          .remove(FileBackup.directory(global.data, sessionID), { recursive: true, force: true })
          .pipe(Effect.orDie)
        yield* events.publish(
          SessionEvent.Deleted,
          { sessionID, timestamp: yield* DateTime.now },
          { location: session.location },
        )
      }),
      list: Effect.fn("V2Session.list")(function* (input = {}) {
        const direction = input.anchor?.direction ?? "next"
        const requestedOrder = input.order ?? "desc"
        const order = direction === "previous" ? (requestedOrder === "asc" ? "desc" : "asc") : requestedOrder
        const sortColumn = SessionTable.time_created
        const conditions: SQL[] = []
        if ("directory" in input) conditions.push(eq(SessionTable.directory, input.directory))
        if (input.workspaceID) conditions.push(eq(SessionTable.workspace_id, input.workspaceID))
        if ("project" in input) conditions.push(eq(SessionTable.project_id, input.project))
        if (input.search) conditions.push(like(SessionTable.title, `%${input.search}%`))
        if (input.roots) conditions.push(isNull(SessionTable.parent_id))
        if (input.anchor) {
          conditions.push(
            order === "asc"
              ? or(
                  gt(sortColumn, input.anchor.time),
                  and(eq(sortColumn, input.anchor.time), gt(SessionTable.id, input.anchor.id)),
                )!
              : or(
                  lt(sortColumn, input.anchor.time),
                  and(eq(sortColumn, input.anchor.time), lt(SessionTable.id, input.anchor.id)),
                )!,
          )
        }
        const query = db
          .select()
          .from(SessionTable)
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(
            order === "asc" ? asc(sortColumn) : desc(sortColumn),
            order === "asc" ? asc(SessionTable.id) : desc(SessionTable.id),
          )
        const rows = yield* (input.limit === undefined ? query.all() : query.limit(input.limit).all()).pipe(
          Effect.orDie,
        )
        return yield* Effect.forEach(direction === "previous" ? rows.toReversed() : rows, (row) =>
          backfillTitle(fromRow(row)),
        )
      }),
      messages: Effect.fn("V2Session.messages")(function* (input) {
        const restore = live.capture()
        yield* result.get(input.sessionID)
        return restore(
          yield* input.boundary === "turn"
            ? db.transaction(() => readMessages(input)).pipe(Effect.catchTag("SqlError", Effect.die))
            : readMessages(input),
        )
      }),
      page: Effect.fn("V2Session.page")(function* (input) {
        const restore = live.capture()
        yield* result.get(input.sessionID)
        const read = yield* db
          .transaction(() =>
            Effect.gen(function* () {
              return {
                messages: yield* readMessages(input),
                watermark: yield* EventV2.latestSequence(db, input.sessionID),
                pending: yield* SessionInput.pending(db, input.sessionID),
              }
            }),
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
        const status = yield* result.status
        return {
          ...read,
          messages: restore(read.messages),
          execution: { epoch: status.epoch, revision: status.revision, active: status.active.has(input.sessionID) },
        }
      }),
      message: Effect.fn("V2Session.message")(function* (input) {
        const restore = live.capture()
        const stored = yield* store.message(input.messageID)
        // Like a page read, this includes text that is still streaming.
        return stored?.sessionID === input.sessionID ? restore([stored.message])[0] : undefined
      }),
      context: Effect.fn("V2Session.context")(function* (sessionID) {
        yield* result.get(sessionID)
        return yield* store.context(sessionID)
      }),
      events: (input) =>
        Stream.unwrap(
          result
            .get(input.sessionID)
            .pipe(Effect.as(events.durable({ aggregateID: input.sessionID, after: input.after }))),
        ).pipe(Stream.filter((event): event is SessionEvent.DurableEvent => isDurableSessionEvent(event))),
      history: Effect.fn("V2Session.history")(function* (input) {
        yield* result.get(input.sessionID)
        return yield* EventV2.readAggregate(db, {
          ...input,
          aggregateID: input.sessionID,
          manifest: SessionDurable,
        })
      }),
      prompt: Effect.fn("V2Session.prompt")((input) =>
        Effect.uninterruptible(
          Effect.gen(function* () {
            yield* result.get(input.sessionID)
            const wake = yield* execution.prepareWake?.(input.sessionID) ??
              Effect.succeed(execution.wake(input.sessionID))
            const prompt = resolvePrompt(input.prompt)
            const messageID = input.id ?? SessionMessage.ID.create()
            const delivery = input.delivery ?? "steer"
            const expected = { sessionID: input.sessionID, messageID, prompt, delivery }
            const admitted = yield* SessionInput.admit(db, events, {
              id: messageID,
              sessionID: input.sessionID,
              prompt,
              delivery,
            }).pipe(
              Effect.catchDefect((defect) =>
                defect instanceof SessionInput.LifecycleConflict
                  ? new PromptConflictError({ sessionID: input.sessionID, messageID })
                  : Effect.die(defect),
              ),
            )
            if (!SessionInput.equivalent(admitted, expected))
              return yield* new PromptConflictError({ sessionID: input.sessionID, messageID })
            yield* titleLocks.withLock(input.sessionID)(
              Effect.gen(function* () {
                const session = yield* store.get(input.sessionID)
                if (!session) return
                if (!/^New session - \d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(session.title)) return
                const first = yield* db
                  .select()
                  .from(SessionInputTable)
                  .where(
                    and(eq(SessionInputTable.session_id, input.sessionID), isNull(SessionInputTable.cancelled_seq)),
                  )
                  .orderBy(asc(SessionInputTable.admitted_seq))
                  .limit(1)
                  .get()
                  .pipe(Effect.orDie)
                if (first?.id !== admitted.id || admitted.cancelledSeq !== undefined) return
                // Older imported sessions may have visible prompts without inbox rows.
                const visible = yield* db
                  .select({ id: SessionMessageTable.id })
                  .from(SessionMessageTable)
                  .where(and(eq(SessionMessageTable.session_id, input.sessionID), eq(SessionMessageTable.type, "user")))
                  .orderBy(asc(SessionMessageTable.seq))
                  .limit(1)
                  .get()
                  .pipe(Effect.orDie)
                if (visible && visible.id !== admitted.id) return
                // Explicit renames win, even when the user chooses the default-looking title.
                const updates = yield* db
                  .select({ data: EventTable.data })
                  .from(EventTable)
                  .where(
                    and(
                      eq(EventTable.aggregate_id, input.sessionID),
                      eq(EventTable.type, EventV2.versionedType(SessionEvent.Updated.type, 1)),
                    ),
                  )
                  .all()
                  .pipe(Effect.orDie)
                if (updates.some((event) => typeof event.data.title === "string")) return
                const title = requirementTitle(prompt.invocation ?? prompt.text)
                if (!title) return
                yield* events.publish(
                  SessionEvent.Updated,
                  {
                    sessionID: input.sessionID,
                    timestamp: yield* DateTime.now,
                    title,
                  },
                  { location: session.location },
                )
              }),
            )
            if (input.resume !== false && admitted.cancelledSeq === undefined) yield* wake
            return admitted
          }),
        ),
      ),
      pending: Effect.fn("V2Session.pending")(function* (sessionID) {
        yield* result.get(sessionID)
        return (
          (yield* SessionInput.hasPending(db, sessionID, "steer")) ||
          (yield* SessionInput.hasPending(db, sessionID, "queue"))
        )
      }),
      pendingInputs: Effect.fn("V2Session.pendingInputs")(function* (sessionID) {
        yield* result.get(sessionID)
        return yield* SessionInput.pending(db, sessionID)
      }),
      cancelInput: Effect.fn("V2Session.cancelInput")(function* (input) {
        yield* result.get(input.sessionID)
        const stored = yield* SessionInput.find(db, input.messageID)
        if (!stored && input.ifMissing !== "reserve") return yield* new PromptConflictError(input)
        if (stored && (stored.sessionID !== input.sessionID || stored.promotedSeq !== undefined))
          return yield* new PromptConflictError(input)
        if (stored?.cancelledSeq !== undefined) return stored
        yield* events
          .publish(SessionEvent.PromptCancelled, {
            sessionID: input.sessionID,
            messageID: input.messageID,
            ...(!stored ? { ifMissing: input.ifMissing } : {}),
            timestamp: yield* DateTime.now,
          })
          .pipe(
            Effect.catchDefect((defect) =>
              defect instanceof SessionInput.LifecycleConflict
                ? SessionInput.find(db, input.messageID).pipe(
                    Effect.flatMap((current) =>
                      current?.sessionID === input.sessionID && current.cancelledSeq !== undefined
                        ? Effect.void
                        : new PromptConflictError(input),
                    ),
                  )
                : Effect.die(defect),
            ),
          )
        const cancelled = yield* SessionInput.find(db, input.messageID)
        if (!cancelled) return yield* new PromptConflictError(input)
        return cancelled
      }),
      cancelPending: Effect.fn("V2Session.cancelPending")((input) =>
        Effect.uninterruptible(
          Effect.gen(function* () {
            if (!execution.prepareInterrupt)
              return yield* Effect.die("Bound cancellation requires execution.prepareInterrupt")
            const prepare = execution.prepareInterrupt
            const stop = { wait: Effect.void }
            yield* db
              .transaction(() =>
                Effect.gen(function* () {
                  // Take the writer before reading identity. Deletion/recreation and
                  // PromptCancelled projection cannot interleave with this transaction.
                  yield* db
                    .update(SessionInputTable)
                    .set({ admitted_seq: sql`${SessionInputTable.admitted_seq}` })
                    .where(sql`0`)
                    .run()
                  const bound = yield* SessionInput.find(db, input.expected.id)
                  if (bound?.sessionID !== input.sessionID || bound.admittedSeq !== input.expected.seq) return
                  const pending = yield* SessionInput.pending(db, input.sessionID)
                  if (pending.length === 0 && !(yield* execution.active).has(input.sessionID)) return
                  // Capture/freeze only; never wait for execution cleanup under the DB lock.
                  stop.wait = yield* prepare(input.sessionID, interruptResources(input.sessionID))
                  yield* events.publish(SessionExecution.Stopped, { sessionID: input.sessionID })
                  yield* Effect.forEach(
                    pending,
                    (item) =>
                      result.cancelInput({
                        sessionID: input.sessionID,
                        messageID: item.id,
                      }),
                    { discard: true },
                  )
                }),
              )
              .pipe(
                Effect.orDie,
                // Also release the barrier when projection/commit fails, allowing a
                // later cancel to retry durable cleanup without retaining a DB lock.
                Effect.ensuring(Effect.suspend(() => stop.wait)),
              )
          }),
        ),
      ),
      todos: Effect.fn("V2Session.todos")(function* (sessionID) {
        const session = yield* result.get(sessionID)
        return yield* SessionTodo.Service.use((todos) => todos.get(sessionID)).pipe(
          Effect.provide(locations.get(session.location)),
        )
      }),
      shell: Effect.fn("V2Session.shell")((input) => {
        const callID = input.id ?? EventV2.ID.create()
        return shellLocks.withLock(callID)(
          Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              const session = yield* result.get(input.sessionID)
              const existing = (yield* result.messages({ sessionID: input.sessionID }).pipe(Effect.orDie)).find(
                (message): message is SessionMessage.Shell => message.type === "shell" && message.callID === callID,
              )
              if (existing && existing.command !== input.command)
                return yield* new OperationUnavailableError({ operation: "shell" })
              if (existing?.time.completed) return
              if (existing) return yield* new OperationUnavailableError({ operation: "shell" })
              const shell = { controller: new AbortController(), done: Deferred.makeUnsafe<void>() }
              const running = shells.get(input.sessionID) ?? new Set()
              running.add(shell)
              shells.set(input.sessionID, running)
              const releaseShell = Effect.sync(() => {
                running.delete(shell)
                if (running.size === 0) shells.delete(input.sessionID)
                Deferred.doneUnsafe(shell.done, Effect.void)
              })
              yield* events
                .publish(
                  SessionEvent.Shell.Started,
                  {
                    sessionID: input.sessionID,
                    messageID: SessionMessage.ID.create(),
                    callID,
                    command: input.command,
                    origin: "manual",
                    timestamp: yield* DateTime.now,
                  },
                  { id: callID, location: session.location },
                )
                .pipe(Effect.onError(() => releaseShell))
              let captured = ""
              let truncated = false
              const capture = ToolOutputStore.makeCapture(fs, path.join(global.data, ToolOutputStore.MANAGED_DIRECTORY))
              const entries = yield* Config.Service.use((service) => service.entries()).pipe(
                Effect.provide(locations.get(session.location)),
              )
              yield* restore(
                appProcess.run(
                  AppProcess.shellCommand(input.command, session.location.directory, Config.latest(entries, "shell")),
                  {
                    combineOutput: true,
                    signal: shell.controller.signal,
                    maxOutputBytes: 1024 * 1024,
                    timeout: "10 minutes",
                    onChunk: capture.append,
                    onOutput: (output, lost) =>
                      Effect.sync(() => {
                        captured = output.toString("utf8")
                        truncated = lost
                      }),
                  },
                ),
              ).pipe(
                Effect.onExit((exit) => {
                  const status = Exit.isSuccess(exit)
                    ? exit.value.exitCode === 0
                      ? ""
                      : `Process exited with code ${exit.value.exitCode}.`
                    : shell.controller.signal.aborted || Cause.hasInterrupts(exit.cause)
                      ? "Command interrupted. Its effects may be partial; inspect the workspace before retrying."
                      : `Command failed: ${Cause.pretty(exit.cause)}`
                  return events.publish(
                    SessionEvent.Shell.Ended,
                    {
                      sessionID: input.sessionID,
                      callID,
                      output: [
                        captured,
                        truncated ? "[output capture truncated at the in-memory safety limit]" : "",
                        ...capture.paths().map((file) => `Command log: ${file}`),
                        status,
                      ]
                        .filter(Boolean)
                        .join("\n"),
                      timestamp: DateTime.nowUnsafe(),
                    },
                    { location: session.location },
                  )
                }),
                Effect.ensuring(releaseShell),
                Effect.catchTag("AppProcessError", () => Effect.void),
              )
              if (!shell.controller.signal.aborted && input.resume !== false) yield* execution.wake(input.sessionID)
            }),
          ),
        )
      }),
      skill: Effect.fn("V2Session.skill")(function* () {
        return yield* new OperationUnavailableError({ operation: "skill" })
      }),
      switchAgent: Effect.fn("V2Session.switchAgent")(function* (input) {
        yield* result.get(input.sessionID)
        yield* events.publish(SessionEvent.AgentSwitched, {
          sessionID: input.sessionID,
          messageID: SessionMessage.ID.create(),
          timestamp: yield* DateTime.now,
          agent: input.agent,
        })
      }),
      switchModel: Effect.fn("V2Session.switchModel")(function* (input) {
        const session = yield* result.get(input.sessionID)
        if (
          session.model?.providerID === input.model.providerID &&
          session.model.id === input.model.id &&
          (session.model.variant ?? "default") === (input.model.variant ?? "default")
        )
          return
        yield* events.publish(SessionEvent.ModelSwitched, {
          sessionID: input.sessionID,
          messageID: SessionMessage.ID.create(),
          timestamp: yield* DateTime.now,
          model: input.model,
        })
      }),
      compact: Effect.fn("V2Session.compact")(function* (input) {
        yield* result.get(input.sessionID)
        return yield* execution.compact?.(input.sessionID) ?? Effect.succeed(false)
      }),
      wait: Effect.fn("V2Session.wait")(function* (sessionID) {
        yield* result.get(sessionID)
        return yield* execution.wait?.(sessionID) ?? Effect.void
      }),
      active: execution.active,
      status: execution.status ?? execution.active.pipe(Effect.map((active) => ({ epoch: 0, revision: 0, active }))),
      resume: Effect.fn("V2Session.resume")(function* (sessionID) {
        yield* result.get(sessionID)
        const claim = yield* SessionOwnership.Current
        yield* execution.resume(sessionID, claim)
      }),
      interrupt: Effect.fn("V2Session.interrupt")((sessionID) =>
        Effect.uninterruptible(
          (execution.freezeWake?.(sessionID) ?? Effect.void).pipe(
            Effect.andThen(events.publish(SessionExecution.Stopped, { sessionID })),
            Effect.andThen(execution.interrupt(sessionID, interruptResources(sessionID))),
          ),
        ),
      ),
      turnDiff: Effect.fn("V2Session.turnDiff")(function* (input) {
        const session = yield* result.get(input.sessionID)
        return yield* SessionTurnDiff.diff(input).pipe(
          Effect.provideService(Database.Service, database),
          Effect.provide(locations.get(session.location)),
        )
      }),
      revert: {
        plan: Effect.fn("V2Session.revert.plan")(function* (input) {
          const session = yield* result.get(input.sessionID)
          // Loading the full Location would start watchers and project-copy refreshes.
          const project = yield* projects.resolve(session.location.directory)
          return yield* SessionRevert.plan({
            session,
            messageID: input.messageID,
            coverage: project.vcs?.type === "git" ? "snapshot" : "file-tools",
          }).pipe(Effect.provideService(Database.Service, database))
        }),
        stage: Effect.fn("V2Session.revert.stage")(function* (input) {
          const session = yield* result.get(input.sessionID)
          return yield* SessionRevert.stage({
            session,
            messageID: input.messageID,
            files: input.files,
            planToken: input.planToken,
          }).pipe(
            Effect.provideService(Database.Service, database),
            Effect.provideService(EventV2.Service, events),
            Effect.provide(locations.get(session.location)),
          )
        }),
        clear: Effect.fn("V2Session.revert.clear")(function* (sessionID) {
          const session = yield* result.get(sessionID)
          yield* SessionRevert.clear(session).pipe(
            Effect.provideService(Database.Service, database),
            Effect.provideService(EventV2.Service, events),
            Effect.provide(locations.get(session.location)),
          )
        }),
        commit: Effect.fn("V2Session.revert.commit")(function* (sessionID) {
          const session = yield* result.get(sessionID)
          yield* SessionRevert.commit(session).pipe(Effect.provideService(EventV2.Service, events))
        }),
      },
    })

    return result
  }),
)

const resolvePrompt = (input: PromptInput.Prompt) =>
  Prompt.make({
    text: input.text,
    executionContract: input.executionContract,
    runPolicy: input.runPolicy,
    invocation: input.invocation,
    agents: input.agents,
    selection: input.selection,
    subtask: input.subtask,
    files: input.files?.map((file) => {
      const dataMime = file.uri.match(/^data:([^;,]+)[;,]/i)?.[1]
      const target = URL.canParse(file.uri) ? new URL(file.uri).pathname : (file.name ?? file.uri)
      return {
        ...file,
        mime: dataMime ?? (target.endsWith("/") ? "application/x-directory" : FSUtil.mimeType(target)),
      }
    }),
  })

export const node = makeGlobalNode({
  service: Service,
  layer: layer.pipe(Layer.orDie),
  deps: [
    Database.node,
    AppProcess.node,
    BackgroundJob.node,
    FSUtil.node,
    Global.node,
    EventV2.node,
    ProjectV2.node,
    ProjectDirectories.node,
    SessionExecution.node,
    SessionStore.node,
    SessionLive.node,
    LocationServiceMap.node,
    SessionProjector.node,
  ],
})

function requirementTitle(input: string) {
  const text = input.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim()
  const characters = Array.from(text)
  return characters.length > 64 ? characters.slice(0, 63).join("") + "…" : text
}
