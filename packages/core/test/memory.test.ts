import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { sql } from "drizzle-orm"
import { Database } from "@zaovra-ai/core/database/database"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { EventV2 } from "@zaovra-ai/core/event"
import { MemoryContext } from "@zaovra-ai/core/memory/context"
import { MemoryRecorder } from "@zaovra-ai/core/memory/recorder"
import { MemoryRetention } from "@zaovra-ai/core/memory/retention"
import { MemoryStore } from "@zaovra-ai/core/memory/store"
import { Memory } from "@zaovra-ai/schema/memory"
import { Project } from "@zaovra-ai/core/project"
import { ProjectTable } from "@zaovra-ai/core/project/sql"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { SessionEvent } from "@zaovra-ai/core/session/event"
import { SessionMessage } from "@zaovra-ai/core/session/message"
import { SessionV2 } from "@zaovra-ai/core/session"
import { SessionMessageTable, SessionTable } from "@zaovra-ai/core/session/sql"
import { DateTime } from "effect"
import { testEffect } from "./lib/effect"
import { Hash } from "@zaovra-ai/core/util/hash"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, EventV2.node, MemoryStore.node, MemoryRecorder.node])),
)

const place = { project: Project.ID.global, directory: "/project" }
const project = MemoryStore.scope(place)
const user = Memory.Scope.user
const first = SessionV2.ID.make("ses_memory_first")
const second = SessionV2.ID.make("ses_memory_second")

const setup = Effect.gen(function* () {
  const store = yield* MemoryStore.Service
  yield* store.scope(place)
  const { db } = yield* Database.Service
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* db
    .insert(SessionTable)
    .values(
      [first, second].map((id, index) => ({
        id,
        project_id: Project.ID.global,
        slug: id,
        directory: "/project",
        title: index === 0 ? "修登录超时" : "加导出按钮",
        version: "test",
        agent: "test",
      })),
    )
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
})

const say = (session: SessionV2.ID, seq: number, type: "user" | "assistant", text: string) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db
      .insert(SessionMessageTable)
      .values({
        id: SessionMessage.ID.make(`msg_${session}_${seq}`),
        session_id: session,
        type,
        seq,
        time_created: 1_700_000_000_000 + seq,
        data: (type === "user"
          ? { text, time: { created: 1 } }
          : {
              content: [
                {
                  type: "tool",
                  id: "call",
                  name: "bash",
                  state: { status: "completed", input: { command: "隐藏的工具输入 redis" } },
                },
                { type: "text", id: "text", text },
              ],
              time: { created: 1 },
            }) as never,
      })
      .run()
      .pipe(Effect.orDie)
  })

const check = {
  scope: project,
  kind: "practice" as const,
  key: "check:test::bun test",
  text: "test: `bun test`",
  verification: "exit 0",
}

