import { describe, expect } from "bun:test"
import { Cause, DateTime, Effect, Fiber, Layer, Stream } from "effect"
import { asc, eq } from "drizzle-orm"
import { Database } from "@zaovra-ai/core/database/database"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { EventV2 } from "@zaovra-ai/core/event"
import { EventTable } from "@zaovra-ai/core/event/sql"
import { SessionEvent } from "@zaovra-ai/core/session/event"
import { Project } from "@zaovra-ai/core/project"
import { ProjectTable } from "@zaovra-ai/core/project/sql"
import { AbsolutePath, RelativePath } from "@zaovra-ai/core/schema"
import { SessionTurnDiff } from "@zaovra-ai/core/session/turn-diff"
import { Model } from "@zaovra-ai/schema/model"
import { Provider } from "@zaovra-ai/schema/provider"
import { Snapshot } from "@zaovra-ai/core/snapshot"
import { SessionV2 } from "@zaovra-ai/core/session"
import { AgentV2 } from "@zaovra-ai/core/agent"
import { Prompt } from "@zaovra-ai/core/session/prompt"
import { SessionMessage } from "@zaovra-ai/core/session/message"
import { SessionProjector } from "@zaovra-ai/core/session/projector"
import { SessionExecution } from "@zaovra-ai/core/session/execution"
import { SessionInput } from "@zaovra-ai/core/session/input"
import { SessionOutcome } from "@zaovra-ai/core/session/outcome"
import { ExecutionContext } from "@zaovra-ai/core/session/execution-context"
import { SessionInputTable, SessionMessageTable, SessionTable } from "@zaovra-ai/core/session/sql"
import { SessionStore } from "@zaovra-ai/core/session/store"
import { testEffect } from "./lib/effect"

const executionCalls: SessionV2.ID[] = []
const interruptCalls: SessionV2.ID[] = []
const wakeCalls: SessionV2.ID[] = []
const activeSessions = new Set<SessionV2.ID>()
const execution = Layer.succeed(
  SessionExecution.Service,
  SessionExecution.Service.of({
    active: Effect.sync(() => new Set(activeSessions)),
    resume: (sessionID) =>
      Effect.sync(() => {
        executionCalls.push(sessionID)
      }),
    interrupt: (sessionID, cleanup) =>
      Effect.sync(() => {
        interruptCalls.push(sessionID)
      }).pipe(Effect.andThen(cleanup ?? Effect.void)),
    wake: (sessionID) =>
      Effect.sync(() => {
        wakeCalls.push(sessionID)
      }),
  }),
)
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, EventV2.node, SessionProjector.node, SessionStore.node, SessionV2.node]),
    [[SessionExecution.node, execution]],
  ),
)
const sessionID = SessionV2.ID.make("ses_prompt_test")
const messageID = SessionMessage.ID.create()

const setup = Effect.gen(function* () {
  const { db } = yield* Database.Service
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* db
    .insert(SessionTable)
    .values({
      id: sessionID,
      project_id: Project.ID.global,
      slug: "test",
      directory: "/project",
      title: "test",
      version: "test",
    })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
})

const admitted = (id: SessionMessage.ID) => Database.Service.use(({ db }) => SessionInput.find(db, id))
const admittedCount = Database.Service.use(({ db }) =>
  db
    .select()
    .from(SessionInputTable)
    .all()
    .pipe(
      Effect.orDie,
      Effect.map((rows) => rows.length),
    ),
)
const eventCount = (type: string) =>
  Database.Service.use(({ db }) =>
    db
      .select()
      .from(EventTable)
      .where(eq(EventTable.type, type))
      .all()
      .pipe(
        Effect.orDie,
        Effect.map((rows) => rows.length),
      ),
  )

