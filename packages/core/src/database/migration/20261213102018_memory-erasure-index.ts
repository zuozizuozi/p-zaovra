import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261213102018_memory-erasure-index",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(
        `CREATE INDEX \`memory_page_deleted_scope_idx\` ON \`memory_page\` (\`scope\`) WHERE ("memory_page"."time_deleted" is not null);`,
      )
      yield* tx.run(
        `CREATE INDEX \`memory_note_deleted_scope_idx\` ON \`memory_note\` (\`scope\`) WHERE ("memory_note"."time_deleted" is not null);`,
      )
    })
  },
} satisfies DatabaseMigration.Migration
