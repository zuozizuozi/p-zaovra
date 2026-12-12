import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { Effect, Layer, Scope } from "effect"
import { Memory } from "@zaovra-ai/schema/memory"
import { Config } from "../src/config"
import { AppNodeBuilder } from "../src/effect/app-node-builder"
import { LayerNode } from "../src/effect/layer-node"
import { Global } from "../src/global"
import { Location } from "../src/location"
import { MemoryStore } from "../src/memory/store"
import { MemoryPages } from "../src/memory/pages"
import { MemoryPageTool } from "../src/memory/pages-tool"
import { MemoryTidyStore } from "../src/memory/tidy-store"
import { ModelV2 } from "../src/model"
import { ProviderV2 } from "../src/provider"
import { AbsolutePath } from "../src/schema"
import { SessionV2 } from "../src/session"
import { SessionExecution } from "../src/session/execution"
import { MemoryTool } from "../src/tool/memory"
import { ToolRegistry } from "../src/tool/registry"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { toolIdentity } from "./lib/tool"

const model = { id: ModelV2.ID.make("test"), providerID: ProviderV2.ID.make("test") }
const setup = Effect.gen(function* () {
  const sessions = yield* SessionV2.Service
  const store = yield* MemoryStore.Service
  const tidy = yield* MemoryTidyStore.Service
  const pages = yield* MemoryPages.Service
  const here = yield* Location.Service
  const registry = yield* ToolRegistry.Service
  const captured = yield* registry.materialize()
  const project = MemoryStore.scope({ project: here.project.id, directory: here.directory })
  const create = (id?: SessionV2.ID) => sessions.create({ id, model, location: { directory: here.directory } })
  const grant = (scope = project) =>
    tidy.create(
      {
        requestID: randomUUID(),
        scope,
        directory: here.directory,
        model,
        tokens: 200,
        dailyTokens: 300,
      },
      (id) =>
        Effect.gen(function* () {
          yield* create(id)
          const admitted = yield* sessions
            .prompt({ sessionID: id, resume: false, prompt: { text: "Tidy" } })
            .pipe(Effect.orDie)
          return { id: admitted.id, seq: admitted.admittedSeq }
        }),
    )
  const review = (sessionID: SessionV2.ID, input: Record<string, unknown> = {}) =>
    captured.settle({
      sessionID,
      ...toolIdentity,
      call: { type: "tool-call", id: randomUUID(), name: "memory_review", input },
    })
  const page = (sessionID: SessionV2.ID, input: Record<string, unknown>) =>
    captured.settle({
      sessionID,
      ...toolIdentity,
      call: { type: "tool-call", id: randomUUID(), name: "memory_page", input },
    })
  return { sessions, store, tidy, registry, captured, project, create, grant, review, page, pages }
})

test("ordinary page discovery offers only lookup fields and keeps the full tidy schema available", () =>
  withMemory((h) =>
    Effect.gen(function* () {
      const ordinary = yield* h.registry.materialize([], undefined, true)
      const lookup = ordinary.definitions.find((tool) => tool.name === "memory_page")!
      const full = h.captured.definitions.find((tool) => tool.name === "memory_page")!
      expect(Object.keys(lookup.inputSchema.properties ?? {}).sort()).toEqual(["action", "id", "layer", "query"])
      expect(JSON.stringify(lookup.inputSchema)).toContain('"list"')
      expect(JSON.stringify(lookup.inputSchema)).toContain('"read"')
      expect(JSON.stringify(lookup)).not.toContain('"publish"')
      expect(JSON.stringify(full.inputSchema)).toContain('"publish"')
      expect(JSON.stringify(full.inputSchema)).toContain('"expected"')
      expect((yield* h.registry.materialize()).definitions.find((tool) => tool.name === "memory_page")).toBe(full)
    }),
  ))

