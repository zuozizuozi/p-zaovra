import { describe, expect, test } from "bun:test"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { EffectDrizzleSqlite } from "@zaovra-ai/effect-drizzle-sqlite"
import { DatabaseMigration } from "@zaovra-ai/core/database/migration"
import memoryMigration from "@zaovra-ai/core/database/migration/20261113202309_agent-memory"
import pageMigration from "@zaovra-ai/core/database/migration/20261115181429_memory-pages"
import fileMigration from "@zaovra-ai/core/database/migration/20261115184829_memory-file-links"
import digestMigration from "@zaovra-ai/core/database/migration/20261119153927_memory-extracted-digest"
import deletedExtractions from "@zaovra-ai/core/database/migration/20261212194000_memory-deleted-extractions"
import tidyHistory from "@zaovra-ai/core/database/migration/20261212205300_memory-tidy-history"
import automaticRecords from "@zaovra-ai/core/database/migration/20261212223800_memory-automatic-records"
import quotedInstructions from "@zaovra-ai/core/database/migration/20261213040000_memory-quoted-instructions"
import declinedPrompts from "@zaovra-ai/core/database/migration/20261213073600_memory-declined-prompts"
import declinedStorage from "@zaovra-ai/core/database/migration/20261213090700_memory-retention-storage"
import assignmentReasons from "@zaovra-ai/core/database/migration/20261213091000_memory-assignment-reasons"
import contextRevocation from "@zaovra-ai/core/database/migration/20261213101600_memory-context-revocation"
import erasureIndex from "@zaovra-ai/core/database/migration/20261213102018_memory-erasure-index"
import { MemoryRetention } from "@zaovra-ai/core/memory/retention"
import { Hash } from "../src/util/hash"
import { Effect } from "effect"
import { sql } from "drizzle-orm"

