export * as SessionOutcome from "./outcome"
import { SessionHost } from "./host-state"

import { Schema, Option, DateTime } from "effect"
import { SessionOutcome } from "@zaovra-ai/schema/session-outcome"
import { SessionRequest } from "@zaovra-ai/schema/session-request"
import { SessionMessage } from "./message"
import { Effect } from "effect"
import { FSUtil } from "../fs-util"
import { createHash } from "node:crypto"
import path from "node:path"
import { and, asc, eq, gte } from "drizzle-orm"
import type { Database } from "../database/database"
import type { SessionSchema } from "./schema"
import { SessionMessageTable } from "./sql"
import { DeliveryAudit } from "./delivery-audit"
import { DeliveryContract } from "./delivery-contract"
import { ExecutionContext } from "./execution-context"
import { inferredCheck } from "../check-command"

export const RECOVERY_PROMPT = SessionRequest.RECOVERY_PROMPT
export const REPAIR_PROMPT = SessionRequest.REPAIR_PROMPT
export const CHECK_PROMPT = SessionRequest.CHECK_PROMPT

export function acceptanceHistory(messages: readonly SessionMessage.Message[]) {
  return SessionRequest.acceptanceHistory(messages)
}
/** Observations only: changed files are not permission or acceptance judgments. */
export const DeliveryFacts = Schema.Struct({
  changes: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      status: Schema.String,
      source: Schema.Literals(["snapshot", "tool", "partial-application"]),
      callID: Schema.optional(Schema.String),
    }),
  ),
  checks: Schema.Array(SessionOutcome.Check),
})

export function deliveryFacts(messages: readonly SessionMessage.Message[]): typeof DeliveryFacts.Type {
  const changes: Array<(typeof DeliveryFacts.Type.changes)[number]> = []
  const checks: SessionOutcome.Check[] = []
  for (const message of acceptanceHistory(messages)) {
    if (message.type !== "assistant") continue
    for (const file of message.snapshot?.files ?? [])
      changes.push({ path: file, status: "changed", source: "snapshot" })
    for (const tool of message.content) {
      if (tool.type !== "tool" || tool.provider?.executed) continue
      checks.push(...toolChecks(tool))
      if (!["write", "edit", "apply_patch"].includes(tool.name)) continue
      if (tool.state.status === "error") {
        const metadata = tool.state.error.metadata
        if (metadata?.phase !== "mutation" || metadata.reason !== "partial-application") continue
        const paths = Schema.decodeUnknownOption(
          Schema.UnknownFromJsonString.pipe(Schema.decodeTo(Schema.Array(Schema.String))),
        )(metadata.appliedFiles)
        if (Option.isSome(paths))
          for (const file of paths.value)
            changes.push({ path: file, status: "applied", source: "partial-application", callID: tool.id })
        continue
      }
      if (tool.state.status !== "completed") continue
      const output = tool.state.structured
      if (tool.name === "write" && typeof output.resource === "string" && typeof output.existed === "boolean")
        changes.push({
          path: output.resource,
          status: output.existed ? "modified" : "added",
          source: "tool",
          callID: tool.id,
        })
      const files = Schema.decodeUnknownOption(
        Schema.Array(Schema.Struct({ file: Schema.String, status: Schema.String })),
      )(output.files)
      if (Option.isSome(files))
        for (const file of files.value)
          changes.push({ path: file.file, status: file.status, source: "tool", callID: tool.id })
    }
  }
  return {
    changes: changes.filter(
      (change, index) => changes.findIndex((item) => JSON.stringify(item) === JSON.stringify(change)) === index,
    ),
    checks,
  }
}
/** Load durable acceptance history, independently of generated compaction. */
export const history = (db: Database.Interface["db"], sessionID: SessionSchema.ID, all = false) =>
  Effect.gen(function* () {
    const decode = Schema.decodeUnknownSync(SessionMessage.Message)
    const users = yield* db
      .select()
      .from(SessionMessageTable)
      .where(and(eq(SessionMessageTable.session_id, sessionID), eq(SessionMessageTable.type, "user")))
      .orderBy(asc(SessionMessageTable.seq))
      .all()
      .pipe(Effect.orDie)
    const source = acceptanceHistory(users.map((row) => decode({ ...row.data, id: row.id, type: row.type })))[0]
    const rows = yield* db
      .select()
      .from(SessionMessageTable)
      .where(
        and(
          eq(SessionMessageTable.session_id, sessionID),
          gte(SessionMessageTable.seq, all ? 0 : (users.find((row) => row.id === source?.id)?.seq ?? 0)),
        ),
      )
      .orderBy(asc(SessionMessageTable.seq))
      .all()
      .pipe(Effect.orDie)
    const messages = rows.map((row) => decode({ ...row.data, id: row.id, type: row.type }))
    return all ? messages : acceptanceHistory(messages)
  })

/** Display-only history: stop at the nearest older turn with checks, even if
 * they all failed. Never reach past a newer failed suite to advertise an old pass. */
export function previousChecks(messages: readonly SessionMessage.Message[], directory: string) {
  const turns = messages.flatMap((message, index) => (message.type === "user" ? [{ message, index }] : []))
  for (let index = turns.length - 2; index >= 0; index--) {
    const source = turns[index]!
    const checks = derive(
      messages.slice(source.index, turns[index + 1]!.index),
      false,
      undefined,
      [],
      [],
      new Set(),
      directory,
    ).checks
    if (!checks.length) continue
    return checks
      .filter((check) => check.exit === 0 && !check.execution && !check.supersededBy)
      .map((check) => ({ check, userMessageID: source.message.id, turn: index + 1 }))
  }
  return []
}

