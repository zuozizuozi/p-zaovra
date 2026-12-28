import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFile, mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { prepareBackendUpgrade } from "../src/main/backend-upgrade.ts"
import { BetaStillOpen, importBetaHistory } from "../src/main/beta-history.ts"

const root = process.env.ZAOVRA_UPGRADE_TEST_DIR
if (!root) throw new Error("Explicit isolated fixture root required")
const template = join(root, "empty.db")
execFileSync("bun", ["./scripts/history-template.ts", template], { cwd: join(import.meta.dirname, "..") })
const absent = (path: string) => assert.rejects(stat(path), { code: "ENOENT" })
const digest = async (path: string) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex")
const decline = async () => {
  throw new Error("Unexpected prompt")
}

async function fixture(name: string) {
  const profile = join(root!, name, "Zaovra Beta")
  const backend = join(profile, "backend")
  const data = join(backend, "data", "zaovra")
  const source = join(data, "zaovra.db")
  const userDataPath = join(root!, name, "Zaovra")
  const target = join(userDataPath, "backend")
  const destination = join(target, "data", "zaovra", "zaovra.db")
  await mkdir(data, { recursive: true })
  await writeFile(join(backend, "upgrade.json"), JSON.stringify({ version: 1, channel: "beta", action: "empty" }))
  await copyFile(template, source)
  const db = new DatabaseSync(source)
  try {
    db.exec(`
      INSERT INTO project(id,worktree,time_created,time_updated,sandboxes,commands)
        VALUES ('p','C:/Project',1,2,'[]','{"start":"do-not-run"}');
      INSERT INTO session(id,project_id,slug,directory,title,version,time_created,time_updated,permission)
        VALUES ('s','p','session','C:/Project','老会话','0.3.3-beta.1',1,2,
        '[{"action":"allow","permission":"read","pattern":"*"},{"action":"deny","permission":"edit","pattern":"private/*"}]');
      INSERT INTO message(id,session_id,time_created,time_updated,data) VALUES ('m','s',1,2,'{}');
      INSERT INTO part(id,session_id,message_id,time_created,time_updated,data) VALUES ('part','s','m',1,2,'{"text":"第一条消息"}');
      INSERT INTO session_message(id,session_id,type,seq,time_created,time_updated,data)
        VALUES ('v2','s','user',1,1,2,'{"text":"继续之前的工作"}');
      INSERT INTO session_input(id,session_id,prompt,delivery,admitted_seq,time_created)
        VALUES ('pending','s','{}','queue',1,1);
      INSERT INTO event_sequence(aggregate_id,seq) VALUES ('s',2),('unrelated',1);
      INSERT INTO event(id,aggregate_id,seq,type,data)
        VALUES ('e1','s',1,'session.next.created.1','{}'),
               ('e2','s',2,'session.next.shell.ended.1','{"output":"历史输出"}'),
               ('e3','unrelated',1,'unrelated.1','{}');
      INSERT INTO memory_note(id,scope,key,kind,text,origin,status,time_observed,time_created,time_updated)
        VALUES ('note','project','p','fact','工作笔记','manual','confirmed',1,1,2);
      INSERT INTO memory_page(id,scope,key,title,summary,body,sources,revision,aliases,time_created,time_updated)
        VALUES ('page','project','p','文档','摘要','内容','[]',1,'[]',1,2);
      INSERT INTO credential(id,label,value,time_created,time_updated) VALUES ('test','fixture','{}',1,2);
      INSERT INTO permission(id,project_id,action,resource,time_created,time_updated) VALUES ('a','p','read','*',1,2);
    `)
  } finally {
    db.close()
  }
  const local = [{ worktree: "C:\\Project", expanded: true }, { worktree: "C:\\Unrelated" }]
  const value = {
    list: ["http://unrelated.invalid"],
    projects: { local, remote: local },
    lastProject: { local: "C:\\Project" },
  }
  await writeFile(join(profile, "zaovra.global.dat"), JSON.stringify({ server: JSON.stringify(value), extra: true }))
  await writeFile(join(data, "unrelated.json"), "{}")
  let projects: string | undefined
  let checks = 0
  const input = {
    channel: "prod",
    userDataPath,
    choose: decline,
    importHistory: async (stage: string) => {
      const result = await importBetaHistory({
        profile,
        stage,
        template,
        assertClosed: async () => {
          checks++
        },
      })
      projects = result?.projects
      return !!result
    },
  }
  return { profile, backend, source, data, target, destination, input, projects: () => projects, checks: () => checks }
}