describe("memory store", () => {
  test("recognizes explicit credential values without discarding password handling rules", () => {
    for (const text of [
      "以后本项目的测试环境密码固定为 FABLE-019。",
      "Remember that the staging API key is MOCK-LARK-073.",
      "以后请在测试前检查目录。原因是 API_KEY=DEMO-THORN-510。",
      "以后本项目的测试连接固定为 https://sample:DEMO-HERON-295@example.invalid/ 。",
      'Always use {"access_token": "SAMPLE-ORCHID-17"}.',
      "From now on, use Authorization: Bearer MOCK-169.",
      "以后请使用测试账户。\n测试口令为：样例专用。",
      "以后请使用本地连接。\n" + "x".repeat(4500) + "\nDB_PASSWORD=MOCK-486",
    ])
      expect(MemoryRecorder.standingInstructions(text)).toEqual([])
    for (const instruction of [
      "以后请禁止向日志输出密码。",
      "以后本项目的密码长度下限为 16。",
      "Always use API keys from the environment.",
      "Always use token budgets below 4096.",
    ])
      expect(MemoryRecorder.standingInstructions(instruction)).toEqual([{ instruction, text: instruction }])
  })

  it.live("excludes labelled values and their replies from models while preserving local editing", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const text = "测试口令是 DEMO-CEDAR-928。"
      const note = { scope: project, kind: "decision" as const, status: "verified" as const, text }
      expect(yield* store.write({ ...note, origin: "model" })).toBeUndefined()
      expect(yield* store.write({ ...note, origin: "model", text: "Use staging.", verification: text })).toBeUndefined()
      expect(yield* store.observe({ ...check, text, sessionID: first })).toBeUndefined()
      const local = yield* store.write({ ...note, origin: "user" })
      expect((yield* store.get(local!.id))?.text).toBe(text)
      expect(MemoryContext.lines(yield* store.list(project))).toEqual([])
      yield* say(first, 1, "user", text)
      yield* say(first, 2, "assistant", "Copying DEMO-CEDAR-928.")
      yield* say(first, 3, "user", "Review the staging configuration.")
      yield* say(first, 4, "assistant", "API_KEY=DEMO-ALDER-948")
      yield* say(first, 5, "user", "Font: WALNUT-527.")
      const search = (query: string) => store.search({ scope: project, query, place })
      expect(yield* search("CEDAR")).toEqual({ notes: [], sessions: [] })
      expect(yield* search("ALDER")).toEqual({ notes: [], sessions: [] })
      expect((yield* search("WALNUT")).sessions).toHaveLength(1)
      yield* store.edit(local!.id, { text: "Use the test account." })
      expect(MemoryContext.lines(yield* store.list(project)).join(" ")).toContain("Use the test account.")
    }),
  )

  test("a repository is one scope; folders that are not repositories do not share notes", () => {
    const repository = Project.ID.make("prj_repo")
    expect(MemoryStore.scope({ project: repository, directory: "/a" })).toBe(
      MemoryStore.scope({ project: repository, directory: "/a/b" }),
    )
    const left = MemoryStore.scope({ project: Project.ID.global, directory: "C:\\Users\\me\\报表" }, "win32")
    expect(left).toBe(MemoryStore.scope({ project: Project.ID.global, directory: "c:/users/me/报表" }, "win32"))
    expect(left).not.toBe(MemoryStore.scope({ project: Project.ID.global, directory: "C:/Users/me/合同" }, "win32"))
    expect(left).not.toBe(Memory.Scope.user)
  })

  it.live("a passed check becomes a practice only once a second conversation sees it too", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      expect((yield* store.observe({ ...check, sessionID: first }))?.status).toBe("unverified")
      expect((yield* store.observe({ ...check, sessionID: first }))?.status).toBe("unverified")
      const seen = yield* store.observe({ ...check, sessionID: second })
      expect(seen?.status).toBe("verified")
      expect(seen?.hits).toBe(3)
      expect(yield* store.list(project)).toHaveLength(1)
    }),
  )

  it.live("nothing is recorded for a scope that is turned off, and what was kept stays", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const kept = yield* store.observe({ ...check, key: "check:test::before-off", sessionID: first })
      yield* store.silence(project, true)
      expect(yield* store.observe({ ...check, key: "check:test::while-off", sessionID: first })).toBeUndefined()
      expect((yield* store.list(project)).map((note) => note.id)).toContain(kept!.id)
      yield* store.silence(project, false)
      expect(yield* store.observe({ ...check, key: "check:test::while-off", sessionID: first })).toBeDefined()
    }),
  )

  it.live("a review checks, retires and merges notes but leaves the user's own alone", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      yield* store.clear(project)
      const guess = yield* store.write({
        scope: project,
        kind: "pitfall",
        text: "构建前要设 BUILD_TARGET",
        origin: "model",
        status: "unverified",
      })
      const old = yield* store.write({
        scope: project,
        kind: "practice",
        text: "发布脚本是 scripts/release.js",
        origin: "model",
        status: "verified",
      })
      const twin = yield* store.write({
        scope: project,
        kind: "pitfall",
        text: "不设 BUILD_TARGET 构建会失败",
        origin: "model",
        status: "unverified",
      })
      const mine = yield* store.write({
        scope: project,
        kind: "preference",
        text: "用 pnpm",
        origin: "user",
        status: "verified",
      })
      const applied = yield* store.review(project, [
        { id: guess!.id, action: "verify", basis: "docs/build.md 写明；不设时 node build.js 退出码 2" },
        { id: old!.id, action: "stale", basis: "scripts/release.js 已不存在，现在是 scripts/publish.js" },
        {
          id: twin!.id,
          action: "merge",
          into: guess!.id,
          text: "构建前要设 BUILD_TARGET=web，否则 node build.js 失败",
          basis: "两条说的是同一件事",
        },
        { id: mine!.id, action: "stale", basis: "想当然" },
        { id: guess!.id, action: "stale", basis: " " },
        { id: Memory.ID.make("mem_missing"), action: "verify", basis: "x" },
      ])
      expect(applied.map((item) => item.result)).toEqual([
        "verified",
        "marked out of date",
        `merged into ${guess!.id}`,
        "refused: written by the user; only the user changes it",
        "refused: say what the decision rests on",
        "not found in this project",
      ])
      const notes = yield* store.list(project)
      expect(notes.map((note) => [note.text, note.status]).toSorted()).toEqual([
        ["发布脚本是 scripts/release.js", "stale"],
        ["构建前要设 BUILD_TARGET=web，否则 node build.js 失败", "verified"],
        ["用 pnpm", "verified"],
      ])
      // The merged duplicate is not written again as a separate note.
      expect(
        yield* store.write({
          scope: project,
          kind: "pitfall",
          text: "不设 BUILD_TARGET 构建会失败",
          origin: "model",
          status: "unverified",
        }),
      ).toBeUndefined()
      yield* store.clear(project)
    }),
  )

  it.live("a deleted note stays deleted, keeps no text, and is not recorded again", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const note = yield* store.observe({ ...check, key: "check:test::deleted", sessionID: first })
      yield* store.remove(note!.id)
      expect(yield* store.get(note!.id)).toBeUndefined()
      expect(yield* store.observe({ ...check, key: "check:test::deleted", sessionID: second })).toBeUndefined()
      expect((yield* store.list(project)).some((item) => item.id === note!.id)).toBe(false)
      const { db } = yield* Database.Service
      const rows = yield* db
        .all<{ text: string }>(`select text from memory_note where id = '${note!.id}'`)
        .pipe(Effect.orDie)
      expect(rows).toEqual([{ text: "" }])
    }),
  )

  it.live("the user's edit is kept when the host sees the fact again; clearing empties one scope only", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const note = yield* store.observe({ ...check, key: "check:test::edited", sessionID: first })
      const edited = yield* store.edit(note!.id, { text: "测试用 bun test，先装依赖" })
      expect(edited).toMatchObject({ origin: "user", status: "verified", text: "测试用 bun test，先装依赖" })
      const again = yield* store.observe({ ...check, key: "check:test::edited", sessionID: second })
      expect(again?.text).toBe("测试用 bun test，先装依赖")
      const kept = yield* store.write({
        scope: user,
        kind: "preference",
        text: "用中文回答",
        origin: "user",
        status: "verified",
      })
      expect(
        yield* store.write({
          scope: user,
          kind: "preference",
          text: " 用中文回答 ",
          origin: "user",
          status: "verified",
        }),
      ).toEqual(kept)
      yield* store.clear(project)
      expect(yield* store.list(project)).toEqual([])
      expect(yield* store.list(user)).toHaveLength(1)
      yield* store.clear(user)
    }),
  )

  it.live("old tidy responses cannot reintroduce deleted notes through conversation search", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const { db } = yield* Database.Service
      yield* say(first, 1, "assistant", "Status: goldenrod internal housekeeping output")
      yield* say(second, 1, "assistant", "Use goldenrod as a color in the welcome screen")
      yield* db.run(sql`INSERT INTO memory_tidy_run
        (id,request_id,session_id,scope,directory,model,token_limit,daily_limit,state,time_created)
        VALUES ('tidy','req',${first},${project},'/project','{}',100,200,'completed',1)`)
      const found = yield* store.search({ scope: project, place, query: "goldenrod" })
      expect(found.sessions.map((item) => item.sessionID)).toEqual([second])
      expect(JSON.stringify(found)).not.toContain("housekeeping")
    }),
  )

  it.live("search includes distant query matches in a long historical message within the session passage limit", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      yield* say(
        first,
        1,
        "user",
        "Review the resync candidate." + " Details.".repeat(70) + " The main commit was 0123456.",
      )
      const found = yield* store.search({ scope: project, place, query: "resync candidate main commit" })
      const passages = found.sessions[0]!.passages
      expect(passages.length).toBeLessThanOrEqual(3)
      expect(passages.some((item) => item.text.includes("resync candidate"))).toBe(true)
      expect(passages.some((item) => item.text.includes("main commit was 0123456"))).toBe(true)
    }),
  )

  it.live("search finds what was said in other conversations, not tool input and not the asking conversation", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      yield* say(first, 1, "user", "登录接口超时，帮我看看")
      yield* say(first, 2, "assistant", "原因找到了：连接池上限是 5，高峰期排队导致超时。已把上限调到 20。")
      yield* say(second, 1, "user", "上次登录超时最后怎么解决的？")
      const found = yield* store.search({ scope: project, place, query: "超时 连接池", exclude: second })
      expect(found.sessions).toHaveLength(1)
      expect(found.sessions[0]).toMatchObject({ sessionID: first, title: "修登录超时" })
      expect(found.sessions[0].passages[0].text).toContain("连接池上限是 5")
      // A question asked as a sentence still finds the message that holds most of it.
      const asked = yield* store.search({ scope: project, place, query: "登录接口 为什么 超时", exclude: second })
      expect(asked.sessions.map((item) => item.sessionID)).toEqual([first])
      expect((yield* store.search({ scope: project, place, query: "redis" })).sessions).toEqual([])
      expect(
        (yield* store.search({ scope: project, place, query: "登录", exclude: first })).sessions.map(
          (item) => item.sessionID,
        ),
      ).toEqual([second])
      expect((yield* store.search({ scope: project, place, query: "100%_" })).sessions).toEqual([])
    }),
  )
})