/** Narrow diagnosis of a local inline script that failed to parse before running. */
export function executionIssue(command: string, output: string) {
  if (
    /^(?:node|bun)(?:\s+--input-type=(?:module|commonjs))?\s+(?:-e|--eval)\s+(['"]).*\1\s*$/.test(command) &&
    /^(?:file:\/\/\/[^\r\n]*\/)?\[eval[^\r\n]*\]/m.test(output) &&
    /^SyntaxError:/m.test(output) &&
    !/AssertionError/.test(output)
  )
    return "not-run" as const
}

export function engineeringWork(messages: readonly SessionMessage.Message[]) {
  return messages.some(
    (message) =>
      message.type === "assistant" &&
      message.content.some(
        (part) =>
          part.type === "tool" &&
          !part.provider?.executed &&
          ["write", "edit", "apply_patch", "bash", "publish_artifact"].includes(part.name),
      ),
  )
}

/** Conservative legacy fallback; new callers explicitly identify assertion inputs. */
export function assertionPath(file: string, directory?: string) {
  // Project ancestors are not part of an implementation file's role. Retain
  // the full path for external targets and evidence without a trusted root.
  const relative = directory && path.isAbsolute(file) ? path.relative(directory, file) : file
  return /(?:^|[\\/])(?:tests?|__tests__|fixtures?)[\\/]|(?:^|[\\/])[^\\/]*\.(?:test|spec)\.[^\\/]+$|(?:^|[\\/])(?:verify|check|smoke|acceptance)[^\\/]*\.[^\\/]+$/i.test(
    relative === ".." || relative.startsWith(".." + path.sep) ? file : relative,
  )
}

/** Verification records need one exit status, not a shell pipeline's last exit. */
export function singleCommand(command: string) {
  let quote = ""
  for (let index = 0; index < command.length; index++) {
    const char = command[index]
    if (char === "`" || (char === "\\" && quote === '"')) {
      index++
      continue
    }
    if (quote) {
      if (char === quote) quote = ""
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (
      /[;|<>\r\n]/.test(char) ||
      (char === "&" && command.slice(0, index).trim()) ||
      (char === "$" && command[index + 1] === "(")
    )
      return false
  }
  return !quote && !!command.trim() && !command.trimStart().startsWith("{")
}

function rejected(tool: SessionMessage.AssistantTool) {
  if (tool.state.status !== "error") return false
  const metadata = tool.state.error.metadata
  // Host phases outrank diagnostic text, which may quote a failing program.
  if (metadata?.phase)
    return (
      metadata.phase === "permission" ||
      metadata.phase === "input" ||
      (metadata.phase === "execution" && ["shell-unavailable", "environment-changed"].includes(metadata.reason ?? ""))
    )
  return (
    tool.provider?.resultMetadata?.zaovra?.inputRejected === true ||
    /^(?:Invalid tool input:)|No command was executed|Nothing was executed/i.test(tool.state.error.message)
  )
}

/** Hash explicit verification inputs; missing/unreadable files invalidate old evidence. */
export const fingerprint = (
  fs: FSUtil.Interface,
  paths: readonly string[],
  budget?: { files: number; bytes: number },
) =>
  Effect.gen(function* () {
    let bytesRead = 0
    return yield* Effect.forEach([...new Set(paths)], (path, index) =>
      Effect.gen(function* () {
        if (budget && index >= budget.files) return { path, digest: "" }
        const info = yield* fs.stat(path)
        if (info.type !== "File" || info.size > 64 * 1024 * 1024) return { path, digest: "" }
        if (budget && bytesRead + Number(info.size) > budget.bytes) return { path, digest: "" }
        bytesRead += Number(info.size)
        const bytes = yield* fs.readFile(path)
        return { path, digest: createHash("sha256").update(bytes).digest("hex") }
      }).pipe(Effect.catch(() => Effect.succeed({ path, digest: "" }))),
    )
  })

export const requirements = (fs: FSUtil.Interface, directory: string) =>
  Effect.gen(function* () {
    const text = yield* fs
      .readFileStringSafe(`${directory}/package.json`)
      .pipe(Effect.catch(() => Effect.succeed(undefined)))
    if (!text) return [] as string[]
    const json = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)(text)
    if (Option.isNone(json)) return [] as string[]
    const manifest = Schema.decodeUnknownOption(
      Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) }),
    )(json.value)
    if (Option.isNone(manifest)) return [] as string[]
    return ["build", "test", "lint", "typecheck"].filter((kind) => kind in manifest.value.scripts)
  })

/** Stable references to the user's actual clauses; shared text parsing stays browser-safe. */
export function requested(messages: readonly SessionMessage.Message[]) {
  return SessionRequest.requested(messages, (text) => createHash("sha256").update(text).digest("hex"))
}

/** Host prose follows the actual task, never another host notification or tool log. */
export function chineseTask(messages: readonly SessionMessage.Message[]) {
  const text = acceptanceHistory(messages)
    .filter((message) => message.type === "user")
    .map((message) => message.text.replace(/```[^]*?```/g, ""))
    .join("\n")
  const explicit = [
    ...text.matchAll(
      /(?:用|使用|请以)\s*(英文|英语|中文|汉语)|(?:answer|respond|reply|write)\s+in\s+(English|Chinese)/gi,
    ),
  ].at(-1)
  if (explicit) return /中文|汉语|Chinese/i.test(explicit[0])
  return /\p{Script=Han}/u.test(text)
}
/** Suppress only a completion whose terminal result this request already consumed. */
export function deliveredBackgroundResult(messages: readonly SessionMessage.Message[], jobID: string) {
  // The durable tool result consumes this exact job generation for the task,
  // independently of later host observations or explicit "continue" messages.
  // Reading a running tail, a log file, or a different job does not consume it.
  return acceptanceHistory(messages).some(
    (message) =>
      message.type === "assistant" &&
      message.content.some(
        (part) =>
          part.type === "tool" &&
          part.name === "bash_job" &&
          !part.provider?.executed &&
          part.state.status === "completed" &&
          part.state.input.job_id === jobID &&
          ["completed", "error", "cancelled", "finished"].includes(String(part.state.structured.status)),
      ),
  )
}

// Shell completion records are durable execution evidence, independent of observers.
function executionTools(messages: readonly SessionMessage.Message[]): SessionMessage.AssistantTool[] {
  return messages
    .flatMap((message): SessionMessage.AssistantTool[] => {
      if (message.type === "assistant")
        return message.content.filter(
          (part): part is SessionMessage.AssistantTool => part.type === "tool" && !part.provider?.executed,
        )
      if (message.type !== "shell" || !message.executionRecord) return []
      const execution = message.executionRecord
      return [
        {
          type: "tool",
          id: execution.originCallID,
          name: "bash",
          time: {
            created: DateTime.makeUnsafe(execution.started),
            ran: DateTime.makeUnsafe(execution.started),
            ...(execution.completed === undefined ? {} : { completed: DateTime.makeUnsafe(execution.completed) }),
          },
          state: {
            status: "completed",
            input: { command: message.command },
            content: [{ type: "text", text: message.output }],
            structured: { executionRecord: execution, exit: execution.exit, verifications: message.checks ?? [] },
          },
        },
      ]
    })
    .sort((a, b) => {
      const left = executionRecord(a),
        right = executionRecord(b)
      if (left && right) return left.sequence - right.sequence
      return (
        (left?.started ?? DateTime.toEpochMillis(a.time.ran ?? a.time.created)) -
        (right?.started ?? DateTime.toEpochMillis(b.time.ran ?? b.time.created))
      )
    })
}

export function latestExecutionSequence(messages: readonly SessionMessage.Message[]) {
  return executionTools(messages).reduce(
    (sequence, part) => Math.max(sequence, executionRecord(part)?.sequence ?? 0),
    0,
  )
}

export function executionRecord(part: SessionMessage.AssistantTool) {
  if (part.state.status !== "completed") return undefined
  const decoded = Schema.decodeUnknownOption(SessionOutcome.ExecutionRecord)(
    part.state.structured.executionRecord ?? toolChecks(part)[0]?.executionRecord,
  )
  return Option.getOrUndefined(decoded)
}

/** Host-observed execution order. Rejected, timed-out and provider-owned calls are not evidence. */
export function executions(messages: readonly SessionMessage.Message[]) {
  const seen = new Set<string>()
  const tools = executionTools(acceptanceHistory(messages))
  const observations = new Map<string, string[]>()
  for (const part of tools) {
    const record = executionRecord(part)
    if (record) observations.set(record.id, [...(observations.get(record.id) ?? []), part.id])
  }
  return tools.flatMap((part, order) => {
    if (part.state.status !== "completed" || part.state.structured.timeout) return []
    const checks = toolChecks(part)
    if (checks.some((check) => check.execution)) return []
    const record = executionRecord(part)
    if (record && seen.has(record.id)) return []
    if (record) seen.add(record.id)
    const exit = record?.exit ?? part.state.structured.exit ?? checks[0]?.exit
    if (part.name === "bash" && (typeof exit !== "number" || !Number.isFinite(exit))) return []
    return [
      {
        callID: record?.originCallID ?? part.id,
        observations: record ? (observations.get(record.id) ?? []) : [],
        tool: record ? "bash" : part.name,
        order,
        immutable: !!record,
        command:
          record?.scope.command ?? (typeof part.state.input.command === "string" ? part.state.input.command : ""),
        ...(typeof exit === "number" ? { exit } : {}),
        ...(record
          ? { started: record.started, completed: record.completed }
          : {
              ...(part.time.ran ? { started: DateTime.toEpochMillis(part.time.ran) } : {}),
              ...(part.time.completed ? { completed: DateTime.toEpochMillis(part.time.completed) } : {}),
            }),
      },
    ]
  })
}

