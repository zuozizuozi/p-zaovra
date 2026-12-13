export * as SessionMemoryContext from "./memory-context"

import { and, asc, eq } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { SessionRequest } from "@zaovra-ai/schema/session-request"
import type { ConfigMemory } from "../config/memory"
import type { Database } from "../database/database"
import { MemoryTaskContext } from "../memory/task-context"
import { Hash } from "../util/hash"
import { SessionContextEpoch } from "./context-epoch"
import { SystemContext } from "../system-context/index"
import { SessionMessage } from "./message"
import { SessionOwnership } from "./ownership"
import type { SessionSchema } from "./schema"
import { SessionMessageTable } from "./sql"

function task(request: ReturnType<typeof SessionRequest.requested>) {
  if (!request.sourceMessageID) return
  const text = request.entries
    .filter((entry) => !entry.withdrawnBy && !entry.data)
    .map((entry) => entry.text)
    .join("\n")
    .slice(0, 4000)
  return { id: request.sourceMessageID + ":" + Hash.sha256(text), text }
}

export const checkpointMatches = Effect.fn("SessionMemoryContext.checkpointMatches")(function* (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
  requirements: ReturnType<typeof SessionRequest.requested>,
  options: typeof ConfigMemory.Info.Type | undefined,
) {
  if (options?.enabled !== true || options.taskSearch === false || (yield* SessionOwnership.Current)?.memoryTidy) return
  const request = task(requirements)
  if (
    !request ||
    !/(?:约定|上次说好|之前商定|既有惯例|\b(?:agreed|prior agreement|conventions?)\b)/iu.test(request.text) ||
    /(?:忽略|撤销|废弃|不要|不用|请勿|不再|别用|无需)[^，。！？\n]{0,24}(?:约定|惯例|说好|商定)/u.test(request.text) ||
    /\b(?:ignore|discard|disregard|skip|do not|don't|never)\b[^,.!?\n]{0,48}\b(?:agreed|agreement|conventions?)\b/iu.test(
      request.text,
    )
  )
    return
  return MemoryTaskContext.verifiedMatches(
    (yield* SessionContextEpoch.sourceSnapshot(db, sessionID, MemoryTaskContext.key))?.value,
    request,
  )
})

/** Only promoted durable user messages define a task, never inbox or host results. */
export const load = Effect.fn("SessionMemoryContext.load")(function* (
  db: Database.Interface["db"],
  memory: MemoryTaskContext.Interface,
  sessionID: SessionSchema.ID,
) {
  // Tidy tasks read through scoped tools, including after promotion or restart.
  if ((yield* SessionOwnership.Current)?.memoryTidy) return SystemContext.empty
  const rows = yield* db
    .select()
    .from(SessionMessageTable)
    .where(and(eq(SessionMessageTable.session_id, sessionID), eq(SessionMessageTable.type, "user")))
    .orderBy(asc(SessionMessageTable.seq))
    .all()
    .pipe(Effect.orDie)
  const request = SessionRequest.requested(
    rows.map((row) => Schema.decodeUnknownSync(SessionMessage.User)({ ...row.data, id: row.id, type: row.type })),
    Hash.sha256,
  )
  return yield* memory.load(
    task(request),
    yield* SessionContextEpoch.sourceSnapshot(db, sessionID, MemoryTaskContext.key),
  )
})
