import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import { instructionCues, recallQuestion, standingCue } from "../../memory/standing-source-v1"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261213040000_memory-quoted-instructions",
  up(tx) {
    return Effect.gen(function* () {
      // Require one unedited observation and an exact, unique match in its
      // original user turn. Never infer a replacement from older stale notes.
      let cursor = ""
      while (true) {
        const rows = yield* tx.all<{ id: string; scope: string; key: string; text: string; prompt: string | null }>(sql`
          SELECT n.id,n.scope,n.key,n.text,
            CASE WHEN json_valid(m.data) THEN substr(json_extract(m.data,'$.text'),1,4001) END AS prompt
          FROM memory_note n
          JOIN session_message m ON m.session_id=n.session_id AND m.seq=n.seq AND m.type='user'
          WHERE n.id>${cursor} AND n.scope<>'user' AND n.time_deleted IS NULL
            AND n.origin='program' AND n.kind='preference' AND n.status='verified'
            AND n.verification='the user''s own words' AND n.key GLOB 'said:*'
            AND n.file_revision=0 AND n.hits=1 AND length(n.text) BETWEEN 4 AND 200
          ORDER BY n.id LIMIT 128
        `)
        if (!rows.length) break
        cursor = rows.at(-1)!.id
        for (const row of rows) {
          if (process.platform !== "win32" && /^dir_[a-f0-9]{24}$/.test(row.scope)) continue
          if (typeof row.prompt !== "string" || row.prompt.length > 4000 || typeof row.text !== "string") continue
          const start = row.prompt.indexOf(row.text)
          if (start < 0 || start !== row.prompt.lastIndexOf(row.text) || !standingCue(row.text)) continue
          const digest = createHash("sha1").update(row.text.toLowerCase().replace(/\s+/g, " ")).digest("hex")
          if (row.key !== "said:" + digest) continue
          const visible = instructionCues(row.prompt).slice(start, start + row.text.length)
          if (!recallQuestion.test(row.text) && standingCue(visible)) continue
          yield* tx.run(sql`
            UPDATE memory_note SET status='stale',
              verification='quoted example or recall question', file_revision=file_revision+1
            WHERE id=${row.id}
          `)
        }
      }
    })
  },
} satisfies DatabaseMigration.Migration
