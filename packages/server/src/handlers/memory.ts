import { createHash } from "node:crypto"
import { Config } from "@zaovra-ai/core/config"
import { Database } from "@zaovra-ai/core/database/database"
import { waitForReadiness } from "../location"
import { MemoryTidyExecution } from "@zaovra-ai/core/memory/tidy-execution"
import { Location } from "@zaovra-ai/core/location"
import { MemoryStore } from "@zaovra-ai/core/memory/store"
import { MemoryPages } from "@zaovra-ai/core/memory/pages"
import { MemoryTidy } from "@zaovra-ai/core/memory/tidy"
import { MemoryNoteConflict, MemoryPageError, MemoryTidyError } from "@zaovra-ai/protocol/groups/memory"
import { Memory } from "@zaovra-ai/schema/memory"
import { Context, Effect, Layer } from "effect"
import { MemoryTidyStore } from "@zaovra-ai/core/memory/tidy-store"
import { MemoryTidyTasks } from "@zaovra-ai/core/memory/tidy-tasks"
import { SessionV2 } from "@zaovra-ai/core/session"
import { HttpApiBuilder, HttpApiSchema } from "effect/unstable/httpapi"
import { Api } from "../api"

const scope = (layer: "project" | "user" | undefined) =>
  layer === "user"
    ? Effect.succeed(Memory.Scope.user)
    : Location.Service.use((location) =>
        MemoryStore.Service.use((store) =>
          store.scope({ project: location.project.id, directory: location.directory }),
        ),
      )

