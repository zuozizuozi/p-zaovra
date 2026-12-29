import { describe, expect, test } from "bun:test"
import path from "node:path"
import { Cause, Deferred, Effect, Fiber, Layer } from "effect"
import { AgentV2 } from "@zaovra-ai/core/agent"
import { Database } from "@zaovra-ai/core/database/database"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { EventV2 } from "@zaovra-ai/core/event"
import { Location } from "@zaovra-ai/core/location"
import { PermissionV2 } from "@zaovra-ai/core/permission"
import { PermissionTable } from "@zaovra-ai/core/permission/sql"
import { PermissionSaved } from "@zaovra-ai/core/permission/saved"
import { Project } from "@zaovra-ai/core/project"
import { ProjectTable } from "@zaovra-ai/core/project/sql"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { SessionV2 } from "@zaovra-ai/core/session"
import { SessionTable } from "@zaovra-ai/core/session/sql"
import { SessionStore } from "@zaovra-ai/core/session/store"
import { eq } from "drizzle-orm"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"
import { tmpdir } from "./fixture/tmpdir"

const current = Layer.succeed(
  Location.Service,
  Location.Service.of(location({ directory: AbsolutePath.make("/project") })),
)
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      EventV2.node,
      SessionStore.node,
      PermissionSaved.node,
      AgentV2.node,
      PermissionV2.node,
    ]),
    [[Location.node, current]],
  ),
)

function setup(rules: PermissionV2.Ruleset = []) {
  return Effect.gen(function* () {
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
        id: SessionV2.ID.make("ses_test"),
        project_id: Project.ID.global,
        slug: "test",
        directory: "/project",
        title: "test",
        version: "test",
        agent: "test",
      })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    yield* setRules(rules)
  })
}

function setRules(rules: PermissionV2.Ruleset) {
  return Effect.gen(function* () {
    const agents = yield* AgentV2.Service
    yield* agents.transform((editor) =>
      editor.update(AgentV2.ID.make("test"), (agent) => {
        agent.permissions = [...rules]
      }),
    )
  })
}

function assertion(input: Partial<PermissionV2.AssertInput> = {}) {
  return {
    id: PermissionV2.ID.create("per_test"),
    sessionID: SessionV2.ID.make("ses_test"),
    action: "read",
    resources: ["src/index.ts"],
    ...input,
  } satisfies PermissionV2.AssertInput
}