export function historicalEvidence(
  reference: { callID: string; exit: number; before?: string },
  observed: ReturnType<typeof executions>,
) {
  return historicalEvidenceProblem(reference, observed) === undefined
}

export function historicalEvidenceProblem(
  reference: { callID: string; exit: number; before?: string },
  observed: ReturnType<typeof executions>,
) {
  const execution = observed.find(
    (entry) => entry.callID === reference.callID || entry.observations.includes(reference.callID),
  )
  if (!execution) return "callID is not in the current request's observed executions"
  if (execution.tool !== "bash")
    return "only bash executions can be history evidence; other tools may only be before targets"
  if (execution.exit !== reference.exit) return `exit does not match the observed exit ${execution.exit}`
  if (reference.before === undefined) return
  const before = observed.find(
    (entry) => entry.callID === reference.before || entry.observations.includes(reference.before!),
  )
  if (!before) return "before callID is not in the current request's observed executions"
  if (
    (!execution.immutable && execution.order >= before.order) ||
    execution.completed === undefined ||
    before.started === undefined ||
    execution.completed > before.started
  )
    return "the observed timestamps do not prove that this execution completed before the referenced tool started"
}

export function historyCandidates(observed: ReturnType<typeof executions>) {
  return observed.flatMap((entry) =>
    entry.tool === "bash" && entry.exit !== undefined ? [{ callID: entry.callID, exit: entry.exit }] : [],
  )
}

export function checkFreshness(
  check: SessionOutcome.Check,
  targets: readonly { path: string; digest: string }[],
  snapshot?: string,
  executionContext?: SessionOutcome.ExecutionContext,
) {
  const changedTargets = (check.targets?.length ? check.targets : (check.assertions ?? []))
    .filter(
      (target) =>
        !target.digest || !targets.some((current) => current.path === target.path && current.digest === target.digest),
    )
    .map((target) => target.path)
  const contextProblems = ExecutionContext.problems(check.executionContext, executionContext)
  if (
    check.contractDigest &&
    check.executionContext &&
    check.contractDigest !== ExecutionContext.digest(check.executionContext)
  )
    contextProblems.push("execution contract digest changed")
  return {
    fresh:
      !contextProblems.length &&
      changedTargets.length === 0 &&
      (!!check.targets?.length || (!!snapshot && check.snapshot === snapshot)),
    changedTargets: [...changedTargets, ...contextProblems],
    snapshotBased: !check.targets?.length,
  }
}

// Historical fingerprints describe their execution-time artifact state. Keep
// missing fingerprints and execution-contract violations invalid at every edge.
function historicalFreshness(check: SessionOutcome.Check, contract: ReturnType<typeof ExecutionContext.approved>) {
  return checkFreshness(
    check,
    check.targets?.length ? check.targets : (check.assertions ?? []),
    check.snapshot,
    ExecutionContext.current(check.executionContext, contract),
  ).fresh
}

// Only local tool results establish creation. Unknown origins stay protected;
// observing an existing file before a delete/recreate must not grant an exemption.
function taskCreatedFiles(messages: readonly SessionMessage.Message[], directory?: string) {
  const seen = new Set<string>()
  const created = new Set<string>()
  const observe = (file: unknown, added = false) => {
    if (typeof file !== "string" || (!directory && !path.isAbsolute(file))) return
    const target = path.resolve(directory ?? ".", file)
    if (!seen.has(target) && added) created.add(target)
    seen.add(target)
  }
  for (const message of acceptanceHistory(messages)) {
    if (message.type !== "assistant") continue
    for (const part of message.content) {
      if (part.type !== "tool" || part.provider?.executed || part.state.status !== "completed") continue
      const output = part.state.structured
      if (part.name === "write") observe(output.target, output.existed === false)
      if (part.name === "edit") observe(output.target)
      if (part.name === "read") observe(output.resource)
      if (part.name === "apply_patch" && Array.isArray(output.applied))
        for (const change of output.applied)
          if (change && typeof change === "object" && "target" in change)
            observe(change.target, "type" in change && change.type === "add")
      for (const check of toolChecks(part))
        for (const target of [...(check.targets ?? []), ...(check.assertions ?? [])]) observe(target.path)
    }
  }
  return created
}

/** Share reference diagnostics between the closing review and the final outcome. */
export function checkReferenceProblem(
  id: string,
  messages: readonly SessionMessage.Message[],
  checks: readonly SessionOutcome.Check[],
  targets: readonly { path: string; digest: string }[],
  snapshot?: string,
) {
  const current = checks.find((check) => check.callID === id)
  if (current?.supersededBy)
    return `check ${id} has been replaced by callID ${current.supersededBy}; reference ${current.supersededBy}`
  if (current) {
    const freshness = checkFreshness(
      current,
      targets,
      snapshot,
      ExecutionContext.current(current.executionContext, ExecutionContext.approved(acceptanceHistory(messages))),
    )
    if (current.exit === 0 && !current.execution && !freshness.fresh)
      return `stale check ${id}; changed dependencies: ${freshness.changedTargets.join(", ") || "workspace snapshot"}; rerun affected checks and update the review`
    return
  }
  const tools = messages.flatMap((message) =>
    message.type === "assistant"
      ? message.content.filter((part): part is SessionMessage.AssistantTool => part.type === "tool")
      : [],
  )
  const original = tools.find((tool) => tool.id === id)
  if (!original) return `unknown check callID ${id}`
  const input = original.state.input
  const previous = toolChecks(original)
  const replacement = checks.find((check) => {
    const tool = tools.find((tool) => tool.id === check.callID)
    const next = tool?.state.input
    return (
      typeof input !== "string" &&
      next &&
      typeof next !== "string" &&
      previous.some((old) => checkKey(old, input) === checkKey(check, next))
    )
  })
  if (replacement)
    return `check ${id} has been replaced by callID ${replacement.callID}; reference ${replacement.callID}`
  return previous.length
    ? `check ${id} is no longer current; use the current checks returned by verification_review`
    : `callID ${id} exists but is not an eligible verification check`
}

