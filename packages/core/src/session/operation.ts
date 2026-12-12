export * as SessionOperation from "./operation"

import { createHash } from "node:crypto"
import path from "node:path"
import { and, desc, eq, gt, lt, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { Database } from "../database/database"
import { EventV2 } from "../event"
import { EventTable } from "../event/sql"
import { SessionEvent } from "./event"
import { SessionMessage } from "./message"
import type { SessionSchema } from "./schema"
import { SessionInputTable } from "./sql"

const ended = EventV2.versionedType(SessionEvent.Step.Ended.type, SessionEvent.Step.Ended.durable?.version ?? 1)
const progress = EventV2.versionedType(
  SessionEvent.QualityProgress.type,
  SessionEvent.QualityProgress.durable?.version ?? 1,
)

// The model can change its description, timeout or background flags when it
// repeats a shell command. Those differences do not acknowledge its effects.
export function key(name: string, input: unknown, directory: string, fingerprint: string) {
  if (
    name !== "bash" ||
    !input ||
    typeof input !== "object" ||
    !("command" in input) ||
    typeof input.command !== "string"
  )
    return fingerprint
  const cwd = path.resolve(directory, "workdir" in input && typeof input.workdir === "string" ? input.workdir : ".")
  return createHash("sha256")
    .update(JSON.stringify([name, cwd, input.command.trim()]))
    .digest("hex")
}

export type Overlap = { source?: string; keys: Set<string>; blocked: boolean }

// A steer or queued input can be accepted while another command is in flight.
// Promotion after a crash must not turn it into consent to repeat that command.
// Use the immutable admission and promotion sequences, even after compaction.
export const overlap = Effect.fn("SessionOperation.overlap")(function* (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
  source: string | undefined,
) {
  const result: Overlap = { source, keys: new Set(), blocked: false }
  if (!source) return result
  const input = yield* db
    .select({ admitted: SessionInputTable.admitted_seq, promoted: SessionInputTable.promoted_seq })
    .from(SessionInputTable)
    .where(and(eq(SessionInputTable.session_id, sessionID), eq(SessionInputTable.id, SessionMessage.ID.make(source))))
    .get()
    .pipe(Effect.orDie)
  if (!input?.promoted) return result
  const previous = yield* db
    .select({ seq: EventTable.seq })
    .from(EventTable)
    .where(and(eq(EventTable.aggregate_id, sessionID), eq(EventTable.type, ended), lt(EventTable.seq, input.admitted)))
    .orderBy(desc(EventTable.seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  const rows = yield* db
    .select({ data: EventTable.data })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, sessionID),
        gt(EventTable.seq, previous?.seq ?? -1),
        lt(EventTable.seq, input.promoted),
        eq(EventTable.type, progress),
        sql`json_extract(${EventTable.data}, '$.category') = 'operation'`,
      ),
    )
    .orderBy(EventTable.seq)
    .all()
    .pipe(Effect.orDie)

  const running = new Map<string, string | undefined>()
  for (const row of rows) {
    const op = row.data.details as { operationID: string; status: string; sourceMessageID?: string; localKey?: string }
    if (op.sourceMessageID === source) continue
    if (op.status === "settled") running.delete(op.operationID)
    else running.set(op.operationID, op.localKey ?? running.get(op.operationID))
  }
  for (const key of running.values()) {
    // A provider-executed operation (or an older receipt without local
    // identity) cannot be intercepted at local dispatch. Stop before sending.
    if (!key) result.blocked = true
    else result.keys.add(key)
  }
  return result
})
