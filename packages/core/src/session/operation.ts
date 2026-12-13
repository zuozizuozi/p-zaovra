export * as SessionOperation from "./operation"

import { createHash } from "node:crypto"
import path from "node:path"
import { and, desc, eq, gt, lt, or, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { Database } from "../database/database"
import { EventV2 } from "../event"
import { EventTable } from "../event/sql"
import type { ShellIdentity } from "../shell-identity"
import { SessionEvent } from "./event"
import { SessionMessage } from "./message"
import { SessionOutcome } from "./outcome"
import { SessionAttempt } from "./attempt"
import { SessionEfficiency } from "./efficiency"
import type { SessionSchema } from "./schema"
import { SessionInputTable } from "./sql"

const ended = EventV2.versionedType(SessionEvent.Step.Ended.type, SessionEvent.Step.Ended.durable?.version ?? 1)
const failed = EventV2.versionedType(SessionEvent.Step.Failed.type, SessionEvent.Step.Failed.durable?.version ?? 1)
const progress = EventV2.versionedType(
  SessionEvent.QualityProgress.type,
  SessionEvent.QualityProgress.durable?.version ?? 1,
)

// Compare plain words and literal Node entry points. Do not rewrite the
// executed command, script contents, or paths passed as data to the program.
function commandIdentity(command: string, shell?: ShellIdentity.Identity["type"]) {
  const value = command.trim()
  const plain = /^[\p{L}\p{N}_ ./\t-]+$/u.test(value) ? value.replace(/[ \t]+/g, " ") : value
  const node = /^(node(?:\.exe)?)[ \t]+("[^"]+"|'[^']+'|[^\s'"]+)((?:[ \t]+[\p{L}\p{N}_./-]+)*)$/u.exec(value)
  if (!node) return plain
  const target = node[2]
  // cmd treats single quotes as data. Without a shell identity stay conservative.
  if (target.startsWith("'") && (!shell || shell === "cmd")) return value
  const literal = /^["']/.test(target) ? target.slice(1, -1) : target
  if (!/^[\p{L}\p{N}_.\\/][\p{L}\p{N}_.\\/ -]*$/u.test(literal) || literal.endsWith(" ")) return plain
  // A backslash may escape the next character in a POSIX shell.
  if (literal.includes("\\") && !(process.platform === "win32" && (shell === "powershell" || shell === "cmd")))
    return value
  const file = literal.replaceAll("\\", "/").replace(/^(?:\.\/)+(?=[\p{L}\p{N}_])/u, "")
  // The separator between arguments must never equal a space inside a path.
  const entry = file.includes(" ") ? JSON.stringify(file) : file
  return node[1] + " " + entry + node[3].replace(/[ \t]+/g, " ")
}

// Description, timeout and presentation differences do not acknowledge a
// command's effects. Keep matching receipts created before normalization.
export function identity(
  name: string,
  input: unknown,
  directory: string,
  fingerprint: string,
  shell?: ShellIdentity.Identity["type"],
) {
  if (
    name !== "bash" ||
    !input ||
    typeof input !== "object" ||
    !("command" in input) ||
    typeof input.command !== "string"
  )
    return { localKey: fingerprint, aliases: [fingerprint] }
  const cwd = path.resolve(directory, "workdir" in input && typeof input.workdir === "string" ? input.workdir : ".")
  const hash = (command: string) =>
    createHash("sha256")
      .update(JSON.stringify([name, process.platform === "win32" ? cwd.toLowerCase() : cwd, command]))
      .digest("hex")
  const original = input.command.trim()
  const normalized = commandIdentity(original, shell)
  const localKey = hash(normalized)
  const aliases = [localKey, fingerprint]
  if (original !== normalized) aliases.push(hash(original))
  return { localKey, aliases }
}

function failedCheck(part: SessionMessage.AssistantTool) {
  const state = part.state
  if (
    part.name !== "bash" ||
    part.provider?.executed ||
    state.status !== "completed" ||
    typeof state.input.command !== "string" ||
    state.structured.reason !== "non-zero-exit" ||
    state.structured.timeout
  )
    return
  const checks = SessionOutcome.toolChecks(part)
  const check = checks[0]
  const record = check?.executionRecord
  if (
    checks.length !== 1 ||
    !record ||
    check.kind !== "test" ||
    check.execution ||
    check.exit <= 0 ||
    record.originCallID !== part.id ||
    record.completed === undefined ||
    record.exit !== check.exit ||
    state.structured.exit !== check.exit ||
    record.scope.kind !== "test" ||
    record.scope.command.trim() !== state.input.command.trim()
  )
    return
  return { check, record }
}

// Alternating a failed test and a rejected edit evades both consecutive-edit
// and changed-file checks. Advise once, without blocking deliberate reruns.
export function unappliedRepair(history: readonly SessionMessage.Message[]) {
  let rejected = false
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]!
    if (message.type === "user" || message.type === "compaction") return false
    if (message.type !== "assistant") continue
    for (let j = message.content.length - 1; j >= 0; j--) {
      const part = message.content[j]!
      if (part.type !== "tool") continue
      if (!rejected) {
        const missed =
          part.name === "edit" &&
          !part.provider?.executed &&
          part.state.status === "error" &&
          part.state.error.metadata?.phase === "mutation" &&
          part.state.error.metadata.reason === "match-failed"
        if (!missed && !SessionEfficiency.unchanged(part)) return false
        rejected = true
        continue
      }
      if (part.state.status === "completed" && !part.provider?.executed && ["read", "glob", "grep"].includes(part.name))
        continue
      if (!failedCheck(part)) return false
      const last = history.findLastIndex((m) => m.type === "user" || m.type === "compaction")
      return !history.slice(last + 1).some((m) => m.type === "synthetic" && m.text.startsWith("Unapplied repair:"))
    }
  }
  return false
}

