import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261212205300_memory-tidy-history",
  up(tx) {
    return Effect.gen(function* () {
      // Earlier versions persisted two-layer indexes, tool outputs and derived
      // summaries in otherwise single-layer runs. Clearing the current index
      // cannot retract an old tool result from the next count or generation.
      // Only revoke the old grant. Never rewrite conversations, prior attempts,
      // source versions, or usage. Clean pre-dispatch checkpoints can resume.
      yield* tx.run(sql`
        UPDATE memory_tidy_run AS run
        SET state = 'cancelled', time_finished = ${Date.now()}
        WHERE state = 'active' AND (
          EXISTS (
            SELECT 1 FROM session_context_epoch AS epoch
            WHERE epoch.session_id = run.session_id AND (
              instr(epoch.snapshot, 'memory/index') OR instr(epoch.snapshot, 'memory/task-search')
              OR instr(epoch.baseline, '<memory ') OR instr(epoch.baseline, '<memory-task-search>')
            )
          )
          OR EXISTS (
            SELECT 1 FROM session_message AS msg
            WHERE msg.session_id = run.session_id AND (
              msg.type = 'compaction'
              OR (msg.type = 'system' AND (instr(msg.data, '<memory ') OR instr(msg.data, '<memory-task-search>')))
              OR (msg.type = 'assistant' AND CASE
                WHEN NOT json_valid(msg.data) THEN 1
                WHEN json_type(msg.data, '$.content') IS NOT 'array' THEN 1
                ELSE json_array_length(msg.data, '$.content') > 0
              END)
            )
          )
          OR EXISTS (SELECT 1 FROM memory_tidy_attempt AS a WHERE a.run_id = run.id)
        )
      `)
    })
  },
} satisfies DatabaseMigration.Migration