function collectChecks(
  messages: readonly SessionMessage.Message[],
  snapshot: string | undefined,
  targets: readonly { path: string; digest: string }[],
  directory?: string,
) {
  const turn = acceptanceHistory(messages)
  const checks = new Map<string, SessionOutcome.Check>()
  const failedAssertions = new Map<string, { check: SessionOutcome.Check; digest: string }>()
  const created = taskCreatedFiles(turn, directory)
  const contract = ExecutionContext.approved(turn)
  const fresh = (check: SessionOutcome.Check) =>
    checkFreshness(check, targets, snapshot, ExecutionContext.current(check.executionContext, contract)).fresh
  const seenExecutions = new Set<string>()
  const seenSuites = new Set<string>()
  for (const part of executionTools(turn)) {
    {
      if (part.type !== "tool" || !["bash", "bash_job"].includes(part.name) || part.provider?.executed) continue
      const record = executionRecord(part)
      if (
        (part.state.status === "completed" || part.state.status === "error") &&
        (!record || !seenSuites.has(record.id)) &&
        (part.state.input.verification_report === true ||
          (part.state.status === "completed" && Array.isArray(part.state.structured.verifications)))
      ) {
        const input = part.state.input
        if (record) seenSuites.add(record.id)
        // A new suite replaces this exact suite's previous coverage. Missing
        // categories must not inherit old passing records.
        for (const [key, check] of checks) {
          if (
            check.exit === 0 &&
            (record
              ? toolChecks(part).some(
                  (next) => newerExecution(next, check, part) && key === checkKey({ ...next, kind: check.kind }, input),
                )
              : check.command === part.state.input.command && key === checkKey(check, part.state.input))
          )
            checks.delete(key)
        }
      }
      if (part.state.status === "error") {
        // Invalid assertion paths never describe a check's actual scope.
        if (rejected(part) && part.state.error.message.startsWith("Invalid tool input: verification_assertions "))
          continue
        const command = typeof part.state.input.command === "string" ? part.state.input.command : ""
        const cwd = directory
          ? path.resolve(directory, typeof part.state.input.workdir === "string" ? part.state.input.workdir : ".")
          : typeof part.state.input.workdir === "string"
            ? part.state.input.workdir
            : undefined
        const kind =
          (part.state.input.verification_report ? "test" : part.state.input.verification) ?? inferredCheck(command)
        const metadata = part.state.error.metadata
        // Only host input validation establishes that correcting the directory
        // can help. Older hosts recorded only the rejected-input flag.
        const invalidDirectory =
          typeof part.state.input.workdir === "string" &&
          ((metadata?.phase === "input" && metadata.reason === "invalid-workdir") ||
            (!metadata?.phase &&
              part.provider?.resultMetadata?.zaovra?.inputRejected === true &&
              part.state.error.message.startsWith(
                "Not executed: working directory does not exist or is not a directory:",
              )))
        const failed = Schema.decodeUnknownOption(SessionOutcome.Check)({
          kind,
          command,
          exit: -1,
          callID: part.id,
          ...(rejected(part)
            ? {
                execution: "not-run",
                ...(invalidDirectory ? { notRunReason: "invalid-workdir" } : {}),
                ...(cwd ? { cwd } : {}),
                ...(Array.isArray(part.state.input.verification_targets)
                  ? {
                      targets: part.state.input.verification_targets
                        .filter((path): path is string => typeof path === "string")
                        .map((file) => ({ path: cwd ? path.resolve(cwd, file) : file, digest: "" })),
                    }
                  : {}),
              }
            : {}),
        })
        if (Option.isSome(failed)) {
          const key = checkKey(failed.value, part.state.input)
          const previous = checks.get(key)
          checks.set(
            previous?.exit !== 0 && previous && !previous.execution && failed.value.execution
              ? `${key}:${part.id}`
              : key,
            failed.value,
          )
        }
      }
      if (part.state.status !== "completed") continue
      for (const check of toolChecks(part)) {
        const identity = check.executionRecord
          ? JSON.stringify([check.executionRecord.id, check.kind, check.sample])
          : undefined
        if (identity && seenExecutions.has(identity)) continue
        if (identity) seenExecutions.add(identity)
        // A preflight rejection without bound targets has no assertion or
        // execution to replace. Retire it only after the same check actually
        // runs at the project root. Keep real failures and other scopes.
        if (
          !check.execution &&
          part.name === "bash" &&
          part.state.input.command === check.command &&
          (part.state.input.workdir === undefined || part.state.input.workdir === ".") &&
          (!directory || !check.cwd || path.resolve(check.cwd) === path.resolve(directory))
        ) {
          for (const [key, prior] of checks)
            if (
              prior.execution === "not-run" &&
              prior.notRunReason === "invalid-workdir" &&
              !prior.targets?.length &&
              !prior.sample &&
              !check.sample &&
              prior.kind === check.kind &&
              prior.command === check.command
            )
              checks.delete(key)
        }
        if (check.exit !== 0 && !check.execution)
          for (const assertion of check.assertions ??
            check.targets?.filter((target) => assertionPath(target.path, directory)) ??
            [])
            if (assertion.digest && !failedAssertions.has(assertion.path))
              failedAssertions.set(assertion.path, { check, digest: assertion.digest })
        // Pre-existing assertions require a passing rerun of the failed version.
        // Task-created assertions may be corrected, but their rerun must be fresh.
        if (check.exit === 0 && !check.execution)
          for (const [file, original] of failedAssertions) {
            if (
              newerExecution(check, original.check, part) &&
              original.check.kind === check.kind &&
              JSON.stringify(original.check.sample) === JSON.stringify(check.sample) &&
              original.check.cwd === check.cwd &&
              (original.check.command === check.command ||
                (Array.isArray(part.state.input.verification_replaces) &&
                  part.state.input.verification_replaces.includes(original.check.callID))) &&
              (snapshotRerun(check, original.check) ||
                original.check.targets?.every((target) =>
                  check.targets?.some((current) => current.path === target.path && !!current.digest),
                )) &&
              check.assertions?.some(
                (assertion) =>
                  assertion.path === file &&
                  !!assertion.digest &&
                  (snapshotRerun(check, original.check) ||
                    check.targets?.some((target) => target.path === file && target.digest === assertion.digest)) &&
                  (assertion.digest === original.digest || (created.has(path.resolve(file)) && fresh(check))),
              )
            )
              failedAssertions.delete(file)
          }
        // Preserve historical replacement edges. Their final endpoint is checked
        // for current freshness below; editing files cannot erase a valid edge.
        for (const [key, previous] of checks) {
          if (
            (previous.exit !== 0 || ExecutionContext.problems(previous.executionContext).length > 0) &&
            (previous.targets?.length || snapshotRerun(check, previous)) &&
            revalidatesCheck(check, previous, part, created, historicalFreshness(check, contract))
          )
            checks.set(key, { ...previous, supersededBy: check.callID })
        }
        const key = checkKey(check, part.state.input)
        const previous = checks.get(key)
        // Preserve the failure for same-scope reruns too. If the successful
        // endpoint goes stale, the final freshness pass must restore it.
        if (
          previous?.executionRecord &&
          !previous.execution &&
          previous.exit !== 0 &&
          previous.supersededBy === check.callID
        ) {
          checks.delete(key)
          checks.set(key + ":" + previous.executionRecord.id, previous)
        }
        // Preserve explicit replacement chains when the replacing command is rerun.
        // A weaker, stale or failed rerun must not inherit the previous success.
        if (
          previous &&
          previous.exit === 0 &&
          check.exit === 0 &&
          !check.execution &&
          historicalFreshness(check, contract) &&
          previous.kind === check.kind &&
          JSON.stringify(previous.sample) === JSON.stringify(check.sample) &&
          previous.cwd === check.cwd &&
          previous.targets?.length &&
          previous.targets.every((target) =>
            check.targets?.some((current) => current.path === target.path && !!current.digest),
          ) &&
          (previous.assertions ?? []).every(
            (assertion) =>
              assertion.digest &&
              check.assertions?.some(
                (current) => current.path === assertion.path && current.digest === assertion.digest,
              ),
          )
        ) {
          for (const [oldKey, old] of checks) {
            if (old.supersededBy === previous.callID) checks.set(oldKey, { ...old, supersededBy: check.callID })
          }
        }
        checks.set(
          previous &&
            previous.exit !== 0 &&
            !previous.supersededBy &&
            ((check.exit === 0 && (!!check.executionRecord || part.name === "bash_job")) ||
              (!previous.execution && check.execution))
            ? key + ":" + (check.executionRecord?.id ?? part.id)
            : key,
          { ...check, logs: check.logs ?? part.state.outputPaths ?? [] },
        )
      }
    }
  }
  return { turn, checks, failedAssertions, contract, fresh }
}

