import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261213111902_memory-context-refresh",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`memory_context_refresh\` (
          \`scope\` text PRIMARY KEY,
          \`revision\` integer NOT NULL
        );
      `)
    })
  },
} satisfies DatabaseMigration.Migration