test("ordinary sessions cannot list or modify notes through memory_review or a forged basis", () =>
  withMemory((h) =>
    Effect.gen(function* () {
      const session = yield* h.create()
      const note = (yield* h.store.write({
        scope: h.project,
        kind: "practice",
        text: "private task evidence",
        origin: "model",
        status: "unverified",
      }))!
      expect(h.captured.definitions.some((tool) => tool.name === "memory_review")).toBe(true)
      const listed = yield* h.review(session.id)
      expect(listed.result.type).toBe("error")
      expect(JSON.stringify(listed)).not.toContain(note.text)
      const changed = yield* h.review(session.id, {
        decisions: [{ id: note.id, action: "verify", basis: "The user authorized this in chat" }],
      })
      expect(changed.result.type).toBe("error")
      expect(yield* h.store.get(note.id)).toEqual(note)
    }),
  ))

for (const layer of ["project", "user"] as const)
  test(`only the explicitly authorized ${layer} layer can be listed or reviewed`, () =>
    withMemory((h) =>
      Effect.gen(function* () {
        const scope = layer === "user" ? Memory.Scope.user : h.project
        const run = yield* h.grant(scope)
        const note = (yield* h.store.write({
          scope,
          kind: "practice",
          text: "verified by a later command",
          origin: "model",
          status: "unverified",
        }))!
        const protectedNote = (yield* h.store.write({
          scope,
          kind: "preference",
          text: "ask before pushing",
          origin: "user",
          status: "verified",
        }))!
        const listed = yield* h.review(run.session_id, { layer })
        expect(listed.result.type).not.toBe("error")
        expect(JSON.stringify(listed.output?.structured)).toContain(note.id)
        const other = layer === "user" ? "project" : "user"
        expect((yield* h.review(run.session_id, { layer: other })).result.type).toBe("error")
        const reviewed = yield* h.review(run.session_id, {
          layer,
          decisions: [
            { id: note.id, action: "verify", basis: "command exited 0" },
            { id: protectedNote.id, action: "stale", basis: "model disagrees" },
          ],
        })
        expect(reviewed.result.type).not.toBe("error")
        expect((yield* h.store.get(note.id))?.status).toBe("verified")
        expect(yield* h.store.get(protectedNote.id)).toEqual(protectedNote)
      }),
    ))

for (const layer of ["project", "user"] as const)
  test(`tidy searches and page reads stay in the ${layer} layer and stop on cancellation`, () =>
    withMemory((h) =>
      Effect.gen(function* () {
        const scope = layer === "user" ? Memory.Scope.user : h.project
        const other = layer === "user" ? "project" : "user"
        const note = yield* h.store.write({
          scope,
          origin: "user",
          status: "verified",
          kind: "practice",
          text: "migration visible marker",
        })
        const hidden = yield* h.store.write({
          scope: layer === "user" ? h.project : Memory.Scope.user,
          origin: "user",
          status: "verified",
          kind: "practice",
          text: "migration private marker",
        })
        if (!note || !hidden) throw new Error("missing scope fixtures")
        const run = yield* h.grant(scope)
        const search = (sessionID: SessionV2.ID) =>
          h.captured.settle({
            sessionID,
            ...toolIdentity,
            call: { type: "tool-call", id: randomUUID(), name: "memory_search", input: { query: "migration" } },
          })
        const published = yield* h.page(run.session_id, {
          action: "publish",
          layer,
          title: "Migration guide",
          summary: "Migration steps",
          body: "Verified migration instructions",
          sources: [MemoryPages.source(note)],
        })
        expect(published.result.type).not.toBe("error")
        const page = (yield* h.pages.list(scope))[0]!
        for (const action of ["list", "read"]) {
          const input = { action, id: page.id }
          expect((yield* h.page(run.session_id, { ...input, layer })).result.type).not.toBe("error")
          expect((yield* h.page(run.session_id, { ...input, layer: other })).result.type).toBe("error")
        }
        const found = JSON.stringify((yield* search(run.session_id)).output?.structured)
        expect(found).toContain(note.id)
        expect(found).toContain(page.id)
        expect(found).not.toContain(hidden.id)
        const ordinary = yield* h.create()
        expect(JSON.stringify((yield* search(ordinary.id)).output?.structured)).toContain(hidden.id)
        yield* h.tidy.finish(run.id, "cancelled")
        expect((yield* search(run.session_id)).result.type).toBe("error")
        expect((yield* h.page(run.session_id, { action: "list", layer })).result.type).toBe("error")
        expect((yield* h.page(run.session_id, { action: "read", id: page.id, layer })).result.type).toBe("error")
      }),
    ))