function waitForRequest(input: Partial<PermissionV2.AssertInput> = {}) {
  return Effect.gen(function* () {
    const service = yield* PermissionV2.Service
    const events = yield* EventV2.Service
    const asked = yield* Deferred.make<PermissionV2.Request>()
    const unsubscribe = yield* events.listen((event) =>
      event.type === PermissionV2.Event.Asked.type
        ? Deferred.succeed(asked, event.data as PermissionV2.Request).pipe(Effect.asVoid)
        : Effect.void,
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    const fiber = yield* service.assert(assertion(input)).pipe(Effect.forkScoped)
    const request = yield* Deferred.await(asked)
    return { service, fiber, request }
  })
}

// Hold exactly one control-plane lookup without delaying the owning service.
// This uses a second Location consumer, the shared queue and the real database.
function gatedReply(input: PermissionV2.ReplyInput, lookup = 1) {
  return Effect.gen(function* () {
    const sessions = yield* SessionStore.Service
    const entered = yield* Deferred.make<void, Error>()
    const release = yield* Deferred.make<void>()
    const reply = yield* Effect.gen(function* () {
      yield* setRules([])
      const control = yield* PermissionV2.Service
      return yield* control.reply(input)
    }).pipe(
      Effect.provide(Layer.fresh(PermissionV2.locationLayer)),
      Effect.provide(current),
      Effect.provideService(
        SessionStore.Service,
        SessionStore.Service.of({
          ...sessions,
          get: (id) =>
            Effect.gen(function* () {
              if (--lookup === 0) {
                yield* Deferred.succeed(entered, undefined)
                yield* Deferred.await(release)
              }
              return yield* sessions.get(id)
            }),
        }),
      ),
      Effect.onExit(() => Deferred.fail(entered, new Error("Control did not reach the requested session lookup"))),
      Effect.exit,
      Effect.forkScoped,
    )
    yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
    yield* Deferred.await(entered)
    return Effect.gen(function* () {
      yield* Deferred.succeed(release, undefined)
      return yield* Fiber.join(reply)
    })
  })
}

function trackReplies() {
  return Effect.gen(function* () {
    const log: { requestID: string; reply: string }[] = []
    const events = yield* EventV2.Service
    const unsubscribe = yield* events.listen((event) =>
      Effect.sync(() => {
        if (event.type !== PermissionV2.Event.Replied.type) return
        const { requestID, reply } = event.data as { requestID: string; reply: string }
        log.push({ requestID, reply })
      }),
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    return log
  })
}

describe("PermissionV2 concurrent replies", () => {
  for (const winner of ["reject", "once", "stop", "always"] as const) {
    it.effect(`discards a delayed always reply after ${winner} wins`, () =>
      Effect.gen(function* () {
        yield* setup()
        const log = yield* trackReplies()
        const { service, request, fiber } = yield* waitForRequest({ save: ["src/*"] })
        const resume = yield* gatedReply({ requestID: request.id, reply: "always" })
        if (winner === "stop") yield* Fiber.interrupt(fiber)
        else yield* service.reply({ requestID: request.id, reply: winner })
        const terminal = yield* Fiber.await(fiber)
        const stale = yield* resume
        const store = yield* PermissionSaved.Service
        expect({
          events: log.map((item) => item.reply),
          grants: (yield* store.list()).map((item) => item.resource),
        }).toEqual({ events: winner === "stop" ? [] : [winner], grants: winner === "always" ? ["src/*"] : [] })
        expect(stale._tag).toBe("Failure")
        if (stale._tag === "Failure") expect(Cause.squash(stale.cause)).toBeInstanceOf(PermissionV2.NotFoundError)
        expect(terminal._tag).toBe(winner === "once" || winner === "always" ? "Success" : "Failure")
        expect(log).toEqual(winner === "stop" ? [] : [{ requestID: request.id, reply: winner }])
        expect(yield* store.list()).toHaveLength(winner === "always" ? 1 : 0)
        expect((yield* service.ask(assertion())).effect).toBe(winner === "always" ? "allow" : "ask")
      }),
    )
  }

  it.effect("a prior owner closing cannot let a stale reply settle a replacement with the same ID", () =>
    Effect.gen(function* () {
      yield* setup()
      const service = yield* PermissionV2.Service
      const request = yield* Effect.gen(function* () {
        yield* setRules([])
        const other = yield* PermissionV2.Service
        const first = yield* other.ask(assertion({ save: ["src/*"] }))
        return { id: first.id, resume: yield* gatedReply({ requestID: first.id, reply: "always" }) }
      }).pipe(Effect.provide(Layer.fresh(PermissionV2.locationLayer)), Effect.provide(current))
      expect(yield* service.get(request.id)).toBeUndefined()
      const replacement = assertion({ id: request.id, resources: ["new.md"] })
      yield* service.ask(replacement)
      const stale = yield* request.resume
      expect(stale._tag).toBe("Failure")
      expect(yield* service.get(request.id)).toMatchObject(replacement)
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toEqual([])
    }),
  )

  it.effect("checks the HTTP session binding at lookup even if the request ID is valid", () =>
    Effect.gen(function* () {
      yield* setup()
      const { service, request, fiber } = yield* waitForRequest({ save: ["src/*"] })
      const reply = { sessionID: SessionV2.ID.make("ses_other"), requestID: request.id, reply: "always" } as const
      const result = yield* service.reply(reply).pipe(Effect.exit)
      expect(result._tag).toBe("Failure")
      expect(yield* service.get(request.id)).toEqual(request)
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toEqual([])
      yield* service.reply({ requestID: request.id, reply: "once" })
      yield* Fiber.join(fiber)
    }),
  )

  it.effect("claims the entire same-session rejection before notifying, including sibling requests", () =>
    Effect.gen(function* () {
      yield* setup()
      const log = yield* trackReplies()
      const service = yield* PermissionV2.Service
      const first = yield* service.ask(assertion())
      const sibling = yield* service.ask(assertion({ id: PermissionV2.ID.create(), save: ["src/*"] }))
      const events = yield* EventV2.Service
      const unsubscribe = yield* events.listen((event) =>
        Effect.gen(function* () {
          if (event.type !== PermissionV2.Event.Replied.type) return
          if ((event.data as { requestID: string }).requestID !== first.id) return
          yield* service.reply({ requestID: sibling.id, reply: "always" }).pipe(Effect.exit)
        }),
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      yield* service.reply({ requestID: first.id, reply: "reject" })
      expect(log).toEqual([
        { requestID: first.id, reply: "reject" },
        { requestID: sibling.id, reply: "reject" },
      ])
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toEqual([])
      expect(yield* service.list()).toEqual([])
    }),
  )

  it.effect("leaves another Location's matching session alone when rejecting a batch", () =>
    Effect.gen(function* () {
      yield* setup()
      const service = yield* PermissionV2.Service
      const first = yield* service.ask(assertion())
      yield* Effect.gen(function* () {
        yield* setRules([])
        const other = yield* PermissionV2.Service
        const second = yield* other.ask(assertion({ id: PermissionV2.ID.create() }))
        yield* service.reply({ requestID: first.id, reply: "reject" })
        expect(yield* other.get(second.id)).toBeDefined()
      }).pipe(
        Effect.provide(Layer.fresh(PermissionV2.locationLayer)),
        Effect.provideService(
          Location.Service,
          Location.Service.of(location({ directory: AbsolutePath.make("/other") })),
        ),
      )
    }),
  )

  it.effect("skips stale siblings after asynchronous re-evaluation of saved permissions", () =>
    Effect.gen(function* () {
      yield* setup()
      const service = yield* PermissionV2.Service
      const first = yield* service.ask(assertion({ save: ["src/*"] }))
      const sibling = yield* service.ask(assertion({ id: PermissionV2.ID.create() }))
      const log = yield* trackReplies()
      const resume = yield* gatedReply({ requestID: first.id, reply: "always" }, 2)
      yield* service.reply({ requestID: sibling.id, reply: "reject" })
      yield* service.ask(assertion({ id: sibling.id, resources: ["new.md"] }))
      expect((yield* resume)._tag).toBe("Success")
      expect(log).toEqual([
        { requestID: first.id, reply: "always" },
        { requestID: sibling.id, reply: "reject" },
      ])
      expect(yield* service.get(sibling.id)).toMatchObject({ resources: ["new.md"] })
    }),
  )

  it.effect("reserves the request ID and refuses a second reply while once is being published", () =>
    Effect.gen(function* () {
      yield* setup()
      const log = yield* trackReplies()
      const { service, request, fiber } = yield* waitForRequest({ save: ["src/*"] })
      const events = yield* EventV2.Service
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const unsubscribe = yield* events.listen((event) =>
        Effect.gen(function* () {
          if (event.type !== PermissionV2.Event.Replied.type) return
          if ((event.data as { reply: string }).reply !== "once") return
          yield* Deferred.succeed(entered, undefined)
          yield* Deferred.await(release)
        }),
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const once = yield* service.reply({ requestID: request.id, reply: "once" }).pipe(Effect.forkScoped)
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      yield* Deferred.await(entered)
      const visible = yield* service.list()
      const reuse = yield* service.ask(assertion()).pipe(Effect.exit)
      const duplicate = yield* service.reply({ requestID: request.id, reply: "always" }).pipe(Effect.exit)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(once)
      yield* Fiber.join(fiber)
      expect(visible).toEqual([])
      expect(reuse._tag).toBe("Failure")
      expect(duplicate._tag).toBe("Failure")
      if (duplicate._tag === "Failure") expect(Cause.squash(duplicate.cause)).toBeInstanceOf(PermissionV2.NotFoundError)
      expect(log).toEqual([{ requestID: request.id, reply: "once" }])
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toEqual([])
      expect((yield* service.ask(assertion())).effect).toBe("ask")
    }),
  )

  it.effect("reports a failed save as a rejection and releases the waiter and ID", () =>
    Effect.gen(function* () {
      yield* setup()
      const log = yield* trackReplies()
      const saved = yield* PermissionSaved.Service
      const { service, request, fiber } = yield* waitForRequest({ save: ["src/*"] })
      const result = yield* Effect.gen(function* () {
        yield* setRules([])
        const control = yield* PermissionV2.Service
        yield* control.reply({ requestID: request.id, reply: "always" })
      }).pipe(
        Effect.provide(Layer.fresh(PermissionV2.locationLayer)),
        Effect.provide(current),
        Effect.provideService(
          PermissionSaved.Service,
          PermissionSaved.Service.of({ ...saved, add: () => Effect.die(new Error("storage unavailable")) }),
        ),
        Effect.exit,
      )
      expect(result._tag).toBe("Failure")
      expect(log).toEqual([{ requestID: request.id, reply: "reject" }])
      expect(yield* saved.list()).toEqual([])
      expect(yield* service.list()).toEqual([])
      const terminal = yield* Fiber.await(fiber)
      expect(terminal._tag).toBe("Failure")
      if (terminal._tag === "Failure") expect(Cause.squash(terminal.cause)).toBeInstanceOf(PermissionV2.CorrectedError)
      expect((yield* service.ask(assertion())).effect).toBe("ask")
    }),
  )

  it.effect("stopping after a committed always decision cannot reopen the ID or change consent", () =>
    Effect.gen(function* () {
      yield* setup()
      const { service, request, fiber } = yield* waitForRequest({ save: ["src/*"] })
      const events = yield* EventV2.Service
      const saved = yield* PermissionSaved.Service
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const unsubscribe = yield* events.listen((event) =>
        Effect.gen(function* () {
          if (event.type !== PermissionV2.Event.Replied.type) return
          if ((event.data as { reply: string }).reply !== "always") return
          yield* Deferred.succeed(entered, undefined)
          yield* Deferred.await(release)
        }),
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const accepted = yield* service.reply({ requestID: request.id, reply: "always" }).pipe(Effect.forkScoped)
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined))
      yield* Deferred.await(entered)
      yield* Fiber.interrupt(fiber)
      const committed = yield* saved.list()
      const duplicate = yield* service.reply({ requestID: request.id, reply: "reject" }).pipe(Effect.exit)
      const reuse = yield* service.ask(assertion({ resources: ["other.md"] })).pipe(Effect.exit)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(accepted)
      expect(committed).toHaveLength(1)
      expect(duplicate._tag).toBe("Failure")
      expect(reuse._tag).toBe("Failure")
      expect(yield* saved.list()).toEqual(committed)
      expect((yield* service.ask(assertion({ resources: ["other.md"] }))).effect).toBe("ask")
    }),
  )

  it.effect("a failed notification cannot strand a waiter after a rejection", () =>
    Effect.gen(function* () {
      yield* setup()
      const { service, request, fiber } = yield* waitForRequest({ save: ["src/*"] })
      const events = yield* EventV2.Service
      yield* Effect.gen(function* () {
        const control = yield* PermissionV2.Service
        yield* control.reply({ requestID: request.id, reply: "reject", message: "Try a narrower read" })
      }).pipe(
        Effect.provide(Layer.fresh(PermissionV2.locationLayer)),
        Effect.provide(current),
        Effect.provideService(
          EventV2.Service,
          EventV2.Service.of({ ...events, publish: () => Effect.die(new Error("notification unavailable")) }),
        ),
      )
      expect(yield* service.get(request.id)).toBeUndefined()
      const terminal = yield* Fiber.await(fiber)
      expect(terminal._tag).toBe("Failure")
      if (terminal._tag === "Failure")
        expect(Cause.squash(terminal.cause)).toMatchObject({ feedback: "Try a narrower read" })
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toEqual([])
      expect((yield* service.ask(assertion())).effect).toBe("ask")
    }),
  )

  it.effect("a failing reply observer cannot hide a committed decision from other consumers", () =>
    Effect.gen(function* () {
      yield* setup()
      const events = yield* EventV2.Service
      const unsubscribe = yield* events.listen((event) =>
        event.type === PermissionV2.Event.Replied.type ? Effect.die("observer unavailable") : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const log = yield* trackReplies()
      const { service, request, fiber } = yield* waitForRequest({ save: ["src/*"] })
      yield* service.reply({ requestID: request.id, reply: "always" })
      expect(log).toEqual([{ requestID: request.id, reply: "always" }])
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toHaveLength(1)
      expect(yield* service.list()).toEqual([])
      yield* Fiber.join(fiber)
      expect((yield* service.ask(assertion())).effect).toBe("allow")
    }),
  )
})

describe("PermissionV2", () => {
  for (const effect of ["ask", "deny"] as const) {
    for (const broad of [false, true]) {
      for (const mode of ["exact", "pattern", "saved literal", "saved pattern"] as const) {
        it.effect(`515 unresolved external ${effect} survives ${mode}, broad directory allow=${broad}`, () =>
          Effect.gen(function* () {
            const command = "cat $HOME/f"
            yield* setup([
              ...PermissionV2.defaults([
                { action: "*", resource: "*", effect: "allow" },
                { action: "external_directory", resource: "*", effect: "ask" },
              ]),
              ...(broad ? [{ action: "external_directory", resource: "*", effect: "allow" } as const] : []),
              { action: "external_directory", resource: "/private/*", effect },
              ...(mode === "exact" || mode === "pattern"
                ? [{ action: "bash", resource: mode === "exact" ? command : "cat *", effect: "allow" } as const]
                : []),
            ])
            if (mode === "saved literal" || mode === "saved pattern") {
              const saved = yield* PermissionSaved.Service
              yield* saved.add({
                projectID: Project.ID.global,
                action: "bash",
                resources: [mode === "saved literal" ? command : "cat *"],
                matchMode: mode === "saved literal" ? "literal" : "pattern",
                origin: "api",
              })
            }
            const permissions = yield* PermissionV2.Service
            expect(
              (yield* permissions.ask(assertion({ action: "bash", resources: [command], requireConfirmation: true })))
                .effect,
            ).toBe("deny")
            expect(yield* permissions.list()).toEqual([])
          }),
        )
      }
    }
  }

  for (const reply of ["once", "always"] as const) {
    for (const effect of ["ask", "deny"] as const) {
      it.effect(`515 fresh narrow directory ${effect} vetoes ${reply} without saving the command`, () =>
        Effect.gen(function* () {
          const defaults = PermissionV2.defaults([
            { action: "*", resource: "*", effect: "allow" },
            { action: "external_directory", resource: "*", effect: "ask" },
          ])
          yield* setup(defaults)
          const command = "cat $HOME/f"
          const { service, fiber, request } = yield* waitForRequest({
            action: "bash",
            resources: [command],
            save: [command],
            requireConfirmation: true,
          })
          yield* setRules([...defaults, { action: "external_directory", resource: "/private/*", effect }])
          yield* service.reply({ requestID: request.id, reply })
          expect((yield* Fiber.await(fiber))._tag).toBe("Failure")
          const saved = yield* PermissionSaved.Service
          expect(yield* saved.list()).toEqual([])
          expect(yield* service.list()).toEqual([])
        }),
      )
    }
  }

  it.effect("515 saved API pattern cannot batch-release an unresolved request after a narrow deny arrives", () =>
    Effect.gen(function* () {
      const defaults = PermissionV2.defaults([
        { action: "bash", resource: "*", effect: "ask" },
        { action: "external_directory", resource: "*", effect: "ask" },
      ])
      yield* setup(defaults)
      const permissions = yield* PermissionV2.Service
      const pending = yield* permissions.ask(
        assertion({
          id: PermissionV2.ID.create(),
          action: "bash",
          resources: ["cat $HOME/f"],
          requireConfirmation: true,
        }),
      )
      const pattern = yield* permissions.ask(
        assertion({
          id: PermissionV2.ID.create(),
          action: "bash",
          resources: ["cat *"],
          save: ["cat *"],
          saveMode: "pattern",
          origin: "api",
        }),
      )
      yield* setRules([...defaults, { action: "external_directory", resource: "/private/*", effect: "deny" }])
      yield* permissions.reply({ requestID: pattern.id, reply: "always" })
      expect((yield* permissions.list()).map((item) => item.id)).toEqual([pending.id])
      yield* permissions.reply({ requestID: pending.id, reply: "once" })
      expect(yield* permissions.list()).toEqual([])
      expect(
        (yield* permissions.ask(assertion({ action: "bash", resources: ["cat $HOME/f"], requireConfirmation: true })))
          .effect,
      ).toBe("deny")
    }),
  )

  it.effect("515 later universal or identical directory allow supersedes an earlier narrow restriction", () =>
    Effect.gen(function* () {
      yield* setup()
      const permissions = yield* PermissionV2.Service
      for (const resource of ["*", "/private/*"]) {
        yield* setRules([
          { action: "*", resource: "*", effect: "allow" },
          { action: "external_directory", resource: "/private/*", effect: "deny" },
          { action: "external_directory", resource, effect: "allow" },
        ])
        expect(
          (yield* permissions.ask(assertion({ action: "bash", resources: ["cat $HOME/f"], requireConfirmation: true })))
            .effect,
        ).toBe("allow")
      }
    }),
  )

  it.effect("511 unresolved external paths need literal approval under built-in defaults", () =>
    Effect.gen(function* () {
      yield* setup(
        PermissionV2.defaults([
          { action: "*", resource: "*", effect: "allow" },
          { action: "external_directory", resource: "*", effect: "ask" },
        ]),
      )
      const permissions = yield* PermissionV2.Service
      const first = yield* permissions.ask(
        assertion({
          id: PermissionV2.ID.create(),
          action: "bash",
          resources: ["echo $HOME"],
          save: ["echo $HOME"],
          metadata: { permissionOrigin: "explicit", requireConfirmation: false },
          requireConfirmation: true,
        }),
      )
      const second = yield* permissions.ask(
        assertion({
          id: PermissionV2.ID.create(),
          action: "bash",
          resources: ["echo $HOME; echo second"],
          requireConfirmation: true,
        }),
      )
      expect(first.effect).toBe("ask")
      expect(second.effect).toBe("ask")
      yield* permissions.reply({ requestID: first.id, reply: "always" })
      expect((yield* permissions.list()).map((item) => item.id)).toEqual([second.id])
      const exact = yield* permissions.ask(
        assertion({ action: "bash", resources: ["echo $HOME"], requireConfirmation: true }),
      )
      expect(exact.effect).toBe("allow")
      yield* permissions.reply({ requestID: second.id, reply: "reject" })
      yield* setRules([{ action: "bash", resource: "*", effect: "deny" }])
      expect(
        (yield* permissions.ask(assertion({ action: "bash", resources: ["echo $HOME"], requireConfirmation: true })))
          .effect,
      ).toBe("deny")
    }),
  )
  it.effect("511 explicit allow and external-directory allow survive unresolved-path confirmation", () =>
    Effect.gen(function* () {
      yield* setup()
      const permissions = yield* PermissionV2.Service
      for (const explicit of [
        [{ action: "*", resource: "*", effect: "allow" }],
        [{ action: "bash", resource: "*", effect: "allow" }],
        [{ action: "external_directory", resource: "*", effect: "allow" }],
      ] satisfies PermissionV2.Ruleset[]) {
        yield* setRules([
          ...PermissionV2.defaults([
            { action: "*", resource: "*", effect: "allow" },
            { action: "external_directory", resource: "*", effect: "ask" },
          ]),
          ...explicit,
        ])
        expect(
          (yield* permissions.ask(assertion({ action: "bash", resources: ["cat $HOME/f"], requireConfirmation: true })))
            .effect,
        ).toBe("allow")
      }
      expect(yield* permissions.list()).toEqual([])
    }),
  )
  it.effect("511 deliberate API pattern approval releases matching pending shell requests", () =>
    Effect.gen(function* () {
      yield* setup([
        ...PermissionV2.defaults([
          { action: "bash", resource: "*", effect: "ask" },
          { action: "external_directory", resource: "*", effect: "ask" },
        ]),
      ])
      const permissions = yield* PermissionV2.Service
      const pending = yield* permissions.ask(
        assertion({
          id: PermissionV2.ID.create(),
          action: "bash",
          resources: ["cat $HOME/f"],
          requireConfirmation: true,
        }),
      )
      const pattern = yield* permissions.ask(
        assertion({
          id: PermissionV2.ID.create(),
          action: "bash",
          resources: ["cat *"],
          save: ["cat *"],
          saveMode: "pattern",
          origin: "api",
        }),
      )
      expect(pending.effect).toBe("ask")
      expect(pattern.effect).toBe("ask")
      yield* permissions.reply({ requestID: pattern.id, reply: "always" })
      expect(yield* permissions.list()).toEqual([])
      expect(
        (yield* permissions.ask(assertion({ action: "bash", resources: ["cat $HOME/f"], requireConfirmation: true })))
          .effect,
      ).toBe("allow")
      yield* setRules([{ action: "bash", resource: "*", effect: "deny" }])
      expect(
        (yield* permissions.ask(assertion({ action: "bash", resources: ["cat $HOME/f"], requireConfirmation: true })))
          .effect,
      ).toBe("deny")
    }),
  )
  it.effect("511 directory deny added while awaiting shell approval cannot be approved or remembered", () =>
    Effect.gen(function* () {
      const defaults = PermissionV2.defaults([
        { action: "*", resource: "*", effect: "allow" },
        { action: "external_directory", resource: "*", effect: "ask" },
      ])
      yield* setup(defaults)
      const permissions = yield* PermissionV2.Service
      const pending = yield* permissions.ask(
        assertion({ action: "bash", resources: ["cat $HOME/f"], save: ["cat $HOME/f"], requireConfirmation: true }),
      )
      expect(pending.effect).toBe("ask")
      yield* setRules([...defaults, { action: "external_directory", resource: "*", effect: "deny" }])
      yield* permissions.reply({ requestID: pending.id, reply: "always" })
      yield* setRules(defaults)
      expect(
        (yield* permissions.ask(assertion({ action: "bash", resources: ["cat $HOME/f"], requireConfirmation: true })))
          .effect,
      ).toBe("ask")
    }),
  )
  for (const resource of [
    "ls example.py; echo unexpected.py",
    "ls example.py\necho unexpected.py",
    "ls $(echo unexpected).py",
    "ls example.py > unexpected.py",
    "ls example.py",
  ]) {
    it.effect(`490 saved shell literal does not authorize ${JSON.stringify(resource)}`, () =>
      Effect.gen(function* () {
        yield* setup()
        const service = yield* PermissionV2.Service
        const approved = yield* service.ask(assertion({ action: "bash", resources: ["ls *.py"], save: ["ls *.py"] }))
        yield* service.reply({ requestID: approved.id, reply: "always" })
        expect(yield* service.ask(assertion({ action: "bash", resources: ["ls *.py"] }))).toMatchObject({
          effect: "allow",
        })
        expect(yield* service.ask(assertion({ action: "bash", resources: [resource] }))).toMatchObject({
          effect: "ask",
        })
      }),
    )
  }

  for (const resource of ["LS *.py", "ls /folder/*.py", "ls \\folder\\*.py", "ls *.py "]) {
    it.effect(`490 literal keeps case, slashes and whitespace ${JSON.stringify(resource)}`, () =>
      Effect.gen(function* () {
        yield* setup()
        const service = yield* PermissionV2.Service
        const approved = yield* service.ask(assertion({ action: "bash", resources: ["ls *.py"], save: ["ls *.py"] }))
        yield* service.reply({ requestID: approved.id, reply: "always" })
        expect(yield* service.ask(assertion({ action: "bash", resources: [resource] }))).toMatchObject({
          effect: "ask",
        })
      }),
    )
  }

  it.effect("490 preserves unclassified legacy rows and requires a new approval", () =>
    Effect.gen(function* () {
      yield* setup()
      const { db } = yield* Database.Service
      yield* db
        .insert(PermissionTable)
        .values({ id: PermissionSaved.ID.create(), project_id: Project.ID.global, action: "bash", resource: "ls *.py" })
        .run()
        .pipe(Effect.orDie)
      const service = yield* PermissionV2.Service
      const approved = yield* service.ask(assertion({ action: "bash", resources: ["ls *.py"], save: ["ls *.py"] }))
      expect(approved.effect).toBe("ask")
      yield* service.reply({ requestID: approved.id, reply: "always" })
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toMatchObject([
        { action: "bash", resource: "ls *.py", matchMode: "legacy", origin: "legacy", version: 1 },
        { action: "bash", resource: "ls *.py", matchMode: "literal", origin: "internal", version: 2 },
      ])
      expect(yield* service.ask(assertion({ action: "bash", resources: ["ls *.py"] }))).toMatchObject({
        effect: "allow",
      })
      expect(yield* service.ask(assertion({ action: "bash", resources: ["ls x.py"] }))).toMatchObject({ effect: "ask" })
    }),
  )

  it.effect("490 new API approvals cannot become wildcard actions or commands", () =>
    Effect.gen(function* () {
      yield* setup()
      const service = yield* PermissionV2.Service
      const approved = yield* service.ask(
        assertion({ action: "*", resources: ["*"], save: ["*"], saveMode: "literal", origin: "api" }),
      )
      yield* service.reply({ requestID: approved.id, reply: "always" })
      expect(yield* service.ask(assertion({ action: "bash", resources: ["pwd"] }))).toMatchObject({ effect: "ask" })
    }),
  )

  it.effect("490 same-directory pending requests in a different project remain isolated", () =>
    Effect.gen(function* () {
      yield* setup()
      const { db } = yield* Database.Service
      yield* db
        .insert(ProjectTable)
        .values({ id: Project.ID.make("project_other"), worktree: AbsolutePath.make("/project"), sandboxes: [] })
        .run()
        .pipe(Effect.orDie)
      yield* db
        .insert(SessionTable)
        .values({
          id: SessionV2.ID.make("ses_project_other"),
          project_id: Project.ID.make("project_other"),
          slug: "other",
          directory: "/project",
          title: "other",
          version: "test",
          agent: "test",
        })
        .run()
        .pipe(Effect.orDie)
      const original = yield* PermissionV2.Service
      const first = yield* original.ask(assertion({ action: "bash", resources: ["pwd"], save: ["pwd"] }))
      yield* Effect.gen(function* () {
        yield* setRules([])
        const other = yield* PermissionV2.Service
        const second = yield* other.ask(
          assertion({
            id: PermissionV2.ID.create("per_other_project"),
            sessionID: SessionV2.ID.make("ses_project_other"),
            action: "bash",
            resources: ["pwd"],
          }),
        )
        yield* original.reply({ requestID: first.id, reply: "always" })
        expect(yield* other.get(second.id)).toBeDefined()
        expect(yield* original.get(second.id)).toBeUndefined()
        yield* other.reply({ requestID: second.id, reply: "reject" })
      }).pipe(
        Effect.provide(Layer.fresh(PermissionV2.locationLayer)),
        Effect.provideService(
          Location.Service,
          Location.Service.of({
            ...location({ directory: AbsolutePath.make("/project") }),
            project: { id: Project.ID.make("project_other"), directory: AbsolutePath.make("/project") },
          }),
        ),
      )
    }),
  )

  it.effect("490 literal Windows paths never normalize backslashes into slashes", () =>
    Effect.gen(function* () {
      yield* setup()
      const service = yield* PermissionV2.Service
      const command = "echo C:\\temp\\*.py"
      const approved = yield* service.ask(assertion({ action: "bash", resources: [command], save: [command] }))
      yield* service.reply({ requestID: approved.id, reply: "always" })
      expect(yield* service.ask(assertion({ action: "bash", resources: [command] }))).toMatchObject({ effect: "allow" })
      expect(yield* service.ask(assertion({ action: "bash", resources: ["echo C:/temp/*.py"] }))).toMatchObject({
        effect: "ask",
      })
    }),
  )

  it.effect("490 exact pending replies coalesce, but a changed deny still blocks", () =>
    Effect.gen(function* () {
      yield* setup()
      const service = yield* PermissionV2.Service
      const first = yield* service.ask(assertion({ action: "bash", resources: ["pwd"], save: ["pwd"] }))
      const second = yield* service.ask(
        assertion({ id: PermissionV2.ID.create("per_exact"), action: "bash", resources: ["pwd"] }),
      )
      yield* service.reply({ requestID: first.id, reply: "always" })
      expect(yield* service.get(second.id)).toBeUndefined()
      yield* setRules([{ action: "bash", resource: "pwd", effect: "deny" }])
      expect(yield* service.ask(assertion({ action: "bash", resources: ["pwd"] }))).toMatchObject({ effect: "deny" })
    }),
  )

  it.effect("490 cancelling a pending command removes its approval before always can save it", () =>
    Effect.gen(function* () {
      yield* setup()
      const waiting = yield* waitForRequest()
      yield* Fiber.interrupt(waiting.fiber)
      expect(yield* waiting.service.get(waiting.request.id)).toBeUndefined()
      expect(
        yield* waiting.service.reply({ requestID: waiting.request.id, reply: "always" }).pipe(Effect.flip),
      ).toBeInstanceOf(PermissionV2.NotFoundError)
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toEqual([])
    }),
  )

  it.effect("490 always reply leaves another Session's expanded command pending", () =>
    Effect.gen(function* () {
      yield* setup()
      const { db } = yield* Database.Service
      yield* db
        .insert(SessionTable)
        .values({
          id: SessionV2.ID.make("ses_second"),
          project_id: Project.ID.global,
          slug: "second",
          directory: "/project",
          title: "second",
          version: "test",
          agent: "test",
        })
        .run()
        .pipe(Effect.orDie)
      const service = yield* PermissionV2.Service
      const expanded = yield* service.ask(
        assertion({
          id: PermissionV2.ID.create("per_expanded"),
          sessionID: SessionV2.ID.make("ses_second"),
          action: "bash",
          resources: ["ls x.py; echo unexpected.py"],
        }),
      )
      const approved = yield* service.ask(assertion({ action: "bash", resources: ["ls *.py"], save: ["ls *.py"] }))
      yield* service.reply({ requestID: approved.id, reply: "always" })
      expect(yield* service.get(expanded.id)).toBeDefined()
    }),
  )

  it.effect("rejects an approval after its configured rules change to deny", () =>
    Effect.gen(function* () {
      yield* setup()
      const waiting = yield* waitForRequest()
      yield* setRules([{ action: "read", resource: "*", effect: "deny" }])
      yield* waiting.service.reply({ requestID: waiting.request.id, reply: "always" })
      const exit = yield* Fiber.await(waiting.fiber)
      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure") expect(Cause.squash(exit.cause)).toBeInstanceOf(PermissionV2.CorrectedError)
      const saved = yield* PermissionSaved.Service
      expect(yield* saved.list()).toEqual([])
      expect(yield* waiting.service.list()).toEqual([])
    }),
  )

  it.effect("does not apply always-allow replies to another Location's pending requests", () =>
    Effect.gen(function* () {
      yield* setup()
      const original = yield* PermissionV2.Service
      const first = yield* original.ask(assertion({ save: ["src/*"] }))
      yield* Effect.gen(function* () {
        yield* setRules([])
        const other = yield* PermissionV2.Service
        const second = yield* other.ask(assertion({ id: PermissionV2.ID.create("per_other") }))
        expect(other).not.toBe(original)
        expect(second.effect).toBe("ask")
        expect(yield* other.get(second.id)).toBeDefined()
        yield* original.reply({ requestID: first.id, reply: "always" })
        expect(yield* other.get(second.id)).toBeDefined()
        yield* other.reply({ requestID: second.id, reply: "reject" })
      }).pipe(
        Effect.provide(Layer.fresh(PermissionV2.locationLayer)),
        Effect.provideService(
          Location.Service,
          Location.Service.of(location({ directory: AbsolutePath.make("/other") })),
        ),
      )
    }),
  )

  it.effect("returns the evaluated effect and only queues prompts", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "read", resource: "*", effect: "allow" }])
      const service = yield* PermissionV2.Service
      expect(yield* service.ask(assertion())).toEqual({ id: PermissionV2.ID.create("per_test"), effect: "allow" })
      expect(yield* service.list()).toEqual([])
      yield* setRules([{ action: "read", resource: "*", effect: "deny" }])
      expect(yield* service.ask(assertion())).toEqual({ id: PermissionV2.ID.create("per_test"), effect: "deny" })
      expect(yield* service.list()).toEqual([])
      yield* setRules([])
      expect(yield* service.ask(assertion())).toEqual({ id: PermissionV2.ID.create("per_test"), effect: "ask" })
      expect(yield* service.get(PermissionV2.ID.create("per_test"))).toBeDefined()
    }),
  )

  it.effect("evaluates against an explicit provider-turn agent", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "read", resource: "*", effect: "allow" }])
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("reviewer"), (agent) => {
          agent.permissions.push({ action: "read", resource: "*", effect: "deny" })
        }),
      )
      const service = yield* PermissionV2.Service

      expect(yield* service.ask(assertion())).toMatchObject({ effect: "allow" })
      expect(yield* service.ask(assertion({ agent: AgentV2.ID.make("reviewer") }))).toMatchObject({ effect: "deny" })
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("reviewer"), (agent) => {
          agent.permissions = []
        }),
      )
      expect(yield* service.ask(assertion({ agent: AgentV2.ID.make("reviewer") }))).toMatchObject({ effect: "ask" })
      expect(yield* service.get(PermissionV2.ID.create("per_test"))).not.toHaveProperty("agent")
    }),
  )

  it.effect("allows and denies from explicit rules without asking", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "read", resource: "*", effect: "allow" }])
      const service = yield* PermissionV2.Service
      yield* service.assert(assertion())
      yield* setRules([{ action: "read", resource: "*", effect: "deny" }])
      const blocked = yield* service.assert(assertion()).pipe(Effect.flip)
      expect(blocked).toBeInstanceOf(PermissionV2.BlockedError)
      expect(yield* service.list()).toEqual([])
    }),
  )

  it.effect("allows managed output reads without granting external directory access", () =>
    Effect.gen(function* () {
      yield* setup([
        { action: "*", resource: "*", effect: "deny" },
        { action: "read", resource: "*", effect: "allow" },
      ])
      const service = yield* PermissionV2.Service

      expect(yield* service.ask(assertion({ resources: ["tool_123"] }))).toMatchObject({ effect: "allow" })
      expect(
        yield* service.ask(assertion({ action: "external_directory", resources: ["/tmp/tool-output/*"] })),
      ).toMatchObject({ effect: "deny" })
    }),
  )

  it.effect("uses build permissions when the Session agent is omitted", () =>
    Effect.gen(function* () {
      yield* setup()
      const { db } = yield* Database.Service
      yield* db
        .update(SessionTable)
        .set({ agent: null })
        .where(eq(SessionTable.id, SessionV2.ID.make("ses_test")))
        .run()
        .pipe(Effect.orDie)
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.permissions = [{ action: "todowrite", resource: "*", effect: "allow" }]
        }),
      )

      const service = yield* PermissionV2.Service
      expect(yield* service.ask(assertion({ action: "todowrite", resources: ["*"] }))).toEqual({
        id: PermissionV2.ID.create("per_test"),
        effect: "allow",
      })
      expect(yield* service.list()).toEqual([])
    }),
  )

  it.effect("denies omitted-agent permissions when no primary default agent exists", () =>
    Effect.gen(function* () {
      yield* setup()
      const { db } = yield* Database.Service
      yield* db
        .update(SessionTable)
        .set({ agent: null })
        .where(eq(SessionTable.id, SessionV2.ID.make("ses_test")))
        .run()
        .pipe(Effect.orDie)
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) => {
        editor.remove(AgentV2.ID.make("test"))
        editor.remove(AgentV2.ID.make("build"))
      })

      const service = yield* PermissionV2.Service
      expect(yield* service.ask(assertion())).toEqual({ id: PermissionV2.ID.create("per_test"), effect: "deny" })
      expect(yield* service.list()).toEqual([])
    }),
  )

  it.effect("evaluates bash with the normal configured-rule semantics", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "*", resource: "*", effect: "allow" }])
      const service = yield* PermissionV2.Service
      const bash = assertion({ action: "bash", resources: ["pwd"] })
      expect(yield* service.ask(bash)).toEqual({ id: PermissionV2.ID.create("per_test"), effect: "allow" })

      yield* setRules([])
      expect(yield* service.ask(bash)).toEqual({ id: PermissionV2.ID.create("per_test"), effect: "ask" })
      expect(yield* service.get(PermissionV2.ID.create("per_test"))).toBeDefined()
    }),
  )

  it.effect("uses saved bash approvals while preserving configured deny precedence", () =>
    Effect.gen(function* () {
      yield* setup()
      const saved = yield* PermissionSaved.Service
      yield* saved.add({
        projectID: Project.ID.global,
        action: "bash",
        resources: ["pwd"],
        matchMode: "literal",
        origin: "internal",
      })

      const service = yield* PermissionV2.Service
      expect(yield* service.ask(assertion({ action: "bash", resources: ["pwd"] }))).toEqual({
        id: PermissionV2.ID.create("per_test"),
        effect: "allow",
      })
      expect(yield* service.list()).toEqual([])

      yield* setRules([{ action: "bash", resource: "*", effect: "deny" }])
      expect(yield* service.ask(assertion({ action: "bash", resources: ["pwd"] }))).toEqual({
        id: PermissionV2.ID.create("per_test"),
        effect: "deny",
      })
    }),
  )

  it.effect("resolves an asked permission once", () =>
    Effect.gen(function* () {
      yield* setup()
      const { service, fiber, request } = yield* waitForRequest()
      expect(yield* service.list()).toEqual([request])
      expect(yield* service.forSession(request.sessionID)).toEqual([request])
      expect(yield* service.forSession(SessionV2.ID.make("ses_other"))).toEqual([])
      expect(yield* service.get(request.id)).toEqual(request)
      yield* service.reply({ requestID: request.id, reply: "once" })
      yield* Fiber.join(fiber)
      expect(yield* service.list()).toEqual([])
      expect(yield* service.get(request.id)).toBeUndefined()
    }),
  )

  it.effect("defects when an asked permission is declined", () =>
    Effect.gen(function* () {
      yield* setup()
      const { service, fiber, request } = yield* waitForRequest()
      yield* service.reply({ requestID: request.id, reply: "reject" })
      const exit = yield* Fiber.await(fiber)

      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure")
        expect(
          exit.cause.reasons.some(
            (reason) => Cause.isDieReason(reason) && reason.defect instanceof PermissionV2.DeclinedError,
          ),
        ).toBe(true)
      expect(yield* service.list()).toEqual([])
    }),
  )

  it.effect("stores and removes saved resources for a project", () =>
    Effect.gen(function* () {
      yield* setup()
      const service = yield* PermissionV2.Service
      const asked = yield* Deferred.make<PermissionV2.Request>()
      const events = yield* EventV2.Service
      const unsubscribe = yield* events.listen((event) =>
        event.type === PermissionV2.Event.Asked.type
          ? Deferred.succeed(asked, event.data as PermissionV2.Request).pipe(Effect.asVoid)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const fiber = yield* service.assert(assertion({ save: ["src/*"] })).pipe(Effect.forkScoped)
      const request = yield* Deferred.await(asked)
      yield* service.reply({ requestID: request.id, reply: "always" })
      yield* Fiber.join(fiber)

      const { db } = yield* Database.Service
      expect(
        yield* db.select().from(PermissionTable).where(eq(PermissionTable.project_id, Project.ID.global)).all(),
      ).toMatchObject([{ action: "read", resource: "src/*" }])
      const saved = yield* PermissionSaved.Service
      const id = (yield* saved.list())[0]!.id
      expect(yield* saved.list()).toEqual([
        {
          id,
          projectID: Project.ID.global,
          action: "read",
          resource: "src/*",
          matchMode: "pattern",
          origin: "internal",
          version: 2,
        },
      ])
      yield* service.assert(assertion({ id: PermissionV2.ID.create("per_next"), resources: ["src/next.ts"] }))
      yield* saved.remove(id)
      expect(yield* saved.list()).toEqual([])
    }),
  )
})