// Only a currently valid rerun can retire a failure. Inspect those endpoints
// first, before a large, unrelated suite consumes the closing review budget.
export function inspectionPlan(messages: readonly SessionMessage.Message[], directory: string) {
  const checks = [...collectChecks(messages, undefined, [], directory).checks.values()]
  const endpoints = new Set(
    checks.flatMap((check) => (check.supersededBy && !check.execution ? [check.supersededBy] : [])),
  )
  const paths = (check: SessionOutcome.Check) =>
    [...(check.targets ?? []), ...(check.assertions ?? [])].map((target) => target.path)
  const reruns = checks.filter((check) => endpoints.has(check.callID))
  const priority = new Set(reruns.flatMap(paths))
  return {
    paths: [...new Set([...priority, ...checks.flatMap(paths)])],
    priority,
    requiresSnapshot: reruns.some((check) => !check.targets?.length),
    snapshot: checks.some((check) => !check.targets?.length),
  }
}

export function derive(
  messages: readonly SessionMessage.Message[],
  active: boolean,
  snapshot?: string,
  targets: readonly { path: string; digest: string }[] = [],
  required: readonly string[] = ["build", "test", "lint"],
  liveBackgroundShells: ReadonlySet<string> = new Set(),
  directory?: string,
  artifacts: readonly DeliveryAudit.Observation[] = [],
  observationsComplete = true,
  verificationEnabled = messages.findLast((message) => message.type === "assistant")?.metadata?.verificationEnabled ===
    true,
): SessionOutcome.Info {
  const { turn, checks, failedAssertions, contract, fresh } = collectChecks(messages, snapshot, targets, directory)
  const start = turn.findLastIndex((message) => message.type === "user")
  const latest = turn.slice(Math.max(0, start))
  const last = latest.findLast((message) => message.type === "assistant")
  // A replacement must still exist and pass after later reruns in this history.
  for (const [key, check] of checks) {
    if (
      check.supersededBy &&
      ![...checks.values()].some(
        (current) =>
          current.callID === check.supersededBy && current.kind === check.kind && current.exit === 0 && fresh(current),
      )
    )
      checks.set(key, { ...check, supersededBy: undefined })
  }
  const html = [
    ...new Set(
      [...checks.values()].flatMap(
        (check) => check.targets?.map((target) => target.path).filter((path) => /\.html?$/i.test(path)) ?? [],
      ),
    ),
  ]
  const missing = [
    ...[...checks.values()]
      .filter((check) => !check.supersededBy)
      .flatMap((check) =>
        ExecutionContext.problems(
          check.executionContext,
          ExecutionContext.current(check.executionContext, contract),
        ).map((problem) => `execution context (${check.callID}): ${problem}`),
      ),
    ...[...failedAssertions].map(([path, original]) =>
      targets.some((target) => target.path === path && target.digest === original.digest)
        ? `Failed assertion not reverified by an unchanged passing execution: ${path}`
        : `Failed assertion changed or unavailable; original requirement not reverified: ${path}`,
    ),
    ...html.flatMap((path) =>
      ["syntax", "smoke", "interaction"]
        .filter(
          (kind) =>
            ![...checks.values()].some(
              (check) =>
                (check.kind === kind || (["smoke", "syntax"].includes(kind) && check.kind === "interaction")) &&
                check.exit === 0 &&
                fresh(check) &&
                check.targets?.some((target) => target.path === path),
            ),
        )
        .map((kind) => `${kind}: ${path}`),
    ),
    ...required.filter(
      (kind) => ![...checks.values()].some((check) => check.kind === kind && check.exit === 0 && fresh(check)),
    ),
  ]
  // A standalone non-HTML module has no package scripts to enumerate. Its
  // recorded, current test suite is the minimum acceptance evidence; syntax
  // alone is not functional verification. "acceptance" is a missing-evidence
  // label, not a tool check kind the model can register.
  if (
    !required.length &&
    !html.length &&
    ![...checks.values()].some((check) => check.kind === "test" && check.exit === 0 && fresh(check))
  )
    missing.push("acceptance")
  if (
    start >= 0 &&
    engineeringWork(turn) &&
    ![...checks.values()].some(
      (check) => check.exit === 0 && fresh(check) && check.requirements?.some((requirement) => requirement.trim()),
    )
  )
    missing.push("requirements")
  for (const check of checks.values()) {
    if (check.execution && !check.supersededBy && check.exit !== 0)
      missing.push(`${check.execution}: ${check.kind} (${check.callID})`)
  }
  const request = requested(turn)
  if (contract?.value.samples?.length) {
    const outstanding = [...new Set(contract.value.samples)].filter(
      (id) =>
        ![...checks.values()].some(
          (check) =>
            check.sample?.id === id &&
            check.sample.planDigest === ExecutionContext.digest(contract.value) &&
            check.exit === 0 &&
            !check.execution &&
            fresh(check),
        ),
    )
    if (outstanding.length) missing.push(`sampling: pending approved samples ${outstanding.join(", ")}`)
  }
  if (directory) {
    for (const expected of DeliveryAudit.expected(request.entries)) {
      const current = artifacts.find((item) => item.requirement === expected.requirement)
      if (!current?.digest || current.problem)
        missing.push(
          `requirement ${expected.requirement} artifact ${expected.path}: ${current?.problem ?? "not inspected"}`,
        )
    }
  }
  const reviews = latest.flatMap((message) =>
    message.type === "assistant"
      ? message.content.flatMap((part) => {
          if (
            part.type !== "tool" ||
            part.name !== "verification_review" ||
            part.provider?.executed ||
            part.state.status !== "completed"
          )
            return []
          const decoded = Schema.decodeUnknownOption(SessionOutcome.Review)(part.state.structured.review)
          return Option.isSome(decoded) && decoded.value.userMessageID === request.userMessageID ? [decoded.value] : []
        })
      : [],
  )
  const review = reviews.at(-1)
  // Artifacts are captured by the host in the same durable tool result as the
  // review. Model input cannot supply these observations. A later mutation
  // invalidates that observation even when unrelated tests still pass.
  const reviewTool = latest
    .flatMap((message) => (message.type === "assistant" ? message.content : []))
    .findLast(
      (part) =>
        part.type === "tool" &&
        part.name === "verification_review" &&
        !part.provider?.executed &&
        part.state.status === "completed" &&
        Schema.is(SessionOutcome.Review)(part.state.structured.review) &&
        part.state.structured.review.userMessageID === request.userMessageID,
    )
  const recorded =
    reviewTool?.type === "tool" && reviewTool.state.status === "completed"
      ? Schema.decodeUnknownOption(Schema.Array(DeliveryAudit.Observation))(reviewTool.state.structured.artifacts)
      : Option.none()
  if (directory && review) {
    for (const expected of DeliveryAudit.expected(request.entries)) {
      const current = artifacts.find((item) => item.requirement === expected.requirement)
      if (!current?.digest || current.problem) continue
      if (
        Option.isNone(recorded) ||
        !recorded.value.some(
          (item) =>
            item.requirement === current.requirement &&
            item.path === current.path &&
            item.digest === current.digest &&
            !item.problem,
        )
      )
        missing.push(
          `requirement ${expected.requirement} artifact ${expected.path}: changed or not captured in latest review; inspect and update verification_review`,
        )
    }
  }
  const observed = executions(turn)
  // The recovery button adds a user turn even when the original request is
  // unchanged. Advisory sessions cannot submit a verification_review. Keep
  // checking the actual files, assertions and requirements on every resume.
  const resumed =
    start > 0 &&
    !verificationEnabled &&
    turn.slice(1).every((message) => {
      if (message.type === "user") return message.text === RECOVERY_PROMPT
      if (message.type === "synthetic") return !SessionHost.verification(message)
      if (message.type !== "assistant") return true
      return (
        message.metadata?.verificationEnabled === false &&
        !message.content.some((part) => part.type === "tool" && part.name === "verification_review")
      )
    })
  if (
    review !== undefined ||
    (start > 0 && !resumed && engineeringWork(turn)) ||
    latest.some((message) => message.type === "synthetic" && SessionHost.verification(message))
  ) {
    if (!review) missing.push("requirements review: submit verification_review before claiming completion")
    if (review) {
      missing.push(...reviewContinuityProblems(turn, review, [...checks.values()], targets, snapshot, directory))
      for (const [index, clause] of request.clauses.entries()) {
        if (request.entries[index].withdrawnBy) continue
        const items = review.items.filter((item) => item.requirement === index + 1)
        if (
          items.length !== 1 ||
          items[0].status !== "verified" ||
          (items[0].kind === "process" ? !items[0].history?.length : !items[0].evidence.length) ||
          !items[0].evidence.every((id) =>
            [...checks.values()].some(
              (check) => check.callID === id && check.exit === 0 && !check.execution && fresh(check),
            ),
          )
        )
          missing.push(`requirement ${index + 1} unverified: ${clause}`)
        if (items.length === 1) missing.push(...reviewProblems(items[0]))
        if (items.length === 1)
          missing.push(
            ...items[0].evidence.flatMap((id) => {
              const problem = checkReferenceProblem(id, turn, [...checks.values()], targets, snapshot)
              return problem ? [`requirement ${index + 1}: ${problem}`] : []
            }),
          )
        for (const reference of items[0]?.history ?? []) {
          if (!historicalEvidence(reference, observed))
            missing.push(
              `requirement ${index + 1}: invalid historical execution ${reference.callID}; use observed callID, exit and execution order`,
            )
        }
      }
      missing.push(...review.unverified.map((gap) => `declared unverified: ${gap}`))
      // A reference means related context, not an unmet requirement. Clauses and
      // unverified own acceptance; notes cannot erase either or waive failed checks.
      missing.push(
        ...(review.notes ?? [])
          .filter((note) => note.requirements.some((id) => id < 1 || id > request.clauses.length))
          .map((note) => `requirements review: note references unknown requirement (${note.requirements.join(", ")})`),
      )
      if (review.items.some((item) => item.requirement < 1 || item.requirement > request.clauses.length))
        missing.push("requirements review: unknown requirement ID")
    }
  }
  const unknown = turn.some(
    (message) =>
      (message.type === "shell" && message.time.completed === undefined && !liveBackgroundShells.has(message.id)) ||
      (message.type === "assistant" &&
        (message.time.completed === undefined ||
          message.content.some(
            (part) => part.type === "tool" && (part.state.status === "pending" || part.state.status === "running"),
          ))),
  )
  const lightweightMissing =
    engineeringWork(turn) || DeliveryAudit.expected(request.entries).length > 0
      ? request.entries
          .filter((entry) => !entry.withdrawnBy && !entry.data)
          .flatMap((entry) => {
            const expected = DeliveryAudit.expected([entry])
            if (expected.length)
              return expected.flatMap((item) => {
                const artifact = artifacts.find((artifact) => artifact.requirement === item.requirement)
                return artifact?.digest && !artifact.problem
                  ? []
                  : [`requirement ${entry.id}: ${artifact?.problem ?? "unverified: artifact not inspected"}`]
              })
            return [...checks.values()].some(
              (check) =>
                check.exit === 0 &&
                !check.execution &&
                !check.supersededBy &&
                fresh(check) &&
                check.requirements?.includes(entry.text),
            )
              ? []
              : [`requirement ${entry.id} unverified: ${entry.text}`]
          })
      : []
  const delivery = DeliveryContract.receipt(turn, request.sourceMessageID)
  const deliveryMissing =
    delivery?.decision === "unverified" ? delivery.missing.filter((gap) => gap.startsWith("unverified:")) : []
  const base = {
    termination: last?.termination,
    verification: [...checks.values()].some((check) => check.exit !== 0 && !check.supersededBy && !check.execution)
      ? ("failed" as const)
      : !active &&
          observationsComplete &&
          checks.size > 0 &&
          missing.length === 0 &&
          (verificationEnabled || !lightweightMissing.length)
        ? ("verified" as const)
        : ("unverified" as const),
    outcomeUnknown: !active && unknown,
    checks: [...checks.values()],
    // Running previews and concurrent history changes have no coherent file
    // observation. Absence of that observation is not evidence of a stale file.
    missing: !verificationEnabled
      ? [
          ...lightweightMissing,
          ...deliveryMissing,
          ...[...checks.values()]
            .filter((check) => !check.supersededBy)
            .flatMap((check) => {
              if (check.exit !== 0) return [`${check.execution ?? "failed"}: ${check.kind} (${check.callID})`]
              if (!active && observationsComplete && !fresh(check)) return [`stale: ${check.kind} (${check.callID})`]
              return []
            }),
        ]
      : active || !observationsComplete
        ? ["verification pending: current workspace has not been inspected"]
        : missing,
    ...(review ? { review } : {}),
    messageID: turn.at(-1)?.id,
  }
  if (active) return { ...base, state: "running", runtime: "running" }
  // A repair can time out between provider turns. Older builds also recorded
  // a generic budget interruption. Only a trailing, scoped host receipt can
  // disambiguate those cases without relabeling a later session limit.
  const tail = latest.at(-1)
  if (
    !unknown &&
    delivery?.decision === "unverified" &&
    delivery.reason === DeliveryContract.timeoutReason &&
    tail?.type === "synthetic" &&
    tail.id === delivery.id &&
    SessionHost.read(tail)?.kind === "delivery" &&
    ((last?.finish === "stop" && !last.error) ||
      (last?.finish === "interrupted" && last.termination?.category === "budget" && !last.termination.phase))
  ) {
    const state = last.finish === "interrupted" ? "interrupted" : "stopped"
    return { ...base, state, runtime: state, termination: DeliveryContract.timeout }
  }
  if (last?.finish === "stopped")
    return { ...base, state: "stopped", runtime: "stopped", termination: last.termination }
  if (unknown || last?.finish === "interrupted") return { ...base, state: "interrupted", runtime: "interrupted" }
  if (!last)
    return { ...base, state: start >= 0 ? "interrupted" : "idle", runtime: start >= 0 ? "interrupted" : "idle" }
  if (
    !last.error &&
    (last.finish === "stop" || last.finish === "tool-calls") &&
    last.termination?.category === "output-exhausted"
  )
    return { ...base, state: "stopped", runtime: "stopped", termination: last.termination }
  if (last.error || last.finish !== "stop") return { ...base, state: "failed", runtime: "failed" }
  // Advisory checks describe the workspace, not whether the runner finished.
  if (!verificationEnabled) return { ...base, state: "completed", runtime: "completed" }
  if ([...checks.values()].some((check) => check.exit !== 0 && !check.supersededBy && !check.execution))
    return { ...base, state: "failed", runtime: "completed" }
  return { ...base, state: base.missing.length ? "completed_unverified" : "completed_verified", runtime: "completed" }
}

