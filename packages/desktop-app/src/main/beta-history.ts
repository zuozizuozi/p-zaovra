import { execFile } from "node:child_process"
import { constants } from "node:fs"
import { copyFile, lstat, mkdir, readFile } from "node:fs/promises"
import { join, win32 } from "node:path"
import type { DatabaseSync } from "node:sqlite"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"

export class BetaStillOpen extends Error {}

export async function assertBetaClosed() {
  const { stdout } = await promisify(execFile)(
    join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tasklist.exe"),
    ["/NH", "/FO", "CSV", "/FI", "IMAGENAME eq Zaovra Beta.exe"],
    { windowsHide: true, timeout: 10_000 },
  )
  if (/^"Zaovra Beta\.exe",/im.test(stdout)) throw new BetaStillOpen("Close Zaovra Beta before importing history")
}

async function regular(path: string, directory = false) {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
  })
  if (!stat) return false
  if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile()))
    throw new Error("Unexpected Beta profile entry")
  return true
}

// Copy only history into the trusted, empty schema created by our server.
// Credentials, approvals, dispatch queues, project commands and executable config stay behind.
const history = [
  "project",
  "project_directory",
  "session",
  "message",
  "part",
  "todo",
  "session_message",
  "session_input",
  "event_sequence",
  "event",
  "memory_note",
  "memory_page",
  "memory_page_tombstone",
]

function column(table: string, name: string) {
  if (table === "project" && name === "commands") return "NULL"
  if (table === "session") {
    if (["time_compacting", "workspace_id", "share_url"].includes(name)) return "NULL"
    if (name === "permission")
      return `CASE WHEN s.permission IS NOT NULL THEN
        (SELECT json_group_array(json(value)) FROM json_each(s.permission)
          WHERE json_extract(value, '$.action') IN ('ask','deny')) END`
  }
  return `s."${name}"`
}

function copyRows(db: DatabaseSync, source: string) {
  const url = pathToFileURL(source)
  url.searchParams.set("mode", "ro")
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON")
  db.prepare("ATTACH DATABASE ? AS beta").run(url.href)
  db.exec("BEGIN")
  const valid = (name: string) => Object.values(db.prepare(`PRAGMA ${name}.quick_check`).get() ?? {})[0] === "ok"
  if (!valid("beta")) throw new Error("Invalid Beta database")
  const available = new Set(
    db
      .prepare("SELECT name FROM beta.sqlite_schema WHERE type='table'")
      .all()
      .map((row) => row.name),
  )
  for (const table of history) {
    if (!available.has(table)) {
      if (["project", "session", "message", "part", "session_message", "event_sequence", "event"].includes(table))
        throw new Error("Incomplete Beta database")
      continue
    }
    const fields = db
      .prepare(`PRAGMA main.table_info("${table}")`)
      .all()
      .map((field) => String(field.name))
    const sourceFields = new Set(
      db
        .prepare(`PRAGMA beta.table_info("${table}")`)
        .all()
        .map((field) => field.name),
    )
    const names = fields.filter((name) => sourceFields.has(name))
    const columns = names.map((key) => `"${key}"`).join(",")
    const values = names.map((key) => column(table, key)).join(",")
    // /history reads the durable event stream, and appending uses its last
    // sequence number. A message projection alone cannot resume a conversation.
    const filter =
      table === "event" || table === "event_sequence"
        ? "WHERE s.aggregate_id IN (SELECT id FROM main.session)"
        : table === "session_input"
          ? "WHERE s.promoted_seq IS NOT NULL OR s.cancelled_seq IS NOT NULL"
          : ""
    db.exec(`INSERT INTO main."${table}" (${columns}) SELECT ${values} FROM beta."${table}" s ${filter}`)
    const counts = db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM main."${table}") AS copied,
      (SELECT COUNT(*) FROM beta."${table}" s ${filter}) AS original`,
      )
      .get()
    if (!counts || counts.copied !== counts.original) throw new Error("Incomplete history copy")
  }
  if (!valid("main") || db.prepare("PRAGMA main.foreign_key_check").get()) throw new Error("Invalid imported history")
  db.exec("COMMIT")
}

async function localProjects(profile: string, db: DatabaseSync) {
  const file = join(profile, "zaovra.global.dat")
  if (!(await regular(file))) return
  const server = JSON.parse(await readFile(file, "utf8"))?.server
  if (typeof server !== "string") return
  const value = JSON.parse(server)
  const projects = value?.projects?.local
  if (!Array.isArray(projects)) return
  const paths = new Set(
    db
      .prepare(
        "SELECT worktree AS path FROM project UNION SELECT directory FROM project_directory UNION SELECT directory FROM session",
      )
      .all()
      .map(({ path }) => win32.normalize(String(path)).toLowerCase()),
  )
  const local = projects.flatMap((project) => {
    const path = project?.worktree
    if (typeof path !== "string" || !/^[a-z]:[\\/]/i.test(path) || !paths.has(win32.normalize(path).toLowerCase()))
      return []
    return [{ worktree: path, expanded: project.expanded === true }]
  })
  if (!local.length) return
  const last = value?.lastProject?.local
  return JSON.stringify({
    list: [],
    projects: { local },
    lastProject: local.some((entry) => entry.worktree === last) ? { local: last } : {},
    recentlyClosed: {},
  })
}

export async function importBetaHistory(input: {
  profile: string
  stage: string
  template: string
  assertClosed: () => Promise<void>
}) {
  const backend = join(input.profile, "backend")
  const data = join(backend, "data")
  const dir = join(data, "zaovra")
  for (const path of [input.profile, backend, data, dir]) if (!(await regular(path, true))) return
  const source = join(dir, "zaovra.db")
  if (!(await regular(source))) return
  await input.assertClosed()
  const marker = join(backend, "upgrade.json")
  if (!(await regular(marker))) throw new Error("Missing Beta profile identity")
  const identity = JSON.parse(await readFile(marker, "utf8"))
  if (identity?.version !== 1 || identity.channel !== "beta") throw new Error("Invalid Beta profile identity")
  for (const suffix of ["-wal", "-shm", "-journal"]) await regular(source + suffix)
  const target = join(input.stage, "data", "zaovra")
  await mkdir(target, { recursive: true, mode: 0o700 })
  const destination = join(target, "zaovra.db")
  await copyFile(input.template, destination, constants.COPYFILE_EXCL)
  const { DatabaseSync } = await import("node:sqlite")
  const db = new DatabaseSync(destination, { timeout: 5000 })
  try {
    copyRows(db, source)
    const projects = await localProjects(input.profile, db).catch(() => undefined)
    await input.assertClosed()
    return { projects }
  } finally {
    db.close()
  }
}
