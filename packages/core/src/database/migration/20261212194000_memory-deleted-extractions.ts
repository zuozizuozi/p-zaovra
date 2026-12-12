import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

// Freeze the legacy wire format here. A runtime import from memory can point
// back to the desktop bundle that awaits this migration at module load.
const hash = (value: string) => createHash("sha256").update(value).digest("hex")

function original(type: string, data: unknown) {
  if (typeof data !== "object" || data === null) return ""
  if (type === "user") return "text" in data && typeof data.text === "string" ? data.text : ""
  if (type !== "assistant" || !("content" in data) || !Array.isArray(data.content)) return ""
  return data.content
    .flatMap((part: unknown) => {
      if (typeof part !== "object" || !part || !("type" in part) || part.type !== "text") return []
      return "text" in part && typeof part.text === "string" ? [part.text] : []
    })
    .join("\n")
}

export default {
  id: "20261212194000_memory-deleted-extractions",
  up(tx) {
    return Effect.gen(function* () {
      // Older deletions cleared the session and sequence. The opaque key still
      // proves an exact (session, message, sequence) match. Never guess by text.
      const rows = yield* tx.all<{ id: string; key: string }>(sql`
        SELECT id, key FROM memory_note
        WHERE time_deleted IS NOT NULL AND extracted_digest IS NULL AND key GLOB 'extracted:*'
      `)
      const missing = new Map<string, string[]>()
      for (const row of rows) {
        if (!/^extracted:[a-f0-9]{64}$/.test(row.key)) continue
        const ids = missing.get(row.key)
        if (ids) ids.push(row.id)
        else missing.set(row.key, [row.id])
      }
      // Do not load chat bodies for other messages, or scan at all on the
      // usual upgrade with no affected deletions. An absent source stays erased.
      let cursor = ""
      while (missing.size) {
        const page = yield* tx.all<{ id: string; session_id: string; seq: number; type: string }>(sql`
          SELECT id, session_id, seq, type FROM session_message
          WHERE id > ${cursor} AND type IN ('user', 'assistant') ORDER BY id LIMIT 512
        `)
        if (!page.length) break
        cursor = page.at(-1)!.id
        for (const row of page) {
          const key = "extracted:" + hash(JSON.stringify([row.session_id, row.id, row.seq]))
          const ids = missing.get(key)
          if (!ids) continue
          missing.delete(key)
          const source = yield* tx.get<{ data: string }>(sql`
            SELECT data FROM session_message WHERE id = ${row.id} AND json_valid(data)
          `)
          if (!source) continue
          const text = original(row.type, JSON.parse(source.data))
          if (!text.trim()) continue
          const digest = hash(text)
          for (const id of ids)
            yield* tx.run(sql`
              UPDATE memory_note SET extracted_digest = ${digest}
              WHERE id = ${id} AND time_deleted IS NOT NULL AND extracted_digest IS NULL
            `)
        }
      }
    })
  },
} satisfies DatabaseMigration.Migration