/** Scope declarations narrow evidence; they never certify a model's assertions. */
export function reviewProblems(item: SessionOutcome.Review["items"][number]) {
  const prefix = `requirement ${item.requirement}`
  if (item.status !== "verified")
    return item.note.trim()
      ? []
      : [`${prefix}: explain the resource, permission or capability reason for unverified scope`]
  return [
    ...(item.kind === "process"
      ? []
      : item.evidence.flatMap((callID) => {
          const scopes = item.coverage?.filter((scope) => scope.callID === callID) ?? []
          if (scopes.length !== 1) return [`${prefix}: check ${callID} needs exactly one evidence scope`]
          const scope = scopes[0]
          return [
            ...(!scope.dimensions.length ||
            !scope.inputScale.trim() ||
            !scope.generalization.trim() ||
            !scope.performance.trim()
              ? [`${prefix}: check ${callID} has incomplete coverage, input scale, generalization or performance scope`]
              : []),
            ...(scope.dependencies === "unknown" ||
            (["mock", "mixed"].includes(scope.dependencies) &&
              (item.acceptance !== "interface" || scope.dimensions.some((dimension) => dimension !== "interface")))
              ? [
                  `${prefix}: check ${callID} ${scope.dependencies} dependencies cannot establish real acceptance; mock proves only the interface`,
                ]
              : []),
            ...(["stale", "unknown"].includes(scope.artifacts)
              ? [
                  `${prefix}: check ${callID} artifact freshness is ${scope.artifacts}; a failed run cannot reuse an old artifact`,
                ]
              : []),
            ...(scope.result !== "passed"
              ? [`${prefix}: check ${callID} semantic result is ${scope.result}; exit zero does not close this check`]
              : []),
          ]
        })),
    ...(item.coverage ?? [])
      .filter((scope) => !item.evidence.includes(scope.callID))
      .map((scope) => `${prefix}: scope references unused check ${scope.callID}`),
    ...(item.conditions === undefined
      ? [`${prefix}: declare the status of user-checkable conditions (or [] when none)`]
      : item.conditions
          .filter((condition) => condition.status !== "met" || !condition.text.trim())
          .map((condition) => `${prefix}: condition ${condition.status}: ${condition.text}`)),
  ]
}