// Only IDs and monotonic revisions participate. Reordering a list or changing
// the other layer cannot invalidate a confirmation, even within a single ms.
function listVersion(layer: Memory.Scope, notes: readonly Memory.Note[]) {
  const entries = notes
    .map((note) => [note.id, note.fileRevision ?? 0] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return createHash("sha256")
    .update(JSON.stringify([layer, entries]))
    .digest("hex")
}

const changeNote = Effect.fn("Memory.changeNote")(function* <A>(
  store: MemoryStore.Interface,
  layer: Memory.Scope,
  expected: string | undefined,
  change: Effect.Effect<A>,
  id?: Memory.ID,
) {
  // Legacy clients omit the precondition. With it, hold the same write
  // transaction over the comparison and the store's mutation (a savepoint).
  if (expected === undefined) return yield* change
  const { db } = yield* Database.Service
  const result = yield* db
    .transaction(
      () =>
        Effect.gen(function* () {
          if (id) {
            const note = yield* store.get(id)
            if (note?.scope !== layer || String(note.fileRevision ?? 0) !== expected) return
          } else if (listVersion(layer, yield* store.list(layer)) !== expected) return
          return { value: yield* change }
        }),
      { behavior: "immediate" },
    )
    .pipe(Effect.orDie)
  if (!result)
    return yield* new MemoryNoteConflict({ message: "Memory changed. Review the current notes and try again." })
  return result.value
})

export const MemoryHandler = HttpApiBuilder.group(Api, "server.memory", (handlers) =>
  Effect.gen(function* () {
    // Keep task ownership global. A Location graph cannot depend on SessionV2,
    // which itself resolves that graph when a Session drain starts.
    const context = yield* Effect.context<
      MemoryStore.Service | MemoryTidyStore.Service | MemoryTidyTasks.Service | SessionV2.Service
    >()
    const tidyLayer = MemoryTidy.layer.pipe(
      Layer.provide(
        Layer.succeedContext(
          Context.pick(
            MemoryStore.Service,
            MemoryTidyStore.Service,
            MemoryTidyTasks.Service,
            SessionV2.Service,
          )(context),
        ),
      ),
    )
    return handlers
      .handle(
        "memory.listPages",
        Effect.fn(function* (ctx) {
          const pages = yield* MemoryPages.Service
          return { data: yield* pages.list(yield* scope(ctx.query.layer)) }
        }),
      )
      .handle(
        "memory.getPage",
        Effect.fn(function* (ctx) {
          const pages = yield* MemoryPages.Service
          return { data: (yield* pages.get(yield* scope(ctx.query.layer), ctx.params.id)) ?? null }
        }),
      )
      .handle(
        "memory.updatePage",
        Effect.fn(function* (ctx) {
          const pages = yield* MemoryPages.Service
          return {
            data: yield* pages
              .edit(yield* scope(ctx.query.layer), ctx.params.id, ctx.payload)
              .pipe(
                Effect.mapError(
                  (error) =>
                    new MemoryPageError({ reason: error.reason, message: `Page was not updated: ${error.reason}` }),
                ),
              ),
          }
        }),
      )
      .handle(
        "memory.removePage",
        Effect.fn(function* (ctx) {
          const pages = yield* MemoryPages.Service
          yield* pages.remove(yield* scope(ctx.query.layer), ctx.params.id)
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "memory.prepareTidy",
        Effect.fn(function* (ctx) {
          yield* waitForReadiness("catalog")
          const tidy = yield* MemoryTidy.Service
          return {
            data: taskView(
              yield* tidy
                .prepare(ctx.payload, yield* MemoryTidyExecution.supportsSelection(ctx.payload.model))
                .pipe(Effect.mapError(tidyError)),
            ),
          }
        }, Effect.provide(tidyLayer)),
      )
      .handle(
        "memory.listTidy",
        Effect.fn(function* (ctx) {
          const tidy = yield* MemoryTidy.Service
          return { data: (yield* tidy.list(ctx.query.layer)).map(taskView) }
        }, Effect.provide(tidyLayer)),
      )
      .handle(
        "memory.getTidy",
        Effect.fn(function* (ctx) {
          const tidy = yield* MemoryTidy.Service
          return { data: taskView(yield* tidy.get(ctx.params.id, ctx.query.layer).pipe(Effect.mapError(tidyError))) }
        }, Effect.provide(tidyLayer)),
      )
      .handle(
        "memory.startTidy",
        Effect.fn(function* (ctx) {
          const tidy = yield* MemoryTidy.Service
          const { checkpoint, resumeTokens } = ctx.query
          if (!checkpoint && resumeTokens !== undefined) return yield* tidyError({ reason: "invalid" })
          const resume = checkpoint ? { checkpoint, tokens: resumeTokens } : undefined
          return {
            data: taskView(yield* tidy.start(ctx.params.id, ctx.query.layer, resume).pipe(Effect.mapError(tidyError))),
          }
        }, Effect.provide(tidyLayer)),
      )
      .handle(
        "memory.cancelTidy",
        Effect.fn(function* (ctx) {
          const tidy = yield* MemoryTidy.Service
          return { data: taskView(yield* tidy.cancel(ctx.params.id, ctx.query.layer).pipe(Effect.mapError(tidyError))) }
        }, Effect.provide(tidyLayer)),
      )
      .handle(
        "memory.refreshContext",
        Effect.fn(function* () {
          const config = yield* Config.Service
          const options = Config.latest(yield* config.entries(), "memory")
          if (options?.enabled !== true || (options.index?.enabled === false && options.taskSearch === false))
            return { accepted: false }
          const store = yield* MemoryStore.Service
          return { accepted: yield* store.refreshContext(yield* scope("project")) }
        }),
      )
      .handle(
        "memory.recovery",
        Effect.fn(function* () {
          const store = yield* MemoryStore.Service
          const location = yield* Location.Service
          return { data: yield* store.recovery({ project: location.project.id, directory: location.directory }) }
        }),
      )
      .handle(
        "memory.resolveRecovery",
        Effect.fn(function* (ctx) {
          const store = yield* MemoryStore.Service
          const location = yield* Location.Service
          const place = { project: location.project.id, directory: location.directory }
          const accepted = yield* store.resolveRecovery(place, ctx.payload)
          return { accepted, data: yield* store.recovery(place) }
        }),
      )
      .handle(
        "memory.list",
        Effect.fn(function* (ctx) {
          const store = yield* MemoryStore.Service
          const layer = yield* scope(ctx.query.layer)
          const data = yield* store.list(layer)
          return { data, version: listVersion(layer, data) }
        }),
      )
      .handle(
        "memory.create",
        Effect.fn(function* (ctx) {
          const store = yield* MemoryStore.Service
          const note = yield* store.write({
            scope: yield* scope(ctx.payload.layer),
            kind: ctx.payload.kind,
            text: ctx.payload.text,
            origin: "user",
            status: "verified",
            verification: "written by the user",
          })
          return { data: note ?? null }
        }),
      )
      .handle(
        "memory.update",
        Effect.fn(function* (ctx) {
          const store = yield* MemoryStore.Service
          const layer = yield* scope(ctx.query.layer)
          const note = yield* changeNote(
            store,
            layer,
            ctx.query.expected,
            store.edit(ctx.params.id, ctx.payload, layer),
            ctx.params.id,
          )
          return { data: note ?? null }
        }),
      )
      .handle(
        "memory.remove",
        Effect.fn(function* (ctx) {
          const store = yield* MemoryStore.Service
          const layer = yield* scope(ctx.query.layer)
          yield* changeNote(store, layer, ctx.query.expected, store.remove(ctx.params.id, layer), ctx.params.id)
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "memory.clear",
        Effect.fn(function* (ctx) {
          const store = yield* MemoryStore.Service
          // Clearing notes invalidates their sources. Pages, including user edits,
          // have their own explicit deletion action.
          const layer = yield* scope(ctx.query.layer)
          yield* changeNote(store, layer, ctx.query.expected, store.clear(layer))
          return HttpApiSchema.NoContent.make()
        }),
      )
  }),
)

function taskView(view: MemoryTidy.View): Memory.TidyTask {
  return {
    id: view.run.id,
    requestID: view.run.request_id,
    sessionID: view.run.session_id,
    layer: view.run.scope === Memory.Scope.user ? "user" : "project",
    directory: view.run.directory,
    model: view.run.model,
    tokens: view.run.token_limit,
    dailyTokens: view.run.daily_limit,
    state: view.run.state,
    ...(view.run.state === "active" && view.run.budget_pause ? { budgetPause: view.run.budget_pause } : {}),
    ...(view.run.budget_resume ? { resumedTokenLimit: view.run.budget_resume.tokens } : {}),
    executing: view.executing,
    usage: view.usage,
    time: { created: view.run.time_created, finished: view.run.time_finished },
  }
}

function tidyError(error: { reason: MemoryTidyError["reason"] }) {
  const messages = {
    count: "这条线路尚未通过整理输入计数验证。",
    invalid: "整理请求或预算无效。",
    conflict: "同一次确认的参数已改变，请重新确认。",
    unauthorized: "整理授权已失效；请检查记忆开关、目录、模型及旧资料恢复状态。",
    limit: "整理预算不足，未发送新请求。",
    duplicate: "该整理尝试已经处理。",
    missing: "当前范围没有此整理任务。",
    busy: "此范围已有整理任务，或存储正忙；请查看现有任务后重试。",
  }
  return new MemoryTidyError({ reason: error.reason, message: messages[error.reason] })
}