describe("agent memory migration", () => {
  const quoted = "以后本项目的导出格式固定为 MINT-692。"
  const reason = quoted + "原因是测试需要。"
  for (const { name, migration, source, verification, cases, retired } of [
    {
      name: "only retires single unmodified program observations proven to be quoted by their exact source",
      migration: quotedInstructions,
      source: "请分析这段话：“我们以前用过表格。" + quoted + "”",
      verification: "quoted example or recall question",
      cases: [
        ["b", "你还记住上次的部署步骤吗", "你还记住上次的部署步骤吗", ""],
        ["c", "Never commit debug files.", "Translate this:\nExample. Never commit debug files.", ""],
        ["d", "以后都使用 `bun test` 验证。", "以后都使用 `bun test` 验证。", ""],
        ["r", quoted, "请分析这个，" + quoted, ""],
      ],
      retired: ["a", "b", "c"],
    },
    {
      name: "only withdraws unedited automatic notes proven to come from a declined prompt",
      migration: declinedPrompts,
      source: "请不要把这条信息写进长期记忆。\n" + quoted,
      verification: MemoryRetention.declinedSource,
      cases: [
        ["b", quoted, quoted + "x".repeat(4300) + "。Do not retain this in long-term memory.", ""],
        ["c", reason, reason + "\n\n仅本次会话有效。", "reason"],
        ["d", quoted, quoted + "以后不要保存测试文件。", ""],
        ["r", quoted, "这段话不要存到记忆里。没有这条偏好。", ""],
        ...Array.from({ length: 36 }, (_, i) => ["s" + i, quoted, quoted, ""]),
        ["z", quoted, "这段话不要存到记忆里。" + quoted, ""],
      ],
      retired: ["a", "b", "c", "z"],
    },
    {
      name: "withdraws unattended storage refusals without rewriting user-edited or unrelated notes",
      migration: declinedStorage,
      source: quoted + "请勿把这个约定保存在记忆中。",
      verification: MemoryRetention.declinedSource,
      cases: [
        ["b", quoted, "这条别记。\n" + quoted, ""],
        ["c", reason, reason + "\n\n不要把这些记录在跨会话记忆里。", "reason"],
        ["d", quoted, quoted + "以后不要把日志保存在记忆目录中。", ""],
        ["r", quoted, "不要保存在记忆中。没有这条偏好。", ""],
        ["s", quoted, quoted + "这条不进长期记忆。", ""],
        ["t", quoted, quoted + "请勿把这个约定保存在记忆中。", "superseded"],
      ],
      retired: ["a", "b", "c", "s", "t"],
    },
  ])
    test(name, async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const db = yield* EffectDrizzleSqlite.makeWithDefaults()
          yield* DatabaseMigration.applyOnly(db, [memoryMigration, fileMigration])
          yield* db.run(sql`CREATE TABLE session_message(session_id TEXT, seq INTEGER, type TEXT, data TEXT)`)
          for (const [id, text, prompt, options] of [
            ...cases,
            ["a", quoted, source, ""],
            ["e", quoted, source + quoted, ""],
            ["f", quoted, source, "user"],
            ["g", quoted, source, "reviewed"],
            ["h", quoted, source, "revision"],
            ["i", quoted, source, "repeat"],
            ["j", quoted, source, "deleted"],
            ["k", quoted, source, "different-key"],
            ["l", quoted, source, "missing"],
            ["m", quoted, source, "wrong-seq"],
            ["n", quoted, source, "invalid-json"],
            ["o", quoted, source, "wrong-role"],
            ["p", quoted, source, "unverified"],
            ["q", quoted, source, "user-scope"],
          ]) {
            const key =
              "said:" +
              Hash.fast(
                (options === "different-key" ? "unrelated" : options === "reason" ? quoted : text).toLowerCase(),
              )
            if (options !== "missing")
              yield* db.run(sql`INSERT INTO session_message VALUES
            (${id},${options === "wrong-seq" ? 11 : 10},${options === "wrong-role" ? "assistant" : "user"},${options === "invalid-json" ? "{" : JSON.stringify({ text: prompt })})`)
            yield* db.run(sql`INSERT INTO memory_note
            (id,scope,key,kind,text,origin,status,verification,session_id,seq,file_revision,hits,time_observed,time_created,time_updated,time_deleted) VALUES
            (${id},${options === "user-scope" ? "user" : id},${key},'preference',${text},${options === "user" ? "user" : "program"},
            ${options === "unverified" ? "unverified" : "verified"},${options === "reviewed" ? "checked by user" : "the user's own words"},
            ${id},10,${options === "revision" ? 1 : 0},${options === "repeat" ? 2 : 1},1,1,1,${options === "deleted" ? 2 : null})`)
            if (options === "superseded")
              yield* db.run(sql`UPDATE memory_note SET status='stale',file_revision=1,
                verification='superseded by a later explicit user setting' WHERE id=${id}`)
          }
          const original = () =>
            db.all(sql`SELECT id,scope,key,text,session_id,seq,origin,hits,time_deleted FROM memory_note ORDER BY id`)
          const before = yield* original()
          yield* DatabaseMigration.applyOnly(db, [migration])
          yield* DatabaseMigration.applyOnly(db, [migration])
          expect(yield* original()).toEqual(before)
          expect(
            yield* db.all(
              sql`SELECT id,file_revision AS rev,verification FROM memory_note WHERE status='stale' ORDER BY id`,
            ),
          ).toEqual(retired.map((id) => ({ id, rev: id === "t" ? 2 : 1, verification })))
          expect(yield* db.get(sql`SELECT count(*) AS n FROM migration WHERE id=${migration.id}`)).toEqual({
            n: 1,
          })
        }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
      )
    })

  test("orders old automatic settings with proven reasons while preserving ties and unrelated notes", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const db = yield* EffectDrizzleSqlite.makeWithDefaults()
        yield* DatabaseMigration.applyOnly(db, [memoryMigration, fileMigration])
        for (const [id, scope, time, suffix, flag] of [
          ["a", "A", 10, "", ""],
          ["b", "A", 20, "原因是有新要求。", ""],
          ["c", "A", 20, "原因是有新要求。", ""],
          ["d", "A", 30, "原因是有新要求。", "user"],
          ["e", "A", 40, "原因是有新要求。", "reviewed"],
          ["f", "A", 50, "原因是有新要求。", "deleted"],
          ["g", "A", 60, "原因是有新要求。", "whole"],
          ["h", "A", 70, "原因是有新要求。", "withdrawn"],
          ["i", "A", 80, "原因是需要额外检查；如果未通过，则延期。", ""],
          ["j", "user", 10, "", ""],
          ["k", "user", 20, "原因是有新要求。", ""],
          ["l", "B", 15, "", ""],
          ["m", "C", 15, "", ""],
          ["n", "C", 10, "原因是有新要求。", ""],
          ["o", "D", 12, " This is because exports changed.", "english"],
          ["p", "D", 14, "", "english"],
        ] as const) {
          const rule =
            flag === "english"
              ? "From now on, set the report code to " + id + "."
              : "以后本项目的报表标记固定为 " + id + "。"
          const text = rule + suffix
          const key = "said:" + Hash.fast((flag === "whole" ? text : rule).toLowerCase())
          yield* db.run(sql`INSERT INTO memory_note
            (id,scope,key,kind,text,origin,status,verification,time_observed,time_created,time_updated,time_deleted)
            VALUES (${id},${scope},${key},'preference',${text},${flag === "user" ? "user" : "program"},
             ${flag === "withdrawn" ? "stale" : "verified"},
             ${flag === "reviewed" ? "checked" : "the user's own words"},${time},1,1,${flag === "deleted" ? 61 : null})`)
        }
        const history = () =>
          db.all(sql`SELECT id,scope,key,text,origin,hits,time_observed,time_deleted FROM memory_note ORDER BY id`)
        const before = yield* history()
        yield* DatabaseMigration.applyOnly(db, [assignmentReasons])
        yield* DatabaseMigration.applyOnly(db, [assignmentReasons])
        expect(yield* history()).toEqual(before)
        expect(
          yield* db.all(
            sql`SELECT id,status,file_revision AS rev,verification FROM memory_note WHERE file_revision>0 ORDER BY id`,
          ),
        ).toEqual(
          ["a", "n", "o"].map((id) => ({
            id,
            status: "stale",
            rev: 1,
            verification: "superseded by a later explicit user setting",
          })),
        )
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
    )
  })

  test("upgrades existing data once and preserves notes on a second startup", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const db = yield* EffectDrizzleSqlite.makeWithDefaults()
        yield* db.run(sql`CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT NOT NULL)`)
        yield* db.run(sql`INSERT INTO session VALUES ('existing', 'Keep this conversation')`)
        yield* DatabaseMigration.applyOnly(db, [memoryMigration])
        yield* db.run(sql`INSERT INTO memory_note
          (id, scope, key, kind, text, origin, status, time_observed, time_created, time_updated)
          VALUES ('note', 'project', 'test-command', 'practice', 'bun test', 'user', 'verified', 1, 1, 1)`)
        yield* DatabaseMigration.applyOnly(db, [memoryMigration])
        expect(yield* db.all(sql`SELECT * FROM session`)).toEqual([{ id: "existing", title: "Keep this conversation" }])
        expect(yield* db.get(sql`SELECT text, hits FROM memory_note WHERE id = 'note'`)).toEqual({
          text: "bun test",
          hits: 1,
        })
        expect(yield* db.get(sql`SELECT count(*) AS count FROM migration WHERE id = ${memoryMigration.id}`)).toEqual({
          count: 1,
        })
        expect(
          yield* db.all(
            sql`SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'memory_note_scope_%' ORDER BY name`,
          ),
        ).toEqual([{ name: "memory_note_scope_key_idx" }, { name: "memory_note_scope_time_updated_idx" }])
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
    )
  })

  test("rolls back a partially applied migration and allows a clean retry", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const db = yield* EffectDrizzleSqlite.makeWithDefaults()
        yield* db.run(sql`CREATE TABLE sentinel (value TEXT)`)
        yield* db.run(sql`INSERT INTO sentinel VALUES ('untouched')`)
        yield* db.run(sql`CREATE INDEX memory_note_scope_key_idx ON sentinel(value)`)
        const failed = yield* Effect.exit(DatabaseMigration.applyOnly(db, [memoryMigration]))
        expect(failed._tag).toBe("Failure")
        expect(
          yield* db.get(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_note'`),
        ).toBeUndefined()
        expect(yield* db.get(sql`SELECT count(*) AS count FROM migration WHERE id = ${memoryMigration.id}`)).toEqual({
          count: 0,
        })
        expect(yield* db.all(sql`SELECT * FROM sentinel`)).toEqual([{ value: "untouched" }])
        yield* db.run(sql`DROP INDEX memory_note_scope_key_idx`)
        yield* DatabaseMigration.applyOnly(db, [memoryMigration])
        expect(yield* db.get(sql`SELECT count(*) AS count FROM memory_note`)).toEqual({ count: 0 })
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
    )
  })

  test("upgrades old erasures once without restoring text, old provenance, or guesses about missing sources", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const db = yield* EffectDrizzleSqlite.makeWithDefaults()
        yield* DatabaseMigration.applyOnly(db, [memoryMigration, fileMigration])
        yield* db.run(sql`CREATE TABLE session_message (
          id TEXT PRIMARY KEY, session_id TEXT NOT NULL, seq INTEGER NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL
        )`)
        // Force the second page of metadata. Only the exact source can supply a digest.
        yield* db.run(sql`WITH RECURSIVE numbers(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM numbers WHERE i<515)
          INSERT INTO session_message SELECT 'a'||i, 'session', i, 'user', '{}' FROM numbers`)
        const assistant = JSON.stringify({
          content: [
            { type: "text", text: "保留规则" },
            { type: "tool", text: "never hash me" },
            { type: "text", text: "A" },
          ],
        })
        yield* db.run(sql`INSERT INTO session_message VALUES
          ('m1','session',600,'assistant',${assistant}),
          ('m2','session',601,'user','{"text":"Original user statement"}'),
          ('m3','session',602,'user','invalid JSON'),
          ('m4','session',603,'system','{"text":"Host context"}'),
          ('m5','session',604,'assistant','{"content":[{"type":"text","text":{"toString":null}}]}')`)
        for (const [name, scope, session, message, seq, deleted] of [
          ["assistant", "project", "session", "m1", 600, 1],
          ["user", "user", "session", "m2", 601, 1],
          ["shared", "project", "session", "m2", 601, 1],
          ["gone", "project", "session", "missing", 600, 1],
          ["other-session", "project", "different", "m2", 601, 1],
          ["wrong-seq", "project", "session", "m1", 601, 1],
          ["invalid", "project", "session", "m3", 602, 1],
          ["hidden", "project", "session", "m4", 603, 1],
          ["invalid-text", "user", "session", "m5", 604, 1],
          ["live", "another", "session", "m1", 600, null],
        ] as const) {
          const key = "extracted:" + Hash.sha256(JSON.stringify([session, message, seq]))
          yield* db.run(sql`INSERT INTO memory_note
            (id, scope, key, kind, text, origin, status, time_observed, time_created, time_updated, time_deleted)
            VALUES (${name}, ${scope}, ${key}, 'decision', ${deleted ? "" : "Keep this note"}, 'consolidation', 'unverified', 1, 1, 1, ${deleted})`)
        }
        yield* DatabaseMigration.applyOnly(db, [digestMigration, deletedExtractions])
        const inspect = () =>
          db.all<{ id: string; extracted_digest: string | null }>(sql`
          SELECT id, extracted_digest FROM memory_note ORDER BY id`)
        const first = yield* inspect()
        expect(Object.fromEntries(first.map((row) => [row.id, row.extracted_digest]))).toEqual({
          assistant: Hash.sha256("保留规则\nA"),
          user: Hash.sha256("Original user statement"),
          shared: Hash.sha256("Original user statement"),
          gone: null,
          "other-session": null,
          "wrong-seq": null,
          invalid: null,
          hidden: null,
          "invalid-text": null,
          live: null,
        })
        expect(
          yield* db.get(sql`SELECT count(*) AS n FROM memory_note
          WHERE time_deleted = 1 AND text = '' AND verification IS NULL AND session_id IS NULL AND seq IS NULL`),
        ).toEqual({ n: 9 })
        expect(yield* db.get(sql`SELECT text FROM memory_note WHERE id='live'`)).toEqual({ text: "Keep this note" })
        yield* db.run(sql`DELETE FROM session_message`)
        yield* DatabaseMigration.applyOnly(db, [digestMigration, deletedExtractions])
        expect(yield* inspect()).toEqual(first)
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
    )
  })

  test("revokes unscoped tidy history once, preserving clean checkpoints, finished tasks and usage", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const db = yield* EffectDrizzleSqlite.makeWithDefaults()
        yield* db.run(sql`CREATE TABLE memory_tidy_run (
          id TEXT PRIMARY KEY, session_id TEXT UNIQUE, state TEXT, time_finished INTEGER, budget_pause TEXT)`)
        yield* db.run(sql`CREATE TABLE session_message (session_id TEXT, type TEXT, data TEXT)`)
        yield* db.run(sql`CREATE TABLE session_context_epoch (session_id TEXT, snapshot TEXT, baseline TEXT)`)
        yield* db.run(sql`CREATE TABLE memory_tidy_attempt (run_id TEXT, reserved INTEGER, actual INTEGER)`)
        const unsafe = ["mixed", "summary", "index", "matches", "system", "charged", "unknown", "broken"]
        for (const id of [...unsafe, "admitted", "checkpoint", "completed", "failed", "cancelled"])
          yield* db.run(sql`INSERT INTO memory_tidy_run VALUES (${id}, ${id}, 'active', NULL, 'checkpoint')`)
        yield* db.run(sql`UPDATE memory_tidy_run SET state = id, time_finished = 42
          WHERE id IN ('completed', 'failed', 'cancelled')`)
        yield* db.run(sql`INSERT INTO session_message VALUES
          ('mixed','assistant','{"content":[{"type":"tool","name":"memory_search"}]}'),
          ('summary','compaction','{"text":"old summary"}'),
          ('system','system','{"text":"<memory title=...>"}'),
          ('broken','assistant','invalid'),
          ('admitted','user','{}'),
          ('checkpoint','assistant','{"content":[]}'),
          ('completed','compaction','{}')`)
        yield* db.run(sql`INSERT INTO session_context_epoch VALUES
          ('index','{"memory/index": []}',''), ('matches','{"memory/task-search": {}}',''),
          ('checkpoint','{}','Only configuration')`)
        yield* db.run(sql`INSERT INTO memory_tidy_attempt VALUES ('charged', 120, 50), ('unknown', 130, NULL)`)
        const accounting = () => db.all(sql`SELECT * FROM memory_tidy_attempt ORDER BY run_id`)
        const previous = yield* accounting()
        yield* DatabaseMigration.applyOnly(db, [tidyHistory])
        const tasks = () =>
          db.all<{ id: string; state: string; time_finished: number | null; budget_pause: string }>(
            sql`SELECT * FROM memory_tidy_run ORDER BY id`,
          )
        const first = yield* tasks()
        for (const row of first) {
          expect(row.budget_pause).toBe("checkpoint")
          if (unsafe.includes(row.id)) {
            expect(row.state).toBe("cancelled")
            expect(row.time_finished).toBeGreaterThan(42)
          } else if (row.id === "admitted" || row.id === "checkpoint") {
            expect(row.state).toBe("active")
            expect(row.time_finished).toBeNull()
          } else {
            expect(row.state).toBe(row.id)
            expect(row.time_finished).toBe(42)
          }
        }
        expect(yield* accounting()).toEqual(previous)
        expect(yield* db.get(sql`SELECT count(*) AS n FROM session_message`)).toEqual({ n: 7 })
        yield* db.run(sql`INSERT INTO memory_tidy_attempt VALUES ('checkpoint', 100, 50)`)
        yield* DatabaseMigration.applyOnly(db, [tidyHistory])
        expect(yield* tasks()).toEqual(first)
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
    )
  })

  test("retires only provably obsolete automatic records across pages and leaves the evidence intact", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const db = yield* EffectDrizzleSqlite.makeWithDefaults()
        yield* DatabaseMigration.applyOnly(db, [memoryMigration, fileMigration])
        const rule = (value: string) => "以后本项目的导出格式固定为 " + value + "。"
        const shown = "test: \x60Write-Output 'npm test'\x60"
        for (const [id, scope, text, time, origin, kind, deleted] of [
          ["a-old", "p1", rule("OLD"), 10, "program", "preference", null],
          ["a-tie", "p1", rule("TIE"), 10, "program", "preference", null],
          ["b-other", "p2", rule("OTHER"), 15, "program", "preference", null],
          ["c-other-field", "p1", "以后本项目的导入格式固定为 CSV。", 5, "program", "preference", null],
          ["d-complex", "p1", "以后本项目的导出格式固定为 CSV，保留 BOM。", 5, "program", "preference", null],
          ["e-shown", "p1", shown, 5, "program", "practice", null],
          ["f-real", "p1", "test: \x60npm test\x60", 5, "program", "practice", null],
          ["g-manual", "p1", shown, 5, "user", "practice", null],
          ["h-confirmed", "p1", rule("HUMAN"), 100, "user", "preference", null],
          ["i-retracted", "p1", "", 100, "program", "preference", 102],
          ["j-user-layer", "user", rule("GLOBAL"), 4, "program", "preference", null],
          ["k-user-layer", "user", rule("NEW"), 60, "program", "preference", null],
          ["l-same-time", "p3", rule("X"), 40, "program", "preference", null],
          ["m-same-time", "p3", rule("Y"), 40, "program", "preference", null],
          ["z-latest", "p1", rule("CURRENT"), 30, "program", "preference", null],
          ["z-prior", "p1", rule("BEFORE"), 12, "program", "preference", null],
        ] as const) {
          const key = (kind === "practice" ? "check:" : "said:") + id
          const verification = deleted ? null : kind === "practice" ? "exit 0" : "the user's own words"
          yield* db.run(sql`INSERT INTO memory_note
            (id,scope,key,kind,text,origin,status,verification,time_observed,time_created,time_updated,time_deleted,hits)
            VALUES (${id},${scope},${key},${kind},${text},${origin},'verified',${verification},${time},1,2,${deleted},3)`)
        }
        yield* db.run(sql`WITH RECURSIVE numbers(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM numbers WHERE i<516)
          INSERT INTO memory_note (id,scope,key,kind,text,origin,status,verification,time_observed,time_created,time_updated)
          SELECT 'n'||i,'p1','check:padding'||i,'practice','test: keep','program','verified','exit 0',1,1,1 FROM numbers`)
        const retained = () =>
          db.all(
            sql`SELECT id, key, text, hits, origin, scope, time_deleted, time_observed FROM memory_note ORDER BY id`,
          )
        const before = yield* retained()
        const changed = () =>
          db.all(sql`SELECT id, status, file_revision AS rev FROM memory_note WHERE status <> 'verified' ORDER BY id`)
        yield* DatabaseMigration.applyOnly(db, [automaticRecords])
        expect(yield* retained()).toEqual(before)
        const expected = ["a-old", "a-tie", "e-shown", "z-prior"].map((id) => ({ id, status: "stale", rev: 1 }))
        expect(yield* changed()).toEqual(expected)
        yield* DatabaseMigration.applyOnly(db, [automaticRecords])
        expect(yield* changed()).toEqual(expected)
        expect(yield* db.get(sql`SELECT count(*) AS n FROM migration WHERE id=${automaticRecords.id}`)).toEqual({
          n: 1,
        })
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
    )
  })

  test("retires only exposed epochs, including withdrawn system updates, without changing the transcript", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const db = yield* EffectDrizzleSqlite.makeWithDefaults()
        yield* DatabaseMigration.applyOnly(db, [memoryMigration, pageMigration])
        yield* db.run(sql`CREATE TABLE session_context_epoch(session_id TEXT, baseline TEXT, baseline_seq INTEGER)`)
        yield* db.run(sql`CREATE TABLE session_message(session_id TEXT, seq INTEGER, type TEXT, data TEXT)`)
        yield* db.run(sql`INSERT INTO session_context_epoch VALUES
          ('index', '<memory title="old">', 1), ('pre', 'Instructions from: old', 1),
          ('remote', '', 1), ('task', '', 1), ('safe', 'Hello', 4), ('user', '', 0)`)
        yield* db.run(sql`INSERT INTO session_message VALUES
          ('remote', 2, 'system', 'Instructions from: old'), ('task', 3, 'system', '<memory-task-search>'),
          ('safe', 4, 'system', '<memory title="expired">'), ('user', 2, 'user', '<memory title="example">')`)
        const messages = yield* db.all(sql`SELECT * FROM session_message ORDER BY session_id`)
        yield* DatabaseMigration.applyOnly(db, [contextRevocation])
        expect(yield* db.all(sql`SELECT session_id FROM session_context_epoch ORDER BY session_id`)).toEqual([
          { session_id: "safe" },
          { session_id: "user" },
        ])
        yield* db.run(sql`INSERT INTO session_context_epoch VALUES ('fresh', '<memory title="new">', 5)`)
        yield* DatabaseMigration.applyOnly(db, [contextRevocation])
        expect(yield* db.get(sql`SELECT count(*) AS n FROM session_context_epoch`)).toEqual({ n: 3 })
        expect(yield* db.all(sql`SELECT * FROM session_message ORDER BY session_id`)).toEqual(messages)
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
    )
  })

  test("fresh schema and upgrade use the same memory columns and indexes", async () => {
    const inspect = (fresh: boolean) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const db = yield* EffectDrizzleSqlite.makeWithDefaults()
          if (fresh) yield* DatabaseMigration.apply(db)
          if (!fresh)
            yield* DatabaseMigration.applyOnly(db, [
              memoryMigration,
              pageMigration,
              fileMigration,
              digestMigration,
              erasureIndex,
            ])
          return {
            // ALTER TABLE appends columns; physical ordinal is not part of the
            // named-column contract. Compare every logical constraint instead.
            columns: yield* db.all(sql`SELECT name, type, "notnull", dflt_value, pk
              FROM pragma_table_info('memory_note') ORDER BY name`),
            indexes: yield* db.all(
              sql`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('memory_note', 'memory_page') ORDER BY name`,
            ),
          }
        }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })), Effect.scoped),
      )
    expect(await inspect(true)).toEqual(await inspect(false))
  })
})