describe("memory recorder", () => {
  it.live("an upgraded refusal stays private until a later instruction or explicit user confirmation", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const { db } = yield* Database.Service
      const scope = Memory.Scope.make("declined-source")
      const text = "以后本项目的归档代号固定为 PINE829。"
      const record = (seq: number) =>
        store.observe({
          kind: "preference",
          scope,
          text,
          key: "said:" + Hash.fast(text.toLowerCase()),
          verification: MemoryStore.said,
          settled: true,
          sessionID: first,
          seq,
        })
      yield* say(first, 701, "user", text + "仅限本次对话。")
      expect(yield* record(701)).toBeUndefined()
      // Seed an older recorder's observation and its migrated state.
      const old = (yield* record(700))!
      const withdraw = () =>
        db
          .run(
            sql`UPDATE memory_note SET seq=701,file_revision=1,status='stale',verification=${MemoryRetention.declinedSource} WHERE id=${old.id}`,
          )
          .pipe(Effect.orDie)
      yield* withdraw()
      const find = () => store.search({ query: "PINE829", scope, exactScope: true })
      expect(yield* store.get(old.id)).toMatchObject({ text, status: "stale" })
      expect((yield* find()).notes).toEqual([])
      expect(JSON.stringify(MemoryContext.lines(yield* store.list(scope)))).not.toContain("PINE829")
      expect(yield* record(701)).toBeUndefined()
      yield* say(first, 702, "user", "不要把这条信息写进长期记忆。" + text)
      expect(yield* record(702)).toBeUndefined()
      yield* say(first, 703, "user", text)
      expect(yield* record(703)).toMatchObject({ id: old.id, status: "verified", seq: 703 })
      expect((yield* find()).notes).toHaveLength(1)
      yield* withdraw()
      yield* store.edit(old.id, { status: "stale" })
      yield* say(first, 704, "user", text)
      expect(yield* record(704)).toBeUndefined()
      expect((yield* find()).notes).toEqual([])
      yield* store.edit(old.id, { status: "verified" })
      expect((yield* find()).notes).toMatchObject([{ id: old.id, origin: "user", status: "verified" }])
    }),
  )

  it.live("a later explicit assignment retires just the previous automatic project setting", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const scope = Memory.Scope.make("setting-fixture")
      const text = (value: string) => "以后本项目的导出格式固定为 " + value + "。"
      const record = (sentence: string, target = scope) =>
        store.observe({
          kind: "preference",
          scope: target,
          text: sentence,
          key: "said:" + Hash.fast(sentence.toLowerCase().replace(/\s+/g, " ")),
          verification: MemoryStore.said,
          settled: true,
          sessionID: first,
        })
      const old = (yield* record(text("ALPHA-31")))!
      const elsewhere = (yield* record(text("ALPHA-31"), Memory.Scope.make("another-setting-fixture")))!
      const keep = yield* Effect.forEach(
        [
          "以后本项目的导入格式固定为 ALPHA-31。",
          "以后本项目的导出格式固定为 CSV，编码为 UTF-8。",
          "以后本项目的导出格式默认为 XML。",
          "以后本项目的导出格式固定为 CSV。原因是要兼容旧客户端。",
        ],
        (sentence) => record(sentence),
      )
      const manual = (yield* store.write({
        kind: "preference",
        scope,
        origin: "user",
        text: text("MANUAL-1"),
        status: "verified",
      }))!
      const current = (yield* record(text("BETA-82")))!
      expect((yield* store.get(old.id))?.status).toBe("stale")
      expect((yield* store.get(current.id))?.status).toBe("verified")
      expect(yield* store.get(elsewhere.id)).toEqual(elsewhere)
      expect(yield* store.get(manual.id)).toEqual(manual)
      for (const note of keep) expect(yield* store.get(note!.id)).toEqual(note)
      const refuse = yield* store.review(scope, [{ id: old.id, action: "verify", basis: "model prefers old" }])
      expect(refuse[0].result).toContain("refused")
      expect(MemoryContext.lines(yield* store.list(scope)).join("\n")).not.toContain(text("ALPHA-31"))
      expect(yield* record(text("ALPHA-31"))).toMatchObject({ id: old.id, status: "verified" })
      expect((yield* store.get(current.id))?.status).toBe("stale")
      yield* store.remove(old.id)
      expect(yield* record(text("ALPHA-31"))).toBeUndefined()
      expect((yield* store.get(current.id))?.status).toBe("stale")
      yield* store.edit(current.id, { status: "stale" })
      expect((yield* record(text("BETA-82")))?.status).toBe("stale")
    }),
  )

  it.live("an adjacent reason preserves assignment identity across corrections and returns", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      for (const [template, reason, revision] of [
        ["以后本项目的报表标记固定为 %。", "原因是需要与该客户的新版导出规范保持一致。", "这是因为已有新格式。"],
        [
          "From now on, set the report code to %.",
          " This is because exports changed.",
          " The reason is compatibility.",
        ],
      ]) {
        const scope = Memory.Scope.make("setting-reason-" + Hash.fast(template))
        const record = (value: string, suffix = "", from = first) => {
          const instruction = template.replace("%", value)
          const text = instruction + suffix
          expect(MemoryRecorder.standingInstructions(text)).toEqual([{ instruction, text }])
          return store.observe({
            kind: "preference",
            scope,
            text,
            key: "said:" + Hash.fast(instruction.toLowerCase().replace(/\s+/g, " ")),
            ...(suffix && { sourceText: instruction }),
            verification: MemoryStore.said,
            settled: true,
            sessionID: from,
          })
        }
        const old = (yield* record("CLOUD-824"))!
        const current = (yield* record("PINE-623", reason, second))!
        expect((yield* store.get(old.id))?.status).toBe("stale")
        expect(current.text).toContain(reason)
        const next = (yield* record("CORAL-142"))!
        expect((yield* store.get(current.id))?.status).toBe("stale")
        expect(yield* record("PINE-623", revision, second)).toMatchObject({
          id: current.id,
          status: "verified",
          text: template.replace("%", "PINE-623") + revision,
        })
        expect((yield* store.get(next.id))?.status).toBe("stale")
        yield* store.edit(current.id, { status: "stale" })
        expect((yield* record("PINE-623", reason))?.status).toBe("stale")
        yield* store.remove(current.id)
        expect(yield* record("PINE-623", reason)).toBeUndefined()
      }
    }),
  )

  it.live("a stale or edited setting is not silently reactivated and cannot supersede a newer one", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const scope = Memory.Scope.make("setting-edited-fixture")
      const observe = (value: string) =>
        store.observe({
          kind: "preference",
          scope,
          text: "From now on, set the export format to " + value + ".",
          key: "said:" + value,
          verification: MemoryStore.said,
          settled: true,
          sessionID: second,
        })
      const prior = (yield* observe("A"))!
      const active = (yield* observe("B"))!
      expect((yield* store.get(prior.id))?.status).toBe("stale")
      yield* store.edit(prior.id, { text: "Use a special format for archived reports." })
      expect((yield* observe("A"))?.origin).toBe("user")
      expect(yield* store.get(active.id)).toEqual(active)
      yield* store.edit(active.id, { status: "stale" })
      const third = (yield* observe("C"))!
      expect((yield* observe("B"))?.status).toBe("stale")
      expect(yield* store.get(third.id)).toEqual(third)
    }),
  )

  test("remembers the executed check, never command examples, pipelines, secrets or an external cwd", () => {
    const root = "/project"
    for (const command of ["node --test", "node --test package.test.cjs", "python -m pytest -q", "npx vitest run"]) {
      expect(MemoryRecorder.practice({ command, root })?.key).toBe("check:test::" + command)
    }
    for (const command of [
      "Write-Output 'npm test'",
      "echo pytest",
      "ls tools/jest",
      "npm test | tail -1",
      "npm test && echo done",
      "npm run test; echo success",
      "node --test-only",
      "bun test --token=fixture",
      "pytest --password placeholder",
      "bun test $(echo one)",
      "npm test -- --env=API_KEY=fake",
      "node --test --help",
    ])
      expect(MemoryRecorder.practice({ command, root })).toBeUndefined()
    expect(MemoryRecorder.practice({ command: "echo ok", declared: "test", root })).toBeUndefined()
    expect(MemoryRecorder.practice({ command: "bun test; echo done", declared: "test", root })).toBeUndefined()
    expect(MemoryRecorder.practice({ command: "bun test", cwd: "/other/project", root })).toBeUndefined()
  })

  test("recognises checks worth repeating and ignores everything else", () => {
    expect(MemoryRecorder.practice({ command: "bun test", root: "/project", cwd: "/project/packages/core" })).toEqual({
      kind: "practice",
      key: "check:test:packages/core:bun test",
      text: "test: `bun test` in packages/core",
      verification: "exit 0",
    })
    expect(MemoryRecorder.practice({ command: "make all", declared: "build", root: "/project" })?.key).toBe(
      "check:build::make all",
    )
    expect(MemoryRecorder.practice({ command: "ls -la", root: "/project" })).toBeUndefined()
    expect(MemoryRecorder.practice({ command: "node -e 1", declared: "smoke", root: "/project" })).toBeUndefined()
    expect(MemoryRecorder.practice({ command: "bun test\nrm -rf x", root: "/project" })).toBeUndefined()
    expect(MemoryRecorder.practice({ command: `bun test ${"x".repeat(200)}`, root: "/project" })).toBeUndefined()
  })

  test("keeps only sentences where the user says how things should be done from now on", () => {
    expect(MemoryRecorder.standingInstructions("帮我修这个 bug。以后都用 pnpm，不要用 npm。谢谢")).toEqual([
      { instruction: "以后都用 pnpm，不要用 npm。", text: "以后都用 pnpm，不要用 npm。" },
    ])
    expect(
      MemoryRecorder.standingInstructions("From now on reply in Chinese. The button never works on mobile."),
    ).toEqual([{ instruction: "From now on reply in Chinese.", text: "From now on reply in Chinese." }])
    expect(MemoryRecorder.standingInstructions("这个按钮不要了，删掉")).toEqual([])
    expect(MemoryRecorder.standingInstructions("以后回答我都用英文，并且第一行以 SUMMARY: 开头。现在看看目录")).toEqual(
      [
        {
          instruction: "以后回答我都用英文，并且第一行以 SUMMARY: 开头。",
          text: "以后回答我都用英文，并且第一行以 SUMMARY: 开头。",
        },
      ],
    )
  })

  test("records a scoped standing rule instead of its one-off acknowledgement", () => {
    const rule =
      "以后本项目的库存明细中，单行的 qty 数量上限固定为 731（含），唯一测试命令是 node --test ledger.test.cjs。"
    expect(MemoryRecorder.standingInstructions(rule + "请记住这个项目约定，只回复收到。")).toEqual([
      { instruction: rule, text: rule },
    ])
    expect(MemoryRecorder.standingInstructions("请记住这个约定：以后都要检查价格。")).toHaveLength(1)
    expect(MemoryRecorder.standingInstructions("以后有时间再讨论。本次上限为 10。请记住这条。")).toEqual([])
  })

  test.each([
    "别把下面这段记住。",
    "不要把这条信息写进长期记忆。",
    "这段话不要存到记忆里。",
    "仅限本次对话，不要留作长期记忆。",
    "请不要将它添加进你的跨会话记忆。",
    "这次对话到此为止，请别把它记下来。",
    "仅本次会话有效。",
    "请勿将本次记录写到项目记忆里。",
    "请勿把这个约定保存在记忆中。",
    "这条请别记录在你的长期记忆里。",
    "不要把这段放在全局记忆里。",
    "不可将这次的对话存储在跨会话记忆中。",
    "不要让这些内容进入项目记忆。",
    "勿将这条纳入记忆。",
    "这条不要记。",
    "这次请别记。",
    "这段内容不进长期记忆。",
    "请勿留存在个人记忆里。",
    "别把这个存在你的记忆里。",
    "这条约定不要留下长期记忆。",
    "请不要把这段保存到你的项目长期记忆中。",
    "Do not retain this in long-term memory.",
    "Don't add this to your memory.",
    "Do not save this to memory.",
    "Please don’t commit that to memory.",
    "Keep this out of your project memory.",
    "For this chat only.",
    "Please don’t store these details in your memories.",
  ])("excludes a whole prompt for a user retention boundary: %s", (decline) => {
    const rule = "以后本项目的报表编号固定为 PINE-829。"
    for (const text of [decline + "\n" + rule, rule + "\n\n" + decline]) {
      expect(MemoryRetention.excludesPrompt(text)).toBe(true)
      expect(MemoryRecorder.standingInstructions(text)).toEqual([])
    }
  })

  test("retains actual project instructions that are not memory refusals", () => {
    for (const rule of [
      "以后不要保存测试文件。",
      "以后请不要把密钥写进日志。",
      "以后不要把测试文件存到内存里。",
      "以后不要把测试文件保存在记忆目录里。",
      "以后不要将无效的日志记录在记忆文件中。",
      "以后请勿记录任何真实数据。",
      "以后请别记错提交顺序。",
      "以后不要保存到硬盘。",
      "以后每次发版都要记录在长期记忆中。",
      "记住：以后不要删除本项目的记忆目录。",
      "From now on, never commit test fixtures to git.",
      "Always use a local in-memory database for tests.",
      "记住：以后本项目的按钮名固定为「仅本次会话有效」。",
      "以后请不要忘了记住我常用的命令。",
    ])
      expect(MemoryRetention.excludesPrompt(rule)).toBe(false)
  })

  test("does not treat opt-outs, recall questions or quoted instructions as new preferences", () => {
    for (const text of [
      "请不要记住下面的内容。\n以后本项目的导出格式固定为 IVORY-184。",
      "以后本项目的临时字体固定为 REED-291。\n\n请勿将这些内容保存到长期记忆。",
      "以后本项目的编号固定为 ONE-71。请勿记录到记忆里。",
      "不要形成长期记忆。以后本项目的任务编号必须使用 RAVEN-681。",
      "Do not store this in memory. From now on, set the mock prefix to FERN-705.",
      "From now on, use this prefix.\n\nDon't save this as a memory.",
      "以后都用旧配置。" + "x".repeat(4000) + "。不要记住这些内容。",
      "不要记住这个临时目录。",
      "请不要记住：以后都用旧配置。",
      "以后都用旧配置。不要记住这条。",
      "不需要记住这次的测试命令。",
      "你还记住上次的约定吗？",
      "请翻译下面的示例：以后都用英文回复。",
      "> 记住：要使用旧目录。",
      "```text\n记住：一律使用旧配置。\n```",
      "Do not remember that temporary value.",
      "Do you remember that command?",
    ])
      expect(MemoryRecorder.standingInstructions(text)).toEqual([])
    const keep = "记住：以后不要用外部服务。"
    expect(MemoryRecorder.standingInstructions(keep)).toEqual([{ instruction: keep, text: keep }])
    expect(MemoryRecorder.standingInstructions("以后不要保存测试文件。")).toHaveLength(1)
  })

  test("does not promote quoted examples, pasted source paragraphs or recall questions", () => {
    for (const text of [
      "请翻译下面的原文：\n以后本项目的导出格式固定为 DUNE-935。\n\n译成英语。",
      "请分析这段话：“我们以前用过表格。以后本项目的导出格式固定为 MINT-692。”",
      "请翻译「上次的例子。以后都用旧配置。」",
      "原文：\r\n以后本项目用 ORCHID-622 作为临时字体。\r\n\r\n帮我总结这句话。",
      "> 用户的例子。以后都用旧目录。",
      "> A quote. Never use the generated output.",
      "你还记住上次的 WAVE-485 部署步骤吗",
      "你记住了吗。",
      "我看到一段示例：“以后都用 FOX-483 回答。”请解释它的意思。",
      "请把 `记住：使用错误配置 LEMON-609` 渲染为行内代码。",
      "Translate the following:\nAlways use FERN-251 for preview.\nNever commit CLOVE-591 on Mondays.",
      "Example: Never use old values. Always use the backup.",
      'The test message says "We want to reset. From now on, use the debug account."',
      "The text is 'Always use the setup wizard.'",
      "Do you remember that convention",
    ])
      expect(MemoryRecorder.standingInstructions(text)).toEqual([])
  })

  test("keeps real instructions with quoted values and resumes after a sample paragraph", () => {
    for (const instruction of [
      "以后本项目的字体固定为 BIRCH-437。",
      "以后都用“单元测试！”作标题。",
      "以后都使用 `bun test` 验证。",
      "From now on, use 'npm test' for validation.",
      "Please remember that we don't change the generated files.",
    ]) {
      for (const prefix of ["", "示例：\n以后都用 BLOOM-704 编译。\n\n", "Example: use the old runner.\r\n\r\n"]) {
        expect(MemoryRecorder.standingInstructions(prefix + instruction)).toEqual([{ instruction, text: instruction }])
      }
    }
  })

  test("never persists a standing instruction cut short by the scan limit", () => {
    const first = "以后都用中文。"
    const partial = "记住：可以删除缓存"
    const prefix = first + " ".repeat(4000 - first.length - partial.length)
    expect(MemoryRecorder.standingInstructions(prefix + partial + "，但仅限测试环境。")).toEqual([
      { instruction: first, text: first },
    ])
    const complete = partial + "。"
    expect(MemoryRecorder.standingInstructions(" ".repeat(4000 - complete.length) + complete + "下一句")).toEqual([
      { instruction: complete, text: complete },
    ])
  })

  test("retains one explicit adjacent reason with the original instruction identity", () => {
    for (const [instruction, reason] of [
      ["记住：导出时用制表符分隔。", "原因是旧分析器不支持带逗号的字段。"],
      ["以后都用英文回答。", "这是因为我的同事不懂中文。"],
      ["From now on use UTC timestamps.", "The reason is that reports span several regions."],
      ["Always use the local cache.", "This is because the remote service is metered."],
    ]) {
      expect(MemoryRecorder.standingInstructions(`${instruction} ${reason} 无关的第三句。`)).toEqual([
        { instruction, text: `${instruction} ${reason}` },
      ])
    }
  })

  test("does not absorb unrelated, distant, new-block or separately standing sentences", () => {
    const instruction = "记住：默认使用本地数据。"
    for (const suffix of [
      "今天需要修按钮。",
      "谢谢。原因是远端限流。",
      "\n\n原因是远端限流。",
      "\n- 原因是远端限流。",
      " # 原因是远端限流。",
      " 另外，原因是远端限流。",
      " 原因是远端限流，而且以后都用缓存。",
    ]) {
      expect(MemoryRecorder.standingInstructions(instruction + suffix)[0]).toEqual({ instruction, text: instruction })
    }
    expect(MemoryRecorder.standingInstructions("原因是远端限流。请检查日志。")).toEqual([])
  })

  test("keeps complete instructions when the combined reason or input boundary is too long", () => {
    const instruction = "记住：默认使用本地数据。"
    expect(MemoryRecorder.standingInstructions(instruction + "原因是" + "长".repeat(200) + "。")[0]).toEqual({
      instruction,
      text: instruction,
    })
    const prefix = " ".repeat(4000 - instruction.length - 8)
    expect(MemoryRecorder.standingInstructions(prefix + instruction + "原因是外部数据不完整。")[0]).toEqual({
      instruction,
      text: instruction,
    })
    expect(MemoryRecorder.standingInstructions("记住：" + "长".repeat(200) + "。")).toEqual([])
    expect(
      MemoryRecorder.standingInstructions(
        "记住：甲要保留。原因是甲有用。记住：乙要保留。原因是乙有用。记住：丙要保留。原因是丙有用。记住：丁要保留。",
      ),
    ).toHaveLength(3)
  })

  it.live("records a reason with original provenance and stable identity, preserving later user edits", () =>
    Effect.gen(function* () {
      yield* setup
      const events = yield* EventV2.Service
      const store = yield* MemoryStore.Service
      const instruction = "记住：输出日期要用 ISO 格式。"
      const text = instruction + "原因是下游按固定格式解析。"
      const published = yield* events.publish(SessionEvent.Prompted, {
        timestamp: DateTime.makeUnsafe(1),
        sessionID: first,
        messageID: SessionMessage.ID.make("msg_reason"),
        prompt: { text, files: [], agents: [] },
        delivery: "steer",
      } as never)
      yield* Effect.sleep("200 millis")
      const note = (yield* store.list(project)).find((entry) => entry.text === text)
      expect(note).toBeDefined()
      expect(note?.kind).toBe("preference")
      expect(note?.status).toBe("verified")
      expect(note?.verification).toBe(MemoryStore.said)
      expect(note?.sessionID).toBe(first)
      expect(note?.seq).toBe(published.durable?.seq)
      const input = {
        scope: project,
        kind: "preference" as const,
        key: `said:${Hash.fast(instruction.toLowerCase().replace(/\s+/g, " "))}`,
        text,
        sourceText: instruction,
        verification: MemoryStore.said,
        sessionID: first,
        seq: 3,
        settled: true,
      }
      expect((yield* store.observe(input))?.id).toBe(note!.id)
      yield* store.edit(note!.id, { text: "用户修订：用短日期。" })
      expect((yield* store.observe({ ...input, text: instruction + "原因是另一个新理由。" }))?.text).toBe(
        "用户修订：用短日期。",
      )
      expect((yield* store.list(project)).filter((entry) => entry.id === note!.id)).toHaveLength(1)
    }),
  )

  it.live("does not restore a reason-bearing instruction through either old text or identity tombstones", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      for (const mode of ["key", "short-text", "full-text"] as const) {
        const instruction = `记住：导出采用 ${mode} 规则。`
        const input = {
          scope: project,
          kind: "preference" as const,
          key: `said:${Hash.fast(instruction.toLowerCase().replace(/\s+/g, " "))}`,
          text: instruction + "原因是旧系统需要该格式。",
          sourceText: instruction,
          verification: MemoryStore.said,
          sessionID: first,
          seq: 3,
          settled: true,
        }
        const note =
          mode === "key"
            ? yield* store.observe({ ...input, text: instruction, sourceText: undefined })
            : yield* store.write({
                scope: project,
                kind: "preference",
                text: mode === "short-text" ? instruction : input.text,
                origin: "user",
                status: "verified",
              })
        yield* store.remove(note!.id)
        expect(yield* store.observe(input)).toBeUndefined()
      }
    }),
  )

  it.live("keeps protected legacy wording and refuses reason capture while the scope is off", () =>
    Effect.gen(function* () {
      yield* setup
      const store = yield* MemoryStore.Service
      const instruction = "记住：审阅前先导出报告。"
      const input = {
        scope: project,
        kind: "preference" as const,
        key: `said:${Hash.fast(instruction.toLowerCase().replace(/\s+/g, " "))}`,
        text: instruction,
        verification: MemoryStore.said,
        sessionID: first,
        settled: true,
      }
      const legacy = yield* store.observe(input)
      expect(
        (yield* store.observe({ ...input, sourceText: instruction, text: instruction + "原因是审阅者需要离线版本。" }))
          ?.text,
      ).toBe(instruction)
      yield* store.silence(project, true)
      expect(
        yield* store.observe({ ...input, sourceText: instruction, text: instruction + "原因是保留审计依据。" }),
      ).toBeUndefined()
      yield* store.silence(project, false)
      expect((yield* store.get(legacy!.id))?.text).toBe(instruction)
    }),
  )

  it.live("records a passed check and a standing instruction from the event stream", () =>
    Effect.gen(function* () {
      yield* setup
      const events = yield* EventV2.Service
      const store = yield* MemoryStore.Service
      yield* store.clear(project)
      const base = { timestamp: DateTime.makeUnsafe(1), sessionID: first }
      const tool = { ...base, assistantMessageID: SessionMessage.ID.make("msg_a"), provider: { executed: false } }
      // A provider, another tool or an unmatched result cannot attest a local check.
      for (const [id, name, executed, structured] of [
        ["external", "bash", false, { executionRecord: { scope: { cwd: "/other" } } }],
        ["remote", "bash", true, { verification: { kind: "test", command: "bun test" } }],
        ["spoof", "read", false, { verification: { kind: "test", command: "bun test" } }],
        ["mismatch", "bash", false, { verification: { kind: "test", command: "npm test" } }],
        ["missing-target", "bash", false, { executionRecord: { scope: { kind: "test" } } }],
      ] as const) {
        const identity = { ...tool, callID: id, provider: { executed } }
        yield* events.publish(SessionEvent.Tool.Called, {
          ...identity,
          tool: name,
          input: { command: "bun test" },
        })
        yield* events.publish(SessionEvent.Tool.Success, {
          ...identity,
          structured: { ...structured, exit: 0, truncated: false },
          content: [],
        })
      }
      yield* events.publish(SessionEvent.Tool.Called, {
        ...tool,
        callID: "c1",
        tool: "bash",
        input: { command: "bun typecheck" },
      })
      yield* events.publish(SessionEvent.Tool.Success, {
        ...tool,
        callID: "c1",
        structured: { exit: 0, truncated: false },
        content: [],
      })
      yield* events.publish(SessionEvent.Tool.Called, {
        ...tool,
        callID: "c2",
        tool: "bash",
        input: { command: "bun test" },
      })
      yield* events.publish(SessionEvent.Tool.Success, {
        ...tool,
        callID: "c2",
        structured: { exit: 1, truncated: false },
        content: [],
      })
      yield* events.publish(SessionEvent.Prompted, {
        ...base,
        messageID: SessionMessage.ID.make("msg_u"),
        prompt: { text: "记住：提交前先跑类型检查", files: [], agents: [] },
        delivery: "steer",
      } as never)
      yield* Effect.sleep("200 millis")
      const notes = yield* store.list(project)
      expect(notes.map((note) => [note.kind, note.text, note.status]).toSorted()).toEqual([
        ["practice", "typecheck: `bun typecheck`", "unverified"],
        ["preference", "记住：提交前先跑类型检查", "verified"],
      ])
      expect(MemoryContext.lines(notes)).toEqual([
        expect.stringContaining("[the user asked] 记住：提交前先跑类型检查 ("),
      ])
    }),
  )
})