/** Rewording a review cannot erase an observed semantic failure or condition. */
export function reviewContinuityProblems(
  messages: readonly SessionMessage.Message[],
  review: SessionOutcome.Review,
  checks: readonly SessionOutcome.Check[],
  targets: readonly { path: string; digest: string }[],
  snapshot?: string,
  directory?: string,
) {
  const history = acceptanceHistory(messages)
  const tools = executionTools(history)
  const active = requested(history).entries.filter((entry) => !entry.withdrawnBy)
  const created = taskCreatedFiles(history, directory)
  const fresh = (check: SessionOutcome.Check) =>
    checkFreshness(
      check,
      targets,
      snapshot,
      ExecutionContext.current(check.executionContext, ExecutionContext.approved(messages)),
    ).fresh
  return tools.flatMap((part, index) => {
    if (part.name !== "verification_review" || part.state.status !== "completed") return []
    const previous = Schema.decodeUnknownOption(SessionOutcome.Review)(part.state.structured.review)
    if (Option.isNone(previous)) return []
    const source = history.findIndex(
      (message) => message.type === "user" && message.id === previous.value.userMessageID,
    )
    if (source < 0) return []
    // Continuations move the review cursor, while clause IDs and their source
    // remain stable in this acceptance history. New tasks have a different history.
    const entries = requested(history.slice(0, source + 1)).entries
    return previous.value.items.flatMap((item) => {
      const entry = entries.find((entry) => entry.id === item.requirement)
      if (!entry || !active.some((next) => next.id === entry.id && next.sourceMessageID === entry.sourceMessageID))
        return []
      const current = review.items.find((entry) => entry.requirement === item.requirement)
      const reruns = checks.filter(
        (check) =>
          check.exit === 0 &&
          !check.execution &&
          !check.supersededBy &&
          fresh(check) &&
          tools.slice(index + 1).some((tool) => toolChecks(tool).some((next) => next.callID === check.callID)) &&
          current?.evidence.includes(check.callID) &&
          current.coverage?.some((scope) => scope.callID === check.callID && scope.result === "passed"),
      )
      const originals = tools.slice(0, index).flatMap(toolChecks)
      const relevant = (check: SessionOutcome.Check, original: SessionOutcome.Check) => {
        const lineage = [original]
        for (const tool of tools.slice(index + 1))
          for (const next of toolChecks(tool)) {
            if (lineage.some((previous) => next.callID === previous.callID)) continue
            // Intermediate checks describe historical replacement identity. The
            // selected endpoint must still be fresh against the current files.
            if (
              !lineage.some((previous) =>
                revalidatesCheck(
                  next,
                  previous,
                  tool,
                  created,
                  next.callID === check.callID
                    ? fresh(next)
                    : historicalFreshness(next, ExecutionContext.approved(messages)),
                ),
              )
            )
              continue
            if (next.callID === check.callID) return true
            lineage.push(next)
          }
        return false
      }
      return [
        ...(item.coverage ?? [])
          .filter((scope) => scope.result === "failed")
          .flatMap((scope) => {
            const original = originals.find((check) => check.callID === scope.callID)
            if (original && reruns.some((check) => relevant(check, original))) return []
            return [
              `requirement ${item.requirement}: semantic failure (${scope.callID}) needs a fresh relevant rerun; rewriting the review is not evidence`,
            ]
          }),
        ...(item.conditions ?? [])
          .filter((condition) => condition.status === "unmet")
          .flatMap((condition) =>
            reruns.some((check) => {
              const prior = originals.filter((original) => item.evidence.includes(original.callID))
              // With no previous execution, bind the first real observation to
              // the stable user clause, not merely the new review's evidence list.
              if (!item.evidence.length)
                return (
                  check.requirements?.includes(entry.text) &&
                  current?.coverage?.some((scope) => scope.callID === check.callID && scope.dependencies === "real")
                )
              return prior.some((original) => relevant(check, original))
            }) && current?.conditions?.some((next) => next.text === condition.text && next.status === "met")
              ? []
              : [
                  `requirement ${item.requirement}: unmet condition ${condition.text} needs a fresh check and an updated condition result`,
                ],
          ),
      ]
    })
  })
}

// Shared by execution failure replacement and semantic review continuity.
// A renamed command must explicitly replace the original without weakening its
// scope, sample or protected assertions; prose in a review grants no replacement.
// A snapshot-only check can be linked to its rerun only with an independent
// assertion fingerprint. A passing command by itself is insufficient.
function snapshotRerun(check: SessionOutcome.Check, previous: SessionOutcome.Check) {
  return (
    !!previous.executionRecord &&
    !!check.executionRecord &&
    !previous.targets?.length &&
    !check.targets?.length &&
    !!previous.assertions?.length &&
    !!check.snapshot &&
    previous.command === check.command
  )
}

