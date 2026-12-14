export * as BashTool from "./bash"

import path from "path"
import { ToolFailure } from "@zaovra-ai/llm"
import { Clock, DateTime, Deferred, Duration, Effect, Exit, Layer, Schema, Option } from "effect"
import { Snapshot } from "../snapshot"
import { SessionOutcome } from "@zaovra-ai/schema/session-outcome"
import {
  fingerprint,
  assertionPath,
  singleCommand,
  deliveryFacts,
  history,
  latestExecutionSequence,
} from "../session/outcome"
import { DeliveryAudit } from "../session/delivery-audit"
import { inferredCheck } from "../check-command"
import { ToolOutputStore } from "../tool-output-store"
import { Config } from "../config"
import { EventV2 } from "../event"
import { SessionEvent } from "../session/event"
import { makeLocationNode } from "../effect/app-node"
import { FSUtil } from "../fs-util"
import { LocationMutation } from "../location-mutation"
import { Location } from "../location"
import { Global } from "../global"
import { PreviewProcess } from "../preview-process"
import { AppProcess } from "../process"
import { BackgroundJob } from "../background-job"
import { ShellIdentity } from "../shell-identity"
import { analyzeShellCommand } from "./bash-preflight"
import { PermissionV2 } from "../permission"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"
import { BashJob } from "./bash-job"
import { ExecutionContext } from "../session/execution-context"
import { Database } from "../database/database"
import { SessionBudget } from "../session/budget"
import { createHash, randomUUID } from "node:crypto"

let executionSequence = 0

export const name = "bash"
export const DEFAULT_TIMEOUT_MS = 120 * 1_000
export const MAX_TIMEOUT_MS = 10 * 60 * 1_000
export const MAX_CAPTURE_BYTES = 1024 * 1024

export const Input = Schema.Struct({
  background_kind: Schema.optional(Schema.Literals(["task", "preview"])).annotate({
    description:
      "preview delivers a user-requested long-lived service. On Windows and Linux it survives normal turn and CLI exit; other platforms use backend lifetime. Redirect logs. task is temporary and stops with execution; a listening port never selects preview. Explicit cancellation and archive stop owned previews. Applies to explicit launch and foreground yield.",
  }),
  run_in_background: Schema.Boolean.pipe(Schema.optional).annotate({
    description:
      "Start a Session-owned background command; use bash_job to inspect, wait, or cancel it. Preview servers should run in the background without a timeout.",
  }),
  verification: Schema.optional(SessionOutcome.Check.fields.kind).annotate({
    description:
      "Kind of actual check being executed; omit for ordinary commands (no 'none'). The host records exit/snapshot; declaring a kind does not certify acceptance.",
  }),
  verification_report: Schema.optional(Schema.Boolean).annotate({
    description:
      'Legacy existing JSON runner only; prefer verification_requirements. Shape: {"checks":[{"kind":"test","status":"passed","requirements":["actual asserted requirement"]}]}. Kinds: build/test/lint/typecheck/syntax/smoke/interaction, once each; status passed/failed/skipped. Include source/tests in targets. Invalid/truncated JSON, nonzero exit or changed targets cannot certify success.',
  }),
  verification_requirements: Schema.optional(Schema.Array(Schema.String.check(Schema.isMinLength(1)))).annotate({
    description:
      "Requirements actually asserted by this normal command. Use verification, targets and assertion file paths; ordinary stdout is accepted. Never embed report JSON or claim unchecked requirements.",
  }),
  verification_assertions: Schema.optional(Schema.Array(Schema.String)).annotate({
    description:
      "Existing assertion/test/fixture/config file paths, relative to workdir or absolute; include them in targets. Invalid entries warn. Failed assertion fingerprints remain binding; changing tests does not resolve their original failure.",
  }),
  verification_replaces: Schema.optional(Schema.Array(Schema.String)).annotate({
    description:
      "Prior check call IDs actually revalidated: same category/directory/covered targets and unchanged original failed assertions are required. Does not waive failures.",
  }),
  verification_targets: Schema.optional(Schema.Array(Schema.String)).annotate({
    description:
      "Actual source/assertion/fixture/runtime/build dependencies, relative to workdir or absolute; required for external artifacts. Changed targets invalidate checks; never omit dependencies or narrow stale coverage. Independent docs need separate checks. HTML needs syntax, actual browser startup and interaction assertions; exit zero alone is insufficient.",
  }),
  command: Schema.String.annotate({ description: "Shell command string to execute" }),
  verification_sample: Schema.String.pipe(Schema.optional).annotate({
    description:
      "A sample ID from the user-approved execution contract. The host counts each planned ID once, only after a fresh passing execution. This does not create or approve a sampling plan.",
  }),
  environment: Schema.Struct({
    OMP_NUM_THREADS: Schema.optional(Schema.String),
    MKL_NUM_THREADS: Schema.optional(Schema.String),
    OPENBLAS_NUM_THREADS: Schema.optional(Schema.String),
    NUMEXPR_NUM_THREADS: Schema.optional(Schema.String),
    VECLIB_MAXIMUM_THREADS: Schema.optional(Schema.String),
    BLIS_NUM_THREADS: Schema.optional(Schema.String),
  })
    .pipe(Schema.optional)
    .annotate({
      description:
        "Temporary numeric-library launch overrides, recorded as diagnostic conditions, not user approval or proof of worker counts. Prefer this to inline assignments for verification.",
    }),
  workdir: Schema.String.pipe(Schema.optional).annotate({
    description:
      "Optional existing directory, never a file. Omit workdir to run in the project directory. Put file arguments in command. Relative directories resolve from the active Location.",
  }),
  hard_timeout_ms: Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.optional).annotate({
    description:
      "Hard process deadline in milliseconds, measured from launch across foreground/background handoff. Stops the process at expiry. Use this only for an explicit hard limit.",
  }),
  timeout: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_TIMEOUT_MS }))
    .pipe(Schema.optional)
    .annotate({
      description: `Timeout in milliseconds, maximum ${MAX_TIMEOUT_MS}. Foreground defaults to ${DEFAULT_TIMEOUT_MS}. Host observation waits may yield earlier to leave time before the closing reserve. Wait for the result, or use background execution and one blocking bash_job wait. Timeout hands the same live process to a background job; running or unknown does not authorize retrying it. hard_timeout_ms is a separate process deadline.`,
    }),
})

