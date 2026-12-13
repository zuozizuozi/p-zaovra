import { SessionV2 } from "@zaovra-ai/core/session"
import { Clock, DateTime, Effect, Stream } from "effect"
import { Config } from "@zaovra-ai/core/config"
import { Database } from "@zaovra-ai/core/database/database"
import { SessionBudget } from "@zaovra-ai/core/session/budget"
import { SessionUsageQuery } from "@zaovra-ai/core/session/usage"
import { Global } from "@zaovra-ai/core/global"
import { Screenshot } from "@zaovra-ai/core/screenshot"
import { ToolOutputStore } from "@zaovra-ai/core/tool-output-store"
import path from "node:path"
import { HttpApiBuilder, HttpApiSchema } from "effect/unstable/httpapi"
import { Api } from "../api"
import { SessionsCursor } from "@zaovra-ai/protocol/groups/session"
import {
  ConflictError,
  InvalidCursorError,
  InvalidRequestError,
  MessageNotFoundError,
  ServiceUnavailableError,
  SessionNotFoundError,
  UnknownError,
} from "@zaovra-ai/protocol/errors"
import { AbsolutePath } from "@zaovra-ai/core/schema"

const DefaultSessionsLimit = 50
const DefaultSessionHistoryLimit = 50

export const SessionHandler = HttpApiBuilder.group(Api, "server.session", (handlers) =>
  Effect.gen(function* () {
    const session = yield* SessionV2.Service
    const global = yield* Global.Service

    return handlers
      .handle(
        "session.screenshot",
        Effect.fn(function* (ctx) {
          const bytes = yield* Effect.tryPromise({
            try: () =>
              Screenshot.read(
                path.join(global.data, ToolOutputStore.MANAGED_DIRECTORY),
                ctx.params.sessionID,
                ctx.params.reference,
              ),
            catch: () =>
              new InvalidRequestError({
                message: "Screenshot unavailable, expired or not owned by this session",
                field: "reference",
              }),
          })
          return { data: bytes.toString("base64"), mime: "image/png" as const }
        }),
      )
      .handle(
        "session.usage",
        Effect.fn(function* (ctx) {
          return { data: yield* session.usage(ctx.query.sessionID, ctx.query.memoryTidy === "separate") }
        }),
      )
      .handle(
        "session.list",
        Effect.fn(function* (ctx) {
          const query =
            ctx.query.cursor !== undefined
              ? yield* SessionsCursor.parse(ctx.query.cursor).pipe(
                  Effect.mapError(() => new InvalidCursorError({ message: "Invalid cursor" })),
                )
              : ctx.query
          const sessions = yield* session.list({
            ...query,
            workspaceID: query.workspace,
            limit: ctx.query.limit ?? DefaultSessionsLimit,
          })
          const first = sessions[0]
          const last = sessions.at(-1)
          return {
            data: sessions,
            cursor: {
              previous: first
                ? SessionsCursor.make({
                    ...query,
                    anchor: {
                      id: first.id,
                      time: DateTime.toEpochMillis(first.time.created),
                      direction: "previous",
                    },
                  })
                : undefined,
              next: last
                ? SessionsCursor.make({
                    ...query,
                    anchor: {
                      id: last.id,
                      time: DateTime.toEpochMillis(last.time.created),
                      direction: "next",
                    },
                  })
                : undefined,
            },
          }
        }),
      )
      .handle(
        "session.create",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.create({
              id: ctx.payload.id,
              budgetMode: ctx.payload.budgetMode,
              budget: ctx.payload.budget,
              agent: ctx.payload.agent,
              model: ctx.payload.model,
              location: ctx.payload.location ?? { directory: AbsolutePath.make(process.cwd()) },
            }),
          }
        }),
      )
      .handle(
        "session.active",
        Effect.fn(function* () {
          return {
            data: Object.fromEntries(
              Array.from(yield* session.active, (sessionID) => [sessionID, { type: "running" as const }]),
            ),
          }
        }),
      )
      .handle(
        "session.execution",
        Effect.fn(function* () {
          const status = yield* session.status
          return { data: { epoch: status.epoch, revision: status.revision, active: Array.from(status.active) } }
        }),
      )
      .handle(
        "session.recover",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session
              .recover({ sessionID: ctx.params.sessionID, ...ctx.payload })
              .pipe(
                Effect.mapError((error) =>
                  error._tag === "Session.NotFoundError"
                    ? new SessionNotFoundError({ sessionID: error.sessionID, message: error.message })
                    : new ConflictError({ message: error.message }),
                ),
              ),
          }
        }),
      )
      .handle(
        "session.budget",
        Effect.fn(function* (ctx) {
          const current = yield* session
            .get(ctx.params.sessionID)
            .pipe(
              Effect.catchTag(
                "Session.NotFoundError",
                (error) => new SessionNotFoundError({ sessionID: error.sessionID, message: error.message }),
              ),
            )
          const config = yield* Config.Service
          const database = yield* Database.Service
          const limits = yield* SessionBudget.read(database.db, config, current.id)
          const usage = yield* SessionUsageQuery.readTotal(current.id)
          return {
            data: {
              limits: {
                ...(limits.limit === undefined ? {} : { tokens: limits.limit }),
                ...(limits.duration === undefined ? {} : { durationMs: limits.duration }),
              },
              used: {
                tokens: usage.total,
                durationMs: Math.max(
                  0,
                  (yield* Clock.currentTimeMillis) - DateTime.toEpochMillis(current.time.created),
                ),
              },
              unreported: usage.unreported,
            },
          }
        }),
      )
      .handle(
        "session.outcome",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session
              .outcome(ctx.params.sessionID)
              .pipe(
                Effect.catchTag(
                  "Session.NotFoundError",
                  (error) => new SessionNotFoundError({ sessionID: error.sessionID, message: error.message }),
                ),
              ),
          }
        }),
      )
      .handle(
        "session.get",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.get(ctx.params.sessionID).pipe(
              Effect.catchTag(
                "Session.NotFoundError",
                (error) =>
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
              ),
            ),
          }
        }),
      )
      .handle(
        "session.switchAgent",
        Effect.fn(function* (ctx) {
          yield* session.switchAgent({ sessionID: ctx.params.sessionID, agent: ctx.payload.agent }).pipe(
            Effect.catchTag("Session.NotFoundError", (error) =>
              Effect.fail(
                new SessionNotFoundError({
                  sessionID: error.sessionID,
                  message: `Session not found: ${error.sessionID}`,
                }),
              ),
            ),
          )
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "session.switchModel",
        Effect.fn(function* (ctx) {
          yield* session.switchModel({ sessionID: ctx.params.sessionID, model: ctx.payload.model }).pipe(
            Effect.catchTag("Session.NotFoundError", (error) =>
              Effect.fail(
                new SessionNotFoundError({
                  sessionID: error.sessionID,
                  message: `Session not found: ${error.sessionID}`,
                }),
              ),
            ),
          )
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "session.prompt",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session
              .prompt({
                sessionID: ctx.params.sessionID,
                id: ctx.payload.id,
                prompt: ctx.payload.prompt,
                delivery: ctx.payload.delivery,
                resume: ctx.payload.resume,
              })
              .pipe(
                Effect.catchTag("Session.NotFoundError", (error) =>
                  Effect.fail(
                    new SessionNotFoundError({
                      sessionID: error.sessionID,
                      message: `Session not found: ${error.sessionID}`,
                    }),
                  ),
                ),
                Effect.catchTag("Session.PromptConflictError", (error) =>
                  Effect.fail(
                    new ConflictError({
                      message: `Prompt message ID conflicts with an existing durable record: ${error.messageID}`,
                      resource: error.messageID,
                    }),
                  ),
                ),
              ),
          }
        }),
      )
      .handle(
        "session.turnDiff",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.turnDiff(ctx.params).pipe(
              Effect.catchTag("Session.NotFoundError", (error) =>
                Effect.fail(
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
                ),
              ),
              Effect.catchTag("Session.MessageNotFoundError", (error) =>
                Effect.fail(
                  new MessageNotFoundError({
                    sessionID: error.sessionID,
                    messageID: error.messageID,
                    message: "User turn not found",
                  }),
                ),
              ),
              Effect.catchTag("Snapshot.Error", () =>
                Effect.fail(
                  new ServiceUnavailableError({
                    service: "session.turnDiff",
                    message: "Recorded changes could not be loaded",
                  }),
                ),
              ),
            ),
          }
        }),
      )
      .handle(
        "session.cancelInput",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.cancelInput({ ...ctx.params, ifMissing: ctx.query.ifMissing }).pipe(
              Effect.catchTag("Session.NotFoundError", (error) =>
                Effect.fail(
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
                ),
              ),
              Effect.catchTag("Session.PromptConflictError", (error) =>
                Effect.fail(
                  new ConflictError({
                    resource: error.messageID,
                    message: "Input is missing or has already entered execution",
                  }),
                ),
              ),
            ),
          }
        }),
      )
      .handle(
        "session.pendingInputs",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.pendingInputs(ctx.params.sessionID).pipe(
              Effect.catchTag("Session.NotFoundError", (error) =>
                Effect.fail(
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
                ),
              ),
            ),
          }
        }),
      )
      .handle(
        "session.shell",
        Effect.fn(function* (ctx) {
          yield* session
            .shell({
              sessionID: ctx.params.sessionID,
              id: ctx.payload.id,
              command: ctx.payload.command,
              resume: ctx.payload.resume,
            })
            .pipe(
              Effect.catchTag("Session.NotFoundError", (error) =>
                Effect.fail(
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
                ),
              ),
              Effect.catchTags({
                "Session.OperationUnavailableError": () =>
                  Effect.fail(
                    new ServiceUnavailableError({
                      message: "A previous shell command has an uncertain completion state",
                      service: "session.shell",
                    }),
                  ),
              }),
            )
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "session.todos",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.todos(ctx.params.sessionID).pipe(
              Effect.catchTag("Session.NotFoundError", (error) =>
                Effect.fail(
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
                ),
              ),
            ),
          }
        }),
      )
      .handle(
        "session.compact",
        Effect.fn(function* (ctx) {
          yield* session.get(ctx.params.sessionID).pipe(
            Effect.catchTag("Session.NotFoundError", (error) =>
              Effect.fail(
                new SessionNotFoundError({
                  sessionID: error.sessionID,
                  message: `Session not found: ${error.sessionID}`,
                }),
              ),
            ),
          )
          const compacted = yield* session.compact({ sessionID: ctx.params.sessionID }).pipe(
            Effect.catch(() =>
              Effect.fail(
                new ServiceUnavailableError({
                  message: "Session compaction could not be completed",
                  service: "session.compact",
                }),
              ),
            ),
          )
          return { data: { compacted } }
        }),
      )
      .handle(
        "session.update",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.update({ sessionID: ctx.params.sessionID, ...ctx.payload }).pipe(
              Effect.catchTag(
                "Session.NotFoundError",
                (error) =>
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
              ),
            ),
          }
        }),
      )
      .handle(
        "session.remove",
        Effect.fn(function* (ctx) {
          yield* session.remove(ctx.params.sessionID).pipe(
            Effect.catchTag(
              "Session.NotFoundError",
              (error) =>
                new SessionNotFoundError({
                  sessionID: error.sessionID,
                  message: `Session not found: ${error.sessionID}`,
                }),
            ),
          )
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "session.wait",
        Effect.fn(function* (ctx) {
          yield* session.get(ctx.params.sessionID).pipe(
            Effect.catchTag("Session.NotFoundError", (error) =>
              Effect.fail(
                new SessionNotFoundError({
                  sessionID: error.sessionID,
                  message: `Session not found: ${error.sessionID}`,
                }),
              ),
            ),
          )
          yield* session.wait(ctx.params.sessionID).pipe(
            Effect.catch(() =>
              Effect.fail(
                new ServiceUnavailableError({
                  message: "Session wait could not be completed",
                  service: "session.wait",
                }),
              ),
            ),
          )
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "session.revert.plan",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.revert.plan(ctx.params).pipe(
              Effect.catchTag(
                "Session.NotFoundError",
                (error) =>
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
              ),
              Effect.catchTag(
                "Session.MessageNotFoundError",
                (error) =>
                  new MessageNotFoundError({
                    sessionID: error.sessionID,
                    messageID: error.messageID,
                    message: `Message not found: ${error.messageID}`,
                  }),
              ),
            ),
          }
        }),
      )
      .handle(
        "session.revert.stage",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.revert.stage({ ...ctx.params, ...ctx.payload }).pipe(
              Effect.catchTag(
                "Session.NotFoundError",
                (error) =>
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
              ),
              Effect.catchTag(
                "Session.MessageNotFoundError",
                (error) =>
                  new MessageNotFoundError({
                    sessionID: error.sessionID,
                    messageID: error.messageID,
                    message: `Message not found: ${error.messageID}`,
                  }),
              ),
              Effect.catchTag(
                "Session.RevertPlanChangedError",
                () =>
                  new ConflictError({
                    message: "The restore plan changed. Preview it again before confirming.",
                    resource: "revert-plan",
                  }),
              ),
              Effect.catchTag("Snapshot.Error", (error) => {
                const ref = `err_${crypto.randomUUID().slice(0, 8)}`
                return Effect.logError("failed to stage session revert", { cause: error }).pipe(
                  Effect.andThen(
                    Effect.fail(
                      new UnknownError({
                        message: error.message,
                        ref,
                      }),
                    ),
                  ),
                )
              }),
            ),
          }
        }),
      )
      .handle(
        "session.revert.clear",
        Effect.fn(function* (ctx) {
          yield* session.revert.clear(ctx.params.sessionID).pipe(
            Effect.catchTag(
              "Session.NotFoundError",
              (error) =>
                new SessionNotFoundError({
                  sessionID: error.sessionID,
                  message: `Session not found: ${error.sessionID}`,
                }),
            ),
            Effect.catchTag("Snapshot.Error", (error) => {
              const ref = `err_${crypto.randomUUID().slice(0, 8)}`
              return Effect.logError("failed to clear session revert", { cause: error }).pipe(
                Effect.andThen(
                  Effect.fail(
                    new UnknownError({
                      message: error.message,
                      ref,
                    }),
                  ),
                ),
              )
            }),
          )
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "session.revert.commit",
        Effect.fn(function* (ctx) {
          yield* session.revert.commit(ctx.params.sessionID).pipe(
            Effect.catchTag(
              "Session.NotFoundError",
              (error) =>
                new SessionNotFoundError({
                  sessionID: error.sessionID,
                  message: `Session not found: ${error.sessionID}`,
                }),
            ),
          )
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "session.context",
        Effect.fn(function* (ctx) {
          return {
            data: yield* session.context(ctx.params.sessionID).pipe(
              Effect.catchTag("Session.NotFoundError", (error) =>
                Effect.fail(
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
                ),
              ),
              Effect.catchTag("Session.MessageDecodeError", (error) => {
                const ref = `err_${crypto.randomUUID().slice(0, 8)}`
                return Effect.logError("failed to decode session message").pipe(
                  Effect.annotateLogs({ ref, sessionID: error.sessionID, messageID: error.messageID }),
                  Effect.andThen(
                    Effect.fail(
                      new UnknownError({ message: "Unexpected server error. Check server logs for details.", ref }),
                    ),
                  ),
                )
              }),
            ),
          }
        }),
      )
      .handle(
        "session.history",
        Effect.fn(function* (ctx) {
          return yield* session
            .history({
              sessionID: ctx.params.sessionID,
              after: ctx.query.after,
              limit: ctx.query.limit ?? DefaultSessionHistoryLimit,
            })
            .pipe(
              Effect.map((page) => ({
                data: page.events,
                hasMore: page.hasMore,
              })),
              Effect.catchTag(
                "Session.NotFoundError",
                (error) =>
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
              ),
            )
        }),
      )
      .handle(
        "session.events",
        Effect.fn((ctx) =>
          Effect.succeed(
            session.events({ sessionID: ctx.params.sessionID, after: ctx.query.after }).pipe(Stream.orDie),
          ),
        ),
      )
      .handle(
        "session.interrupt",
        Effect.fn(function* (ctx) {
          yield* session.interrupt(ctx.params.sessionID)
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "session.message",
        Effect.fn(function* (ctx) {
          const message = yield* session.message(ctx.params)
          if (message) return { data: message }
          return yield* new MessageNotFoundError({
            sessionID: ctx.params.sessionID,
            messageID: ctx.params.messageID,
            message: `Message not found: ${ctx.params.messageID}`,
          })
        }),
      )
  }),
)
