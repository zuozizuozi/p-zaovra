import { expect, test } from "bun:test"
import path from "node:path"
import { DateTime, Effect, Layer, ManagedRuntime, Schema } from "effect"
import { Memory } from "@zaovra-ai/schema/memory"
import { Config } from "../src/config"
import { Database } from "../src/database/database"
import { AppNodeBuilder } from "../src/effect/app-node-builder"
import { LayerNode } from "../src/effect/layer-node"
import { EventV2 } from "../src/event"
import { Global } from "../src/global"
import { Location } from "../src/location"
import { MemoryContext } from "../src/memory/context"
import { MemoryStore } from "../src/memory/store"
import { AbsolutePath } from "../src/schema"
import { SessionV2 } from "../src/session"
import { SessionContextEpoch } from "../src/session/context-epoch"
import { SessionEvent } from "../src/session/event"
import { SessionExecution } from "../src/session/execution"
import { SessionMessage } from "../src/session/message"
import { SystemContext } from "../src/system-context"
import { SystemContextRegistry } from "../src/system-context/registry"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"

test("memory edits wait for compaction across restarts but erasure invalidates the affected index immediately", async () => {
  await using temp = await tmpdir()
  const runtime = () =>
    ManagedRuntime.make(
      AppNodeBuilder.build(
        LayerNode.group([
          MemoryContext.node,
          MemoryStore.node,
          SessionV2.node,
          Location.node,
          SystemContextRegistry.node,
          Database.node,
          EventV2.node,
        ]),
        [
          [Location.node, Layer.succeed(Location.Service, location({ directory: AbsolutePath.make(temp.path) }))],
          [Database.node, Database.layerFromPath(path.join(temp.path, "epochs.db"))],
          [SessionExecution.node, SessionExecution.noopLayer],
          [
            Global.node,
            Global.layerWith({
              data: path.join(temp.path, "data"),
              config: path.join(temp.path, "config"),
              state: path.join(temp.path, "state"),
            }),
          ],
          [
            Config.node,
            Layer.succeed(
              Config.Service,
              Config.Service.of({
                entries: () =>
                  Effect.succeed([
                    new Config.Document({ type: "document", info: new Config.Info({ memory: { enabled: true } }) }),
                  ]),
              }),
            ),
          ],
        ],
      ),
    )
  const first = runtime()
  const saved = await first
    .runPromise(
      Effect.gen(function* () {
        const sessions = yield* SessionV2.Service
        const memory = yield* MemoryStore.Service
        const registry = yield* SystemContextRegistry.Service
        const database = yield* Database.Service
        const events = yield* EventV2.Service
        const here = yield* Location.Service
        const scope = yield* memory.scope({ project: here.project.id, directory: here.directory })
        const note = yield* memory.write({
          scope,
          kind: "convention",
          text: "original memory text",
          origin: "user",
          status: "verified",
        })
        if (!note) throw new Error("fixture note missing")
        const dependent = (yield* memory.write({
          scope,
          kind: "practice",
          text: "File dependent historical memory",
          origin: "user",
          status: "verified",
        }))!
        const a = yield* sessions.create({ location: { directory: here.directory } })
        const before = yield* SessionContextEpoch.initialize(database.db, registry.load(), a.id)
        if (!before) throw new Error("fixture epoch missing")
        expect(before.baseline).toContain("original memory text")
        expect(before.baseline).toContain("File dependent historical memory")
        yield* memory.bindFiles({
          scope,
          id: dependent.id,
          expectedRevision: 0,
          files: [
            {
              path: "source.txt",
              directory: here.directory,
              identity: "storage-fixture",
              digest: "a".repeat(64),
              bytes: 1,
              sessionID: a.id,
              seq: 1,
            },
          ],
        })
        yield* memory.checkFiles({
          scope,
          id: dependent.id,
          expectedRevision: 1,
          results: [{ path: "source.txt", state: "unchanged" }],
        })

        yield* memory.edit(note.id, { text: "new memory text" })
        const b = yield* sessions.create({ location: { directory: here.directory } })
        const newer = yield* SessionContextEpoch.initialize(database.db, registry.load(), b.id)
        expect(newer?.baseline).toContain("new memory text")
        expect(newer?.baseline).not.toContain("original memory text")
        expect(newer?.baseline).not.toContain("File dependent historical memory")
        expect(yield* SessionContextEpoch.prepare(database.db, events, registry.load(), a.id)).toEqual(before)
        expect((yield* sessions.context(a.id)).some((message) => message.type === "system")).toBe(false)
        return { id: a.id, before, note: note.id, scope }
      }),
    )
    .finally(() => first.dispose())
  const second = runtime()
  await second
    .runPromise(
      Effect.gen(function* () {
        const database = yield* Database.Service
        const registry = yield* SystemContextRegistry.Service
        const events = yield* EventV2.Service
        const memory = yield* MemoryStore.Service
        expect(yield* SessionContextEpoch.prepare(database.db, events, registry.load(), saved.id)).toEqual(saved.before)
        const other = Memory.Scope.make("another_project")
        yield* memory.write({
          scope: other,
          kind: "convention",
          text: "other project text",
          origin: "user",
          status: "verified",
        })
        yield* memory.clear(other)
        expect(yield* SessionContextEpoch.prepare(database.db, events, registry.load(), saved.id)).toEqual(saved.before)
        yield* memory.remove(saved.note)
        const unavailable = SystemContext.make({
          key: SystemContext.Key.make("fixture/paused"),
          codec: Schema.toCodecJson(Schema.String),
          load: Effect.succeed(SystemContext.unavailable),
          baseline: String,
          update: (_before, text) => text,
        })
        const blocked = registry.load().pipe(Effect.map((value) => SystemContext.combine([value, unavailable])))
        expect((yield* Effect.flip(SessionContextEpoch.prepare(database.db, events, blocked, saved.id)))._tag).toBe(
          "SystemContext.InitializationBlocked",
        )
        // A failed observation must not clear the revocation or fall back to old text.
        const erased = yield* SessionContextEpoch.prepare(database.db, events, registry.load(), saved.id)
        expect(erased.baseline).not.toContain("original memory text")
        expect(erased.baseline).not.toContain("new memory text")
        expect(erased.baseline).toContain("No notes in this index.")
        expect(yield* SessionContextEpoch.prepare(database.db, events, registry.load(), saved.id)).toEqual(erased)
        yield* events.publish(SessionEvent.Compaction.Ended, {
          sessionID: saved.id,
          timestamp: DateTime.makeUnsafe(0),
          messageID: SessionMessage.ID.create(),
          reason: "manual",
          text: "summary",
          recent: "",
        })
        const compacted = yield* SessionContextEpoch.prepare(database.db, events, registry.load(), saved.id)
        expect(compacted.baseline).not.toContain("original memory text")
        expect(compacted.baseline).not.toContain("new memory text")
        expect(compacted.baseline).toContain("No notes in this index.")
        expect(compacted.baselineSeq).toBeGreaterThan(saved.before.baselineSeq)

        const prepare = () => SessionContextEpoch.prepare(database.db, events, registry.load(), saved.id)
        const added = yield* memory.write({
          scope: Memory.Scope.user,
          kind: "preference",
          text: "Use the current setting",
          origin: "user",
          status: "verified",
        })
        if (!added) throw new Error("missing preference")
        expect(yield* memory.refreshContext(Memory.Scope.user)).toBe(false)
        expect(yield* memory.refreshContext(other)).toBe(true)
        expect(yield* prepare()).toEqual(compacted)
        const original = yield* memory.boundary(saved.scope)
        expect(yield* memory.refreshContext(saved.scope)).toBe(true)
        const refreshed = yield* prepare()
        expect(refreshed.baseline).toContain("Use the current setting")
        expect(yield* prepare()).toEqual(refreshed)
        const revision = yield* memory.boundary(saved.scope)
        expect(revision).not.toBe(original)
        yield* memory.edit(added.id, { text: "Use only the revised setting" })
        expect(yield* prepare()).toEqual(refreshed)
        expect(yield* memory.refreshContext(saved.scope)).toBe(true)
        expect(yield* memory.boundary(saved.scope)).not.toBe(revision)
        const edited = yield* prepare()
        expect(edited.baseline).not.toContain("Use the current setting")
        expect(edited.baseline).toContain("Use only the revised setting")
        expect(edited.baselineSeq).toBe(refreshed.baselineSeq)
      }),
    )
    .finally(() => second.dispose())
})