test("new production profile imports both message formats, notes and only matching local projects once", async () => {
  const f = await fixture("升级 #1")
  const original = await digest(f.source)
  assert.equal(await prepareBackendUpgrade(f.input), "import")
  assert.equal(f.checks(), 2)
  assert.equal(await digest(f.source), original)
  assert.equal(JSON.parse(await readFile(join(f.target, "upgrade.json"), "utf8")).sourceChannel, "beta")
  assert.deepEqual(JSON.parse(f.projects()!), {
    list: [],
    projects: { local: [{ worktree: "C:\\Project", expanded: true }] },
    lastProject: { local: "C:\\Project" },
    recentlyClosed: {},
  })
  await absent(join(f.target, "data", "zaovra", "unrelated.json"))
  const db = new DatabaseSync(f.destination)
  try {
    for (const table of ["project", "session", "message", "part", "session_message", "memory_note", "memory_page"])
      assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, 1)
    for (const table of ["credential", "permission", "session_input"])
      assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, 0)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM event_sequence").get()?.n, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM event").get()?.n, 2)
    assert.equal(db.prepare("SELECT data FROM event WHERE aggregate_id='s' AND seq=2").get()?.data, '{"output":"历史输出"}')
    assert.equal(db.prepare("SELECT seq FROM event_sequence WHERE aggregate_id='s'").get()?.seq, 2)
    assert.equal(db.prepare("SELECT commands FROM project").get()?.commands, null)
    assert.equal(db.prepare("SELECT body FROM memory_page").get()?.body, "内容")
    assert.equal(db.prepare("SELECT text FROM memory_note").get()?.text, "工作笔记")
    assert.deepEqual(JSON.parse(String(db.prepare("SELECT permission FROM session").get()?.permission)), [
      { action: "deny", permission: "edit", pattern: "private/*" },
    ])
    db.exec("UPDATE session SET title='正式版新名字'")
  } finally {
    db.close()
  }
  const changed = await digest(f.destination)
  assert.equal(await prepareBackendUpgrade(f.input), "import")
  assert.equal(f.checks(), 2)
  assert.equal(await digest(f.destination), changed)
  assert.equal(await digest(f.source), original)
})

test("a committed WAL message is present, while uncommitted changes stay out", async () => {
  const f = await fixture("wal")
  const db = new DatabaseSync(f.source)
  try {
    db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE session SET title='已提交'; BEGIN; UPDATE session SET title='未提交'",
    )
    await prepareBackendUpgrade(f.input)
    const copied = new DatabaseSync(f.destination, { readOnly: true })
    try {
      assert.equal(copied.prepare("SELECT title FROM session").get()?.title, "已提交")
    } finally {
      copied.close()
    }
  } finally {
    db.close()
  }
})

test("a running Beta at either boundary blocks activation, then a clean retry succeeds", async () => {
  const f = await fixture("running")
  for (const busy of [1, 2]) {
    let attempt = 0
    await assert.rejects(
      prepareBackendUpgrade({
        ...f.input,
        importHistory: async (stage) =>
          !!(await importBetaHistory({
            stage,
            template,
            profile: f.profile,
            assertClosed: async () => {
              if (++attempt === busy) throw new BetaStillOpen()
            },
          })),
      }),
      BetaStillOpen,
    )
    await absent(f.target)
  }
  assert.equal(await prepareBackendUpgrade(f.input), "import")
})

test("old production data wins, and config alone does not obscure Beta history", async () => {
  const f = await fixture("existing")
  const legacy = { data: join(root!, "old"), database: join(root!, "old/zaovra.db"), config: join(root!, "cfg") }
  await mkdir(legacy.data)
  await mkdir(legacy.config)
  await copyFile(template, legacy.database)
  assert.equal(await prepareBackendUpgrade({ ...f.input, legacy }), "import")
  assert.equal(f.checks(), 0)
  const db = new DatabaseSync(f.destination, { readOnly: true })
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM session").get()?.n, 0)
  } finally {
    db.close()
  }
  const second = await fixture("config")
  assert.equal(await prepareBackendUpgrade({ ...second.input, legacy: { ...legacy, database: undefined } }), "import")
  assert.equal(second.checks(), 2)
})

test("invalid identity, malformed database and dangling references never activate an empty profile", async () => {
  for (const name of ["identity", "corrupt", "orphan"]) {
    const f = await fixture(name)
    if (name === "identity") await writeFile(join(f.backend, "upgrade.json"), '{"version":1,"channel":"dev"}')
    if (name === "corrupt") await writeFile(f.source, "invalid")
    if (name === "orphan") {
      const db = new DatabaseSync(f.source)
      db.exec("PRAGMA foreign_keys=OFF; DELETE FROM project")
      db.close()
    }
    const before = await digest(f.source)
    await assert.rejects(prepareBackendUpgrade(f.input))
    await absent(f.target)
    assert.equal(await digest(f.source), before)
  }
})

test("a linked Beta root cannot redirect the history importer", async () => {
  const f = await fixture("linked")
  const link = join(root!, "link")
  await symlink(f.profile, link, process.platform === "win32" ? "junction" : "dir")
  await assert.rejects(
    prepareBackendUpgrade({
      ...f.input,
      importHistory: async (stage) =>
        !!(await importBetaHistory({ stage, template, profile: link, assertClosed: decline })),
    }),
    /Unexpected Beta profile entry/,
  )
  await absent(f.target)
})

test("fresh installs and non-production profiles never bootstrap from unrelated data", async () => {
  for (const channel of ["prod", "dev", "beta"]) {
    assert.equal(
      await prepareBackendUpgrade({
        channel,
        userDataPath: join(root!, "fresh-" + channel),
        choose: decline,
        importHistory:
          channel === "prod"
            ? async (stage) =>
                !!(await importBetaHistory({ stage, template, profile: join(root!, "missing"), assertClosed: decline }))
            : decline,
      }),
      "empty",
    )
  }
})