function revalidatesCheck(
  check: SessionOutcome.Check,
  previous: SessionOutcome.Check,
  part: SessionMessage.AssistantTool,
  created: ReadonlySet<string>,
  fresh: boolean,
) {
  if (part.state.status !== "completed") return false
  return (
    check.exit === 0 &&
    !check.execution &&
    newerExecution(check, previous, part) &&
    fresh &&
    previous.kind === check.kind &&
    previous.sample?.id === check.sample?.id &&
    previous.sample?.planDigest === check.sample?.planDigest &&
    previous.cwd === check.cwd &&
    (previous.targets ?? []).every((target) => check.targets?.some((current) => current.path === target.path)) &&
    (["not-run", "invalid-report"].includes(previous.execution ?? "") ||
      (!previous.execution &&
        (previous.command === check.command ||
          (Array.isArray(part.state.input.verification_replaces) &&
            part.state.input.verification_replaces.includes(previous.callID))) &&
        (previous.assertions ?? []).every(
          (assertion) =>
            assertion.digest &&
            check.assertions?.some(
              (current) =>
                current.path === assertion.path &&
                !!current.digest &&
                (current.digest === assertion.digest || created.has(path.resolve(assertion.path))),
            ),
        )))
  )
}

/** Old single-check records and newer suite records share the same check contract. */
export function toolChecks(tool: SessionMessage.AssistantTool): SessionOutcome.Check[] {
  if (!["bash", "bash_job"].includes(tool.name) || tool.provider?.executed || tool.state.status !== "completed")
    return []
  const state = tool.state
  const reports =
    Array.isArray(state.structured.verifications) && state.structured.verifications.length
      ? state.structured.verifications
      : [state.structured.verification]
  return reports.flatMap((value) => {
    const check = Schema.decodeUnknownOption(SessionOutcome.Check)(value)
    if (Option.isNone(check)) return []
    if (
      check.value.callID !== tool.id &&
      !(
        tool.name === "bash_job" &&
        check.value.executionRecord?.originCallID === check.value.callID &&
        check.value.executionRecord.jobID === state.input.job_id
      )
    )
      return []
    const output = state.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
    const empty =
      check.value.kind === "test" &&
      check.value.exit === 0 &&
      (/\bcollected 0 items\b/i.test(output) ||
        (/^\s*0 pass\b/m.test(output) && !/^\s*[1-9]\d* pass\b/m.test(output)) ||
        /Tests:\s+(\d+) skipped,\s+\1 total\b/.test(output) ||
        /^(?:echo|printf|Write-Output)\s/i.test(check.value.command.trim()))
    const execution =
      check.value.execution ??
      (empty ? "invalid-report" : check.value.exit !== 0 ? executionIssue(check.value.command, output) : undefined)
    // supersededBy is derived by the host, never accepted from a tool report.
    return [{ ...check.value, execution, supersededBy: undefined, notRunReason: undefined }]
  })
}

function newerExecution(
  check: SessionOutcome.Check,
  previous: SessionOutcome.Check,
  part: SessionMessage.AssistantTool,
) {
  if (check.executionRecord && previous.executionRecord)
    return (
      check.executionRecord.id !== previous.executionRecord.id &&
      check.executionRecord.sequence > previous.executionRecord.sequence &&
      check.executionRecord.completed !== undefined &&
      previous.executionRecord.completed !== undefined &&
      check.executionRecord.completed >= previous.executionRecord.completed
    )
  // Legacy managed observations cannot establish execution chronology.
  return part.name !== "bash_job" && !previous.executionRecord
}

function checkKey(check: SessionOutcome.Check, input: Record<string, unknown>) {
  const cwd =
    check.executionRecord?.scope.cwd ??
    check.cwd ??
    check.executionContext?.cwd.observed.value ??
    (typeof input.workdir === "string" ? input.workdir : undefined)
  const targets =
    check.executionRecord?.scope.targets ??
    check.targets?.map((target) => target.path) ??
    (Array.isArray(input.verification_targets)
      ? input.verification_targets.filter((target): target is string => typeof target === "string")
      : undefined)
  return JSON.stringify([
    check.kind,
    check.command,
    cwd,
    targets ? [...new Set(targets)].sort() : undefined,
    check.sample,
    !cwd && !targets?.length ? (check.executionRecord?.id ?? (input.job_id ? check.callID : undefined)) : undefined,
  ])
}

export function recoveryFailures(messages: readonly SessionMessage.Message[]) {
  return shellRecovery(messages).failures
}

/** Derive from durable history so compaction or a new drain cannot reset protection. */
export function shellRecovery(messages: readonly SessionMessage.Message[]) {
  const reset = { failures: 0, repeated: 0, command: "" }
  const start = messages.findLastIndex((message) => message.type === "user")
  return messages.slice(Math.max(0, start)).reduce((state, message) => {
    if (message.type !== "assistant") return state
    return message.content.reduce((state, part) => {
      if (part.type !== "tool" || part.provider?.executed) return state
      if (part.name !== "bash")
        return part.state.status === "completed" &&
          ["read", "grep", "glob", "edit", "write", "apply_patch"].includes(part.name)
          ? reset
          : state
      if (part.state.status !== "completed" && part.state.status !== "error") return state
      if (rejected(part)) return state
      const checks = toolChecks(part)
      if (part.state.status === "completed") {
        if (
          checks.length &&
          checks.every(
            (check) =>
              check.execution === "not-run" ||
              (check.execution === "invalid-report" &&
                part.state.status === "completed" &&
                part.state.structured.exit === 0),
          )
        )
          return state
        if (
          !part.state.structured.timeout &&
          !checks.some((check) => check.exit !== 0) &&
          !(typeof part.state.structured.exit === "number" && part.state.structured.exit !== 0)
        )
          return part.state.structured.exit === 0 ? reset : state
      }
      // Only simple unquoted words permit horizontal spacing normalization.
      // Scripts, quotes, escapes and heredocs retain their exact source text.
      const command =
        typeof part.state.input.command === "string"
          ? JSON.stringify([
              /^[\w ./\t-]+$/.test(part.state.input.command)
                ? part.state.input.command
                    .trim()
                    .split(/[ \t]+/)
                    .join(" ")
                : part.state.input.command,
              part.state.input.workdir ?? "",
            ])
          : ""
      return {
        failures: state.failures + 1,
        repeated: command && command === state.command ? state.repeated + 1 : command ? 1 : 0,
        command,
      }
    }, state)
  }, reset)
}

/** Durable count, so rebuilding a drain cannot reset automatic correction limits. */
export function inputRejections(messages: readonly SessionMessage.Message[]) {
  return messages
    .slice(
      Math.max(
        0,
        messages.findLastIndex((message) => message.type === "user"),
      ),
    )
    .filter(
      (message) =>
        message.type === "assistant" &&
        message.content.some(
          (part) =>
            part.type === "tool" &&
            part.state.status === "error" &&
            part.provider?.resultMetadata?.zaovra?.inputRejected === true,
        ),
    ).length
}

/** A wholly successful tool turn separates independent correction episodes.
 * A valid sibling in a rejected turn does not reset the limit. Persisted history
 * preserves this boundary across drains; unrelated prose is not progress.
 */
export function consecutiveInputRejections(messages: readonly SessionMessage.Message[]) {
  const turn = messages.slice(
    Math.max(
      0,
      messages.findLastIndex((message) => message.type === "user"),
    ),
  )
  return turn.reduce((count, message) => {
    if (message.type !== "assistant") return count
    if (inputRejections([message])) return count + 1
    const tools = message.content.filter(
      (part): part is SessionMessage.AssistantTool => part.type === "tool" && !part.provider?.executed,
    )
    return tools.length &&
      tools.every(
        (tool) =>
          tool.state.status === "completed" &&
          !tool.state.structured.timeout &&
          (tool.name !== "bash" || tool.state.structured.exit === 0),
      )
      ? 0
      : count
  }, 0)
}
