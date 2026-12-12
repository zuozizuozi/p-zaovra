export * as SessionOperation from "./operation"

import { createHash } from "node:crypto"
import path from "node:path"
import { and, desc, eq, gt, lt, or, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { Database } from "../database/database"
import { EventV2 } from "../event"
import { EventTable } from "../event/sql"
import { SessionEvent } from "./event"
import { SessionMessage } from "./message"
import type { SessionSchema } from "./schema"
import { SessionInputTable } from "./sql"

const ended = EventV2.versionedType(SessionEvent.Step.Ended.type, SessionEvent.Step.Ended.durable?.version ?? 1)
const failed = EventV2.versionedType(SessionEvent.Step.Failed.type, SessionEvent.Step.Failed.durable?.version ?? 1)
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
    .update(JSON.stringify([name, process.platform === "win32" ? cwd.toLowerCase() : cwd, input.command.trim()]))
    .digest("hex")
}

export type Overlap = {
  source?: string
  inputSeq?: number
  keys: Set<string>
  reported: Set<string>
  blocked: boolean
}

// A steer or queued input can be accepted while another command is in flight.
// Promotion after a crash must not turn it into consent to repeat that command.
// Use the immutable admission and promotion sequences, even after compaction.
export const overlap = Effect.fn("SessionOperation.overlap")(function* (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
  source: string | undefined,
  inputSeq: number | undefined,
) {
  const result: Overlap = { source, inputSeq, keys: new Set(), reported: new Set(), blocked: false }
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
    .where(
      and(
        eq(EventTable.aggregate_id, sessionID),
        lt(EventTable.seq, input.admitted),
        // A tool-calls step and the following provider response belong to one task.
        or(
          eq(EventTable.type, failed),
          and(eq(EventTable.type, ended), sql`json_extract(${EventTable.data}, '$.finish') != 'tool-calls'`),
        ),
      ),
    )
    .orderBy(desc(EventTable.seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  const rows = yield* db
    .select({ type: EventTable.type, data: EventTable.data })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, sessionID),
        gt(EventTable.seq, previous?.seq ?? -1),
        lt(EventTable.seq, Math.max(input.promoted, inputSeq ?? 0)),
        or(
          eq(EventTable.type, ended),
          eq(EventTable.type, failed),
          and(eq(EventTable.type, progress), sql`json_extract(${EventTable.data}, '$.category') = 'operation'`),
        ),
      ),
    )
    .orderBy(EventTable.seq)
    .all()
    .pipe(Effect.orDie)

  const running = new Map<string, { key?: string; source?: string }>()
  const completed = new Set<string>()
  const uncertain = new Set<string>()
  for (const row of rows) {
    if (row.type !== progress) {
      const step = row.data as {
        finish?: string
        termination?: { source?: string }
        error?: { metadata?: { requestOutcome?: string } }
      }
      if (step.termination?.source === "process-exit" || step.error?.metadata?.requestOutcome === "unknown") {
        for (const key of completed) result.reported.add(key)
        for (const key of uncertain) result.keys.add(key)
      }
      // Step.Failed can immediately follow a usage-only Step.Ended(error).
      if (step.finish !== "tool-calls" && step.finish !== "error") {
        completed.clear()
        uncertain.clear()
      }
      continue
    }
    const op = row.data.details as {
      operationID: string
      status: string
      effects?: string
      sourceMessageID?: string
      localKey?: string
      fingerprint?: string
      rejected?: boolean
    }
    const key = op.localKey ?? running.get(op.operationID)?.key
    if (op.status === "settled") {
      const identity = key ?? op.fingerprint
      if (op.effects === "reported" && !op.rejected && identity) completed.add(identity)
      // A local tool may have written successfully before output validation
      // failed. Its error permits inspection, not replay across a lost turn.
      if (op.effects === "uncertain" && !op.rejected && identity) uncertain.add(identity)
      running.delete(op.operationID)
    } else running.set(op.operationID, { key, source: op.sourceMessageID })
  }
  for (const operation of running.values()) {
    // The caller applies the stricter existing same-task check, including
    // the user's explicit acknowledgement after a deliberate Stop.
    if (operation.source === source) continue
    // A provider-executed operation (or an older receipt without local
    // identity) cannot be intercepted at local dispatch. Stop before sending.
    if (!operation.key) result.blocked = true
    else result.keys.add(operation.key)
  }
  return result
})