const StructuredOutput = Schema.Struct({
  executionRecord: Schema.optional(SessionOutcome.ExecutionRecord),
  shell: Schema.optional(
    Schema.Struct({ path: Schema.String, type: Schema.String, version: Schema.String, source: Schema.String }),
  ),
  reason: Schema.optional(Schema.String),
  verification: Schema.optional(SessionOutcome.Check),
  verifications: Schema.optional(Schema.Array(SessionOutcome.Check)),
  job_id: Schema.String.pipe(Schema.optional),
  status: Schema.String.pipe(Schema.optional),
  kind: Schema.Literals(["task", "preview"]).pipe(Schema.optional),
  exit: Schema.Number.pipe(Schema.optional),
  truncated: Schema.Boolean,
  timeout: Schema.Boolean.pipe(Schema.optional),
})

const Output = Schema.Struct({
  ...StructuredOutput.fields,
  output: Schema.String,
  warnings: Schema.Array(Schema.String).pipe(Schema.optional),
})

type Output = typeof Output.Type

const modelOutput = (output: Output) => {
  const warnings = output.warnings?.length
    ? `\n\nWarnings:\n${output.warnings.map((warning) => `- ${warning}`).join("\n")}`
    : ""
  if (output.job_id)
    return `${warnings.trimStart()}${warnings ? "\n\n" : ""}Background command started: ${output.job_id}. ${output.kind === "task" ? "Lifetime: task. Omitting background_kind selects task even when a port is listening; Stop, budget, archive or owner closure can stop it. A service intended to remain available requires background_kind=preview at launch; do not restart this live job automatically. " : output.kind === "preview" ? "Lifetime: preview (persistent on Windows/Linux; backend-scoped on other platforms). " : "Inspect the retained job's declared lifetime; this retry did not create a new process. "}Use bash_job to get, wait, or cancel. Completion is recorded in Session history.`
  if (output.timeout) return `${warnings.trimStart()}${warnings ? "\n\n" : ""}Command timed out before completion.`
  if (output.verification?.execution === "not-run")
    return "Verification did not run successfully; inspect the diagnostic and correct its setup."
  return `${warnings.trimStart()}${warnings ? "\n\n" : ""}Command exited with code ${output.exit}.`
}

const isTimeout = (error: AppProcess.AppProcessError) =>
  error.cause instanceof Error && error.cause.message === "Timed out"

/**
 * Minimal V2 core shell boundary. Keep parity debt visible without pulling the
 * legacy shell runtime into core.
 */
// TODO: Port tree-sitter bash / PowerShell parser-based approval reduction.
// TODO: Port BashArity reusable command-prefix approvals.
// TODO: Replace token-based command-argument external-directory advisories with parser-based detection.
// Shell invocation is centralized in AppProcess.shellCommand; preserve its argument boundary.
// TODO: Add plugin shell.env environment augmentation once V2 plugin hooks exist.
// TODO: Persist background job status and define restart recovery before exposing remote observation.
// TODO: Add HTTP background-job observation only after durable status, restart recovery, and authorization are defined.
// TODO: Revisit process-group cleanup and platform coverage with shell-specific tests if current AppProcess semantics do not fully cover it.
// TODO: Revisit binary output handling if stdout/stderr decoding is text-only.

const commandPreflight = Effect.fn("BashTool.commandPreflight")(function* (
  fs: FSUtil.Interface,
  mutation: LocationMutation.Interface,
  command: string,
  cwd: string,
  shell: ShellIdentity.Identity["type"],
) {
  const syntax = yield* Effect.promise(() => analyzeShellCommand(command, shell))
  const targets = yield* Effect.forEach(syntax.paths, (value) =>
    Effect.gen(function* () {
      const resolved = path.resolve(cwd, value)
      const kind = yield* fs.stat(resolved).pipe(
        Effect.map((stat) => (stat.type === "Directory" ? ("directory" as const) : ("file" as const))),
        Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("file" as const)),
      )
      return yield* mutation.resolve({ path: resolved, kind })
    }),
  )
  return { syntax, targets }
})

