import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"
import { extractedKey, spoken } from "../../memory/extracted-source"
import { Hash } from "../../util/hash"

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
          const key = extractedKey(row.session_id, row.id, row.seq)
          const ids = missing.get(key)
          if (!ids) continue
          missing.delete(key)
          const source = yield* tx.get<{ data: string }>(sql`
            SELECT data FROM session_message WHERE id = ${row.id} AND json_valid(data)
          `)
          if (!source) continue
          const text = spoken(row.type, JSON.parse(source.data))
          if (!text.trim()) continue
          const digest = Hash.sha256(text)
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