describe("memory index", () => {
  test("identifies equal-worded user and project preferences even without memory tools", () => {
    const note = (scope: Memory.Scope, value: string, observed: number): Memory.Note => ({
      id: Memory.ID.create(),
      scope,
      kind: "preference",
      text: "默认导出标记设为 " + value + "。",
      origin: "user",
      status: "verified",
      hits: 1,
      time: { created: 1, updated: observed, observed },
    })
    const project = Memory.Scope.make("project-A")
    const user = note(Memory.Scope.user, "CLOUD-824", 1)
    const local = note(project, "CLIFF-515", 2)
    for (const tools of [true, false]) {
      const limits = { maxLines: 8, maxBytes: 1024 }
      for (const newer of [user, note(Memory.Scope.user, "CLOUD-824", 3)]) {
        const index = MemoryContext.index([newer, local], [], limits, tools)
        const rendered = MemoryContext.render("User and project memory", index, limits, tools)
        expect(index).toEqual(
          expect.arrayContaining([
            expect.stringContaining("- [user] [the user asked] 默认导出标记设为 CLOUD-824。"),
            expect.stringContaining("- [project] [the user asked] 默认导出标记设为 CLIFF-515。"),
          ]),
        )
        expect(rendered).toContain("- [user] [explicit request] 默认导出标记设为 CLOUD-824。")
        expect(rendered).toContain("- [project] [explicit request] 默认导出标记设为 CLIFF-515。")
        expect(rendered).not.toContain("(no entries in this index)")
        expect(rendered.includes("memory_search")).toBe(tools)
        expect(Buffer.byteLength(rendered)).toBeLessThanOrEqual(limits.maxBytes)
        expect(rendered.split("\n").length).toBeLessThanOrEqual(limits.maxLines)
      }
      const empty = MemoryContext.render("User and project memory", [], limits, tools)
      expect(empty).toContain("No notes in this index.")
      expect(empty).toContain("unknown")
      expect(empty.includes("memory_search")).toBe(tools)
      for (const [only, missing] of [
        [local, "user"],
        [user, "project"],
      ] as const) {
        const index = MemoryContext.index([only], [], limits, tools)
        const value = MemoryContext.render("User and project memory", index, limits, tools)
        expect(value).toContain(`No [${missing}] entries in this index.`)
        expect(value).toContain(`- [${missing}] (no entries in this index)`)
        expect(value).toContain(only.text)
        expect(Buffer.byteLength(value)).toBeLessThanOrEqual(limits.maxBytes)
        expect(value.split("\n").length).toBeLessThanOrEqual(limits.maxLines)
      }
      const incomplete = MemoryContext.render(
        "User and project memory",
        ["- [project] [the user asked] A short local rule", "- [user] " + "中".repeat(360)],
        limits,
        tools,
      )
      expect(incomplete).toContain("No [user] entries in this index.")
      expect(incomplete).not.toContain("中")
      const existing = Array.from({ length: tools ? 4 : 5 }, (_, i) => "- [project] rule " + i)
      const tight = MemoryContext.render("User and project memory", existing, limits, tools)
      for (const line of existing) expect(tight).toContain(line)
      expect(tight).not.toContain("(no entries in this index)")
      expect(tight.split("\n").length).toBe(limits.maxLines)
      for (const length of [156, 162, 174, 185, 192, 199, 202, 216, 221, 248]) {
        const edge = MemoryContext.render("User and project memory", ["- [user] " + "中".repeat(length)], limits, tools)
        expect(Buffer.byteLength(edge)).toBeLessThanOrEqual(limits.maxBytes)
        if (edge.includes("No notes in this index.")) expect(edge).not.toContain("(no entries in this index)")
      }
      const full = MemoryContext.render("User and project memory", ["中".repeat(360)], limits, tools)
      expect(full).toContain("No notes in this index.")
      expect(Buffer.byteLength(full)).toBeLessThanOrEqual(limits.maxBytes)
    }
  })

  test("disambiguates requests in the displayed project without changing the saved index or quoted text", () => {
    const title = "User and project memory, replacing the earlier copy"
    const project = "- [project] [the user asked] Keep [the user asked] in the example."
    const personal = "- [user] [the user asked] Write short replies."
    const observed = "- [project] [preference] Read [the user asked] in the notes."
    const lines = [project, observed]
    const value = MemoryContext.render(title, lines)
    expect(value).toContain("Apply [explicit request] only in its own scope.")
    expect(value).toContain("- [project] [explicit request] Keep [the user asked] in the example.")
    expect(value).toContain(observed)
    expect(value).toContain("- [user] (no entries in this index)")
    expect(lines).toEqual([project, observed])
    for (const index of [[personal], [personal, observed], [personal, project + "界".repeat(2000)]]) {
      const message = MemoryContext.render(title, index)
      expect(message).toContain(personal)
      expect(message).not.toContain("[explicit request]")
    }
  })

  test("preserves admitted notes even when a longer scope label would exceed the index budget", () => {
    const limits = { maxLines: 8, maxBytes: 1024 }
    const title = "User and project memory"
    const request = "- [project] [the user asked] "
    const control = "- [project] [preference] ".padEnd(request.length)
    for (const tools of [true, false]) {
      for (let length = 350; length <= 700; length++) {
        const text = "项目 " + "a".repeat(length)
        const plain = MemoryContext.render(title, [control + text], limits, tools)
        const scoped = MemoryContext.render(title, [request + text], limits, tools)
        expect(scoped.includes(text)).toBe(plain.includes(text))
        expect(scoped.includes("(no entries in this index)")).toBe(plain.includes("(no entries in this index)"))
        expect(Buffer.byteLength(scoped)).toBeLessThanOrEqual(limits.maxBytes)
      }
    }
  })

  test("holds only checked notes, the user's words first, within the size cap", () => {
    const note = (index: number, extra: object) => ({
      id: `mem_${index}` as never,
      scope: Memory.Scope.user,
      kind: "practice" as const,
      text: `note ${index} ${"x".repeat(100)}`,
      origin: "program" as const,
      status: "verified" as const,
      hits: 1,
      time: { created: 0, updated: 0, observed: index },
      ...extra,
    })
    const lines = MemoryContext.lines([
      ...Array.from({ length: 80 }, (_, index) => note(index, {})),
      note(900, { status: "unverified", text: "unchecked" }),
      note(901, { status: "stale", text: "stale" }),
      note(902, { kind: "preference", text: "用中文回答" }),
    ])
    expect(lines[0]).toContain("[preference] 用中文回答")
    expect(lines.join("\n")).not.toContain("unchecked")
    expect(lines.join("\n")).not.toContain("stale")
    expect(lines.length).toBeLessThanOrEqual(MemoryContext.maxLines)
    expect(Buffer.byteLength(lines.join("\n"))).toBeLessThanOrEqual(MemoryContext.maxBytes)
    expect(MemoryContext.render("Project memory", [])).toContain("No notes in this index.")
  })
})
