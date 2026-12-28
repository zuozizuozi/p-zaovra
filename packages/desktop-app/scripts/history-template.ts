import { Database as SQLite } from "bun:sqlite"
import { Effect } from "effect"
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Database } from "../../core/src/database/database"

// Generate a trusted empty database from the same migrations as the packaged server.
// Never execute DDL from the old profile or copy an account database as a template.
export async function historyTemplate(target: string) {
  await mkdir(dirname(target), { recursive: true })
  const stage = await mkdtemp(join(dirname(target), ".history-"))
  try {
    const file = join(stage, "empty.db")
    await Effect.runPromise(Database.Service.pipe(Effect.provide(Database.layerFromPath(file))))
    const db = new SQLite(file)
    try {
      db.exec("PRAGMA journal_mode = DELETE")
      if (db.query("SELECT 1 FROM session LIMIT 1").get() || !db.query("SELECT 1 FROM migration LIMIT 1").get())
        throw new Error("Invalid history template")
    } finally {
      db.close()
    }
    await rename(file, target)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

if (import.meta.main) await historyTemplate(process.argv[2] ?? "node_modules/.zaovra/history.db")