// An explicitly named test is part of the evidence even if the caller only
// declared implementation files. Use the already approved, rechecked operand.
const literalTest = Effect.fn("BashTool.literalTest")(function* (
  fs: FSUtil.Interface,
  command: string,
  cwd: string,
  syntax: Awaited<ReturnType<typeof analyzeShellCommand>>,
  targets: readonly LocationMutation.Target[],
) {
  if (syntax.uncertain || syntax.externalRisk) return
  const match = /^(node(?:\.exe)?\s+--test|bun\s+test)\s+(.+)$/.exec(command.trim())
  if (!match) return
  const bun = match[1].startsWith("bun")
  const file = syntax.paths.at(-1)
  const target = targets.at(-1)
  if (
    !file ||
    !target ||
    target.externalDirectory ||
    (bun
      ? syntax.paths.length !== 2 || syntax.paths[0] !== "test" || !file.startsWith("./")
      : syntax.paths.length !== 1) ||
    ![file, '"' + file + '"', "'" + file + "'"].includes(match[2]) ||
    !/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(file) ||
    /[?*\[\]{}$`%]/.test(file) ||
    path.resolve(cwd, file) !== target.canonical
  )
    return
  const info = yield* fs.stat(target.canonical).pipe(Effect.option)
  if (Option.isSome(info) && info.value.type === "File") return target.canonical
})

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const snapshots = yield* Snapshot.Service
    const mutation = yield* LocationMutation.Service
    const location = yield* Location.Service
    const fs = yield* FSUtil.Service
    const appProcess = yield* AppProcess.Service
    const config = yield* Config.Service
    const permission = yield* PermissionV2.Service
    const events = yield* EventV2.Service
    const jobs = yield* BashJob.Service
    const backgroundJobs = yield* BackgroundJob.Service
    const global = yield* Global.Service
    const database = yield* Database.Service

    yield* tools
      .register({
        [name]: Tool.make({
          description: `Execute one shell command string with the host user's filesystem, process, and network authority. Each call starts a new shell. Omit workdir for project-root commands. Use workdir only for a different, existing directory. File paths belong in command. Relative directories resolve from the active Location. Shell directory and environment changes do not persist to later calls or change read/write/edit paths. External workdir values require external_directory approval; Literal external operands also require separate external_directory approval and a fresh path-identity check. Variable/compound/nested or unsupported shell syntax requires confirmation of the full exact command; a default bash allow is insufficient. This preflight is not an OS sandbox and does not inspect program/script contents. Timeout values are milliseconds (foreground default: ${DEFAULT_TIMEOUT_MS}; maximum: ${MAX_TIMEOUT_MS}). Foreground timeout hands the live process to a background job and completion notification; it keeps the same process and job identity. Task jobs also stop with user Stop, session budget termination, archive or owner scope closure. On Windows and Linux, preview jobs survive normal completion, Stop and CLI normal exit; macOS and other platforms have backend-scoped ownership and cannot guarantee survival after CLI exit. Explicit cancellation, archive and final container cleanup still stop owned services. Use hard_timeout_ms for an explicit process deadline. For a service the user requests to start and keep running (Web, API, database, or virtual machine), use background_kind=preview (optionally run_in_background=true), then verify its business interface from an independent process, not just whether a port is listening. On supported Windows/Linux hosts it survives normal turn completion and CLI normal exit; explicit bash_job cancellation, Session archival and final container cleanup still stop it. Its PID, OS birth identity and durable log location are recorded in the command log. Redirect service output to a log file; detached stdio is not captured. bash_job can query or cancel its verified owner after this backend restarts. An unknown owner is never rerun automatically. Temporary probes and helpers use task and close with their owner. Stop only processes this task started; never terminate processes in bulk by process name or command-line pattern. The current environment context identifies the frozen execution shell and its syntax. If that environment changes, regenerate the command; do not rewrite syntax or switch shells automatically. Multiline cmd command strings are rejected before execution; write and invoke a script file instead.`,
          input:
            Config.latest(yield* config.entries(), "experimental")?.quality_progress?.stagnation_log !== false
              ? Schema.Struct({
                  ...Input.fields,
                  progress_hypothesis: Schema.optional(Schema.String).annotate({
                    description:
                      "Optional diagnosis being tested; observation only, never changes permissions or retry limits.",
                  }),
                  progress_expected_evidence: Schema.optional(Schema.String).annotate({
                    description: "Optional new evidence this command is expected to produce; not a claim of success.",
                  }),
                })
              : Input,
          output: Output,
          structured: StructuredOutput,
          toStructuredOutput: ({ output }) => ({
            ...(output.shell ? { shell: output.shell } : {}),
            ...(output.reason ? { reason: output.reason } : {}),
            ...(output.executionRecord ? { executionRecord: output.executionRecord } : {}),
            ...(output.verification ? { verification: output.verification } : {}),
            ...(output.verifications ? { verifications: output.verifications } : {}),
            truncated: output.truncated,
            ...(output.job_id ? { job_id: output.job_id } : {}),
            ...(output.status ? { status: output.status } : {}),
            ...(output.kind ? { kind: output.kind } : {}),
            ...(output.exit === undefined ? {} : { exit: output.exit }),
            ...(output.timeout === undefined ? {} : { timeout: output.timeout }),
          }),
          toModelOutput: ({ output }) => [
            { type: "text", text: output.output },
            { type: "text", text: modelOutput(output) },
          ],
          execute: (rawInput, context) =>
            Effect.gen(function* () {
              const frozen = context.shell ?? ShellIdentity.snapshot(yield* config.entries(), location)
              if (!frozen.identity)
                return yield* new ToolFailure({
                  message: frozen.error ?? "Configured shell unavailable",
                  metadata: { phase: "execution", reason: "shell-unavailable" },
                })
              let input = rawInput
              const source = {
                type: "tool" as const,
                messageID: context.assistantMessageID,
                callID: context.toolCallID,
              }
              const target = yield* mutation.resolve({ path: input.workdir ?? ".", kind: "directory" })
              const directory = yield* fs
                .stat(target.canonical)
                .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
              if (!directory || directory.type !== "Directory")
                return yield* new ToolFailure({
                  message: `Command did not run. The working directory ${directory ? "is a file or other non-directory" : "does not exist"}. If the command belongs in the project directory, omit workdir and call bash again with the file in command. Otherwise check the directory first. No test result exists from this call. Current project directory: ${location.directory}. Invalid workdir: ${target.canonical}.`,
                  metadata: { phase: "input", reason: "invalid-workdir" },
                })
              const external = target.externalDirectory
              if (external)
                yield* permission.assert({
                  ...LocationMutation.externalDirectoryPermission(external),
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source,
                })
              const preflight = yield* commandPreflight(
                fs,
                mutation,
                input.command,
                target.canonical,
                frozen.identity.type,
              )
              const checked = new Set<string>()
              const warnings: string[] = []
              for (const item of preflight.targets) {
                if (!item.externalDirectory || checked.has(item.externalDirectory.resource)) continue
                checked.add(item.externalDirectory.resource)
                warnings.push(
                  `Command operand references external directory ${item.externalDirectory.resource}; separate external_directory approval is required. This literal-path preflight is not an OS sandbox and cannot inspect program or script contents.`,
                )
                yield* permission.assert({
                  ...LocationMutation.externalDirectoryPermission(item.externalDirectory),
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source,
                })
              }
              if (preflight.syntax.externalRisk)
                warnings.push(
                  "A shell path expansion cannot be resolved by this narrow preflight. Without explicit shell or external-directory permission, confirm the exact command. This does not inspect program contents or form an OS sandbox.",
                )
              yield* permission.assert({
                metadata: {
                  shell: frozen.identity,
                  preflight: preflight.syntax.uncertain ? "uncertain" : "literal-operands-only",
                  externalRisk: preflight.syntax.externalRisk,
                  ...(frozen.identity.type === "powershell"
                    ? {
                        // UI mode affects automatic replies only. Keep the
                        // requireConfirmation bit below for 515 deny guards.
                        powerShellLiteralsWithinWorkspace:
                          "literalScanComplete" in preflight.syntax &&
                          preflight.syntax.literalScanComplete === true &&
                          !external &&
                          !preflight.targets.some((item) => item.externalDirectory),
                      }
                    : {}),
                },
                ...(preflight.syntax.externalRisk ? { requireConfirmation: true as const } : {}),
                action: name,
                resources: [input.command],
                save: [input.command],
                sessionID: context.sessionID,
                agent: context.agent,
                source,
              })

              if ((yield* fs.stat(target.canonical)).type !== "Directory")
                return yield* Effect.fail(new Error(`Working directory is not a directory: ${target.canonical}`))

              const rechecked = yield* commandPreflight(
                fs,
                mutation,
                input.command,
                target.canonical,
                frozen.identity.type,
              )
              if (
                JSON.stringify(preflight.targets.map((item) => [item.canonical, item.identity])) !==
                JSON.stringify(rechecked.targets.map((item) => [item.canonical, item.identity]))
              )
                return yield* new ToolFailure({
                  message:
                    "Not executed: a literal command path changed while awaiting approval. Regenerate the command and confirm its current paths.",
                  metadata: { phase: "input", reason: "path-preflight-changed" },
                })

              const entries = yield* config.entries()
              const current = ShellIdentity.snapshot(entries, location)
              if (
                !current.identity ||
                current.configuration !== frozen.configuration ||
                !ShellIdentity.same(frozen.identity, current.identity)
              )
                return yield* new ToolFailure({
                  message: "Environment changed / 环境已变化，请重新生成命令. No command executed.",
                  metadata: { phase: "execution", reason: "environment-changed", shell: frozen.identity },
                })
              const identity = yield* Effect.try({
                try: () => ShellIdentity.resolve(frozen.identity!.path, frozen.identity!.source),
                catch: (error) =>
                  new ToolFailure({
                    message: String(error),
                    metadata: { phase: "execution", reason: "shell-unavailable" },
                  }),
              })
              const shell = identity.path
              const previousExecutions = yield* history(database.db, context.sessionID, true)
              const approvedContract = ExecutionContext.approved(previousExecutions)
              const launchEnvironment = {
                // Drop ambient credentials before reading their values; the
                // complete map is passed with extendEnv=false to all owners.
                ...Object.fromEntries(
                  Object.keys(process.env)
                    .filter(
                      (name) =>
                        !/(^|_)(API_?KEY|ACCESS_?KEY(_ID)?|SECRET(_ACCESS_?KEY)?|TOKEN|PASSWORD|CREDENTIALS?)($|_)/i.test(
                          name,
                        ) && !["SSH_AUTH_SOCK", "SSH_AGENT_PID", "KRB5CCNAME"].includes(name.toUpperCase()),
                    )
                    .map((name) => [name, process.env[name]]),
                ),
                ...approvedContract?.value.environment,
                ...input.environment,
              }
              const command = AppProcess.shellCommand(input.command, target.canonical, shell, launchEnvironment)
              const silence = input.run_in_background
                ? undefined
                : Config.latest(yield* config.entries(), "experimental")?.quality_progress?.silent_command_ms
              const bound = yield* SessionBudget.bounds(database.db, config, context.sessionID)
              const closingAt = SessionBudget.closingDeadline(bound?.deadline, bound?.policy?.closingReserveMs)
              const now = yield* Clock.currentTimeMillis
              const remaining = closingAt === undefined ? undefined : closingAt - now
              if (remaining !== undefined && remaining <= 0)
                return yield* new ToolFailure({
                  message: "The host deadline or closing reserve prevents a new command; no process was started.",
                  metadata: { phase: "input", reason: "deadline-expired" },
                })
              const requestedTimeout = input.timeout ?? (input.run_in_background || silence ? 0 : DEFAULT_TIMEOUT_MS)
              const waitUntil = SessionBudget.observationDeadline(closingAt, now)
              const timeout =
                input.run_in_background || waitUntil === undefined
                  ? requestedTimeout
                  : Math.min(requestedTimeout || Infinity, Math.max(0, waitUntil - now))
              if (input.timeout === 0 && !input.run_in_background)
                return yield* new ToolFailure({ message: "A zero timeout requires run_in_background=true" })
              let lastProgress = Number.NEGATIVE_INFINITY
              const capture = Option.getOrUndefined(yield* Effect.serviceOption(ToolOutputStore.Capture))
              const reportValid =
                !input.verification_report || (!input.verification && !!input.verification_targets?.length)
              if (!reportValid) {
                warnings.push(
                  "Ignored verification_report: requires targets and cannot be combined with verification. Command execution is unchanged.",
                )
                input = { ...input, verification_report: false }
              }
              const declaredVerification = input.verification_report
                ? "test"
                : (input.verification ?? inferredCheck(input.command))
              const verificationAllowed = !input.run_in_background && singleCommand(input.command)
              const verification = verificationAllowed ? declaredVerification : undefined
              if (declaredVerification && !verificationAllowed)
                warnings.push(
                  "Verification metadata ignored: background or compound commands cannot certify a check. Command execution is unchanged.",
                )
              const assertionFiles: string[] = []
              for (const file of input.verification_assertions ?? []) {
                const resolved = yield* mutation.resolve({ path: path.resolve(target.canonical, file), kind: "file" })
                if (resolved.externalDirectory)
                  yield* permission.assert({
                    ...LocationMutation.externalDirectoryPermission(resolved.externalDirectory),
                    sessionID: context.sessionID,
                    agent: context.agent,
                    source,
                  })
                const valid = yield* fs.stat(resolved.canonical).pipe(
                  Effect.map((stat) => stat.type === "File"),
                  Effect.catch(() => Effect.succeed(false)),
                )
                if (valid) assertionFiles.push(file)
              }
              if (assertionFiles.length !== (input.verification_assertions?.length ?? 0))
                warnings.push(
                  "Ignored invalid verification_assertions entries: use existing file paths, not descriptions or directories. They do not count as assertion evidence.",
                )
              const requirementsValid =
                !!verification && !input.verification_report && !!input.verification_targets?.length
              if (input.verification_requirements?.length && !requirementsValid)
                warnings.push(
                  "Ignored verification_requirements: coverage needs verification and targets, without verification_report. No coverage claim was recorded.",
                )
              input = {
                ...input,
                verification_assertions: assertionFiles,
                verification_requirements: requirementsValid ? input.verification_requirements : undefined,
              }
              const discovered =
                verification && ["test", "smoke", "interaction"].includes(verification)
                  ? yield* fs.glob("{test,tests,__tests__,fixtures}/**/*", {
                      cwd: target.canonical,
                      absolute: true,
                      include: "file",
                    })
                  : []
              const declared = verification
                ? yield* Effect.forEach(
                    [
                      ...new Set([
                        ...(input.verification_targets ?? []),
                        ...(input.verification_assertions ?? []),
                        ...discovered,
                      ]),
                    ],
                    (file) =>
                      Effect.gen(function* () {
                        const resolved = yield* mutation.resolve({
                          path: path.resolve(target.canonical, file),
                          kind: "file",
                        })
                        if (resolved.externalDirectory)
                          yield* permission.assert({
                            ...LocationMutation.externalDirectoryPermission(resolved.externalDirectory),
                            sessionID: context.sessionID,
                            agent: context.agent,
                            source,
                          })
                        return resolved.canonical
                      }),
                  )
                : []
              const test =
                verification === "test" && !external && !input.verification_report
                  ? yield* literalTest(fs, input.command, target.canonical, rechecked.syntax, rechecked.targets)
                  : undefined
              let lastOutput = Number((yield* Clock.currentTimeNanos) / 1_000_000n)
              let partial = ""
              const started = yield* Deferred.make<void, ToolFailure>()
              const run = Effect.gen(function* () {
                const before = verification ? yield* snapshots.capture() : undefined
                // A discovered fixture or a named assertion does not declare
                // the implementation under test. Only explicit targets do.
                const inferred = !!test && !input.verification_targets?.length
                const files = new Set(declared)
                if (test) files.add(test)
                const fixed = files.size
                // Without a repository snapshot, include current task edits as
                // freshness guards. They never grant requirement coverage.
                let complete = true
                if (inferred && !before) {
                  const edits = new Set<string>()
                  for (const change of deliveryFacts(previousExecutions).changes) {
                    if (change.source !== "tool") continue
                    const file = path.resolve(location.directory, change.path)
                    if (!FSUtil.contains(location.directory, file)) continue
                    if (change.status === "deleted") edits.delete(file)
                    if (change.status === "added" || change.status === "modified") edits.add(file)
                  }
                  for (const file of edits) {
                    if (files.has(file)) continue
                    if (files.size - (declared.length ? fixed : 0) >= DeliveryAudit.budget.files) {
                      complete = false
                      break
                    }
                    const current = yield* mutation.resolve({ path: file, kind: "file" }).pipe(Effect.option)
                    if (Option.isNone(current) || current.value.externalDirectory || current.value.canonical !== file) {
                      complete = false
                      break
                    }
                    files.add(file)
                  }
                }
                const paths = [...files]
                // Preserve the existing assertion scope. A large tests folder
                // cannot consume the separate budget for inferred edits.
                const inspect = () => {
                  if (!inferred) return fingerprint(fs, paths)
                  if (!declared.length) return fingerprint(fs, paths, DeliveryAudit.budget)
                  return Effect.gen(function* () {
                    const assertions = yield* fingerprint(fs, paths.slice(0, fixed))
                    const edits = yield* fingerprint(fs, paths.slice(fixed), DeliveryAudit.budget)
                    return [...assertions, ...edits]
                  })
                }
                const filesBefore = yield* inspect()
                const assertions = filesBefore.filter(
                  (file) =>
                    assertionPath(file.path, location.directory) ||
                    input.verification_assertions?.some((value) => path.resolve(target.canonical, value) === file.path),
                )
                // A file list inferred by the host must not replace a stronger
                // worktree snapshot or discard an observed nonzero exit.
                const valid = complete && filesBefore.every((file) => !!file.digest)
                const targets = inferred && (before || !valid) ? [] : paths
                const targetsValid = inferred || valid
                if (inferred && !valid)
                  warnings.push(
                    "Could not bind all task edits. Rerun with explicit verification_targets for freshness checks.",
                  )
                if (verification && !targetsValid)
                  warnings.push(
                    "Verification metadata ignored: a target is missing or unreadable. No check was certified; command execution is unchanged.",
                  )
                const beforeSpawn = ShellIdentity.snapshot(yield* config.entries(), location)
                if (
                  !beforeSpawn.identity ||
                  beforeSpawn.configuration !== frozen.configuration ||
                  !ShellIdentity.same(frozen.identity!, beforeSpawn.identity)
                )
                  return yield* new ToolFailure({
                    message: "Environment changed / 环境已变化，请重新生成命令. No command executed.",
                    metadata: { phase: "execution", reason: "environment-changed", shell: frozen.identity },
                  })
                const admitted = yield* SessionBudget.bounds(database.db, config, context.sessionID)
                if (
                  admitted?.deadline !== undefined &&
                  admitted.deadline - (yield* Clock.currentTimeMillis) <= (admitted.policy?.closingReserveMs ?? 0)
                )
                  return yield* new ToolFailure({
                    message:
                      "The host deadline or closing reserve was reached during preparation; no process was started.",
                    metadata: { phase: "input", reason: "deadline-expired" },
                  })
                lastOutput = Number((yield* Clock.currentTimeNanos) / 1_000_000n)
                const executionContext = ExecutionContext.bind(
                  ExecutionContext.capture(
                    input.command,
                    target.canonical,
                    input.hard_timeout_ms ?? 0,
                    input.hard_timeout_ms !== undefined,
                    launchEnvironment,
                    Object.keys(input.environment ?? {}),
                    identity.type,
                  ),
                  approvedContract,
                )
                const executionStart = Date.now()
                executionSequence = Math.max(
                  executionSequence + 1,
                  executionStart * 1000,
                  latestExecutionSequence(previousExecutions) + 1,
                )
                const executionIdentity = {
                  scope: {
                    cwd: target.canonical,
                    command: input.command,
                    targets: [...new Set(targets)].sort(),
                    kind: verification,
                    sample: input.verification_sample,
                  },
                  id: randomUUID(),
                  originCallID: context.toolCallID,
                  sequence: executionSequence,
                  started: executionStart,
                  ...(silence || timeout || input.run_in_background
                    ? { jobID: "msg_bash_" + context.assistantMessageID + "_" + context.toolCallID }
                    : {}),
                }
                if (input.background_kind !== "preview") yield* Deferred.succeed(started, undefined)
                const result = yield* appProcess
                  .run(command, {
                    persistent: input.background_kind === "preview",
                    owner:
                      input.background_kind === "preview"
                        ? {
                            root: global.data,
                            jobID: `msg_bash_${context.assistantMessageID}_${context.toolCallID}`,
                            sessionID: context.sessionID,
                            directory: location.directory,
                            workspaceID: location.workspaceID,
                          }
                        : undefined,
                    onSpawn:
                      input.background_kind === "preview"
                        ? () =>
                            Effect.gen(function* () {
                              const owner = yield* Effect.promise(() =>
                                PreviewProcess.get({
                                  root: global.data,
                                  jobID: `msg_bash_${context.assistantMessageID}_${context.toolCallID}`,
                                  sessionID: context.sessionID,
                                  directory: location.directory,
                                  workspaceID: location.workspaceID,
                                }),
                              )
                              if (capture && owner) yield* capture.append(new TextEncoder().encode(`${owner.output}\n`))
                              yield* Deferred.succeed(started, undefined)
                            })
                        : undefined,
                    combineOutput: true,
                    timeout: input.hard_timeout_ms === undefined ? undefined : Duration.millis(input.hard_timeout_ms),
                    maxOutputBytes: MAX_CAPTURE_BYTES,
                    onChunk: (chunk) =>
                      Effect.gen(function* () {
                        lastOutput = Number((yield* Clock.currentTimeNanos) / 1_000_000n)
                        if (capture) yield* capture.append(chunk)
                      }),
                    onOutput: (output, truncated) =>
                      Effect.gen(function* () {
                        partial = output.subarray(Math.max(0, output.length - 8192)).toString("utf8")
                        const timestamp = yield* DateTime.now
                        const now = DateTime.toEpochMillis(timestamp)
                        if (input.run_in_background || now - lastProgress < 1_000) return
                        lastProgress = now
                        yield* events.publish(SessionEvent.Tool.Progress, {
                          sessionID: context.sessionID,
                          assistantMessageID: context.assistantMessageID,
                          callID: context.toolCallID,
                          timestamp,
                          structured: { truncated: truncated || output.length > 8_192 },
                          content: [
                            {
                              type: "text",
                              text: output.subarray(Math.max(0, output.length - 8_192)).toString("utf8"),
                            },
                          ],
                        })
                      }),
                  })
                  .pipe(
                    Effect.catchTag("AppProcessError", (error) =>
                      isTimeout(error) ? Effect.succeed(error) : Effect.fail(error),
                    ),
                  )
                const executionRecord = {
                  ...executionIdentity,
                  completed: Date.now(),
                  ...(result instanceof AppProcess.AppProcessError ? {} : { exit: result.exitCode }),
                }
                if (result instanceof AppProcess.AppProcessError) {
                  return {
                    output: `${result.output || "(no output)"}${result.outputTruncated ? "\n[in-memory preview truncated; consult the command log for captured bytes]" : ""}\nCommand exceeded hard timeout of ${input.hard_timeout_ms} ms. Inspect the output before deciding whether to change the command or allow more time.`,
                    truncated: result.outputTruncated === true,
                    timeout: true,
                    executionRecord,
                    ...(verification && targetsValid
                      ? {
                          verification: {
                            kind: verification,
                            command: input.command,
                            exit: -1,
                            execution: "timeout" as const,
                            callID: context.toolCallID,
                            executionContext,
                            contractDigest: ExecutionContext.digest(executionContext),
                          },
                        }
                      : {}),
                    ...(warnings.length ? { warnings } : {}),
                  }
                }

                const output =
                  (result.output?.toString("utf8") || "(no output)") +
                  (verification &&
                  targetsValid &&
                  !input.verification_report &&
                  result.exitCode !== 0 &&
                  assertions.length
                    ? `\nFailed assertion files are protected: ${assertions.map((file) => file.path).join(", ")}. ` +
                      (verification === "test" && result.exitCode !== 127
                        ? "Trace the failing input through the implementation. Compare intermediate values with the original requirements, including units and boundaries. Fix the first divergence with a small edit. "
                        : "") +
                      "Rerun this check with these files UNCHANGED first. Until it passes, add tests only in separate files. Changing expectations cannot prove a repair."
                    : "")
                if (result.exitCode === 127) {
                  const missing = output.match(/(?:^|\n)(?:.*?:\s*)?([\w./-]+): (?:command )?not found(?:\r?\n|$)/)?.[1]
                  warnings.push(
                    `This environment is missing ${missing ?? "a command required by this invocation"} (exit 127). Install it if appropriate, or use another available tool. Check the actual shell and PATH; do not repeat the same command unchanged.`,
                  )
                }
                const filesAfter = yield* inspect()
                if (verification && capture)
                  yield* capture.append(
                    new TextEncoder().encode(
                      `\nVerification record: ${verification}; exit ${result.exitCode}; cwd ${target.canonical}. This records the command result, not complete task acceptance.\n`,
                    ),
                  )
                const notice = result.outputTruncated
                  ? "[in-memory preview truncated; consult the command log for captured bytes]"
                  : undefined
                const record =
                  verification && targetsValid
                    ? {
                        executionRecord,
                        kind: verification,
                        command: input.command,
                        exit: result.exitCode,
                        resultDigest: createHash("sha256")
                          .update(
                            (result.output?.toString("utf8") ?? "")
                              .replace(/\u001b\[[0-9;]*m/g, "")
                              .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g, "<timestamp>")
                              .replace(/\[\d+(?:\.\d+)?ms\]/g, "<duration>")
                              .replace(/\s+/g, " ")
                              .trim(),
                          )
                          .digest("hex"),
                        ...(input.verification_sample &&
                        approvedContract?.value.samples?.includes(input.verification_sample)
                          ? {
                              sample: {
                                id: input.verification_sample,
                                planDigest: ExecutionContext.digest(approvedContract.value),
                              },
                            }
                          : {}),
                        executionContext,
                        contractDigest: ExecutionContext.digest(executionContext),
                        ...(result.reason ? { reason: result.reason } : {}),
                        ...(assertions.length ? { assertions } : {}),
                        ...(input.verification_requirements ? { requirements: input.verification_requirements } : {}),
                        callID: context.toolCallID,
                        cwd: target.canonical,
                        ...(targets.length
                          ? {
                              targets: filesBefore.map((file) => ({
                                ...file,
                                digest: filesAfter.some(
                                  (after) => after.path === file.path && after.digest === file.digest,
                                )
                                  ? file.digest
                                  : "",
                              })),
                            }
                          : {}),
                        snapshot:
                          !external &&
                          before &&
                          (!inferred ||
                            (valid &&
                              assertions.every((file) =>
                                filesAfter.some((after) => after.path === file.path && after.digest === file.digest),
                              ))) &&
                          before === (yield* snapshots.capture())
                            ? before
                            : undefined,
                      }
                    : undefined
                if (input.verification_report && record) {
                  const report = result.outputTruncated
                    ? Option.none()
                    : Schema.decodeUnknownOption(
                        Schema.fromJsonString(
                          Schema.Struct({
                            checks: Schema.Array(
                              Schema.Struct({
                                kind: SessionOutcome.Check.fields.kind,
                                status: Schema.Literals(["passed", "failed", "skipped"]),
                                requirements: Schema.optional(Schema.Array(Schema.String.check(Schema.isMinLength(1)))),
                              }),
                            ),
                          }),
                        ),
                      )(output.trim())
                  if (
                    Option.isNone(report) ||
                    !report.value.checks.length ||
                    new Set(report.value.checks.map((check) => check.kind)).size !== report.value.checks.length ||
                    report.value.checks.every((check) => check.status === "skipped")
                  )
                    return {
                      output: `${output}\nInvalid legacy verification report. Prefer rerunning the ordinary check with verification and verification_requirements, without verification_report; normal stdout is accepted. Existing JSON runners must emit only {"checks":[{"kind":"test","status":"passed"}]} with actual results. Allowed kinds: build, test, lint, typecheck, syntax, smoke, interaction; "acceptance" is not a kind. Status: passed, failed or skipped. Kinds must be distinct. No checks certified.`,
                      executionRecord,
                      exit: result.exitCode,
                      ...(result.reason ? { reason: result.reason } : {}),
                      truncated: result.outputTruncated === true,
                      verification: {
                        ...record,
                        exit: result.exitCode || -1,
                        ...(result.exitCode === 0 ? { execution: "invalid-report" as const } : {}),
                      },
                      ...(warnings.length ? { warnings } : {}),
                    }
                  return {
                    output,
                    executionRecord,
                    exit: result.exitCode,
                    ...(result.reason ? { reason: result.reason } : {}),
                    truncated: false,
                    // The process result is authoritative even if a reporter says passed.
                    verification: report.value.checks.some((check) => check.status === "skipped")
                      ? {
                          ...record,
                          targets: record.targets?.map((file) => ({ ...file, digest: "" })),
                          snapshot: undefined,
                        }
                      : record,
                    verifications: report.value.checks.map((check) => ({
                      ...record,
                      kind: check.kind,
                      ...(check.requirements ? { requirements: check.requirements } : {}),
                      exit: result.exitCode !== 0 ? result.exitCode : check.status === "passed" ? 0 : 1,
                      ...(check.status === "skipped"
                        ? {
                            exit: result.exitCode,
                            ...(result.reason ? { reason: result.reason } : {}),
                            snapshot: undefined,
                            targets: record.targets?.map((file) => ({ ...file, digest: "" })),
                          }
                        : {}),
                    })),
                    ...(warnings.length ? { warnings } : {}),
                  }
                }
                return {
                  executionRecord,
                  ...(record ? { verification: record } : {}),
                  exit: result.exitCode,
                  ...(result.reason ? { reason: result.reason } : {}),
                  output: notice ? `${output}\n\n${notice}` : output,
                  truncated: result.outputTruncated === true,
                  ...(warnings.length ? { warnings } : {}),
                }
              })
              if (!input.run_in_background && (silence || timeout || waitUntil !== undefined)) {
                const done = yield* Deferred.make<Output, Effect.Error<typeof run>>()
                const job_id = yield* jobs.start(
                  input.command,
                  run.pipe(
                    Effect.tap((output) =>
                      jobs.record(`msg_bash_${context.assistantMessageID}_${context.toolCallID}`, {
                        executionRecord: output.executionRecord,
                        verification: "verification" in output ? output.verification : undefined,
                        verifications: "verifications" in output ? output.verifications : undefined,
                      }),
                    ),
                    Effect.onExit((exit) => Deferred.done(done, exit)),
                    Effect.flatMap((output) =>
                      "timeout" in output || output.exit !== 0
                        ? Effect.fail(new BashJob.CommandFailed({ output: `${output.output}\n${modelOutput(output)}` }))
                        : Effect.succeed(output.output),
                    ),
                  ),
                  context,
                  capture ? capture.append(new Uint8Array()) : Effect.void,
                  { kind: input.background_kind ?? "task", workdir: target.canonical, observe: capture?.snapshot },
                  Deferred.succeed(done, {
                    job_id: `msg_bash_${context.assistantMessageID}_${context.toolCallID}`,
                    output:
                      "Existing command retained; inspect its current status with bash_job get/wait/cancel. It was not executed again.",
                    truncated: false,
                  }),
                )
                const waiting = Effect.gen(function* () {
                  // Preparation consumes the same absolute observation window as execution.
                  yield* waitUntil === undefined
                    ? Deferred.await(started)
                    : Effect.raceFirst(
                        Deferred.await(started),
                        Effect.sleep(Math.max(0, waitUntil - (yield* Clock.currentTimeMillis))),
                      )
                  const began = Number((yield* Clock.currentTimeNanos) / 1_000_000n)
                  while (true) {
                    const now = Number((yield* Clock.currentTimeNanos) / 1_000_000n)
                    const remaining = Math.min(
                      silence ? silence - (now - lastOutput) : Infinity,
                      timeout ? timeout - (now - began) : Infinity,
                      waitUntil === undefined ? Infinity : waitUntil - (yield* Clock.currentTimeMillis),
                    )
                    if (remaining <= 0) {
                      if (input.background_kind !== "preview") yield* jobs.watch(job_id)
                      const job = yield* backgroundJobs.get(job_id)
                      return {
                        job_id,
                        status: job?.status ?? "unavailable",
                        kind: input.background_kind ?? "task",
                        shell: identity,
                        output: `${job?.output ?? job?.error ?? (partial || "(no output yet)")}\nObservation wait ended; job status is ${job?.status ?? "unavailable"}. The same command retains its declared lifetime. Tasks notify this Session on completion; services do not block delivery. Use bash_job get/wait/cancel when needed; do not restart it. This does not certify a passing check.`,
                        truncated: false,
                      }
                    }
                    yield* Effect.sleep(Duration.millis(remaining))
                  }
                })
                return yield* Effect.raceFirst(Deferred.await(done), waiting)
              }
              if (!input.run_in_background)
                return yield* run.pipe(
                  Effect.map((output) => ({
                    ...output,
                    shell: identity,
                    ...("timeout" in output
                      ? { reason: "timeout" }
                      : "exit" in output && output.exit !== 0
                        ? { reason: "reason" in output ? output.reason : "non-zero-exit" }
                        : {}),
                  })),
                )
              const job_id = yield* jobs.start(
                input.command,
                run.pipe(
                  Effect.onExit((exit) =>
                    Exit.isFailure(exit)
                      ? Deferred.fail(
                          started,
                          new ToolFailure({
                            message: "Command launch failed; inspect the retained log before retrying.",
                          }),
                        )
                      : Effect.void,
                  ),
                  Effect.tap((output) =>
                    jobs.record("msg_bash_" + context.assistantMessageID + "_" + context.toolCallID, {
                      executionRecord: output.executionRecord,
                      verification: "verification" in output ? output.verification : undefined,
                      verifications: "verifications" in output ? output.verifications : undefined,
                    }),
                  ),
                  Effect.flatMap((output) => {
                    const text = `${output.output}\n${modelOutput(output)}`
                    return "timeout" in output || output.exit !== 0
                      ? Effect.fail(new BashJob.CommandFailed({ output: text }))
                      : Effect.succeed(text)
                  }),
                ),
                context,
                capture ? capture.append(new Uint8Array()) : Effect.void,
                { kind: input.background_kind ?? "task", workdir: target.canonical, observe: capture?.snapshot },
              )
              if (input.background_kind === "preview") yield* Deferred.await(started)
              if (input.background_kind !== "preview") yield* jobs.watch(job_id)
              return {
                job_id,
                kind: input.background_kind ?? "task",
                shell: identity,
                output: "Command log is retained while the job runs.",
                truncated: false,
                ...(warnings.length ? { warnings } : {}),
              }
            }).pipe(
              Effect.mapError((error) => {
                if (error instanceof PermissionV2.BlockedError)
                  return new ToolFailure({
                    message:
                      "Command not executed: permission policy blocked this action. Rewriting the same command does not grant permission. Use an already permitted action or report the required permission change to the user.",
                    metadata: { phase: "permission", reason: error._tag },
                  })
                if (error instanceof PermissionV2.CorrectedError)
                  return new ToolFailure({
                    message: `Command not executed: the permission request was corrected.\n${error.feedback}`,
                    metadata: { phase: "permission", reason: error._tag },
                  })
                if (error instanceof ToolFailure) return error
                return new ToolFailure({
                  message: `Unable to execute command: ${rawInput.command}\n${error instanceof Error ? error.message : String(error)}`,
                  ...(error instanceof AppProcess.AppProcessError
                    ? { metadata: { phase: "execution", reason: error.reason ?? "non-zero-exit" } }
                    : {}),
                })
              }),
            ),
        }),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/bash",
  layer,
  deps: [
    Location.node,
    ToolRegistry.node,
    Snapshot.node,
    BashJob.node,
    BackgroundJob.node,
    LocationMutation.node,
    FSUtil.node,
    AppProcess.node,
    Config.node,
    PermissionV2.node,
    EventV2.node,
    Database.node,
    Global.node,
  ],
})