test("490 saved literal and unclassified legacy survive database close and restart", async () => {
  await using root = await tmpdir()
  for (const phase of ["save", "restart"]) {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* setup()
        const service = yield* PermissionV2.Service
        const saved = yield* PermissionSaved.Service
        if (phase === "save") {
          const { db } = yield* Database.Service
          yield* db
            .insert(PermissionTable)
            .values({
              id: PermissionSaved.ID.create(),
              project_id: Project.ID.global,
              action: "bash",
              resource: "ls *.py",
            })
            .run()
            .pipe(Effect.orDie)
          const approved = yield* service.ask(assertion({ action: "bash", resources: ["ls *.py"], save: ["ls *.py"] }))
          yield* service.reply({ requestID: approved.id, reply: "always" })
          return
        }
        expect(yield* saved.list()).toMatchObject([
          { matchMode: "legacy", origin: "legacy", version: 1 },
          { matchMode: "literal", origin: "internal", version: 2 },
        ])
        expect(yield* service.ask(assertion({ action: "bash", resources: ["ls *.py"] }))).toMatchObject({
          effect: "allow",
        })
        expect(yield* service.ask(assertion({ action: "bash", resources: ["ls unexpected.py"] }))).toMatchObject({
          effect: "ask",
        })
        const literal = (yield* saved.list()).find((item) => item.matchMode === "literal")!
        yield* saved.remove(literal.id)
        expect(
          yield* service.ask(
            assertion({ id: PermissionV2.ID.create("per_restart"), action: "bash", resources: ["ls *.py"] }),
          ),
        ).toMatchObject({ effect: "ask" })
      }).pipe(
        Effect.scoped,
        Effect.provide(
          AppNodeBuilder.build(
            LayerNode.group([
              Database.node,
              EventV2.node,
              SessionStore.node,
              PermissionSaved.node,
              AgentV2.node,
              PermissionV2.node,
            ]),
            [
              [Location.node, current],
              [Database.node, Database.layerFromPath(path.join(root.path, "permissions.sqlite"))],
            ],
          ),
        ),
      ),
    )
  }
})