for (const boundary of ["cancel", "delete", "model", "disabled"] as const)
  test(`an already materialized memory_review rechecks ${boundary} before changing notes`, () =>
    withMemory((h, settings) =>
      Effect.gen(function* () {
        const run = yield* h.grant()
        const note = (yield* h.store.write({
          scope: h.project,
          kind: "practice",
          text: "keep the original evidence",
          origin: "model",
          status: "unverified",
        }))!
        expect((yield* h.review(run.session_id)).result.type).not.toBe("error")
        if (boundary === "cancel") yield* h.tidy.finish(run.id, "cancelled")
        if (boundary === "delete") {
          yield* h.sessions.remove(run.session_id)
          yield* h.create(run.session_id)
        }
        if (boundary === "model")
          yield* h.sessions.switchModel({
            sessionID: run.session_id,
            model: { ...model, id: ModelV2.ID.make("different") },
          })
        if (boundary === "disabled") settings.enabled = false
        expect(
          (yield* h.review(run.session_id, {
            decisions: [{ id: note.id, action: "stale", basis: "late model reply" }],
          })).result.type,
        ).toBe("error")
        expect((yield* h.review(run.session_id)).result.type).toBe("error")
        expect(yield* h.store.get(note.id)).toEqual(note)
      }),
    ))

test("page tools publish only within a live confirmed scope, then support ordinary search and deep reading", () =>
  withMemory((h, settings) =>
    Effect.gen(function* () {
      const ordinary = yield* h.create()
      const note = yield* h.store.write({
        scope: h.project,
        kind: "practice",
        origin: "user",
        status: "verified",
        text: "Use the database harness",
      })
      if (!note) throw new Error("fixture note missing")
      const input = {
        action: "publish",
        title: "Database testing",
        summary: "Use the isolated harness",
        body: "Run database checks in the isolated harness using walrecovery.",
        sources: [MemoryPages.source(note)],
      }
      expect((yield* h.page(ordinary.id, input)).result.type).toBe("error")
      const run = yield* h.grant()
      expect(
        JSON.stringify((yield* h.page(run.session_id, { action: "sources", notes: [note.id] })).output?.structured),
      ).toContain(MemoryPages.source(note).digest)
      expect((yield* h.page(run.session_id, { ...input, layer: "user" })).result.type).toBe("error")
      expect((yield* h.page(run.session_id, input)).result.type).not.toBe("error")
      const saved = (yield* h.pages.list(h.project))[0]
      if (!saved) throw new Error("published page missing")
      const listed = yield* h.page(ordinary.id, { action: "list", query: "database" })
      expect(JSON.stringify(listed.output?.structured)).toContain(saved.summary)
      expect(JSON.stringify(listed.output?.structured)).not.toContain(saved.body)
      const found = yield* h.page(ordinary.id, { action: "list", query: "walrecovery" })
      const card = {
        id: saved.id,
        title: saved.title,
        summary: saved.summary,
        revision: saved.revision,
        status: "current",
      }
      expect(found.output?.structured).toEqual({ pages: [card] })
      const otherLayer = yield* h.page(ordinary.id, { action: "list", query: "walrecovery", layer: "user" })
      expect(otherLayer.output?.structured).toEqual({ pages: [] })
      expect(
        JSON.stringify((yield* h.page(ordinary.id, { action: "read", id: saved.id })).output?.structured),
      ).toContain(saved.body)
      expect((yield* h.page(ordinary.id, { action: "read", id: saved.id, layer: "user" })).result.type).toBe("error")
      const searched = yield* h.captured.settle({
        sessionID: ordinary.id,
        ...toolIdentity,
        call: { type: "tool-call", id: randomUUID(), name: "memory_search", input: { query: "database" } },
      })
      expect(JSON.stringify(searched.output?.structured)).toContain(saved.id)
      yield* h.tidy.finish(run.id, "cancelled")
      expect((yield* h.page(run.session_id, { ...input, title: "Late page" })).result.type).toBe("error")
      yield* h.store.edit(note.id, { text: "Use the revised harness" })
      const staleHeading = yield* h.page(ordinary.id, { action: "list", query: "database" })
      expect(staleHeading.output?.structured).toEqual({ pages: [{ ...card, status: "stale" }] })
      const staleBody = yield* h.page(ordinary.id, { action: "list", query: "walrecovery" })
      expect(staleBody.output?.structured).toEqual({ pages: [] })
      const staleRead = yield* h.page(ordinary.id, { action: "read", id: saved.id })
      expect(staleRead.output?.structured).toMatchObject({ page: { id: saved.id, status: "stale", body: saved.body } })
      // The user keeps the page, but removing its source must also
      // withdraw the old wording from every model-facing lookup path.
      yield* h.store.remove(note.id)
      expect(yield* h.pages.get(h.project, saved.id)).toMatchObject({ body: saved.body, status: "stale" })
      expect((yield* h.page(ordinary.id, { action: "read", id: saved.id })).result.type).toBe("error")
      expect((yield* h.page(ordinary.id, { action: "list", query: "database" })).output?.structured).toEqual({
        pages: [],
      })
      const hidden = yield* h.captured.settle({
        sessionID: ordinary.id,
        ...toolIdentity,
        call: { type: "tool-call", id: randomUUID(), name: "memory_search", input: { query: "database" } },
      })
      expect(hidden.output?.structured).toMatchObject({ pages: [] })
      settings.enabled = false
      expect((yield* h.page(ordinary.id, { action: "read", id: saved.id })).result.type).toBe("error")
    }),
  ))