describe("SessionV2.prompt", () => {
  for (const pending of [false, true]) {
    it.effect(
      `S1 completion promotion cancels old task notifications when new steer is ${pending ? "pending" : "promoted"}`,
      () =>
        Effect.gen(function* () {
          yield* setup
          const database = yield* Database.Service
          const events = yield* EventV2.Service
          const sessions = yield* SessionV2.Service
          const store = yield* SessionStore.Service
          const original = yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Task A" }), resume: false })
          yield* SessionInput.promoteSteers(database.db, events, sessionID, original.admittedSeq)
          const notifications = yield* Effect.forEach(["one", "two"], (jobID) =>
            SessionInput.admit(database.db, events, {
              id: SessionMessage.ID.create(),
              sessionID,
              prompt: Prompt.make({ text: "Continue Task A" }),
              delivery: "queue",
              completion: { type: "bash-completion", sourceMessageID: original.id, jobID },
            }),
          )
          const next = yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Task B" }), resume: false })
          if (!pending) yield* SessionInput.promoteSteers(database.db, events, sessionID, next.admittedSeq)
          expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(pending)
          expect(SessionOutcome.requested(yield* store.context(sessionID)).sourceMessageID).toBe(next.id)
          expect(
            (yield* store.context(sessionID)).some((message) => notifications.some((input) => input.id === message.id)),
          ).toBe(false)
          for (const input of notifications) {
            expect((yield* SessionInput.find(database.db, input.id))?.cancelledSeq).toBeDefined()
            expect((yield* SessionInput.find(database.db, input.id))?.promotedSeq).toBeUndefined()
          }
          expect(yield* SessionInput.pending(database.db, sessionID)).toEqual([])
        }),
    )
  }

  it.effect("S1 concurrent expired completion promotions cancel once without corrupting task B", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const sessions = yield* SessionV2.Service
      const store = yield* SessionStore.Service
      const original = yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Task A" }), resume: false })
      yield* SessionInput.promoteSteers(database.db, events, sessionID, original.admittedSeq)
      const notification = yield* SessionInput.admit(database.db, events, {
        id: SessionMessage.ID.create(),
        sessionID,
        prompt: Prompt.make({ text: "Continue A" }),
        delivery: "queue",
        completion: { type: "bash-completion", sourceMessageID: original.id, jobID: "job" },
      })
      const next = yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Task B" }), resume: false })
      yield* SessionInput.promoteSteers(database.db, events, sessionID, next.admittedSeq)
      expect(
        yield* Effect.all(
          [
            SessionInput.promoteNextQueued(database.db, events, sessionID),
            SessionInput.promoteNextQueued(database.db, events, sessionID),
          ],
          { concurrency: "unbounded" },
        ),
      ).toEqual([false, false])
      expect((yield* SessionInput.find(database.db, notification.id))?.cancelledSeq).toBeDefined()
      expect(yield* eventCount(EventV2.versionedType(SessionEvent.PromptCancelled.type, 1))).toBe(1)
      expect(SessionOutcome.requested(yield* store.context(sessionID)).sourceMessageID).toBe(next.id)
    }),
  )

  it.effect("S1 multiple completions survive explicit continuation with the same task root", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const sessions = yield* SessionV2.Service
      const store = yield* SessionStore.Service
      const original = yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Task A" }), resume: false })
      yield* SessionInput.promoteSteers(database.db, events, sessionID, original.admittedSeq)
      for (const jobID of ["one", "two"])
        yield* SessionInput.admit(database.db, events, {
          id: SessionMessage.ID.create(),
          sessionID,
          prompt: Prompt.make({ text: "Continue Task A" }),
          delivery: "queue",
          completion: { type: "bash-completion", sourceMessageID: original.id, jobID },
        })
      yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(true)
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(true)
      const history = yield* store.context(sessionID)
      expect(history.filter((message) => message.type === "synthetic" && message.completion)).toHaveLength(2)
      expect(SessionOutcome.requested(history).sourceMessageID).toBe(original.id)
    }),
  )
  it.effect("a promoted completion names the turn of its source, not the newest turn", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const sessions = yield* SessionV2.Service
      const original = yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Task A" }), resume: false })
      yield* SessionInput.promoteSteers(database.db, events, sessionID, original.admittedSeq)
      const notice = yield* SessionInput.admit(database.db, events, {
        id: SessionMessage.ID.create(),
        sessionID,
        prompt: Prompt.make({ text: "Continue Task A" }),
        delivery: "queue",
        completion: { type: "bash-completion", sourceMessageID: original.id, jobID: "job" },
      })
      // The user says "continue": a newer turn of the same task.
      const next = yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      yield* SessionInput.promoteSteers(database.db, events, sessionID, next.admittedSeq)
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(true)
      const messages = yield* sessions.messages({ sessionID, order: "asc" })
      expect(messages.map((message) => [message.id, message.turn])).toEqual([
        [original.id, original.id],
        [next.id, next.id],
        [notice.id, original.id],
      ])
      // The event itself carries the turn, for readers that do not hold the source message.
      const promoted = yield* database.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.type, EventV2.versionedType(SessionEvent.Prompted.type, 1)))
        .orderBy(asc(EventTable.seq))
        .all()
        .pipe(Effect.orDie)
      expect(promoted.map((event) => event.data.turn)).toEqual([undefined, undefined, original.id])
    }),
  )

  it.effect("S1 host completion preserves original clauses, authorization and durable evidence", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const sessions = yield* SessionV2.Service
      const store = yield* SessionStore.Service
      const original = yield* sessions.prompt({
        sessionID,
        prompt: Prompt.make({
          text: "实现首页；添加交互；验证空输入。",
          executionContract: { version: 1, samples: ["one"] },
        }),
        resume: false,
      })
      yield* SessionInput.promoteNextQueued(database.db, events, sessionID)
      yield* SessionInput.promoteSteers(database.db, events, sessionID, original.admittedSeq)
      const shellID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Shell.Started, {
        sessionID,
        messageID: shellID,
        callID: "existing-evidence",
        command: "original command",
        timestamp: yield* DateTime.now,
      })
      yield* events.publish(SessionEvent.Shell.Ended, {
        sessionID,
        callID: "existing-evidence",
        output: "already done",
        timestamp: yield* DateTime.now,
      })
      const before = yield* store.context(sessionID)
      const completion = { type: "bash-completion" as const, sourceMessageID: original.id, jobID: shellID }
      const notification = yield* SessionInput.admit(database.db, events, {
        id: SessionMessage.ID.create(),
        sessionID,
        prompt: Prompt.make({ text: "Read the existing result; do not rerun." }),
        delivery: "queue",
        completion,
      })
      expect((yield* SessionInput.find(database.db, notification.id))?.completion).toEqual(completion)
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(true)
      const after = yield* store.context(sessionID)
      expect(after.at(-1)).toMatchObject({ type: "synthetic", completion })
      expect(SessionOutcome.requested(after)).toEqual(SessionOutcome.requested(before))
      expect(SessionOutcome.requested(after).sourceMessageID).toBe(original.id)
      expect(SessionOutcome.requested(after).clauses).toHaveLength(3)
      expect(SessionOutcome.acceptanceHistory(after).some((message) => message.id === shellID)).toBe(true)
      expect(ExecutionContext.approved(after)).toEqual(ExecutionContext.approved(before))
      const recorded = yield* database.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, sessionID))
        .orderBy(asc(EventTable.seq))
        .all()
        .pipe(Effect.orDie)
      yield* events.remove(sessionID)
      yield* database.db
        .delete(SessionMessageTable)
        .where(eq(SessionMessageTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* database.db
        .delete(SessionInputTable)
        .where(eq(SessionInputTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* events.replayAll(
        recorded.map((row) => ({
          id: row.id,
          type: row.type,
          data: row.data,
          aggregateID: row.aggregate_id,
          seq: row.seq,
        })),
      )
      const replayed = yield* store.context(sessionID)
      expect(replayed.at(-1)).toMatchObject({ type: "synthetic", completion })
      expect(SessionOutcome.requested(replayed)).toEqual(SessionOutcome.requested(before))
      expect(SessionInput.equivalent(notification, { sessionID, prompt: notification.prompt, delivery: "queue" })).toBe(
        false,
      )
      const next = yield* sessions.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Build a different task" }),
        resume: false,
      })
      yield* SessionInput.promoteSteers(database.db, events, sessionID, next.admittedSeq)
      expect(SessionOutcome.requested(yield* store.context(sessionID)).sourceMessageID).toBe(next.id)
      expect(
        SessionOutcome.acceptanceHistory(yield* store.context(sessionID)).some((message) => message.id === shellID),
      ).toBe(false)
    }),
  )
  it.effect("titles the first admitted requirement once without running a model", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      const session = yield* SessionV2.Service
      yield* database.db
        .update(SessionTable)
        .set({ title: "New session - 2026-10-05T00:00:00.000Z" })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const prompt = Prompt.make({ text: "  修复\n图片处理器  " })
      const input = yield* session.prompt({ sessionID, prompt, resume: false })
      expect((yield* session.get(sessionID)).title).toBe("修复 图片处理器")
      yield* session.prompt({ sessionID, id: input.id, prompt, resume: false })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "第二条需求" }), resume: false })
      expect((yield* session.get(sessionID)).title).toBe("修复 图片处理器")
      expect(yield* eventCount(EventV2.versionedType(SessionEvent.Updated.type, 1))).toBe(1)
    }),
  )
  it.effect("respects explicit renames even when they look like a default title", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const title = "New session - 2026-10-05T00:00:00.000Z"
      yield* session.update({ sessionID, title })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "不要覆盖标题" }), resume: false })
      expect((yield* session.get(sessionID)).title).toBe(title)
    }),
  )
  it.effect("keeps a concurrent manual rename over automatic naming", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      const session = yield* SessionV2.Service
      yield* database.db
        .update(SessionTable)
        .set({ title: "New session - 2026-10-05T00:00:00.000Z" })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* Effect.all(
        [
          session.prompt({ sessionID, prompt: Prompt.make({ text: "自动名称" }), resume: false }),
          session.update({ sessionID, title: "我的名称" }),
        ],
        { concurrency: "unbounded" },
      )
      expect((yield* session.get(sessionID)).title).toBe("我的名称")
    }),
  )

  it.effect("backfills imported history from its first requirement once and replays the title", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const title = "New session - 2026-10-05T00:00:00.000Z"
      yield* database.db
        .update(SessionTable)
        .set({ title })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* events.publish(SessionEvent.Prompted, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: yield* DateTime.now,
        prompt: Prompt.make({ text: "Original imported requirement" }),
        delivery: "steer",
      })
      yield* database.db
        .delete(SessionInputTable)
        .where(eq(SessionInputTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Later requirement" }), resume: false })
      expect((yield* session.get(sessionID)).title).toBe("Original imported requirement")
      expect((yield* session.list()).find((item) => item.id === sessionID)?.title).toBe("Original imported requirement")
      expect(yield* eventCount(EventV2.versionedType(SessionEvent.Updated.type, 1))).toBe(1)
      const recorded = yield* database.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, sessionID))
        .orderBy(asc(EventTable.seq))
        .all()
        .pipe(Effect.orDie)
      yield* events.remove(sessionID)
      yield* database.db
        .delete(SessionInputTable)
        .where(eq(SessionInputTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* database.db
        .delete(SessionMessageTable)
        .where(eq(SessionMessageTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* database.db
        .update(SessionTable)
        .set({ title })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* events.replayAll(
        recorded.map((event) => ({
          id: event.id,
          aggregateID: event.aggregate_id,
          seq: event.seq,
          type: event.type,
          data: event.data,
        })),
      )
      expect((yield* session.get(sessionID)).title).toBe("Original imported requirement")
    }),
  )

  for (const scenario of [
    {
      name: "uses the original command invocation",
      prompt: Prompt.make({ text: "expanded system instructions", invocation: "/review src" }),
      title: "/review src",
    },
    {
      name: "bounds Unicode titles without splitting characters",
      prompt: Prompt.make({ text: "😀".repeat(80) }),
      title: "😀".repeat(63) + "…",
    },
    {
      name: "leaves attachment-only prompts unnamed",
      prompt: Prompt.make({ text: "  " }),
      title: "New session - 2026-10-05T00:00:00.000Z",
    },
  ]) {
    it.effect(scenario.name, () =>
      Effect.gen(function* () {
        yield* setup
        const database = yield* Database.Service
        const session = yield* SessionV2.Service
        yield* database.db
          .update(SessionTable)
          .set({ title: "New session - 2026-10-05T00:00:00.000Z" })
          .where(eq(SessionTable.id, sessionID))
          .run()
          .pipe(Effect.orDie)
        yield* session.prompt({ sessionID, prompt: scenario.prompt, resume: false })
        expect((yield* session.get(sessionID)).title).toBe(scenario.title)
      }),
    )
  }

  it.effect("applies a queued input's model and agent only when it is promoted", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const before = yield* session.get(sessionID)
      const selection = {
        agent: "plan",
        model: { id: Model.ID.make("queued-model"), providerID: Provider.ID.make("queued-provider") },
      }
      const input = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Later", selection }),
        delivery: "queue",
        resume: false,
      })
      expect((yield* session.get(sessionID)).model).toEqual(before.model)
      expect((yield* session.get(sessionID)).agent).toEqual(before.agent)
      expect((yield* session.pendingInputs(sessionID))[0].prompt.selection).toEqual(selection)
      const conflict = yield* session
        .prompt({
          id: input.id,
          sessionID,
          prompt: Prompt.make({ text: "Later", selection: { ...selection, agent: "build" } }),
          delivery: "queue",
          resume: false,
        })
        .pipe(Effect.flip)
      expect(conflict._tag).toBe("Session.PromptConflictError")
      const beforePromotion = yield* DateTime.now
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(true)
      expect((yield* session.get(sessionID)).model).toMatchObject(selection.model)
      expect((yield* session.get(sessionID)).agent).toBe(AgentV2.ID.make("plan"))
      const messages = yield* session.messages({ sessionID })
      expect(messages[0].type === "user" && messages[0].selection).toEqual(selection)
      const message = messages[0]
      if (message.type !== "user" || !message.time.promoted) throw new Error("missing promotion time")
      expect(DateTime.toEpochMillis(message.time.created)).toBe(DateTime.toEpochMillis(input.timeCreated))
      expect(DateTime.toEpochMillis(message.time.promoted)).toBeGreaterThanOrEqual(
        DateTime.toEpochMillis(beforePromotion),
      )
      const retry = yield* session.prompt({
        id: input.id,
        sessionID,
        prompt: Prompt.make({ text: "Later", selection }),
        delivery: "queue",
        resume: false,
      })
      expect(retry.id).toBe(input.id)
      expect(yield* session.messages({ sessionID })).toEqual(messages)
    }),
  )

  it.effect("plans changes from persisted snapshots within exactly one user turn", () =>
    Effect.gen(function* () {
      yield* setup
      const events = yield* EventV2.Service
      const timestamp = yield* DateTime.now
      const first = SessionMessage.ID.create()
      const next = SessionMessage.ID.create()
      for (const turn of [
        { id: first, snapshots: ["before", "middle", "after"] },
        { id: next, snapshots: ["later-before", "later-after"] },
      ]) {
        yield* events.publish(SessionEvent.Prompted, {
          sessionID,
          timestamp,
          messageID: turn.id,
          prompt: Prompt.make({ text: "Edit" }),
          delivery: "steer",
        })
        for (let index = 1; index < turn.snapshots.length; index++) {
          const assistantMessageID = SessionMessage.ID.create()
          yield* events.publish(SessionEvent.Step.Started, {
            sessionID,
            timestamp,
            assistantMessageID,
            agent: "build",
            model: { id: Model.ID.make("test"), providerID: Provider.ID.make("test") },
            snapshot: turn.snapshots[index - 1],
          })
          yield* events.publish(SessionEvent.Step.Ended, {
            sessionID,
            timestamp,
            assistantMessageID,
            finish: "stop",
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            snapshot: turn.snapshots[index],
            files: [RelativePath.make(turn.id === first ? "first.txt" : "next.txt")],
          })
        }
      }
      expect(yield* SessionTurnDiff.plan({ sessionID, messageID: first })).toEqual({
        from: Snapshot.ID.make("before"),
        to: Snapshot.ID.make("after"),
        paths: [RelativePath.make("first.txt")],
      })
      expect(yield* SessionTurnDiff.plan({ sessionID, messageID: next })).toEqual({
        from: Snapshot.ID.make("later-before"),
        to: Snapshot.ID.make("later-after"),
        paths: [RelativePath.make("next.txt")],
      })
      const error = yield* SessionTurnDiff.plan({ sessionID, messageID: SessionMessage.ID.create() }).pipe(Effect.flip)
      expect(error._tag).toBe("Session.MessageNotFoundError")
    }),
  )

  it.effect("cancels pending input durably without allowing an old retry to wake it", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const input = {
        sessionID,
        id: SessionMessage.ID.create(),
        prompt: Prompt.make({ text: "Queued work" }),
        delivery: "queue" as const,
        resume: false,
      }
      yield* session.prompt(input)
      const cancelled = yield* session.cancelInput({ sessionID, messageID: input.id })
      expect(cancelled.cancelledSeq).toBeDefined()
      expect(yield* session.pendingInputs(sessionID)).toEqual([])
      expect(yield* session.cancelInput({ sessionID, messageID: input.id })).toEqual(cancelled)
      wakeCalls.length = 0
      expect(yield* session.prompt({ ...input, resume: true })).toEqual(cancelled)
      expect(wakeCalls).toEqual([])
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(false)
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* eventCount(EventV2.versionedType(SessionEvent.PromptCancelled.type, 1))).toBe(1)
    }),
  )

  it.effect("cancels an uncertain ID without admitting a draft or waking a running session", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const messageID = SessionMessage.ID.create()
      const input = { sessionID, messageID }
      wakeCalls.length = 0
      expect((yield* session.cancelInput(input).pipe(Effect.flip))._tag).toBe("Session.PromptConflictError")
      expect(yield* admitted(messageID)).toBeUndefined()
      const cancelled = yield* session.cancelInput({ ...input, ifMissing: "reserve" })
      expect(cancelled.id).toBe(messageID)
      expect(cancelled.cancelledSeq).toBe(cancelled.admittedSeq)
      expect(cancelled.prompt.text).toBe("")
      expect(yield* session.cancelInput(input)).toEqual(cancelled)
      expect(yield* session.pendingInputs(sessionID)).toEqual([])
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(false)
      for (const delivery of ["queue", "steer"] as const) {
        const late = yield* session
          .prompt({ sessionID, id: messageID, delivery, prompt: Prompt.make({ text: "late body" }) })
          .pipe(Effect.flip)
        expect(late._tag).toBe("Session.PromptConflictError")
      }
      expect(yield* eventCount(EventV2.versionedType(SessionEvent.PromptAdmitted.type, 1))).toBe(0)
      expect(yield* eventCount(EventV2.versionedType(SessionEvent.PromptCancelled.type, 1))).toBe(1)
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("keeps simultaneous reservations and late admissions out of the inbox", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      yield* database.db
        .update(SessionTable)
        .set({ title: "New session - 2026-10-05T00:00:00.000Z" })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const id = SessionMessage.ID.create()
      const cancel = session.cancelInput({ sessionID, messageID: id, ifMissing: "reserve" })
      const [first, second] = yield* Effect.all([cancel, cancel], { concurrency: "unbounded" })
      expect(first).toEqual(second)
      expect(yield* eventCount(EventV2.versionedType(SessionEvent.PromptCancelled.type, 1))).toBe(1)
      const prompt = Prompt.make({ text: "First real requirement" })
      const real = yield* session.prompt({ sessionID, prompt, resume: false })
      expect((yield* session.get(sessionID)).title).toBe(prompt.text)
      yield* session.cancelInput({ sessionID, messageID: real.id })
      for (const delivery of ["queue", "steer"] as const) {
        const messageID = SessionMessage.ID.create()
        const attempt = session
          .prompt({ sessionID, id: messageID, prompt, delivery, resume: false })
          .pipe(Effect.catchTag("Session.PromptConflictError", () => Effect.void))
        const [cancelled] = yield* Effect.all(
          [session.cancelInput({ sessionID, messageID, ifMissing: "reserve" }), attempt],
          { concurrency: "unbounded" },
        )
        expect(cancelled.cancelledSeq).toBeDefined()
        expect(yield* admitted(messageID)).toEqual(cancelled)
      }
      expect(yield* session.pendingInputs(sessionID)).toEqual([])
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(false)
      expect(yield* session.messages({ sessionID })).toEqual([])
    }),
  )

  it.effect("a message page reports the sequence it reflects, pending inputs and execution status", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const first = SessionMessage.ID.create()
      const queued = SessionMessage.ID.create()
      const admitted = yield* session.prompt({
        sessionID,
        id: first,
        prompt: Prompt.make({ text: "First" }),
        resume: false,
      })
      yield* SessionInput.promoteSteers(database.db, events, sessionID, admitted.admittedSeq)
      yield* session.prompt({
        sessionID,
        id: queued,
        prompt: Prompt.make({ text: "Later" }),
        delivery: "queue",
        resume: false,
      })
      const page = yield* session.page({ sessionID })
      expect(page.messages.map((message) => [message.id, message.turn, message.seq])).toEqual([
        [first, first, page.messages[0].seq],
      ])
      expect(page.watermark).toBe(yield* EventV2.latestSequence(database.db, sessionID))
      expect(page.watermark).toBeGreaterThan(page.messages[0].seq!)
      expect(page.pending.map((input) => input.id)).toEqual([queued])
      expect(page.execution).toEqual({ epoch: 0, revision: 0, active: false })
      activeSessions.add(sessionID)
      expect((yield* session.page({ sessionID })).execution.active).toBe(true)
      activeSessions.delete(sessionID)
    }),
  )

  it.effect("rejects cancelling an input that already entered the transcript", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const input = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Run work" }),
        delivery: "queue",
        resume: false,
      })
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      expect(yield* SessionInput.promoteNextQueued(database.db, events, sessionID)).toBe(true)
      const error = yield* session.cancelInput({ sessionID, messageID: input.id }).pipe(Effect.flip)
      expect(error._tag).toBe("Session.PromptConflictError")
      const uncertain = yield* session
        .cancelInput({ sessionID, messageID: input.id, ifMissing: "reserve" })
        .pipe(Effect.flip)
      expect(uncertain._tag).toBe("Session.PromptConflictError")
      expect((yield* admitted(input.id))?.cancelledSeq).toBeUndefined()
    }),
  )

  it.effect("keeps cancellation exclusive with concurrent promotion", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const input = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Race" }),
        delivery: "queue",
        resume: false,
      })
      yield* Effect.all(
        [
          session
            .cancelInput({ sessionID, messageID: input.id })
            .pipe(Effect.catchTag("Session.PromptConflictError", () => Effect.void)),
          SessionInput.promoteNextQueued(database.db, events, sessionID),
        ],
        { concurrency: "unbounded" },
      )
      const stored = yield* admitted(input.id)
      expect(stored).toBeDefined()
      expect(stored!.cancelledSeq !== undefined).toBe(stored!.promotedSeq === undefined)
      expect((yield* session.messages({ sessionID })).length).toBe(stored!.promotedSeq === undefined ? 0 : 1)
    }),
  )

  it.effect("replays cancellation without resurrecting pending work", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const input = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Cancel then replay" }),
        delivery: "queue",
        resume: false,
      })
      const cancelled = yield* session.cancelInput({ sessionID, messageID: input.id })
      const missing = yield* session.cancelInput({
        sessionID,
        messageID: SessionMessage.ID.create(),
        ifMissing: "reserve",
      })
      const recorded = yield* database.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, sessionID))
        .all()
        .pipe(Effect.orDie)
      yield* events.remove(sessionID)
      yield* database.db
        .delete(SessionInputTable)
        .where(eq(SessionInputTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* events.replayAll(
        recorded.map((event) => ({
          id: event.id,
          aggregateID: event.aggregate_id,
          seq: event.seq,
          type: event.type,
          data: event.data,
        })),
      )
      expect(yield* admitted(input.id)).toEqual(cancelled)
      expect(yield* admitted(missing.id)).toEqual(missing)
      expect(yield* session.pendingInputs(sessionID)).toEqual([])
    }),
  )

  it.effect("exposes the execution registry", () =>
    Effect.gen(function* () {
      activeSessions.add(sessionID)
      expect(Array.from(yield* (yield* SessionV2.Service).active)).toEqual([sessionID])
    }).pipe(Effect.ensuring(Effect.sync(() => activeSessions.clear()))),
  )

  it.effect("delegates execution continuation through SessionExecution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      executionCalls.length = 0
      wakeCalls.length = 0
      yield* session.resume(sessionID)
      expect(executionCalls).toEqual([sessionID])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("delegates process-local interruption through SessionExecution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      interruptCalls.length = 0

      yield* session.interrupt(sessionID)
      expect(interruptCalls).toEqual([sessionID])
      expect(yield* session.messages({ sessionID })).toEqual([])
    }),
  )

  it.effect("delegates interruption without requiring a recorded Session", () =>
    Effect.gen(function* () {
      const session = yield* SessionV2.Service
      interruptCalls.length = 0

      yield* session.interrupt(SessionV2.ID.make("ses_missing"))
      expect(interruptCalls).toEqual([SessionV2.ID.make("ses_missing")])
    }),
  )

  it.effect("durably admits one user message before transcript promotion", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service

      const message = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Fix the failing tests" }),
        resume: false,
      })

      expect(message.prompt.text).toBe("Fix the failing tests")
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admitted(message.id)).toMatchObject({
        id: message.id,
        sessionID,
        prompt: { text: "Fix the failing tests" },
        delivery: "steer",
      })
    }),
  )

  it.effect("a full SQLite database cannot wake a prompt or prevent an exact retry after space returns", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      const input = {
        sessionID,
        id: messageID,
        prompt: Prompt.make({ text: "Check the retained files.\n" + "x".repeat(131072) }),
      }
      const admission = EventV2.versionedType(SessionEvent.PromptAdmitted.type, 1)
      wakeCalls.length = 0
      // Limit this test connection to its current pages without filling the disk.
      const limit = yield* db.get<{ max_page_count: number }>("PRAGMA max_page_count")
      if (!limit) return yield* Effect.die("Missing SQLite page limit")
      const failure = yield* db
        .run("PRAGMA max_page_count = 1")
        .pipe(
          Effect.andThen(Effect.exit(session.prompt(input))),
          Effect.ensuring(db.run("PRAGMA max_page_count = " + limit.max_page_count).pipe(Effect.orDie)),
        )
      expect(
        failure._tag === "Failure" && /SQLITE_FULL|database or disk is full/i.test(Cause.pretty(failure.cause)),
      ).toBe(true)
      expect(wakeCalls).toEqual([])
      expect(yield* admittedCount).toBe(0)
      expect(yield* eventCount(admission)).toBe(0)
      expect(yield* session.messages({ sessionID })).toEqual([])

      const recorded = yield* session.prompt(input)
      expect(recorded.id).toBe(input.id)
      expect(recorded.prompt.text === input.prompt.text).toBe(true)
      expect(wakeCalls).toEqual([sessionID])
      expect(yield* admittedCount).toBe(1)
      expect(yield* eventCount(admission)).toBe(1)
      expect(yield* db.get<{ integrity_check: string }>("PRAGMA integrity_check")).toEqual({ integrity_check: "ok" })
    }),
  )

  it.effect("lists pending inputs in durable admission order until promotion", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const first = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Apply this requirement" }),
        resume: false,
      })
      const second = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Do this next" }),
        delivery: "queue",
        resume: false,
      })

      expect((yield* session.pendingInputs(sessionID)).map((input) => input.id)).toEqual([first.id, second.id])

      const db = (yield* Database.Service).db
      yield* SessionInput.promoteSteers(db, yield* EventV2.Service, sessionID, Number.MAX_SAFE_INTEGER)
      expect((yield* session.pendingInputs(sessionID)).map((input) => input.id)).toEqual([second.id])
    }),
  )

  it.effect("resolves attachment MIME before admission", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service

      const message = yield* session.prompt({
        sessionID,
        prompt: {
          text: "Inspect this image",
          files: [{ uri: "data:image/png;base64,aGVsbG8=", name: "image.png" }],
        },
        resume: false,
      })

      expect(message.prompt.files).toEqual([
        { uri: "data:image/png;base64,aGVsbG8=", name: "image.png", mime: "image/png" },
      ])
      expect((yield* admitted(message.id))?.prompt.files).toEqual(message.prompt.files)
    }),
  )

  it.effect("streams durable Session events after an aggregate sequence", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const { db } = yield* Database.Service
      const fiber = yield* session.events({ sessionID }).pipe(Stream.take(4), Stream.runCollect, Effect.forkScoped)
      yield* Effect.yieldNow

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* SessionInput.promoteSteers(db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const streamed = Array.from(yield* Fiber.join(fiber))

      expect(streamed.map((event) => [event.durable?.seq, event.type])).toEqual([
        [0, "session.next.prompt.admitted"],
        [1, "session.next.prompt.admitted"],
        [2, "session.next.prompted"],
        [3, "session.next.prompted"],
      ])
      expect(
        Array.from(
          yield* session
            .events({ sessionID, after: streamed[0]!.durable?.seq })
            .pipe(Stream.take(1), Stream.runCollect),
        ).map((event) => [event.durable?.seq, event.type]),
      ).toEqual([[1, "session.next.prompt.admitted"]])
    }),
  )

  it.effect("resumes through a recorded message without appending another prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const message = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Fix the failing tests" }),
        resume: false,
      })

      executionCalls.length = 0
      wakeCalls.length = 0
      yield* session.resume(sessionID)

      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admitted(message.id)).not.toHaveProperty("promotedSeq")
      expect(executionCalls).toEqual([sessionID])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("records distinct messages when the ID is omitted", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const input = { sessionID, prompt: Prompt.make({ text: "Fix the failing tests" }), resume: false }

      const first = yield* session.prompt(input)
      const second = yield* session.prompt(input)

      expect(second.id).not.toBe(first.id)
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admittedCount).toBe(2)
    }),
  )

  it.effect("returns the original recorded message when the ID is retried", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const input = {
        sessionID,
        id: messageID,
        prompt: Prompt.make({ text: "Fix the failing tests" }),
        resume: false,
      }

      const first = yield* session.prompt(input)
      const retried = yield* session.prompt(input)

      expect(retried).toEqual(first)
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admittedCount).toBe(1)
    }),
  )

  it.effect("wakes execution when an exact prompt retry recovers a committed message", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const input = {
        sessionID,
        id: messageID,
        prompt: Prompt.make({ text: "Recover committed prompt" }),
        resume: false,
      }
      const first = yield* session.prompt(input)
      wakeCalls.length = 0

      const retried = yield* session.prompt({ ...input, resume: true })

      expect(retried).toEqual(first)
      expect(wakeCalls).toEqual([sessionID])
    }),
  )

  it.effect("rejects reuse of one ID with a different prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service

      yield* session.prompt({
        sessionID,
        id: messageID,
        prompt: Prompt.make({ text: "Fix the failing tests" }),
      })
      const failure = yield* session
        .prompt({
          sessionID,
          id: messageID,
          prompt: Prompt.make({ text: "Delete the failing tests" }),
          resume: false,
        })
        .pipe(Effect.flip)

      expect(failure._tag).toBe("Session.PromptConflictError")
      expect(yield* session.messages({ sessionID })).toHaveLength(0)
      expect(yield* admittedCount).toBe(1)
    }),
  )

  it.effect("rejects reuse of one ID with a different delivery mode", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service

      yield* session.prompt({
        id: messageID,
        sessionID,
        prompt: Prompt.make({ text: "Fix the failing tests" }),
        resume: false,
      })
      const failure = yield* session
        .prompt({
          id: messageID,
          sessionID,
          prompt: Prompt.make({ text: "Fix the failing tests" }),
          delivery: "queue",
          resume: false,
        })
        .pipe(Effect.flip)

      expect(failure._tag).toBe("Session.PromptConflictError")
    }),
  )

  it.effect("returns one recorded message to concurrent exact retries", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const input = {
        sessionID,
        id: messageID,
        prompt: Prompt.make({ text: "Fix the failing tests" }),
        resume: false,
      }

      const messages = yield* Effect.all([session.prompt(input), session.prompt(input)], { concurrency: "unbounded" })

      expect(messages[1]).toEqual(messages[0])
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admittedCount).toBe(1)
      expect(yield* eventCount(EventV2.versionedType(SessionEvent.PromptAdmitted.type, 1))).toBe(1)
    }),
  )

  it.effect("promotes one message once under concurrent promotion attempts", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ id: messageID, sessionID, prompt: Prompt.make({ text: "Promote once" }), resume: false })

      yield* Effect.all(
        [
          SessionInput.promoteSteers(db, events, sessionID, Number.MAX_SAFE_INTEGER),
          SessionInput.promoteSteers(db, events, sessionID, Number.MAX_SAFE_INTEGER),
        ],
        { concurrency: "unbounded" },
      )

      expect(yield* eventCount(EventV2.versionedType(SessionEvent.Prompted.type, 1))).toBe(1)
      expect(yield* admitted(messageID)).toMatchObject({ promotedSeq: 1 })
      expect(yield* session.messages({ sessionID })).toMatchObject([
        { id: messageID, type: "user", text: "Promote once" },
      ])
    }),
  )

  it.effect("promotes steers only through the captured inbox cutoff", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const first = yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Before cutoff" }), resume: false })
      const cutoff = first.admittedSeq
      const second = yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "After cutoff" }), resume: false })

      yield* SessionInput.promoteSteers(db, events, sessionID, cutoff)

      expect(yield* admitted(first.id)).toHaveProperty("promotedSeq")
      expect(yield* admitted(second.id)).not.toHaveProperty("promotedSeq")
    }),
  )

  it.effect("reprojects pending inbox input without scheduling execution", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      wakeCalls.length = 0
      yield* session.prompt({
        id: messageID,
        sessionID,
        prompt: Prompt.make({ text: "Replay pending" }),
        resume: false,
      })
      const recorded = yield* db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, sessionID))
        .all()
        .pipe(Effect.orDie)

      yield* events.remove(sessionID)
      yield* db.delete(SessionInputTable).where(eq(SessionInputTable.session_id, sessionID)).run().pipe(Effect.orDie)
      yield* db
        .delete(SessionMessageTable)
        .where(eq(SessionMessageTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* events.replayAll(
        recorded.map((event) => ({
          id: event.id,
          aggregateID: event.aggregate_id,
          seq: event.seq,
          type: event.type,
          data: event.data,
        })),
      )

      expect(yield* admitted(messageID)).toMatchObject({ id: messageID, prompt: { text: "Replay pending" } })
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("returns an exact retry of a legacy projected prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const prompt = Prompt.make({ text: "Historical prompt" })
      yield* events.publish(SessionEvent.Prompted, {
        sessionID,
        messageID,
        timestamp: yield* DateTime.now,
        prompt,
        delivery: "steer",
      })

      const retried = yield* session.prompt({ id: messageID, sessionID, prompt, resume: false })

      expect(retried).toMatchObject({ id: messageID, prompt: { text: "Historical prompt" } })
      expect(yield* admitted(messageID)).toHaveProperty("promotedSeq")
    }),
  )

  it.effect("returns an exact retry of a legacy projected queued prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const prompt = Prompt.make({ text: "Historical queued prompt" })
      yield* events.publish(SessionEvent.Prompted, {
        sessionID,
        messageID,
        timestamp: yield* DateTime.now,
        prompt,
        delivery: "queue",
      })

      const retried = yield* session.prompt({ id: messageID, sessionID, prompt, delivery: "queue", resume: false })

      expect(retried).toMatchObject({ id: messageID, prompt: { text: "Historical queued prompt" } })
      expect(yield* admitted(messageID)).toMatchObject({ delivery: "queue" })
    }),
  )

  it.effect("rejects reuse of one globally unique message ID across sessions", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const session = yield* SessionV2.Service
      const other = SessionV2.ID.make("ses_prompt_other")
      yield* db
        .insert(SessionTable)
        .values({
          id: other,
          project_id: Project.ID.global,
          slug: "other",
          directory: "/project",
          title: "other",
          version: "test",
        })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie)
      const prompt = Prompt.make({ text: "Fix the failing tests" })

      yield* session.prompt({ id: messageID, sessionID, prompt, resume: false })
      const failure = yield* session
        .prompt({ id: messageID, sessionID: other, prompt, resume: false })
        .pipe(Effect.flip)

      expect(failure).toMatchObject({ _tag: "Session.PromptConflictError", sessionID: other, messageID })
    }),
  )

  it.effect("rejects a prompt ID already used by visible Session history", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* events.publish(SessionEvent.Synthetic, {
        sessionID,
        messageID,
        timestamp: yield* DateTime.now,
        text: "Existing history",
      })

      const failure = yield* session
        .prompt({ id: messageID, sessionID, prompt: Prompt.make({ text: "Conflicting prompt" }), resume: false })
        .pipe(Effect.flip)

      expect(failure).toMatchObject({ _tag: "Session.PromptConflictError", sessionID, messageID })
      expect(yield* admitted(messageID)).toBeUndefined()
    }),
  )

  it.effect("starts execution by default after recording the prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      executionCalls.length = 0
      wakeCalls.length = 0

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run by default" }) })

      expect(executionCalls).toEqual([])
      expect(wakeCalls).toEqual([sessionID])
    }),
  )

  it.effect("starts execution when resume is explicitly true", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      executionCalls.length = 0
      wakeCalls.length = 0

      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Run explicitly" }),
        resume: true,
      })

      expect(executionCalls).toEqual([])
      expect(wakeCalls).toEqual([sessionID])
    }),
  )

  it.effect("only records the prompt when resume is false", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      executionCalls.length = 0
      wakeCalls.length = 0

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Do not run" }), resume: false })

      expect(executionCalls).toEqual([])
      expect(wakeCalls).toEqual([])
    }),
  )
})
