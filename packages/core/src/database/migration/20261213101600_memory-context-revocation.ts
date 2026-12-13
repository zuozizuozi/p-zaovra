import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261213101600_memory-context-revocation",
  up(tx) {
    return Effect.gen(function* () {
      // A previously withdrawn source may have disappeared from the snapshot
      // but still be present in the baseline or later system updates. Retire
      // the derived epoch only. The next turn rebuilds it from current sources.
      yield* tx.run(sql`
        DELETE FROM session_context_epoch AS epoch
        WHERE instr(epoch.baseline, 'Instructions from: ') OR instr(epoch.baseline, '<memory ')
          OR instr(epoch.baseline, '<memory-task-search>')
          OR EXISTS (
            SELECT 1 FROM session_message AS msg WHERE msg.session_id = epoch.session_id
              AND msg.type = 'system' AND msg.seq > epoch.baseline_seq
              AND (instr(msg.data, 'Instructions from: ') OR instr(msg.data, '<memory ')
                OR instr(msg.data, '<memory-task-search>'))
          )
      `)
    })
  },
} satisfies DatabaseMigration.Migration