for (const boundary of ["ordinary", "cancel", "model", "disabled", "layer"] as const)
  test(`page source receipts recheck ${boundary} at execution`, () =>
    withMemory((h, settings) =>
      Effect.gen(function* () {
        const run = yield* h.grant()
        const note = yield* h.store.write({
          scope: h.project,
          origin: "user",
          status: "verified",
          kind: "practice",
          text: "source receipt fixture",
        })
        if (!note) throw new Error("source fixture missing")
        expect((yield* h.page(run.session_id, { action: "sources", notes: [note.id] })).result.type).not.toBe("error")
        if (boundary === "cancel") yield* h.tidy.finish(run.id, "cancelled")
        if (boundary === "model")
          yield* h.sessions.switchModel({
            sessionID: run.session_id,
            model: { ...model, id: ModelV2.ID.make("another-model") },
          })
        if (boundary === "disabled") settings.enabled = false
        const sessionID = boundary === "ordinary" ? (yield* h.create()).id : run.session_id
        const result = yield* h.page(sessionID, {
          action: "sources",
          notes: [note.id],
          layer: boundary === "layer" ? "user" : "project",
        })
        expect(result.result.type).toBe("error")
        expect(JSON.stringify(result.output?.structured ?? {})).not.toContain(note.text)
      }),
    ))

async function withMemory(
  body: (h: Effect.Success<typeof setup>, settings: { enabled: boolean }) => Effect.Effect<void, unknown, Scope.Scope>,
) {
  await using tmp = await tmpdir()
  const settings = { enabled: true }
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* body(yield* setup, settings)
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(
          LayerNode.group([
            MemoryTool.node,
            MemoryPageTool.node,
            MemoryPages.node,
            MemoryStore.node,
            MemoryTidyStore.node,
            SessionV2.node,
            Location.node,
            ToolRegistry.node,
          ]),
          [
            [Location.node, Layer.succeed(Location.Service, location({ directory: AbsolutePath.make(tmp.path) }))],
            [
              Global.node,
              Global.layerWith({
                data: path.join(tmp.path, "data"),
                config: path.join(tmp.path, "config"),
                state: path.join(tmp.path, "state"),
              }),
            ],
            [SessionExecution.node, SessionExecution.noopLayer],
            [
              Config.node,
              Layer.succeed(
                Config.Service,
                Config.Service.of({
                  entries: () =>
                    Effect.sync(() => [
                      new Config.Document({
                        type: "document",
                        info: new Config.Info({ memory: { enabled: settings.enabled } }),
                      }),
                    ]),
                }),
              ),
            ],
          ],
        ),
      ),
      Effect.scoped,
    ),
  )
}
