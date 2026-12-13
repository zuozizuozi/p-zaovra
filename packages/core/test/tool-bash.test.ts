import { ShellIdentity } from "@zaovra-ai/core/shell-identity"
import fs from "fs/promises"
import { realpathSync } from "node:fs"
import path from "path"
import { describe, expect, test } from "bun:test"
import { Cause, DateTime, Effect, Layer, Schema } from "effect"
import { SessionOutcome } from "@zaovra-ai/schema/session-outcome"
import { derive } from "@zaovra-ai/core/session/outcome"
import { toLLMMessages } from "@zaovra-ai/core/session/runner/to-llm-message"
import { SessionMessage } from "@zaovra-ai/core/session/message"
import { Database } from "@zaovra-ai/core/database/database"
import { Project } from "@zaovra-ai/core/project"
import { ProjectTable } from "@zaovra-ai/core/project/sql"
import { SessionMessageTable, SessionTable } from "@zaovra-ai/core/session/sql"
import { ModelV2 } from "@zaovra-ai/core/model"
import { ProviderV2 } from "@zaovra-ai/core/provider"
import { Model } from "@zaovra-ai/llm"
import { route } from "@zaovra-ai/llm/protocols/openai-chat"
import { ChildProcess } from "effect/unstable/process"
import { FSUtil } from "@zaovra-ai/core/fs-util"
import { EventV2 } from "@zaovra-ai/core/event"
import { Config } from "@zaovra-ai/core/config"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { Location } from "@zaovra-ai/core/location"
import { LocationMutation } from "@zaovra-ai/core/location-mutation"
import { PermissionV2 } from "@zaovra-ai/core/permission"
import { AppProcess } from "@zaovra-ai/core/process"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { SessionV2 } from "@zaovra-ai/core/session"
import { BashTool } from "@zaovra-ai/core/tool/bash"
import { ToolRegistry } from "@zaovra-ai/core/tool/registry"
import { ToolOutputStore } from "@zaovra-ai/core/tool-output-store"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { probeShell } from "./fixture/probe-shell"
import { testEffect } from "./lib/effect"
import { toolIdentity, executeTool, settleTool, toolDefinitions } from "./lib/tool"

const sessionID = SessionV2.ID.make("ses_bash_tool_test")
const assertions: PermissionV2.AssertInput[] = []
const progress: Array<{ readonly type: string; readonly data: unknown }> = []
const runs: Array<{
  readonly command: string
  readonly cwd?: string
  readonly shell?: string | boolean
  readonly options?: AppProcess.RunOptions
}> = []
let denyAction: string | undefined
let result: AppProcess.RunResult = {
  command: "mock",
  exitCode: 0,
  output: Buffer.from("hello\n"),
  stdout: Buffer.from("hello\n"),
  stderr: Buffer.alloc(0),
  outputTruncated: false,
  stdoutTruncated: false,
  stderrTruncated: false,
}
let runFailure: AppProcess.AppProcessError | undefined
let afterPermission = (_input: PermissionV2.AssertInput): Effect.Effect<void, PermissionV2.Error> => Effect.void

const permission = Layer.succeed(
  PermissionV2.Service,
  PermissionV2.Service.of({
    assert: (input) =>
      Effect.sync(() => assertions.push(input)).pipe(
        Effect.andThen(Effect.suspend(() => afterPermission(input))),
        Effect.andThen(
          input.action === denyAction ? Effect.fail(new PermissionV2.BlockedError({ rules: [] })) : Effect.void,
        ),
      ),
    ask: () => Effect.die("unused"),
    reply: () => Effect.die("unused"),
    get: () => Effect.die("unused"),
    forSession: () => Effect.die("unused"),
    list: () => Effect.die("unused"),
  }),
)
const appProcess = Layer.succeed(
  AppProcess.Service,
  AppProcess.Service.of({
    run: (command: ChildProcess.Command, options?: AppProcess.RunOptions) =>
      Effect.suspend(() => {
        if (command._tag !== "StandardCommand") throw new Error("expected standard command")
        runs.push({ command: command.command, cwd: command.options.cwd, shell: command.options.shell, options })
        return runFailure ? Effect.fail(runFailure) : Effect.succeed(result)
      }),
  } as unknown as AppProcess.Interface),
)
let configuredShell: string | undefined
const config = Layer.succeed(
  Config.Service,
  Config.Service.of({
    entries: () =>
      Effect.succeed(
        configuredShell
          ? [new Config.Document({ type: "document", info: new Config.Info({ shell: configuredShell }) })]
          : [],
      ),
  }),
)

const reset = () => {
  configuredShell = undefined
  assertions.length = 0
  progress.length = 0
  runs.length = 0
  denyAction = undefined
  runFailure = undefined
  afterPermission = () => Effect.void
  result = {
    command: "mock",
    exitCode: 0,
    output: Buffer.from("hello\n"),
    stdout: Buffer.from("hello\n"),
    stderr: Buffer.alloc(0),
    outputTruncated: false,
    stdoutTruncated: false,
    stderrTruncated: false,
  }
}

const withTool = <A, E, R>(
  directory: string,
  body: (registry: ToolRegistry.Interface) => Effect.Effect<A, E, R>,
  processLayer: Layer.Layer<AppProcess.Service> = appProcess,
) => {
  const activeLocation = Layer.succeed(
    Location.Service,
    Location.Service.of(location({ directory: AbsolutePath.make(directory) })),
  )
  return Effect.gen(function* () {
    return yield* body(yield* ToolRegistry.Service)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(
        LayerNode.group([
          ToolRegistry.node,
          ToolRegistry.toolsNode,
          LocationMutation.node,
          BashTool.node,
          Database.node,
        ]),
        [
          [Location.node, activeLocation],
          [PermissionV2.node, permission],
          [AppProcess.node, processLayer],
          [Config.node, config],
          [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
          [
            EventV2.node,
            Layer.mock(EventV2.Service, {
              listen: () => Effect.succeed(Effect.void),
              recentAfter: () => ({ events: [], complete: false }),
              publish: (definition, data) =>
                Effect.sync(() => {
                  progress.push({ type: definition.type, data })
                  return { id: EventV2.ID.create(), type: definition.type, data } as EventV2.Payload<typeof definition>
                }),
            }),
          ],
        ],
      ),
    ),
  )
}

const call = (input: typeof BashTool.Input.Type, id = "call-bash") => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: "bash", input },
})