// A changed implementation can cycle through guesses without repeating a
// tool fingerprint. Advise once per turn, without authorizing another run.
export function repeatedFailure(history: readonly SessionMessage.Message[]) {
  const last = history.findLastIndex((m) => m.type === "user" || m.type === "compaction")
  if (history.slice(last + 1).some((m) => m.type === "synthetic" && m.text.startsWith("Repair diagnosis:")))
    return false
  let latest: { index: number; id: string; scope: string } | undefined
  for (let i = history.length - 1; i > last; i--) {
    const message = history[i]!
    if (message.type !== "assistant") continue
    for (let j = message.content.length - 1; j >= 0; j--) {
      const part = message.content[j]!
      if (part.type !== "tool") continue
      if (latest && ["read", "glob", "grep", "edit", "write", "apply_patch"].includes(part.name)) continue
      const failed = failedCheck(part)
      if (!failed) return false
      const { record } = failed
      const scope = JSON.stringify(record.scope)
      if (!latest) {
        latest = { index: i, id: record.id, scope }
        continue
      }
      if (record.id === latest.id || latest.scope !== scope) return false
      return SessionOutcome.deliveryFacts(history.slice(i + 1, latest.index)).changes.some(
        (change) => change.source === "tool" && (change.status === "added" || change.status === "modified"),
      )
    }
  }
  return false
}

// A failed foreground test followed by a repair is stale evidence, even if
// the provider connection was lost. Never let model-declared verification
// alone exempt a command from the replay guard.
export function failedTest(history: readonly SessionMessage.Message[], input: unknown, directory: string) {
  if (!input || typeof input !== "object" || !("command" in input) || typeof input.command !== "string") return
  const command = commandIdentity(input.command)
  const plain = (args: object) =>
    !("environment" in args) &&
    !("run_in_background" in args && args.run_in_background) &&
    !("verification_report" in args && args.verification_report) &&
    (!("workdir" in args) || (typeof args.workdir === "string" && path.resolve(directory, args.workdir) === directory))
  if (!plain(input)) return
  // Only bare project test scripts or native test runners with plain local
  // paths. In particular this excludes shell expansion and runner flags.
  if (
    !/^(?:npm|pnpm|yarn|bun)(?: run)? test$/.test(command) &&
    !/^(?:node(?:\.exe)? --test|bun test)(?: (?:\.\/)?[\p{L}\p{N}_][\p{L}\p{N}_.\/-]*)*$/u.test(command)
  )
    return
  if (command.includes("..")) return
  const messages = SessionOutcome.acceptanceHistory(history)
  let last: { index: number; exit: number } | undefined
  const assertions = new Set<string>()
  for (const [index, message] of messages.entries()) {
    if (message.type !== "assistant") continue
    for (const part of message.content) {
      if (part.type !== "tool" || part.name !== "bash" || part.provider?.executed) continue
      const state = part.state
      if (
        state.status === "pending" ||
        typeof state.input.command !== "string" ||
        commandIdentity(state.input.command) !== command
      )
        continue
      if (state.status === "error" && state.error.metadata?.reason === "reported-operation") continue
      if (!plain(state.input)) return
      const result = failedCheck(part)
      if (!result || result.record.scope.cwd !== directory) return
      for (const file of result.check.assertions ?? []) assertions.add(path.resolve(directory, file.path))
      last = { index, exit: result.check.exit }
    }
  }
  if (!last) return
  const changed = SessionOutcome.deliveryFacts(messages.slice(last.index + 1)).changes.some((change) => {
    if (change.source !== "tool" || !["added", "modified"].includes(change.status)) return false
    const file = path.resolve(directory, change.path)
    const local = path.relative(directory, file)
    return !!local && !local.startsWith("..") && !path.isAbsolute(local) && !assertions.has(file)
  })
  return { changed, exit: last.exit }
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
    .select({
      aggregate_id: EventTable.aggregate_id,
      seq: EventTable.seq,
      type: EventTable.type,
      data: sql`json_remove(${EventTable.data}, '$.details.snapshot')`.mapWith(EventTable.data),
    })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, sessionID),
        gt(EventTable.seq, previous?.seq ?? -1),
        lt(EventTable.seq, Math.max(input.promoted, inputSeq ?? 0)),
        or(
          eq(EventTable.type, ended),
          eq(EventTable.type, failed),
          SessionAttempt.history,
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
  const lost = new Set(SessionAttempt.missing(rows).map((item) => item.seq))
  const protect = () => {
    for (const key of completed) result.reported.add(key)
    for (const key of uncertain) result.keys.add(key)
  }
  for (const row of rows) {
    if (row.type === progress && row.data.category === "cache") {
      if (lost.has(row.seq)) protect()
      continue
    }
    if (row.type !== progress) {
      const step = row.data as {
        finish?: string
        termination?: { source?: string }
        error?: { metadata?: { requestOutcome?: string } }
      }
      if (step.termination?.source === "process-exit" || step.error?.metadata?.requestOutcome === "unknown") {
        protect()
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