const it = testEffect(Layer.empty)

describe("BashTool", () => {
  it.live(
    "490 real shell omits synthetic host credentials and retains build environment",
    () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          const values = {
            ZAOVRA_FIXTURE_API_KEY: "synthetic-key",
            ZAOVRA_FIXTURE_TOKEN: "synthetic-token",
            ZAOVRA_FIXTURE_BUILD: "kept-build",
          }
          return Effect.acquireUseRelease(
            Effect.sync(() => {
              for (const key of Object.keys(values))
                if (Object.hasOwn(process.env, key)) throw new Error("Synthetic fixture variable already exists")
              Object.assign(process.env, values)
            }),
            () =>
              Effect.promise(() =>
                Bun.write(
                  path.join(tmp.path, "environment.mjs"),
                  `console.log(JSON.stringify({ key: Object.hasOwn(process.env, 'ZAOVRA_FIXTURE_API_KEY'), token: Object.hasOwn(process.env, 'ZAOVRA_FIXTURE_TOKEN'), build: process.env.ZAOVRA_FIXTURE_BUILD, path: !!process.env.PATH, home: !!process.env.HOME }))`,
                ),
              ).pipe(
                Effect.andThen(
                  withTool(
                    tmp.path,
                    (registry) => settleTool(registry, call({ command: "bun environment.mjs" })),
                    LayerNode.compile(AppProcess.node),
                  ),
                ),
                Effect.andThen((settled) =>
                  Effect.sync(() => {
                    expect(settled.output?.structured).toMatchObject({ exit: 0 })
                    const text = settled.output?.content.find((part) => part.type === "text")
                    if (text?.type !== "text") throw new Error("Missing actual shell output")
                    expect(JSON.parse(text.text.trim().split(/\r?\n/)[0]!)).toEqual({
                      key: false,
                      token: false,
                      build: "kept-build",
                      path: true,
                      home: true,
                    })
                  }),
                ),
              ),
            () =>
              Effect.sync(() => {
                for (const key of Object.keys(values)) delete process.env[key]
              }),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    30000,
  )

  it.live("466 services requested to stay running use preview and independent business verification", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        return withTool(tmp.path, (registry) =>
          Effect.gen(function* () {
            const definition = (yield* toolDefinitions(registry)).find((tool) => tool.name === "bash")!
            expect(definition.description).toContain("start and keep running")
            expect(definition.description).toContain("Web, API, database, or virtual machine")
            expect(definition.description).toContain("background_kind=preview")
            expect(definition.description).toContain("Session archival")
            expect(definition.description).toContain("independent process")
            expect(definition.description).toContain("business interface")
            expect(definition.description).toContain("not just whether a port is listening")
            expect(JSON.stringify(definition.inputSchema)).not.toContain("only for a local development/preview server")
            expect(runs).toEqual([])
          }),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  for (const changed of [false, true])
    it.live(`O1 project shell cannot probe before authorization (changed=${changed})`, () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) =>
          Effect.gen(function* () {
            reset()
            const probe = yield* Effect.promise(() => probeShell(tmp.path))
            if (changed)
              afterPermission = () =>
                Effect.sync(() => {
                  configuredShell = probe.executable
                })
            if (!changed) {
              configuredShell = probe.executable
              denyAction = "bash"
            }
            const settled = yield* withTool(tmp.path, (registry) =>
              settleTool(registry, call({ command: "echo forbidden" })),
            )
            expect(settled.result.type).toBe("error")
            expect(settled.result.value).toContain(changed ? "Environment changed" : "permission policy blocked")
            expect(runs).toEqual([])
            expect(yield* Effect.promise(() => Bun.file(probe.marker).exists())).toBe(false)
          }),
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )
  it.live("rejects a shell changed during approval without running the command", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        afterPermission = () =>
          Effect.sync(() => {
            configuredShell = "zaovra-nonexistent-shell"
          })
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "echo must-not-run" }))).pipe(
          Effect.tap((settled) =>
            Effect.sync(() => {
              expect(settled.result.type).toBe("error")
              expect(settled.result.value).toContain("Environment changed")
              expect(settled.errorMetadata).toEqual({ phase: "execution", reason: "environment-changed" })
              expect(runs).toEqual([])
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("rejects an unavailable explicit shell before command execution", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        configuredShell = "zaovra-nonexistent-shell"
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "echo must-not-run" }))).pipe(
          Effect.tap((settled) =>
            Effect.sync(() => {
              expect(settled.result.type).toBe("error")
              expect(settled.result.value).toContain("Configured shell unavailable")
              expect(settled.errorMetadata).toEqual({ phase: "execution", reason: "shell-unavailable" })
              expect(runs).toEqual([])
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  for (const action of ["bash", "external_directory"]) {
    it.live(`reports ${action} policy denial without executing a command`, () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          denyAction = action
          return withTool(tmp.path, (registry) =>
            settleTool(
              registry,
              call({ command: "echo blocked", workdir: action === "bash" ? "." : path.dirname(tmp.path) }),
            ),
          ).pipe(
            Effect.tap((settled) =>
              Effect.sync(() => {
                expect(settled.result.type).toBe("error")
                expect(settled.result.value).toContain("permission policy blocked")
                expect(settled.result.value).toContain("Command not executed")
                expect(settled.inputRejected).toBe(false)
                expect(runs).toEqual([])
                expect(assertions.at(-1)?.action).toBe(action)
              }),
            ),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )
  }

  for (const diagnostic of [
    "/bin/sh: 1: absenttool: not found\n",
    "/bin/bash: line 1: absenttool: command not found\n",
  ])
    it.live(`R1 exit 127 explains missing command: ${diagnostic.trim()}`, () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          result = { ...result, exitCode: 127, output: Buffer.from(diagnostic), stderr: Buffer.from(diagnostic) }
          return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "absenttool --inspect" }))).pipe(
            Effect.tap((settled) =>
              Effect.sync(() => {
                expect(settled.output?.structured).toMatchObject({ exit: 127 })
                expect(JSON.stringify(settled.result)).toContain("missing absenttool")
                expect(JSON.stringify(settled.result)).toContain("another available tool")
                expect(runs).toHaveLength(1)
              }),
            ),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )

  for (const shell of process.platform === "win32" ? ["bash", "powershell"] : ["/bin/bash", "/bin/sh"])
    it.live(`R2 describes the actual configured shell ${shell}`, () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          configuredShell = shell
          return withTool(tmp.path, (registry) =>
            Effect.gen(function* () {
              const definitions = yield* toolDefinitions(registry)
              expect(definitions.find((tool) => tool.name === "bash")?.description).toContain(
                "current environment context identifies the frozen execution shell",
              )
              yield* settleTool(registry, call({ command: "echo inspection" }))
              expect(runs[0]?.shell || runs[0]?.command).toBe(AppProcess.resolveShell(shell))
            }),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )

  it.live("retains user permission correction feedback without executing a command", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        afterPermission = () =>
          Effect.fail(new PermissionV2.CorrectedError({ feedback: "Run the existing verify script." }))
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "echo corrected" }))).pipe(
          Effect.tap((settled) =>
            Effect.sync(() => {
              expect(settled.result.type).toBe("error")
              expect(settled.result.value).toContain("Run the existing verify script.")
              expect(settled.result.value).toContain("Command not executed")
              expect(runs).toEqual([])
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("keeps declined permission as a defect for the runner to interrupt", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        afterPermission = () => Effect.die(new PermissionV2.DeclinedError())
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "echo declined" }))).pipe(
          Effect.exit,
          Effect.tap((exit) =>
            Effect.sync(() => {
              expect(exit._tag).toBe("Failure")
              if (exit._tag === "Failure") expect(Cause.squash(exit.cause)).toBeInstanceOf(PermissionV2.DeclinedError)
              expect(runs).toEqual([])
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("explains how to fix a file passed as workdir without running or requesting permissions", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "source.cjs"), "module.exports = 1"))
          const result = yield* withTool(tmp.path, (registry) =>
            settleTool(registry, call({ command: "node --test unit.cjs", workdir: "source.cjs" })),
          )
          expect(result.result.type).toBe("error")
          const feedback = JSON.stringify(result.result)
          expect(feedback).toContain("not run")
          expect(feedback).toContain("file")
          expect(feedback).toContain("omit workdir")
          expect(result.errorMetadata).toEqual({ phase: "input", reason: "invalid-workdir" })
          expect(assertions).toEqual([])
          expect(runs).toEqual([])
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("rejects missing external workdir before any permission request", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        return withTool(tmp.path, (registry) =>
          settleTool(
            registry,
            call({
              command: "pwd",
              workdir: path.join(tmp.path, "..", "missing-f1-workdir", "nested"),
            }),
          ),
        ).pipe(
          Effect.andThen((settled) =>
            Effect.sync(() => {
              expect(settled.result.type).toBe("error")
              expect(JSON.stringify(settled.result)).toContain("Current project directory")
              expect(JSON.stringify(settled.result)).toContain("omit workdir")
              expect(assertions).toEqual([])
              expect(runs).toEqual([])
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  it.live("runs commands while ignoring nonexistent assertion paths and directories", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          yield* Effect.promise(() => Bun.write(path.join(tmp.path, "source.js"), "export const value = 1"))
          for (const file of ["the product should work", "missing.test.js", "."]) {
            const settled = yield* withTool(tmp.path, (registry) =>
              settleTool(
                registry,
                call({
                  command: "npm test",
                  verification: "test",
                  verification_targets: ["source.js"],
                  verification_assertions: [file],
                }),
              ),
            )
            expect(settled.inputRejected).not.toBe(true)
            const output = settled.output?.structured as { exit: number; verification: { assertions?: unknown } }
            expect(output.exit).toBe(0)
            expect(output.verification.assertions).toBeUndefined()
            expect(JSON.stringify(settled.output?.content)).toContain("Ignored invalid verification_assertions")
          }
          expect(runs).toHaveLength(3)
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  it.live("ignores invalid coverage combinations without blocking the command", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          for (const input of [
            { command: "echo ok", verification: "test" as const, verification_requirements: ["works"] },
            { command: "echo ok", verification_targets: ["source.js"], verification_requirements: ["works"] },
            { command: "echo ok", verification_report: true },
            {
              command: "echo ok",
              verification: "test" as const,
              verification_report: true,
              verification_requirements: ["works"],
            },
          ]) {
            const settled = yield* withTool(tmp.path, (registry) => settleTool(registry, call(input)))
            expect(settled.inputRejected).not.toBe(true)
            const output = settled.output?.structured as { exit: number; verification?: { requirements?: unknown } }
            expect(output.exit).toBe(0)
            expect(output.verification?.requirements).toBeUndefined()
            expect(JSON.stringify(settled.output?.content)).toContain("Ignored verification_")
          }
          expect(runs).toHaveLength(4)
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  it.live("executes a real command once despite descriptive assertion metadata", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          const script = path.join(tmp.path, "job.mjs")
          yield* Effect.promise(() =>
            Bun.write(script, 'import fs from "node:fs"; fs.appendFileSync("executed.txt", "once");'),
          )
          const settled = yield* withTool(
            tmp.path,
            (registry) =>
              settleTool(
                registry,
                call({
                  command: `${process.platform === "win32" ? "& " : ""}"${process.execPath}" "${script}"`,
                  verification: "test",
                  verification_targets: [script],
                  verification_assertions: ["the page and navigation work"],
                }),
              ),
            LayerNode.compile(AppProcess.node),
          )
          expect(settled.output?.structured).toMatchObject({ exit: 0 })
          expect(
            (settled.output?.structured as { verification: { assertions?: unknown } }).verification.assertions,
          ).toBeUndefined()
          expect(yield* Effect.promise(() => Bun.file(path.join(tmp.path, "executed.txt")).text())).toBe("once")
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  it.live("marks schema rejection before invoking the process", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          const invocation = call({ command: 'Write-Output "report"' })
          const settled = yield* withTool(tmp.path, (registry) =>
            settleTool(registry, {
              ...invocation,
              call: {
                ...invocation.call,
                input: { command: 'Write-Output "report"', verification_report: { checks: [] } },
              },
            }),
          )
          expect(settled.inputRejected).toBe(true)
          expect(settled.result).toMatchObject({ type: "error", value: expect.stringContaining("Invalid tool input:") })
          expect(runs).toHaveLength(0)
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  it.live(
    "ordinary test output carries coverage, and weakening a failed assertion cannot certify the requirement",
    () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) =>
          Effect.gen(function* () {
            reset()
            const source = path.join(tmp.path, "product.mjs")
            const script = path.join(tmp.path, "check.mjs")
            const command = `${process.platform === "win32" ? "& " : ""}"${process.execPath}" "${script}"`
            const history: SessionMessage.AssistantTool[] = []
            const time = { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) }
            for (const stage of ["broken", "weakened", "fixed"] as const) {
              yield* Effect.promise(() =>
                Bun.write(
                  source,
                  stage === "fixed"
                    ? "export const roundtrip = value => value"
                    : 'export const roundtrip = value => value.replace(/^\\uFEFF/, "")',
                ),
              )
              yield* Effect.promise(() =>
                Bun.write(
                  script,
                  `import assert from 'node:assert/strict'; import { roundtrip } from './product.mjs'; assert.equal(roundtrip('\\uFEFFfirst'), '${stage === "weakened" ? "" : "\\uFEFF"}first'); console.log('ordinary test output: passed')`,
                ),
              )
              const input = {
                command,
                verification: "test" as const,
                verification_targets: [source, script],
                verification_assertions: [script],
                verification_requirements: ["Round trips preserve a leading BOM in field data"],
              }
              const settled = yield* withTool(
                tmp.path,
                (registry) => settleTool(registry, call(input, stage)),
                LayerNode.compile(AppProcess.node),
              )
              const structured = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
                settled.output?.structured,
              )
              const check = Schema.decodeUnknownSync(SessionOutcome.Check)(structured.verification)
              expect(check.exit).toBe(stage === "broken" ? 1 : 0)
              const feedback = JSON.stringify(settled.output?.content)
              expect(feedback.includes("Trace the failing input")).toBe(stage === "broken")
              expect(feedback.includes("UNCHANGED")).toBe(stage === "broken")
              expect(check.requirements).toEqual(input.verification_requirements)
              expect(check.assertions).toHaveLength(1)
              history.push({
                id: stage,
                type: "tool",
                name: "bash",
                time,
                state: { status: "completed", input, content: settled.output?.content ?? [], structured },
              })
              const outcome = derive(
                [
                  SessionMessage.Assistant.make({
                    id: toolIdentity.assistantMessageID,
                    type: "assistant",
                    agent: "build",
                    model: { id: ModelV2.ID.make("offline"), providerID: ProviderV2.ID.make("offline") },
                    finish: "stop",
                    metadata: { verificationEnabled: true },
                    time,
                    content: [...history],
                  }),
                ],
                false,
                undefined,
                check.targets ?? [],
                [],
              )
              expect(outcome.state).toBe(stage === "fixed" ? "completed_verified" : "failed")
            }
          }),
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
  )

  it.live("binds the literal project test even if assertion metadata or source targets are omitted", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          const script = path.join(tmp.path, "数值 检查.test.cjs")
          const source = path.join(tmp.path, "source.cjs")
          yield* Effect.promise(() => Bun.write(source, "module.exports = 3"))
          yield* Effect.promise(() => Bun.write(script, "require('node:assert').equal(require('./source.cjs'),7)"))
          const command = 'node --test "数值 检查.test.cjs"'
          const decode = Schema.decodeUnknownSync(Schema.Struct({ verification: SessionOutcome.Check }))
          yield* withTool(tmp.path, (registry) =>
            Effect.gen(function* () {
              for (const declared of [false, true]) {
                const input = {
                  command,
                  verification_requirements: ["only an explicitly scoped check can assert this"],
                  ...(declared ? { verification: "test" as const, verification_targets: ["source.cjs"] } : {}),
                }
                const response = yield* settleTool(registry, call(input))
                const check = decode(response.output?.structured).verification
                expect(check.assertions?.map((file) => file.path)).toEqual([realpathSync(script)])
                expect(check.assertions?.[0].digest).toHaveLength(64)
                expect(check.targets).toContainEqual(check.assertions?.[0])
                expect(check.requirements).toEqual(declared ? input.verification_requirements : undefined)
              }
              for (const other of [
                'node --test "数值 检查.test.cjs" source.cjs',
                'node --test "数值 检查.test.cjs" --test-only',
                'node --test "*.test.cjs"',
                "node --test source.cjs",
                "node --test missing.test.cjs",
              ]) {
                const response = yield* settleTool(registry, call({ command: other }))
                expect(response.output?.structured).toHaveProperty("verification")
                expect(decode(response.output?.structured).verification).not.toHaveProperty("assertions")
              }
            }),
          )
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("discovered assertions under tests do not hide task edits for a direct rerun", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        withTool(tmp.path, (registry) =>
          Effect.gen(function* () {
            reset()
            const source = path.join(tmp.path, "source.cjs")
            const script = path.join(tmp.path, "tests", "package.test.cjs")
            yield* Effect.promise(() => Bun.write(source, "module.exports = 7"))
            yield* Effect.promise(() => Bun.write(script, "require('node:assert').equal(require('../source.cjs'),7)"))
            const { db } = yield* Database.Service
            const session = SessionV2.ID.make("ses_nested_" + Date.now())
            yield* db
              .insert(ProjectTable)
              .values({ id: Project.ID.global, worktree: AbsolutePath.make(tmp.path), sandboxes: [] })
              .onConflictDoNothing()
              .run()
              .pipe(Effect.orDie)
            yield* db
              .insert(SessionTable)
              .values({
                id: session,
                project_id: Project.ID.global,
                slug: session,
                directory: tmp.path,
                title: "nested",
                version: "test",
                agent: "build",
              })
              .run()
              .pipe(Effect.orDie)
            const time = { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) }
            const message = SessionMessage.Assistant.make({
              id: SessionMessage.ID.make("msg_" + session),
              type: "assistant",
              agent: "build",
              model: { id: ModelV2.ID.make("offline"), providerID: ProviderV2.ID.make("offline") },
              time,
              finish: "stop",
              content: [
                {
                  type: "tool",
                  id: "edit",
                  name: "edit",
                  time,
                  state: {
                    status: "completed",
                    input: { path: "source.cjs" },
                    content: [],
                    structured: { files: [{ file: "source.cjs", status: "modified" }] },
                  },
                },
              ],
            })
            yield* db
              .insert(SessionMessageTable)
              .values({
                id: message.id,
                type: "assistant",
                data: Schema.encodeSync(SessionMessage.Message)(message),
                seq: 1,
                session_id: session,
              })
              .run()
              .pipe(Effect.orDie)
            for (const assertions of [undefined, ["tests/package.test.cjs"]]) {
              const response = yield* settleTool(registry, {
                ...call({ command: "node --test tests/package.test.cjs", verification_assertions: assertions }),
                sessionID: session,
              })
              const check = Schema.decodeUnknownSync(Schema.Struct({ verification: SessionOutcome.Check }))(
                response.output?.structured,
              ).verification
              expect(check.assertions?.map((file) => file.path)).toEqual([realpathSync(script)])
              expect(check.targets?.map((file) => file.path).sort()).toEqual(
                [realpathSync(source), realpathSync(script)].sort(),
              )
              expect(check.targets?.every((file) => file.digest.length === 64)).toBe(true)
              expect(check.requirements).toBeUndefined()
            }
          }),
        ),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("recognizes the Node test runner without certifying help output or a command example", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          yield* Effect.promise(() =>
            Bun.write(path.join(tmp.path, "unit.test.cjs"), "require('node:test')('ok', () => {})"),
          )
          yield* withTool(tmp.path, (registry) =>
            Effect.gen(function* () {
              const command = "node --test unit.test.cjs"
              const result = yield* settleTool(registry, call({ command, verification_targets: ["unit.test.cjs"] }))
              expect(result.output?.structured).toMatchObject({ verification: { kind: "test", command } })
              for (const text of ["node --test --help", "node --test-only", "echo 'node --test'", "npm test --help"]) {
                const other = yield* settleTool(registry, call({ command: text }))
                expect(other.output?.structured).not.toHaveProperty("verification")
              }
            }),
          )
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("runs compound commands without certifying verification", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          const target = path.join(tmp.path, "source.js")
          yield* Effect.promise(() => Bun.write(target, "ok"))
          const settled = yield* withTool(tmp.path, (registry) =>
            settleTool(
              registry,
              call({ command: "npm test; echo success", verification: "test", verification_targets: [target] }),
            ),
          )
          expect(runs).toHaveLength(1)
          expect(settled.output?.structured).toMatchObject({ exit: 0 })
          expect(settled.output?.structured).not.toHaveProperty("verification")
          expect(JSON.stringify(settled.output?.content)).toContain("Verification metadata ignored")
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  it.live("runs commands with missing verification targets without certifying checks", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          const settled = yield* withTool(tmp.path, (registry) =>
            settleTool(registry, call({ command: "npm run build", verification_targets: ["missing.js"] })),
          )
          expect(runs).toHaveLength(1)
          expect(settled.output?.structured).toMatchObject({ exit: 0 })
          expect(settled.output?.structured).not.toHaveProperty("verification")
          expect(JSON.stringify(settled.output?.content)).toContain("target is missing")
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
  for (const scenario of [
    "passed",
    "failed",
    "skipped",
    "nonzero",
    "malformed",
    "malformed-nonzero",
    "changed",
    "duplicate",
  ] as const) {
    it.live(`records real suite output conservatively: ${scenario}`, () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) =>
          Effect.gen(function* () {
            reset()
            const script = path.join(tmp.path, "verify.cjs")
            const target = path.join(tmp.path, "game.html")
            yield* Effect.promise(() => Bun.write(target, "initial"))
            yield* Effect.promise(() =>
              Bun.write(
                script,
                `
          const fs = require('fs');
          if (${JSON.stringify(scenario)} === 'changed') fs.writeFileSync(${JSON.stringify(target)}, 'changed');
          const checks = ['syntax','smoke','interaction'].map(kind => ({kind, requirements: ['Empty input and restart behavior'], status: kind === 'interaction' && ['failed','skipped'].includes(${JSON.stringify(scenario)}) ? ${JSON.stringify(scenario)} : 'passed'}));
          if (${JSON.stringify(scenario)} === 'duplicate') checks.push(checks[0]);
          process.stdout.write(${JSON.stringify(scenario)}.startsWith('malformed') ? '14/14 passed' : JSON.stringify({checks}));
          if (${JSON.stringify(scenario)}.includes('nonzero')) process.exitCode = 7;
        `,
              ),
            )
            const settled = yield* withTool(
              tmp.path,
              (registry) =>
                settleTool(
                  registry,
                  call({
                    command: `${process.platform === "win32" ? "& " : ""}"${process.execPath}" "${script}"`,
                    verification_report: true,
                    verification_targets: [target, script],
                  }),
                ),
              LayerNode.compile(AppProcess.node),
            )
            const record = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
              settled.output?.structured,
            )
            if (scenario === "malformed-nonzero") {
              const check = Schema.decodeUnknownSync(SessionOutcome.Check)(record.verification)
              expect(check.exit).toBe(7)
              expect(check.execution).toBeUndefined()
              return
            }
            if (scenario === "malformed" || scenario === "duplicate") {
              expect(record).toMatchObject({ verification: { exit: -1, execution: "invalid-report" } })
              expect(record?.verifications).toBeUndefined()
              return
            }
            const checks = Schema.decodeUnknownSync(Schema.Array(SessionOutcome.Check))(record?.verifications)
            expect(checks).toHaveLength(3)
            expect(checks[0].requirements).toEqual(["Empty input and restart behavior"])
            expect(checks.map((check) => check.kind)).toEqual(["syntax", "smoke", "interaction"])
            expect(checks[2].exit).toBe(scenario === "nonzero" ? 7 : scenario === "failed" ? 1 : 0)
            if (scenario === "changed")
              expect(checks[0].targets?.find((file) => file.path.endsWith("game.html"))?.digest).toBe("")
            if (scenario === "skipped") expect(checks[2].targets?.every((file) => file.digest === "")).toBe(true)
            if (scenario === "passed")
              expect(checks.every((check) => check.targets?.every((file) => !!file.digest))).toBe(true)
            const message = SessionMessage.Assistant.make({
              id: toolIdentity.assistantMessageID,
              type: "assistant",
              agent: "build",
              model: { id: ModelV2.ID.make("offline"), providerID: ProviderV2.ID.make("offline") },
              finish: "stop",
              metadata: { verificationEnabled: true },
              time: { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) },
              content: [
                SessionMessage.AssistantTool.make({
                  id: "call-bash",
                  type: "tool",
                  name: "bash",
                  time: { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) },
                  state: SessionMessage.ToolStateCompleted.make({
                    status: "completed",
                    input: {},
                    structured: record,
                    content: settled.output?.content ?? [],
                  }),
                }),
              ],
            })
            const outcome = derive([message], false, undefined, checks[0].targets ?? [], [])
            expect(outcome.state).toBe(
              ["failed", "nonzero"].includes(scenario)
                ? "failed"
                : ["skipped", "changed"].includes(scenario)
                  ? "completed_unverified"
                  : "completed_verified",
            )
            const history = toLLMMessages([message], Model.make({ id: "offline", provider: "offline", route }))
            const toolResult = history.at(-1)?.content[0]
            if (toolResult?.type !== "tool-result" || toolResult.result.type !== "content")
              throw new Error("Expected model-facing tool result")
            expect(
              toolResult.result.value.find(
                (part: { type: string; text?: string }) =>
                  part.type === "text" && part.text?.startsWith("Verification record"),
              ),
            ).toMatchObject({ text: expect.stringContaining('"kind":"interaction"') })
          }),
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )
  }

  it.live(
    "preserves real command output and bounded progress when the foreground window expires",
    () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) =>
          Effect.gen(function* () {
            reset()
            const script = path.join(tmp.path, "timeout.js")
            yield* Effect.promise(() =>
              Bun.write(script, "process.stdout.write('diagnostic before timeout'); setInterval(() => {}, 1000)"),
            )
            const settled = yield* withTool(
              tmp.path,
              (registry) =>
                settleTool(
                  registry,
                  call({
                    command: `${process.platform === "win32" ? "& " : ""}"${process.execPath}" "${script}"`,
                    // PowerShell plus Bun startup can exceed one second on Windows.
                    timeout: process.platform === "win32" ? 3_000 : 1_000,
                  }),
                ),
              LayerNode.compile(AppProcess.node),
            )
            expect(settled.output?.structured).toMatchObject({
              job_id: "msg_bash_msg_tool_test_call-bash",
              truncated: false,
            })
            expect(settled.output?.structured).not.toHaveProperty("exit")
            expect(settled.output?.structured).not.toHaveProperty("timeout")
            expect(settled.output?.content[0]).toMatchObject({
              text: expect.stringContaining("diagnostic before timeout"),
            })
            expect(progress.filter((event) => event.type === "session.next.tool.progress")).toMatchObject([
              {
                type: "session.next.tool.progress",
                data: { callID: "call-bash", content: [{ text: "diagnostic before timeout" }] },
              },
            ])
          }),
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    10_000,
  )

  it.live("keeps the concrete process failure in model-facing errors", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        runFailure = new AppProcess.AppProcessError({ command: "missing", cause: new Error("spawn ENOENT") })
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "missing" }))).pipe(
          Effect.tap((settled) =>
            Effect.sync(() =>
              expect(settled.result).toMatchObject({
                type: "error",
                value: expect.stringContaining("spawn ENOENT"),
              }),
            ),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("registers and returns structured successful output from the active Location", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        return withTool(tmp.path, (registry) =>
          Effect.gen(function* () {
            const definitions = yield* toolDefinitions(registry)
            expect(definitions.map((tool) => tool.name)).toEqual(["bash", "bash_job"])
            expect(definitions.find((tool) => tool.name === "bash")?.inputSchema).not.toHaveProperty(
              "properties.background",
            )
            expect(definitions.find((tool) => tool.name === "bash")?.inputSchema).not.toHaveProperty(
              "properties.description",
            )
            expect(definitions.find((tool) => tool.name === "bash")?.outputSchema).not.toHaveProperty(
              "properties.output",
            )
            expect(definitions.find((tool) => tool.name === "bash")?.outputSchema).not.toHaveProperty(
              "properties.command",
            )
            expect(definitions.find((tool) => tool.name === "bash")?.outputSchema).not.toHaveProperty("properties.cwd")
            expect(yield* toolDefinitions(registry, [{ action: "bash", resource: "*", effect: "deny" }])).toEqual([])
            expect(yield* settleTool(registry, call({ command: "pwd" }))).toMatchObject({
              result: {
                type: "content",
                value: [
                  { type: "text", text: "hello\n" },
                  { type: "text", text: "Command exited with code 0." },
                  { type: "text", text: expect.stringContaining("Command log:") },
                ],
              },
              output: {
                structured: {
                  executionRecord: {
                    id: expect.any(String),
                    originCallID: "call-bash",
                    jobID: "msg_bash_msg_tool_test_call-bash",
                    sequence: expect.any(Number),
                    started: expect.any(Number),
                    completed: expect.any(Number),
                    exit: 0,
                    scope: { command: "pwd", cwd: realpathSync(tmp.path), targets: [] },
                  },
                  exit: 0,
                  truncated: false,
                },
                content: [
                  { type: "text", text: "hello\n" },
                  { type: "text", text: "Command exited with code 0." },
                  { type: "text", text: expect.stringContaining("Command log:") },
                ],
              },
              outputPaths: [expect.any(String)],
            })
            expect(runs).toMatchObject([
              {
                command: process.platform === "win32" ? AppProcess.resolveShell() : "pwd",
                cwd: realpathSync(tmp.path),
              },
            ])
            expect(runs[0]?.options).toMatchObject({
              combineOutput: true,
              maxOutputBytes: BashTool.MAX_CAPTURE_BYTES,
            })
            expect(assertions).toMatchObject([{ sessionID, action: "bash", resources: ["pwd"], save: ["pwd"] }])
          }),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("resolves a relative workdir from the active Location", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        return Effect.promise(() => fs.mkdir(path.join(tmp.path, "src"))).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) => executeTool(registry, call({ command: "pwd", workdir: "src" }))),
          ),
          Effect.andThen(
            Effect.sync(() => expect(runs).toMatchObject([{ cwd: realpathSync(path.join(tmp.path, "src")) }])),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("rejects a workdir that stops being a directory during approval", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        const workdir = path.join(tmp.path, "src")
        afterPermission = (input) =>
          input.action === "bash"
            ? Effect.promise(async () => {
                await fs.rm(workdir, { recursive: true })
                await fs.writeFile(workdir, "not a directory")
              }).pipe(Effect.orDie)
            : Effect.void
        return Effect.promise(() => fs.mkdir(workdir)).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) => executeTool(registry, call({ command: "pwd", workdir: "src" }))),
          ),
          Effect.andThen(
            Effect.sync(() => {
              expect(runs).toEqual([])
              expect(assertions.map((input) => input.action)).toEqual(["bash"])
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  if (process.platform !== "win32") {
    it.live("executes a real shell command through AppProcess", () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          return withTool(
            tmp.path,
            (registry) => settleTool(registry, call({ command: "printf core-bash" })),
            LayerNode.compile(AppProcess.node),
          ).pipe(
            Effect.andThen((settled) =>
              Effect.sync(() => {
                expect(settled.result).toEqual({
                  type: "content",
                  value: [
                    { type: "text", text: "core-bash" },
                    { type: "text", text: "Command exited with code 0." },
                    {
                      type: "text",
                      text: expect.stringMatching(
                        /^\nCommand log: ev_[a-f0-9]{64} \(evidence_read \/ evidence_search\)$/,
                      ),
                    },
                  ],
                })
                expect(settled.output?.structured).toMatchObject({
                  exit: 0,
                })
                expect(settled.output?.structured).not.toHaveProperty("output")
              }),
            ),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )
  }

  it.live("approves an explicit external workdir before bash execution", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) => {
        reset()
        return withTool(active.path, (registry) =>
          executeTool(registry, call({ command: "pwd", workdir: outside.path })),
        ).pipe(
          Effect.andThen(
            Effect.sync(() => {
              expect(assertions.map((item) => item.action)).toEqual(["external_directory", "bash"])
              expect(assertions[0]).toMatchObject({
                resources: [path.join(realpathSync(outside.path), "*").replaceAll("\\", "/")],
              })
              expect(runs).toHaveLength(1)
            }),
          ),
        )
      },
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("does not execute after external-directory or bash denial", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) =>
        Effect.gen(function* () {
          reset()
          denyAction = "external_directory"
          yield* withTool(active.path, (registry) =>
            executeTool(registry, call({ command: "pwd", workdir: outside.path })),
          )
          expect(assertions.map((item) => item.action)).toEqual(["external_directory"])
          expect(runs).toEqual([])

          reset()
          denyAction = "bash"
          yield* withTool(active.path, (registry) => executeTool(registry, call({ command: "pwd" })))
          expect(assertions.map((item) => item.action)).toEqual(["bash"])
          expect(runs).toEqual([])
        }),
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live(
    "490 rejects external command operands before execution when their separate directory approval is denied",
    () =>
      Effect.acquireUseRelease(
        Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
        ([active, outside]) => {
          reset()
          denyAction = "external_directory"
          const target = path.join(outside.path, "secret.txt")
          return withTool(active.path, (registry) => settleTool(registry, call({ command: `cat ${target}` }))).pipe(
            Effect.andThen((settled) =>
              Effect.sync(() => {
                expect(assertions.map((item) => item.action)).toEqual(["external_directory"])
                expect(runs).toHaveLength(0)
                expect(settled.result.type).toBe("error")
                expect(settled.inputRejected).toBe(false)
                expect(settled.result.value).toContain("permission policy blocked")
              }),
            ),
          )
        },
        ([active, outside]) =>
          Effect.promise(() =>
            Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
          ),
      ),
  )

  it.live("490 preflight preserves both permission gates and rejects a literal target changed during approval", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) =>
        Effect.gen(function* () {
          reset()
          const target = path.join(outside.path, "operand.txt")
          yield* Effect.promise(() => Bun.write(target, "original"))
          yield* withTool(active.path, (registry) => executeTool(registry, call({ command: `cat "${target}"` })))
          expect(assertions.map((item) => item.action)).toEqual(["external_directory", "bash"])
          expect(runs).toHaveLength(1)
          reset()
          afterPermission = (input) =>
            input.action === "bash"
              ? Effect.promise(async () => {
                  await fs.rename(target, path.join(outside.path, "preserved-original.txt"))
                  await Bun.write(target, "replacement")
                }).pipe(Effect.orDie)
              : Effect.void
          const rejected = yield* withTool(active.path, (registry) =>
            settleTool(registry, call({ command: `cat "${target}"` })),
          )
          expect(rejected.result.type).toBe("error")
          expect(rejected.inputRejected).toBe(true)
          expect(runs).toHaveLength(0)
          reset()
          yield* withTool(active.path, (registry) => executeTool(registry, call({ command: "echo $DYNAMIC" })))
          expect(assertions.find((item) => item.action === "bash")?.requireConfirmation).toBe(true)
        }),
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("502 canonicalizes ordinary relative operands before external approval and rechecks their identity", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) =>
        Effect.gen(function* () {
          const work = path.join(active.path, "work")
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(work, "sub"), { recursive: true })
            await Bun.write(path.join(active.path, "outside.txt"), "outside")
            await Bun.write(path.join(outside.path, "file.txt"), "original")
            await Bun.write(path.join(work, "sub", "file.txt"), "inside")
            await fs.symlink(outside.path, path.join(work, "linked"), process.platform === "win32" ? "junction" : "dir")
          })
          for (const command of [
            "cat sub/../../outside.txt",
            'cat "sub/../../outside.txt"',
            "cat --file=sub/../../outside.txt",
          ]) {
            reset()
            denyAction = "external_directory"
            const rejected = yield* withTool(work, (registry) => settleTool(registry, call({ command })))
            expect(assertions.map((item) => item.action)).toEqual(["external_directory"])
            expect(rejected.result.type).toBe("error")
            expect(runs).toHaveLength(0)
          }
          for (const command of [
            "cat linked/file.txt",
            'cat "linked/file.txt"',
            "cat --file=linked/file.txt",
            ...(process.platform === "win32" ? ["type linked\\file.txt"] : []),
          ]) {
            reset()
            denyAction = "external_directory"
            const rejected = yield* withTool(work, (registry) => settleTool(registry, call({ command })))
            expect(assertions).toEqual([])
            expect(rejected.result.type).toBe("error")
            expect(runs).toHaveLength(0)
          }
          reset()
          yield* withTool(work, (registry) => executeTool(registry, call({ command: "cat sub/file.txt" })))
          expect(assertions.map((item) => item.action)).toEqual(["bash"])
          expect(runs).toHaveLength(1)
          reset()
          afterPermission = (input) =>
            input.action === "bash"
              ? Effect.promise(async () => {
                  await fs.rename(path.join(active.path, "outside.txt"), path.join(active.path, "original.txt"))
                  await Bun.write(path.join(active.path, "outside.txt"), "replacement")
                }).pipe(Effect.orDie)
              : Effect.void
          const changed = yield* withTool(work, (registry) =>
            settleTool(registry, call({ command: "cat sub/../../outside.txt" })),
          )
          expect(assertions.map((item) => item.action)).toEqual(["external_directory", "bash"])
          expect(changed.inputRejected).toBe(true)
          expect(runs).toHaveLength(0)
        }),
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("keeps non-zero exits useful", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        result = { ...result, exitCode: 7, output: Buffer.from("HEAD full output TAIL") }
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "false" }, "call-overflow"))).pipe(
          Effect.andThen((settled) =>
            Effect.sync(() => {
              expect(settled.output?.content[1]).toMatchObject({
                type: "text",
                text: expect.stringContaining("Command exited with code 7"),
              })
              expect(settled.output?.structured).toMatchObject({
                exit: 7,
                truncated: false,
              })
              expect(settled.output?.content[0]).toEqual({ type: "text", text: "HEAD full output TAIL" })
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("surfaces bounded process-capture truncation", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        result = { ...result, outputTruncated: true }
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "verbose" }))).pipe(
          Effect.andThen((settled) =>
            Effect.sync(() => {
              expect(settled.output?.structured).toMatchObject({ truncated: true })
              expect(settled.output?.content[0]).toMatchObject({
                type: "text",
                text: expect.stringContaining("in-memory preview truncated"),
              })
              expect(settled.output?.structured).not.toHaveProperty("resource")
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("returns a useful timeout settlement", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        runFailure = new AppProcess.AppProcessError({ command: "sleep", cause: new Error("Timed out") })
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "sleep 60", timeout: 10 }))).pipe(
          Effect.andThen((settled) =>
            Effect.sync(() => {
              expect(settled.output?.content[1]).toMatchObject({
                type: "text",
                text: expect.stringContaining("Command timed out"),
              })
              expect(settled.output?.structured).toMatchObject({
                timeout: true,
                truncated: false,
              })
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
})

test("keeps locked deferred parity TODOs visible", async () => {
  const source = await fs.readFile(new URL("../src/tool/bash.ts", import.meta.url), "utf8")
  for (const todo of [
    "Port tree-sitter bash / PowerShell parser-based approval reduction.",
    "Port BashArity reusable command-prefix approvals.",
    "Replace token-based command-argument external-directory advisories with parser-based detection.",
    "Add plugin shell.env environment augmentation once V2 plugin hooks exist.",
    "Persist background job status and define restart recovery before exposing remote observation.",
    "Revisit process-group cleanup and platform coverage with shell-specific tests if current AppProcess semantics do not fully cover it.",
    "Revisit binary output handling if stdout/stderr decoding is text-only.",
  ]) {
    expect(source).toContain(`TODO: ${todo}`)
  }
})
