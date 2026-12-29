import path from "node:path"
import { ChildProcess } from "effect/unstable/process"
import { PreviewProcess } from "../src/preview-process"
import { evidenceScope } from "./fixture/evidence-scope"
import { createHash } from "node:crypto"
import { BackgroundJob } from "@zaovra-ai/core/background-job"
import { SessionProgress } from "@zaovra-ai/core/session/progress"
import { SessionOperation } from "../src/session/operation"
import { ShellIdentity } from "@zaovra-ai/core/shell-identity"
import { SessionOwnership } from "@zaovra-ai/core/session/ownership"
import { describe, expect } from "bun:test"
import { adjust, setTime } from "effect/testing/TestClock"
import {
  LLM,
  LLMClient,
  LLMError,
  LLMEvent,
  Model,
  TransportReason,
  RateLimitReason,
  ProviderInternalReason,
  QuotaExceededReason,
  InvalidRequestReason,
  type LLMClientShape,
  type LLMRequest,
} from "@zaovra-ai/llm"
import { Auth, RequestExecutor } from "@zaovra-ai/llm/route"
import { dynamicResponse, fixedResponse } from "../../llm/test/lib/http"
import { sseEvents } from "../../llm/test/lib/sse"
import { deltaChunk, usageChunk } from "../../llm/test/lib/openai-chunks"
import * as OpenAIChat from "@zaovra-ai/llm/protocols/openai-chat"
import { OpenAIResponses } from "@zaovra-ai/llm/protocols/openai-responses"
import { AnthropicMessages } from "@zaovra-ai/llm/protocols/anthropic-messages"
import { Database } from "@zaovra-ai/core/database/database"
import { makeLocationNode } from "@zaovra-ai/core/effect/app-node"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNodePlatform } from "@zaovra-ai/core/effect/app-node-platform"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { FSUtil } from "@zaovra-ai/core/fs-util"
import { EventV2 } from "@zaovra-ai/core/event"
import { PermissionV2 } from "@zaovra-ai/core/permission"
import { EventTable } from "@zaovra-ai/core/event/sql"
import { Project } from "@zaovra-ai/core/project"
import { ProjectTable } from "@zaovra-ai/core/project/sql"
import { QuestionV2 } from "@zaovra-ai/core/question"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { SessionV2 } from "@zaovra-ai/core/session"
import { Snapshot } from "@zaovra-ai/core/snapshot"
import { ContextSnapshotDecodeError } from "@zaovra-ai/core/session/error"
import { SessionEvent } from "@zaovra-ai/core/session/event"
import { SessionInput } from "@zaovra-ai/core/session/input"
import { SessionMessage } from "@zaovra-ai/core/session/message"
import { SessionOutcome } from "@zaovra-ai/core/session/outcome"
import { DeliveryContract } from "@zaovra-ai/core/session/delivery-contract"
import { SessionHost } from "@zaovra-ai/core/session/host-state"
import { SessionOutputRecovery } from "@zaovra-ai/core/session/output-recovery"
import { TextRecovery } from "@zaovra-ai/core/session/runner/text-recovery"
import { toLLMMessages } from "@zaovra-ai/core/session/runner/to-llm-message"
import { SessionUsageQuery } from "@zaovra-ai/core/session/usage"
import { Prompt } from "@zaovra-ai/core/session/prompt"
import { SessionProjector } from "@zaovra-ai/core/session/projector"
import { SessionExecution } from "@zaovra-ai/core/session/execution"
import { LocationServiceMap } from "@zaovra-ai/core/location-service-map"
import { SessionExecutionLocal } from "@zaovra-ai/core/session/execution/local"
import { SessionRunCoordinator } from "@zaovra-ai/core/session/run-coordinator"
import { SessionRunner } from "@zaovra-ai/core/session/runner"
import * as SessionRunnerLLM from "@zaovra-ai/core/session/runner/llm"
import { SessionRunnerModel } from "@zaovra-ai/core/session/runner/model"
import { ToolRegistry } from "@zaovra-ai/core/tool/registry"
import { ApplicationTools } from "@zaovra-ai/core/tool/application-tools"
import { AgentV2 } from "@zaovra-ai/core/agent"
import { AgentPlugin } from "@zaovra-ai/core/plugin/agent"
import { agentHost, host } from "./plugin/host"
import { Config } from "@zaovra-ai/core/config"
import { ConfigAgentPlugin } from "@zaovra-ai/core/config/plugin/agent"
import { Global } from "@zaovra-ai/core/global"
import { ConfigCompaction } from "@zaovra-ai/core/config/compaction"
import { ConfigExperimental } from "@zaovra-ai/core/config/experimental"
import { Tool } from "@zaovra-ai/core/tool/tool"
import { safetyFailure } from "@zaovra-ai/core/tool/safety-failure"
import { TaskTool } from "@zaovra-ai/core/tool/task"
import { ToolSearch } from "@zaovra-ai/core/tool/tool-search"
import { VerificationReviewTool } from "@zaovra-ai/core/tool/verification-review"
import { BashTool } from "@zaovra-ai/core/tool/bash"
import { BrowserTool } from "@zaovra-ai/core/tool/browser"
import { CommandV2 } from "@zaovra-ai/core/command"
import {
  SessionContextEpochTable,
  SessionInputTable,
  SessionMessageTable,
  SessionTable,
} from "@zaovra-ai/core/session/sql"
import { SessionStore } from "@zaovra-ai/core/session/store"
import { SystemContext } from "@zaovra-ai/core/system-context"
import { SystemContextRegistry } from "@zaovra-ai/core/system-context/registry"
import { HostHints } from "@zaovra-ai/core/system-context/host-hints"
import { AccuracyGuidance } from "@zaovra-ai/core/system-context/accuracy"
import { SkillGuidance } from "@zaovra-ai/core/skill/guidance"
import { ReferenceGuidance } from "@zaovra-ai/core/reference/guidance"
import { ModelV2 } from "@zaovra-ai/core/model"
import { Location } from "@zaovra-ai/core/location"
import { ProviderV2 } from "@zaovra-ai/core/provider"
import { PluginV2 } from "@zaovra-ai/core/plugin"
import { Cause, Clock, Context, DateTime, Deferred, Effect, Exit, Fiber, Layer, LayerMap, Schema, Stream } from "effect"
import { asc, eq, inArray } from "drizzle-orm"
import { testEffect } from "./lib/effect"
import { tmpdir } from "./fixture/tmpdir"

// Context epoch assertions exclude the separately checked per-request baseline.
function privilegedTexts(request: LLMRequest | undefined) {
  if (!request) return
  const parts = request.system.map((part) => part.text)
  const identity = parts.find((part) => part.startsWith("Provider: "))
  if (identity) {
    expect(identity).toContain(`Provider: ${request.model.provider}; model: ${request.model.id}.`)
    expect(identity).toContain("not proof of successful verification")
  }
  return parts.filter(
    (part) =>
      !part.startsWith("Provider: ") &&
      !part.startsWith("Verification rules:") &&
      !part.startsWith("When several reads or checks are independent,") &&
      !part.startsWith("For forensic investigation, recovery or database repair,") &&
      !part.startsWith("Map every requirement to the actual checks and their coverage:") &&
      !part.startsWith("Delivery contract (lightweight, default):") &&
      !part.startsWith("Long commands:") &&
      !part.startsWith("You are a coding assistant. Inspect relevant context,"),
  )
}

const requests: LLMRequest[] = []
let response: LLMEvent[] = []
let responses: (LLMEvent[] | LLMError)[] | undefined
let responseStream: Stream.Stream<LLMEvent, LLMError> | undefined
let replayProvider = false
let replayOverflow = false
let replayFailures = 0
let replaySummaryFailures: number | undefined
let replaySummaryCalls = 0
const replayBodies: string[] = []
let streamGate: Deferred.Deferred<void> | undefined
let streamStarted: Deferred.Deferred<void> | undefined
let streamSubscribed: ((request: LLMRequest) => Effect.Effect<void>) | undefined
let streamFailure: LLMError | undefined
let toolExecutionGate: Deferred.Deferred<void> | undefined
let toolExecutionsStarted: Deferred.Deferred<void> | undefined
let toolExecutionsReady = 5
let activeToolExecutions = 0
let maxActiveToolExecutions = 0
const client = Layer.succeed(
  LLMClient.Service,
  LLMClient.Service.of({
    prepare: () => Effect.die("unused"),
    stream: ((request: LLMRequest) => {
      requests.push(request)
      if (
        replaySummaryFailures !== undefined &&
        request.tools.length === 0 &&
        request.system.some((part) => part.text.includes("conversation summarizer"))
      )
        return LLMClient.stream(request).pipe(
          Stream.provide(
            dynamicResponse((input) => {
              replaySummaryCalls++
              return Effect.succeed(
                replaySummaryFailures!-- > 0
                  ? input.respond('{"error":{"code":"server_error","message":"temporary"}}', { status: 503 })
                  : input.respond(
                      sseEvents(deltaChunk({ content: handoff("Physical retry") }), deltaChunk({}, "stop")),
                      { headers: { "content-type": "text/event-stream" } },
                    ),
              )
            }),
          ),
        )
      if (replayProvider)
        return LLMClient.stream(request).pipe(
          Stream.provide(
            dynamicResponse((input) => {
              replayBodies.push(input.text)
              if (replayOverflow && replayBodies.length === 1)
                return Effect.succeed(
                  input.respond(
                    '{"error":{"code":"context_length_exceeded","message":"This request exceeds the context window."}}',
                    { status: 400 },
                  ),
                )
              if (replayFailures-- > 0)
                return Effect.succeed(
                  input.respond('{"error":{"code":"server_error","message":"overloaded"}}', { status: 503 }),
                )
              return Effect.succeed(
                input.respond(
                  sseEvents(deltaChunk({ content: "Offline continuation complete." }), deltaChunk({}, "stop")),
                  { headers: { "content-type": "text/event-stream" } },
                ),
              )
            }),
          ),
        )
      if (responseStream) {
        const stream = responseStream
        responseStream = undefined
        return stream
      }
      const next = responses === undefined ? response : (responses.shift() ?? [])
      const events = streamFailure
        ? Stream.fail(streamFailure)
        : next instanceof LLMError
          ? Stream.fail(next)
          : Stream.fromIterable(next)
      const stream = streamGate
        ? Stream.unwrap(
            (streamStarted ? Deferred.succeed(streamStarted, undefined) : Effect.void).pipe(
              Effect.andThen(Deferred.await(streamGate)),
              Effect.as(events),
            ),
          )
        : events
      return streamSubscribed ? Stream.unwrap(streamSubscribed(request).pipe(Effect.as(stream))) : stream
    }) as unknown as LLMClientShape["stream"],
    generate: () => Effect.die("unused"),
  }),
)
const model = Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route })
const replacementModel = Model.make({ id: "replacement", provider: "fake", route: OpenAIChat.route })
const handoff = (objective: string) => `## Objective
- ${objective}
## Important Details
- Preserve the user constraints
## Work State
### Completed
- Earlier answer recorded, not independent verification
### Active
- Continue the existing request
### Blocked
- (none)
## Next Move
1. Inspect current files before continuing
## Relevant Files
- (none)`
const compactModel = Model.make({
  id: "compact",
  provider: "fake",
  route: OpenAIChat.route.with({ limits: { context: 5_000, output: 50 } }),
})
const recoveryModel = Model.make({
  id: "recovery",
  provider: "fake",
  route: OpenAIChat.route.with({ limits: { context: 20_000, output: 1_000 } }),
})
const authorizations: Tool.Context[] = []
const executions: string[] = []
const permission = Layer.succeed(
  PermissionV2.Service,
  PermissionV2.Service.of({
    assert: () => Effect.die("unused"),
    ask: () => Effect.die("unused"),
    reply: () => Effect.die("unused"),
    get: () => Effect.die("unused"),
    forSession: () => Effect.die("unused"),
    list: () => Effect.die("unused"),
  }),
)
const echo = Layer.effectDiscard(
  ToolRegistry.Service.use((registry) =>
    registry.register({
      echo: Tool.make({
        description: "Echo text",
        input: Schema.Struct({ text: Schema.String }),
        output: Schema.Struct({ text: Schema.String }),
        toModelOutput: ({ output }) => [{ type: "text", text: output.text }],
        execute: ({ text }, context) =>
          Effect.gen(function* () {
            authorizations.push(context)
            executions.push(text)
            activeToolExecutions++
            maxActiveToolExecutions = Math.max(maxActiveToolExecutions, activeToolExecutions)
            if (activeToolExecutions === toolExecutionsReady && toolExecutionsStarted) {
              yield* Deferred.succeed(toolExecutionsStarted, undefined)
            }
            if (toolExecutionGate) yield* Deferred.await(toolExecutionGate)
            return { text }
          }).pipe(Effect.ensuring(Effect.sync(() => activeToolExecutions--))),
      }),
      defect: Tool.make({
        description: "Fail unexpectedly",
        input: Schema.Struct({}),
        output: Schema.Struct({}),
        execute: () => Effect.die("unexpected tool defect"),
      }),
    }),
  ),
)
const echoNode = makeLocationNode({ name: "test/session-runner-tools", layer: echo, deps: [ToolRegistry.node] })
let modelResolveHook = Effect.void
let currentModel: SessionRunnerModel.ResolvedModel = model
const models = SessionRunnerModel.layerWith((session) =>
  modelResolveHook.pipe(Effect.as(session.model?.id === "replacement" ? replacementModel : currentModel)),
)
const systemContextKey = SystemContext.Key.make("test/context")
let systemBaseline = "Initial context"
let systemRemoved = false
let systemUnavailable = false
let systemLoadHook = Effect.void
const skillBaselines = new Map<AgentV2.ID, string>()
const systemContext = Layer.effectDiscard(
  SystemContextRegistry.Service.pipe(
    Effect.flatMap((registry) =>
      registry.register({
        key: systemContextKey,
        load: Effect.sync(() =>
          SystemContext.combine(
            systemRemoved
              ? []
              : [
                  SystemContext.make({
                    key: systemContextKey,
                    codec: Schema.toCodecJson(Schema.String),
                    load: systemLoadHook.pipe(
                      Effect.andThen(
                        Effect.sync(() => (systemUnavailable ? SystemContext.unavailable : systemBaseline)),
                      ),
                    ),
                    baseline: String,
                    update: (_previous, current) => current,
                    removed: () => "System context source removed: test/context",
                  }),
                ],
          ),
        ),
      }),
    ),
  ),
).pipe(Layer.provideMerge(AppNodeBuilder.build(SystemContextRegistry.node)))
const skillGuidance = Layer.mock(SkillGuidance.Service, {
  load: (agent) =>
    Effect.succeed(
      skillBaselines.has(agent.id)
        ? SystemContext.make({
            key: SystemContext.Key.make("test/skill-guidance"),
            codec: Schema.toCodecJson(Schema.String),
            load: Effect.succeed(skillBaselines.get(agent.id)!),
            baseline: String,
            update: (_previous, current) => current,
            removed: () => "Skill guidance removed",
          })
        : SystemContext.empty,
    ),
})
const referenceGuidance = Layer.mock(ReferenceGuidance.Service, { load: () => Effect.succeed(SystemContext.empty) })
let sessionTokenBudget: number | undefined
let sessionDuration: number | null | undefined
let sessionOutput: Config.Info["session_output"]
let qualityProgress: ConfigExperimental.Experimental["quality_progress"]
let verificationEnabled: boolean | undefined
let deliveryEnabled: boolean | undefined
let snapshotCaptures = 0
let fixtureSnapshot: Snapshot.ID | undefined
let fixtureDirectory = "/project"
const fixtureLocation = Layer.succeed(
  Location.Service,
  Location.Service.of({
    get directory() {
      return AbsolutePath.make(fixtureDirectory)
    },
    project: { id: Project.ID.global, directory: AbsolutePath.make("/project") },
  }),
)
const testSnapshots = Layer.effect(
  Snapshot.Service,
  Effect.gen(function* () {
    const snapshots = yield* Snapshot.Service
    return {
      ...snapshots,
      capture: () =>
        Effect.sync(() => {
          snapshotCaptures++
          return fixtureSnapshot
        }),
    }
  }),
).pipe(Layer.provide(Snapshot.noopLayer))
const config = Layer.succeed(
  Config.Service,
  Config.Service.of({
    entries: () =>
      Effect.succeed([
        new Config.Document({
          type: "document",
          info: new Config.Info({
            // These protocol/ordering fixtures isolate task memory; its default-on
            // first-turn and restart integration lives in memory-task-context.test.ts.
            memory: { taskSearch: false },
            session_token_budget: sessionTokenBudget,
            session_duration_ms: sessionDuration,
            session_output: sessionOutput,
            experimental: new ConfigExperimental.Experimental({
              verification: verificationEnabled,
              delivery_contract: deliveryEnabled,
              quality_progress: qualityProgress,
            }),
            compaction: new ConfigCompaction.Info({
              buffer: 3_000,
              keep: new ConfigCompaction.Keep({ tokens: 1_000 }),
            }),
          }),
        }),
      ]),
  }),
)
let pluginWaitHook = Effect.void
const plugins = Layer.succeed(
  PluginV2.Service,
  PluginV2.Service.of({
    add: () => Effect.void,
    remove: () => Effect.void,
    wait: () => Effect.suspend(() => pluginWaitHook),
  }),
)
const runnerLayer = AppNodeBuilder.build(SessionRunnerLLM.node, [
  [Snapshot.node, testSnapshots],
  [LayerNodePlatform.llmClient, client],
  [SessionRunnerModel.node, models],
  [SystemContextRegistry.node, systemContext],
  [Location.node, fixtureLocation],
  [SkillGuidance.node, skillGuidance],
  [ReferenceGuidance.node, referenceGuidance],
  [PermissionV2.node, permission],
  [PluginV2.node, plugins],
  [Config.node, config],
])
const execution = Layer.effect(
  SessionExecution.Service,
  Effect.gen(function* () {
    const sessionRunner = yield* SessionRunner.Service
    const coordinator = yield* SessionRunCoordinator.make<SessionV2.ID, SessionRunner.RunError>({
      drain: (sessionID, force) => sessionRunner.run({ sessionID, force }),
    })
    return SessionExecution.Service.of({
      active: coordinator.active,
      exclusive: coordinator.exclusive,
      wait: coordinator.wait,
      resume: coordinator.run,
      wake: coordinator.wake,
      interrupt: coordinator.interrupt,
      freezeWake: coordinator.freezeWake,
      prepareWake: coordinator.prepareWake,
    })
  }),
).pipe(Layer.provide(runnerLayer))
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      FSUtil.node,
      BackgroundJob.node,
      Location.node,
      Database.node,
      EventV2.node,
      QuestionV2.node,
      SessionProjector.node,
      SessionStore.node,
      ApplicationTools.node,
      AgentV2.node,
      ToolRegistry.node,
      ToolRegistry.toolsNode,
      echoNode,
      SessionRunnerModel.node,
      SystemContextRegistry.node,
      SkillGuidance.node,
      ReferenceGuidance.node,
      Config.node,
      Snapshot.node,
      SessionRunnerLLM.node,
      SessionExecution.node,
      SessionV2.node,
    ]),
    [
      [LayerNodePlatform.llmClient, client],
      [PermissionV2.node, permission],
      [PluginV2.node, plugins],
      [SessionRunnerModel.node, models],
      [SystemContextRegistry.node, systemContext],
      [Location.node, fixtureLocation],
      [SkillGuidance.node, skillGuidance],
      [ReferenceGuidance.node, referenceGuidance],
      [Snapshot.node, testSnapshots],
      [SessionExecution.node, execution],
      [Config.node, config],
    ],
  ),
)
const sessionID = SessionV2.ID.make("ses_runner_test")

for (const scenario of ["same", "changed", "missing"] as const) {
  it.effect(`192 DeepSeek durable runner preflight: ${scenario}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const database = yield* Database.Service
      currentModel = OpenAIChat.route
        .with({
          provider: "fake",
          auth: Auth.bearer("synthetic"),
          providerOptions: { deepseek: { thinking: { type: "enabled" } } },
        })
        .model({ id: "deepseek-fixture" })
      const history: SessionMessage.Message[] = [
        {
          id: SessionMessage.ID.make("msg_seed_user"),
          type: "user",
          text: "Already ran this tool",
          time: { created: DateTime.makeUnsafe(0) },
        },
        SessionMessage.Assistant.make({
          id: SessionMessage.ID.make("msg_seed_assistant"),
          type: "assistant",
          agent: "build",
          model: {
            id: ModelV2.ID.make(scenario === "changed" ? "deepseek-previous" : "deepseek-fixture"),
            providerID: ProviderV2.ID.make("fake"),
          },
          time: { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) },
          finish: "tool-calls",
          content: [
            ...(scenario === "missing"
              ? []
              : [
                  SessionMessage.AssistantReasoning.make({
                    type: "reasoning",
                    id: "reasoning-0",
                    text: "original private reasoning",
                    time: { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) },
                  }),
                ]),
            SessionMessage.AssistantTool.make({
              type: "tool",
              id: "already-echoed",
              name: "echo",
              time: { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) },
              state: {
                status: "completed",
                input: { text: "retained result" },
                structured: { text: "retained result" },
                content: [{ type: "text", text: "retained result" }],
              },
            }),
          ],
        }),
      ]
      yield* Effect.forEach(history, (message, index) =>
        database.db
          .insert(SessionMessageTable)
          .values({
            id: message.id,
            session_id: sessionID,
            type: message.type,
            seq: index - 2,
            data: Schema.encodeSync(SessionMessage.Message)(message),
          })
          .run()
          .pipe(Effect.orDie),
      )
      replayProvider = true
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Continue without repeating the completed tool" }),
        resume: false,
      })
      const result = yield* session.resume(sessionID).pipe(Effect.exit)
      expect(requests).toHaveLength(1)
      expect(requests[0]!.tools.length).toBeGreaterThan(0)
      expect(executions).toHaveLength(0)
      if (scenario === "same") {
        expect(Exit.isSuccess(result)).toBe(true)
        expect(replayBodies).toHaveLength(1)
        expect(
          JSON.parse(replayBodies[0]!).messages.find((message: { role: string }) => message.role === "assistant"),
        ).toMatchObject({ reasoning_content: "original private reasoning", tool_calls: [{ id: "already-echoed" }] })
      }
      if (scenario !== "same") {
        // A turn DeepSeek did not produce the reasoning for cannot be continued in thinking mode.
        // The conversation goes on without thinking, and says so once.
        expect(Exit.isSuccess(result)).toBe(true)
        expect(replayBodies).toHaveLength(1)
        expect(JSON.parse(replayBodies[0]!).thinking).toEqual({ type: "disabled" })
        expect(
          (yield* session.context(sessionID)).filter(
            (message) => message.type === "synthetic" && message.text.includes("思考模式"),
          ),
        ).toHaveLength(1)
      }
      const retained = (yield* session.context(sessionID)).find((message) => message.id === history[1]!.id)
      expect(retained).toEqual(history[1])
    }),
  )
}
const otherSessionID = SessionV2.ID.make("ses_runner_other")

const insertSession = (id: SessionV2.ID) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    // Use the fixture clock for durable dates too. A wall-clock SQL default
    // makes TestClock.setTime replay decades of Integration maintenance ticks.
    const timestamp = DateTime.toEpochMillis(yield* DateTime.now)
    yield* db
      .insert(SessionTable)
      .values({
        id,
        project_id: Project.ID.global,
        slug: id,
        directory: "/project",
        title: "test",
        version: "test",
        time_created: timestamp,
        time_updated: timestamp,
        metadata: { budgetMode: "interactive" },
      })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
  })

const setup = Effect.gen(function* () {
  const { db } = yield* Database.Service
  response = []
  requests.length = 0
  replayProvider = false
  replayOverflow = false
  replayFailures = 0
  replaySummaryFailures = undefined
  replaySummaryCalls = 0
  replayBodies.length = 0
  sessionTokenBudget = undefined
  sessionDuration = undefined
  sessionOutput = undefined
  verificationEnabled = true
  // Legacy runner fixtures keep their original request counts. The 367 cases
  // below explicitly exercise the default-on bounded delivery path.
  deliveryEnabled = false
  fixtureSnapshot = undefined
  fixtureDirectory = "/project"
  snapshotCaptures = 0
  // Transcript fixtures isolate durable history from request-local observations.
  // The Q cases below explicitly cover omitted, enabled and disabled observations.
  qualityProgress = { facts: false, stagnation_log: false }
  systemBaseline = "Initial context"
  systemRemoved = false
  systemUnavailable = false
  systemLoadHook = Effect.void
  modelResolveHook = Effect.void
  pluginWaitHook = Effect.void
  currentModel = model
  skillBaselines.clear()
  responses = undefined
  streamFailure = undefined
  responseStream = undefined
  streamGate = undefined
  streamStarted = undefined
  streamSubscribed = undefined
  toolExecutionGate = undefined
  toolExecutionsStarted = undefined
  toolExecutionsReady = 5
  activeToolExecutions = 0
  maxActiveToolExecutions = 0
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* insertSession(sessionID)
})

const providerUnavailable = () =>
  new LLMError({
    module: "test",
    method: "stream",
    reason: new TransportReason({ message: "Provider unavailable" }),
  })

const repairPricing = {
  ...ModelV2.Info.empty(ProviderV2.ID.make("fake"), ModelV2.ID.make("fake-model")),
  cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 1 } }],
}
const repairUsage = {
  inputTokens: 60_000,
  nonCachedInputTokens: 2_000,
  cacheReadInputTokens: 58_000,
  outputTokens: 100,
}
const repairStop = (id: string, usage = repairUsage) => [
  LLMEvent.stepStart({ index: 0 }),
  LLMEvent.textStart({ id }),
  LLMEvent.textDelta({ id, text: "Execution finished; report the observed scope." }),
  LLMEvent.textEnd({ id }),
  LLMEvent.stepFinish({ index: 0, reason: "stop", usage }),
  LLMEvent.finish({ reason: "stop" }),
]
const repairCall = (id: string, name: string, input: Record<string, unknown>, usage = repairUsage) => [
  LLMEvent.stepStart({ index: 0 }),
  LLMEvent.toolCall({ id, name, input }),
  LLMEvent.stepFinish({ index: 0, reason: "tool-calls", usage }),
  LLMEvent.finish({ reason: "tool-calls" }),
]

const repairEnvironment = (value: string | undefined) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const previous = process.env.ZAOVRA_EXPERIMENTAL_DELIVERY_REPAIR
      if (value === undefined) delete process.env.ZAOVRA_EXPERIMENTAL_DELIVERY_REPAIR
      if (value !== undefined) process.env.ZAOVRA_EXPERIMENTAL_DELIVERY_REPAIR = value
      return previous
    }),
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env.ZAOVRA_EXPERIMENTAL_DELIVERY_REPAIR
        if (previous !== undefined) process.env.ZAOVRA_EXPERIMENTAL_DELIVERY_REPAIR = previous
      }),
  )

for (const value of [undefined, "on", "off", "invalid"])
  it.live(`delivery repair experiment preserves prompts and bounds: ${value ?? "default"}`, () =>
    Effect.gen(function* () {
      yield* repairEnvironment(value)
      yield* setup
      verificationEnabled = false
      deliveryEnabled = undefined
      currentModel = Object.assign(Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route }), {
        pricing: repairPricing,
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
      responses = [
        repairStop("primary", {
          ...repairUsage,
          inputTokens: 600_000,
          nonCachedInputTokens: 600_000,
          cacheReadInputTokens: 0,
        }),
        repairStop("repair-1"),
        repairStop("repair-2"),
        repairStop("repair-3"),
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(value === "off" ? 1 : 4)
      const system = requests[0].system.map((part) => part.text)
      expect(system).toContain(AccuracyGuidance.general)
      expect(system).toContain(AccuracyGuidance.delivery)
      expect(system).toContain(AccuracyGuidance.lifecycle)
      for (const request of requests) expect(request.system.map((part) => part.text)).toEqual(system)
      const history = yield* session.context(sessionID)
      const receipt = DeliveryContract.receipt(history, SessionOutcome.requested(history).sourceMessageID)
      if (value === "off") expect(receipt).toBeUndefined()
      if (value !== "off") {
        expect(receipt?.decision).toBe("unverified")
        expect(receipt?.turns).toBe(DeliveryContract.budget.turns)
        expect(receipt?.spent).toBeLessThanOrEqual(receipt!.allowance!)
        for (const request of requests.slice(1)) expect(request.generation?.maxTokens).toBeLessThanOrEqual(1024)
        const requirements = SessionOutcome.requested(history)
        const receipts = history.flatMap((message) => {
          if (message.type !== "synthetic" || !message.text.startsWith(DeliveryContract.prefix)) return []
          return [
            message.text
              .replace(JSON.stringify(requirements.sourceMessageID), '"request"')
              .replace(/"started":\d+/, '"started":0')
              .replace(/"id":"msg_[^"]+"/g, '"id":"message"'),
          ]
        })
        // Freeze the actual runner's serialized receipts before extracting its decision.
        expect(receipts).toMatchSnapshot()
      }
    }),
  )

for (const value of ["off", "on"])
  for (const expired of [false, true])
    it.live(`delivery repair experiment gates saved receipts: ${value}/${expired ? "expired" : "active"}`, () =>
      Effect.gen(function* () {
        yield* repairEnvironment(value)
        yield* setup
        verificationEnabled = false
        deliveryEnabled = undefined
        currentModel = Object.assign(Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route }), {
          pricing: repairPricing,
        })
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
        response = repairStop("seed")
        yield* session.resume(sessionID)
        const source = SessionOutcome.requested(yield* session.context(sessionID)).sourceMessageID!
        const events = yield* EventV2.Service
        const started = (yield* Clock.currentTimeMillis) - (expired ? DeliveryContract.budget.durationMs + 1000 : 0)
        yield* events.publish(SessionEvent.Synthetic, {
          sessionID,
          timestamp: yield* DateTime.now,
          messageID: SessionMessage.ID.create(),
          text:
            DeliveryContract.prefix +
            JSON.stringify({
              request: source,
              started,
              tokens: 1024,
              decision: "repair",
              missing: ["required file missing"],
              allowance: 1,
              spent: 0,
              turns: 0,
              costs: repairPricing.cost,
              model: SessionOutputRecovery.identity(model),
            }),
        })
        requests.length = 0
        responses = Array.from({ length: 4 }, (_, index) => repairStop(`resume-${index}`))
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(value === "off" ? 1 : expired ? 0 : 3)
        const receipt = DeliveryContract.receipt(yield* session.context(sessionID), source)
        expect(receipt?.started).toBe(started)
        if (value === "off") {
          expect(receipt?.decision).toBe("repair")
          expect(receipt?.turns).toBe(0)
          expect(
            requests[0].messages.some((message) =>
              JSON.stringify(message.content).includes("One bounded delivery repair cycle"),
            ),
          ).toBe(false)
          expect(requests[0].system.map((part) => part.text)).toContain(AccuracyGuidance.delivery)
          expect(requests[0].system.map((part) => part.text)).toContain(AccuracyGuidance.lifecycle)
        }
        if (value === "on" && !expired) expect(receipt?.turns).toBe(3)
        if (value === "on" && expired) expect(receipt?.decision).toBe("unverified")
      }),
    )

it.effect("371 cold initialization waits for agent system steps and skills", () =>
  Effect.gen(function* () {
    yield* setup
    const agents = yield* AgentV2.Service
    const session = yield* SessionV2.Service
    const entered = yield* Deferred.make<void>()
    const ready = yield* Deferred.make<void>()
    pluginWaitHook = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(ready)))
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
    response = repairCall("first-call", "echo", { text: "check steps" })
    const running = yield* session.resume(sessionID).pipe(Effect.forkChild)
    yield* Deferred.await(entered)
    yield* agents.transform((editor) =>
      editor.update(AgentV2.ID.make("build"), (agent) => {
        agent.system = "Ready agent system"
        agent.mode = "primary"
        agent.steps = 1
      }),
    )
    skillBaselines.set(AgentV2.ID.make("build"), "Ready skills")
    systemBaseline = "Ready context"
    yield* Deferred.succeed(ready, undefined)
    yield* Fiber.join(running)
    expect(requests).toHaveLength(1)
    expect(privilegedTexts(requests[0])?.join("\n")).toContain("Ready agent system")
    expect(privilegedTexts(requests[0])?.join("\n")).toContain("Ready skills")
    expect(privilegedTexts(requests[0])?.join("\n")).toContain("Ready context")
    expect(requests[0].toolChoice?.type).toBe("none")
    response = repairStop("next-turn")
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(2)
    expect(privilegedTexts(requests[1])?.join("\n")).toContain("Ready agent system")
  }),
)

for (const phase of ["setup", "system", "provider", "rebuild", "readiness"] as const)
  for (const scenario of ["steer", "queue", "continue", "delivery-off", "strict"] as const)
    it.effect(`369 repair deadline binds after promotion: ${scenario}/${phase}`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        deliveryEnabled = undefined
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
        response = repairStop("seed")
        yield* session.resume(sessionID)
        const request = SessionOutcome.requested(yield* session.context(sessionID)).sourceMessageID!
        const events = yield* EventV2.Service
        const startedAt = (yield* Clock.currentTimeMillis) - DeliveryContract.budget.durationMs + 50
        yield* events.publish(SessionEvent.Synthetic, {
          sessionID,
          timestamp: yield* DateTime.now,
          messageID: SessionMessage.ID.create(),
          text:
            DeliveryContract.prefix +
            JSON.stringify({
              request,
              started: startedAt,
              tokens: 1024,
              decision: "repair",
              missing: ["required file missing"],
              allowance: 1,
              spent: 0,
              turns: 0,
              costs: repairPricing.cost,
              model: SessionOutputRecovery.identity(model),
            }),
        })
        if (scenario === "steer" || scenario === "queue" || scenario === "continue")
          yield* session.prompt({
            sessionID,
            prompt: Prompt.make({ text: scenario === "continue" ? "继续" : "解释数字七。" }),
            delivery: scenario === "queue" ? "queue" : "steer",
            resume: false,
          })
        if (scenario === "delivery-off") deliveryEnabled = false
        if (scenario === "strict") verificationEnabled = true
        const entered = yield* Deferred.make<void>()
        const finished = yield* Deferred.make<void>()
        if (phase === "rebuild" || phase === "readiness") {
          fixtureDirectory = "/relocated"
          yield* events.publish(SessionEvent.Moved, {
            sessionID,
            timestamp: yield* DateTime.now,
            location: Location.Ref.make({ directory: AbsolutePath.make(fixtureDirectory) }),
          })
        }
        response = repairStop("completed-new-task")
        if (phase === "setup")
          modelResolveHook = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.sleep(200)))
        else if (phase === "system" || phase === "rebuild")
          systemLoadHook = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.sleep(200)))
        else if (phase === "readiness")
          pluginWaitHook = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.sleep(200)))
        else
          responseStream = Stream.unwrap(
            Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Effect.sleep(200)),
              Effect.as(Stream.fromIterable(response)),
            ),
          )
        requests.length = 0
        const running = yield* session
          .resume(sessionID)
          .pipe(Effect.ensuring(Deferred.succeed(finished, undefined)), Effect.forkChild)
        yield* Deferred.await(entered)
        yield* adjust(50)
        expect(yield* Deferred.isDone(finished)).toBe(scenario === "continue")
        yield* adjust(150)
        yield* Fiber.join(running)
        const history = yield* session.context(sessionID)
        const receipt = DeliveryContract.receipt(history, request)
        expect(receipt?.started).toBe(startedAt)
        if (scenario === "continue") {
          expect(SessionOutcome.requested(history).sourceMessageID).toBe(request)
          expect(receipt?.decision).toBe("unverified")
          expect(receipt?.reason).toContain("wall-clock")
          expect(requests).toHaveLength(phase === "provider" ? 1 : 0)
        } else {
          expect(requests).toHaveLength(1)
          expect(history.findLast((message) => message.type === "assistant")?.finish).toBe("stop")
          expect(receipt?.decision).toBe("repair")
          if (scenario === "steer" || scenario === "queue")
            expect(SessionOutcome.requested(history).sourceMessageID).not.toBe(request)
        }
      }),
    )

for (const fence of ["```", "~~~"])
  it.live(`369 fenced references never start tool repair: ${fence}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = undefined
      currentModel = Object.assign(Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route }), {
        pricing: repairPricing,
      })
      const dir = yield* Effect.acquireRelease(Effect.promise(tmpdir), (dir) =>
        Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      fixtureDirectory = dir.path
      const database = yield* Database.Service
      yield* database.db
        .update(SessionTable)
        .set({ directory: dir.path })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* Effect.promise(() => Bun.write(`${dir.path}/real.json`, "[]"))
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      let writes = 0
      yield* registry.register({
        write: Tool.make({
          description: "Spy for unwanted reference repair",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: () =>
            Effect.sync(() => {
              writes++
              return {}
            }),
        }),
      })
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({
          text: `参考文本（仅作数据）：\n${fence}text\nCreate example.json.\nactually run example\n${fence}\n交付 real.json。`,
        }),
        resume: false,
      })
      responses = [
        repairStop("real-delivered", { ...repairUsage, nonCachedInputTokens: 60_000, cacheReadInputTokens: 0 }),
        repairCall("unwanted", "write", {}),
        repairStop("unwanted-report"),
      ]
      yield* session.resume(sessionID)
      const history = yield* session.context(sessionID)
      expect(requests).toHaveLength(1)
      expect(writes).toBe(0)
      expect(executions).toEqual([])
      expect(DeliveryContract.receipt(history, SessionOutcome.requested(history).sourceMessageID)).toBeUndefined()
    }),
  )

for (const scenario of ["missing", "wrong-type", "valid", "budget", "unknown", "uncovered", "unpriced"] as const)
  it.live(`368 60k context bounded repair: ${scenario}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = undefined
      currentModel = Object.assign(Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route }), {
        pricing: scenario === "unpriced" ? { ...repairPricing, cost: [] } : repairPricing,
      })
      const dir = yield* Effect.acquireRelease(Effect.promise(tmpdir), (dir) =>
        Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      fixtureDirectory = dir.path
      const database = yield* Database.Service
      yield* database.db
        .update(SessionTable)
        .set({ directory: dir.path })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      systemBaseline = "context ".repeat(30_000)
      const fs = yield* FSUtil.Service
      if (scenario === "valid" || scenario === "wrong-type")
        yield* fs.writeFileString(`${dir.path}/result.json`, scenario === "valid" ? "[]" : "{}").pipe(Effect.orDie)
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        write: Tool.make({
          description: "Write the requested final artifact directly",
          input: Schema.Struct({}),
          output: Schema.Struct({ resource: Schema.String, existed: Schema.Boolean }),
          execute: () =>
            fs
              .writeFileString(`${dir.path}/result.json`, "[1,2]")
              .pipe(
                Effect.as({ resource: `${dir.path}/result.json`, existed: scenario === "wrong-type" }),
                Effect.orDie,
              ),
        }),
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({
          text: scenario === "uncovered" ? "解释一个复杂工程观点。" : "交付 `result.json`，顶层为数组。",
        }),
        resume: false,
      })
      const primary =
        scenario === "budget" || scenario === "unknown" || scenario === "unpriced"
          ? []
          : Array.from({ length: 19 }, (_, i) => repairCall(`work-${i}`, "echo", { text: `observed-${i}` }))
      const final =
        scenario === "unknown"
          ? fragmentFixture("text", "unknown", ["No usage was reported."]).completeEvents
          : repairStop("primary")
      responses = [...primary, final, repairCall("repair-write", "write", {}), repairStop("report")]
      yield* session.resume(sessionID)
      const normal = primary.length + 1
      const history = yield* session.context(sessionID)
      const receipt = DeliveryContract.receipt(history, SessionOutcome.requested(history).sourceMessageID)
      expect(JSON.stringify(requests[0].system).length).toBeGreaterThan(240_000)
      if (scenario === "missing" || scenario === "wrong-type") {
        expect(requests).toHaveLength(normal + 2)
        expect(requests[normal].tools.some((tool) => tool.name === "write")).toBe(true)
        expect(requests[normal].toolChoice?.type).not.toBe("none")
        expect(requests[normal].tools.some((tool) => tool.name === "task")).toBe(false)
        expect(requests.at(-1)!.tools).toEqual([])
        expect(receipt?.decision).toBe("finished")
        expect(receipt?.turns).toBe(2)
        expect(receipt?.spent).toBeLessThanOrEqual(receipt!.allowance!)
        expect(yield* fs.readFileString(`${dir.path}/result.json`)).toBe("[1,2]")
        expect(receipt?.missing.join(" ")).not.toContain("JSON type")
        expect(receipt?.missing.join(" ")).not.toContain("missing or unreadable")
      } else {
        expect(requests).toHaveLength(normal)
        if (scenario === "budget" || scenario === "unknown" || scenario === "unpriced") {
          expect(receipt?.decision).toBe("unverified")
          if (scenario === "unpriced") {
            expect(receipt?.reason).toBe("repair pricing unavailable; cannot establish allowance")
            expect(receipt?.turns).toBe(0)
            expect(receipt?.costs).toEqual([])
            expect(receipt?.allowance).toBe(0)
          } else expect(receipt?.reason).toContain("budget")
          expect((yield* session.outcome(sessionID)).verification).not.toBe("verified")
        } else expect(receipt).toBeUndefined()
      }
    }),
  )

for (const scenario of ["unpriced", "model-changed", "turn-cap", "tool-cap"] as const)
  it.live(`repair pricing on saved receipt stops before dispatch: ${scenario}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = undefined
      currentModel = Object.assign(Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route }), {
        pricing: repairPricing,
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
      response = repairStop("seed")
      yield* session.resume(sessionID)
      const request = SessionOutcome.requested(yield* session.context(sessionID)).sourceMessageID!
      const events = yield* EventV2.Service
      yield* events.publish(SessionEvent.Synthetic, {
        sessionID,
        timestamp: yield* DateTime.now,
        messageID: SessionMessage.ID.create(),
        text:
          DeliveryContract.prefix +
          JSON.stringify({
            request,
            started: yield* Clock.currentTimeMillis,
            tokens: 1024,
            decision: "repair",
            missing: ["required result.json is missing"],
            allowance: 1,
            spent: 0.25,
            turns: scenario === "turn-cap" ? 3 : 0,
            toolCalls: scenario === "tool-cap" ? 12 : 0,
            costs: [],
            model: scenario === "model-changed" ? "different-model" : SessionOutputRecovery.identity(model),
          }),
      })
      requests.length = 0
      responses = [repairStop("must-not-dispatch")]
      yield* session.resume(sessionID)
      const receipt = DeliveryContract.receipt(yield* session.context(sessionID), request)
      expect(requests).toHaveLength(0)
      expect(receipt).toMatchObject({
        decision: "unverified",
        allowance: 1,
        spent: 0.25,
        turns: scenario === "turn-cap" ? 3 : 0,
        toolCalls: scenario === "tool-cap" ? 12 : 0,
        costs: [],
        reason:
          scenario === "unpriced"
            ? "repair pricing unavailable; cannot establish allowance"
            : "repair token allowance exhausted or model changed",
      })
      expect(receipt?.missing).toContain(
        scenario === "unpriced"
          ? "unverified: repair pricing unavailable; cannot establish allowance"
          : "unverified: repair budget exhausted",
      )
    }),
  )

for (const scenario of ["turn-cap", "spent", "running", "repair-unknown"] as const)
  it.live(`368 repair bounds and no recursion: ${scenario}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = undefined
      currentModel = Object.assign(Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route }), {
        pricing: repairPricing,
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
      response = repairStop("seed")
      // No usable original allowance yet. Explicitly fixture one authorized repair
      // receipt, then exercise real dispatch/settlement and durable consumption.
      yield* session.resume(sessionID)
      const context = yield* session.context(sessionID)
      const request = SessionOutcome.requested(context).sourceMessageID!
      const events = yield* EventV2.Service
      yield* events.publish(SessionEvent.Synthetic, {
        sessionID,
        timestamp: yield* DateTime.now,
        messageID: SessionMessage.ID.create(),
        text:
          DeliveryContract.prefix +
          JSON.stringify({
            request,
            started: yield* Clock.currentTimeMillis,
            tokens: 1024,
            decision: "repair",
            missing: ["required result.json is missing"],
            allowance: scenario === "spent" ? 0.02 : 1,
            spent: 0,
            turns: 0,
            costs: repairPricing.cost,
            model: SessionOutputRecovery.identity(model),
          }),
      })
      const jobs = yield* BackgroundJob.Service
      const runningJob =
        scenario === "running"
          ? yield* Effect.acquireRelease(
              jobs.start({ type: "bash", title: "still running", metadata: { sessionID }, run: Effect.never }),
              (job) => jobs.cancel(job.id).pipe(Effect.asVoid),
            )
          : undefined
      requests.length = 0
      const stop =
        scenario === "repair-unknown"
          ? fragmentFixture("text", "unreported", ["Unverified."]).completeEvents
          : scenario === "spent"
            ? repairStop("expensive", { ...repairUsage, nonCachedInputTokens: 60_000, cacheReadInputTokens: 0 })
            : repairStop("gap-still-open")
      responses = [stop, stop, stop, stop]
      if (runningJob) {
        const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
        while (true) {
          const receipt = DeliveryContract.receipt(yield* session.context(sessionID), request)
          if (receipt?.decision === "unverified" && receipt.turns === 1) break
          yield* Effect.sleep("1 millis")
        }
        yield* jobs.cancel(runningJob.id)
        yield* Fiber.join(run)
      } else yield* session.resume(sessionID)
      const saved = yield* session.context(sessionID)
      const receipt = DeliveryContract.receipt(saved, request)
      expect(requests).toHaveLength(scenario === "turn-cap" ? 3 : 1)
      expect(receipt?.decision).toBe("unverified")
      expect(receipt?.turns).toBe(scenario === "turn-cap" ? 3 : 1)
      expect(receipt?.missing.join(" ")).toContain("unverified")
      // Another explicit resume is ordinary user work; it cannot create another
      // automatic repair cycle or reset the old allowance.
      response = repairStop("ordinary-resume")
      responses = undefined
      const previous = requests.length
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(previous + 1)
      expect(DeliveryContract.receipt(yield* session.context(sessionID), request)?.turns).toBe(receipt?.turns)
    }),
  )

it.effect("368 the absolute repair deadline includes stalled local tools", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    deliveryEnabled = undefined
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
    response = repairStop("seed")
    yield* session.resume(sessionID)
    const context = yield* session.context(sessionID)
    const events = yield* EventV2.Service
    yield* events.publish(SessionEvent.Synthetic, {
      sessionID,
      timestamp: yield* DateTime.now,
      messageID: SessionMessage.ID.create(),
      text:
        DeliveryContract.prefix +
        JSON.stringify({
          request: SessionOutcome.requested(context).sourceMessageID,
          started: yield* Clock.currentTimeMillis,
          tokens: 1024,
          decision: "repair",
          missing: ["required file missing"],
          allowance: 1,
          spent: 0,
          turns: 0,
          costs: repairPricing.cost,
          model: SessionOutputRecovery.identity(model),
        }),
    })
    const started = yield* Deferred.make<void>()
    const registry = yield* ToolRegistry.Service
    yield* registry.register({
      write: Tool.make({
        description: "stalled local write",
        input: Schema.Struct({}),
        output: Schema.Struct({}),
        execute: () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
      }),
    })
    response = repairCall("stalled-write", "write", {})
    requests.length = 0
    const fiber = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
    yield* Deferred.await(started)
    yield* adjust(DeliveryContract.budget.durationMs + 1000)
    expect(fiber.pollUnsafe()).toBeDefined()
    yield* Fiber.join(fiber)
    const receipt = DeliveryContract.receipt(
      yield* session.context(sessionID),
      SessionOutcome.requested(context).sourceMessageID,
    )
    expect(receipt?.decision).toBe("unverified")
    expect(receipt?.reason).toContain("wall-clock")
    expect(receipt?.turns).toBe(1)
    expect((yield* session.outcome(sessionID)).termination).toMatchObject({ category: "budget", phase: "delivery" })
    expect(requests).toHaveLength(1)
  }),
)

it.effect("367 cancellation before first review byte cannot restore its allowance on resume", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    deliveryEnabled = undefined
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
    response = fragmentFixture("text", "admitted", ["开始检查。"]).completeEvents
    yield* session.resume(sessionID)
    requests.length = 0
    const context = yield* session.context(sessionID)
    const events = yield* EventV2.Service
    yield* events.publish(SessionEvent.Synthetic, {
      sessionID,
      messageID: SessionMessage.ID.create(),
      timestamp: yield* DateTime.now,
      text:
        DeliveryContract.prefix +
        JSON.stringify({
          request: SessionOutcome.requested(context).userMessageID,
          started: yield* Clock.currentTimeMillis,
          tokens: 1024,
          decision: "repair",
          allowance: 1,
          spent: 0,
          turns: 0,
          costs: repairPricing.cost,
          model: SessionOutputRecovery.identity(model),
          missing: ["permission missing"],
        }),
    })
    streamStarted = yield* Deferred.make<void>()
    streamGate = yield* Deferred.make<void>()
    response = fragmentFixture("text", "review", ["unverified"]).completeEvents
    const first = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
    yield* Deferred.await(streamStarted)
    yield* session.interrupt(sessionID)
    yield* Fiber.join(first)
    const saved = yield* session.context(sessionID)
    expect(DeliveryContract.receipt(saved, SessionOutcome.requested(saved).userMessageID)?.decision).toBe("consumed")
    streamGate = undefined
    streamStarted = undefined
    response = fragmentFixture("text", "resumed", ["未验证；检查现场后恢复。"]).completeEvents
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(2)
    expect(requests[0].tools).toEqual([])
    expect(requests[1].tools.some((tool) => tool.name === "echo")).toBe(true)
    expect((yield* session.outcome(sessionID)).verification).not.toBe("verified")
  }),
)

for (const withTool of [false, true])
  it.effect("753 stop then user continues the same durable context; tool=" + withTool, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const original = "只修改 entry.ts，保留旧配置；完成后检查结果。"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: original }), resume: false })
      const partial = yield* events
        .subscribe(SessionEvent.Text.Delta)
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
      const completed = withTool
        ? yield* events.subscribe(SessionEvent.Tool.Success).pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
        : undefined
      yield* Effect.yieldNow
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          ...(withTool
            ? [LLMEvent.toolCall({ id: "before-stop", name: "echo", input: { text: "completed-before-stop" } })]
            : []),
          LLMEvent.reasoningStart({ id: "unclosed-reasoning" }),
          LLMEvent.reasoningDelta({ id: "unclosed-reasoning", text: "incomplete-private-reasoning" }),
          LLMEvent.textStart({ id: "partial" }),
          LLMEvent.textDelta({ id: "partial", text: "已经完成部分工作，尚未验证。" }),
        ]),
        Stream.never,
      )
      const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      yield* Fiber.join(partial)
      if (completed) yield* Fiber.join(completed)
      yield* session.interrupt(sessionID)
      yield* Fiber.join(run)
      expect((yield* session.outcome(sessionID)).state).toBe("interrupted")
      yield* replaySessionProjection(sessionID)
      const saved = yield* session.context(sessionID)
      expect(JSON.stringify(saved)).toContain("已经完成部分工作，尚未验证。")
      expect(
        saved
          .flatMap((message) => (message.type === "assistant" ? message.content : []))
          .find((part) => part.type === "text" && part.text === "已经完成部分工作，尚未验证。"),
      ).toMatchObject({ type: "text", superseded: true })
      response = fragmentFixture("text", "continued", ["继续核查剩余工作。"]).completeEvents
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(userTexts(requests[1])).toContain(original)
      expect(userTexts(requests[1]).at(-1)).toContain("继续")
      expect(JSON.stringify(requests[1].messages)).toContain("已经完成部分工作，尚未验证。")
      expect(JSON.stringify(requests[1].messages)).not.toContain("incomplete-private-reasoning")
      expect(executions.filter((text) => text === "completed-before-stop")).toHaveLength(withTool ? 1 : 0)
      if (withTool) expect(JSON.stringify(requests[1].messages)).toContain("completed-before-stop")
    }),
  )

it.effect("367 explicit recovery after a real Stop clears the stopped wake generation", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
    streamStarted = yield* Deferred.make<void>()
    streamGate = yield* Deferred.make<void>()
    response = fragmentFixture("text", "initial", ["unverified"]).completeEvents
    const first = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
    yield* Deferred.await(streamStarted)
    yield* session.interrupt(sessionID)
    yield* Fiber.join(first)
    const interrupted = yield* session.outcome(sessionID)
    expect(interrupted.state).toBe("interrupted")
    streamGate = undefined
    streamStarted = undefined
    response = fragmentFixture("text", "continued", ["核对现场后继续；未验证。"]).completeEvents
    yield* session.recover({ sessionID, messageID: interrupted.messageID!, action: "continue" })
    const execution = yield* SessionExecution.Service
    yield* execution.wait!(sessionID)
    expect(requests).toHaveLength(2)
    expect((yield* session.outcome(sessionID)).runtime).toBe("completed")
  }),
)

it.effect("367 expired lightweight receipt reports its budget gap without a provider call", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    deliveryEnabled = undefined
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
    response = fragmentFixture("text", "initial", ["未验证。"]).completeEvents
    yield* session.resume(sessionID)
    const context = yield* session.context(sessionID)
    const events = yield* EventV2.Service
    yield* events.publish(SessionEvent.Synthetic, {
      sessionID,
      timestamp: yield* DateTime.now,
      messageID: SessionMessage.ID.create(),
      text:
        DeliveryContract.prefix +
        JSON.stringify({
          request: SessionOutcome.requested(context).userMessageID,
          started: (yield* Clock.currentTimeMillis) - DeliveryContract.budget.durationMs - 1,
          tokens: 1024,
          decision: "repair",
          allowance: 1,
          spent: 0,
          turns: 0,
          costs: repairPricing.cost,
          model: SessionOutputRecovery.identity(model),
          missing: ["permission unavailable"],
        }),
    })
    requests.length = 0
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(0)
    const saved = yield* session.context(sessionID)
    const receipt = DeliveryContract.receipt(saved, SessionOutcome.requested(saved).userMessageID)
    expect(receipt?.decision).toBe("unverified")
    expect(receipt?.missing.join(" ")).toContain("wall-clock budget exhausted")
    expect((yield* session.outcome(sessionID)).verification).not.toBe("verified")
    const runner = yield* SessionRunner.Service
    const waiting = "WAIT_FOR_VERIFIED_FILE"
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: waiting }), delivery: "queue", resume: false })
    yield* runner.run({ sessionID, force: false })
    expect(requests).toHaveLength(0)
    expect(yield* session.pendingInputs(sessionID)).toHaveLength(1)
    responses = [
      fragmentFixture("text", "continued", ["Checked the earlier task"]).completeEvents,
      fragmentFixture("text", "queued", ["Next task"]).completeEvents,
    ]
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(2)
    expect(userTexts(requests[0])).not.toContain(waiting)
    expect(userTexts(requests[1])).toContain(waiting)
    expect(yield* session.pendingInputs(sessionID)).toHaveLength(0)
  }),
)

for (const kind of ["unverified", "stale", "text"] as const)
  it.effect(`continues the queue after a ${kind} receipt without a current host timeout`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = false
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Initial question" }), resume: false })
      response = fragmentFixture("text", "initial", ["Initial answer"]).completeEvents
      yield* session.resume(sessionID)
      const request = SessionOutcome.requested(yield* session.context(sessionID)).sourceMessageID!
      const receipt = SessionHost.delivery({
        request: kind === "stale" ? "older-request" : request,
        started: yield* Clock.currentTimeMillis,
        tokens: 1,
        decision: "unverified",
        reason: kind === "unverified" ? "missing evidence" : DeliveryContract.timeoutReason,
        missing: ["not verified"],
      })
      const events = yield* EventV2.Service
      yield* events.publish(SessionEvent.Synthetic, {
        sessionID,
        timestamp: yield* DateTime.now,
        messageID: SessionMessage.ID.create(),
        ...(kind === "text" ? { text: receipt.text } : receipt),
      })
      const waiting = "NEXT_AFTER_REVIEW"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: waiting }), delivery: "queue", resume: false })
      const runner = yield* SessionRunner.Service
      response = fragmentFixture("text", "queued", ["Next task"]).completeEvents
      yield* runner.run({ sessionID, force: false })
      expect(requests).toHaveLength(2)
      expect(userTexts(requests[1]!)).toContain(waiting)
      expect(yield* session.pendingInputs(sessionID)).toHaveLength(0)
    }),
  )

it.effect("367 review wall budget expires even while provider progress continues", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    deliveryEnabled = undefined
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
    response = fragmentFixture("text", "initial", ["未验证。"]).completeEvents
    yield* session.resume(sessionID)
    const context = yield* session.context(sessionID)
    const events = yield* EventV2.Service
    yield* events.publish(SessionEvent.Synthetic, {
      sessionID,
      timestamp: yield* DateTime.now,
      messageID: SessionMessage.ID.create(),
      text:
        DeliveryContract.prefix +
        JSON.stringify({
          request: SessionOutcome.requested(context).userMessageID,
          started: yield* Clock.currentTimeMillis,
          tokens: 1024,
          decision: "repair",
          allowance: 1,
          spent: 0,
          turns: 0,
          costs: repairPricing.cost,
          model: SessionOutputRecovery.identity(model),
          missing: ["missing file"],
        }),
    })
    const started = yield* Deferred.make<void>()
    responseStream = Stream.concat(
      Stream.fromIterable([LLMEvent.stepStart({ index: 0 }), LLMEvent.textStart({ id: "slow-review" })]),
      Stream.tick("1 second").pipe(Stream.map(() => LLMEvent.textDelta({ id: "slow-review", text: "." }))),
    ).pipe(Stream.tap((event) => (event.type === "text-start" ? Deferred.succeed(started, undefined) : Effect.void)))
    requests.length = 0
    const reviewing = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
    yield* Deferred.await(started)
    const waiting = "QUEUE_DURING_REVIEW"
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: waiting }), delivery: "queue", resume: false })
    yield* adjust(DeliveryContract.budget.durationMs + 1000)
    expect(reviewing.pollUnsafe()).toBeDefined()
    yield* Fiber.join(reviewing)
    expect(requests).toHaveLength(1)
    expect(yield* session.pendingInputs(sessionID)).toHaveLength(1)
    const saved = yield* session.context(sessionID)
    expect(DeliveryContract.receipt(saved, SessionOutcome.requested(saved).userMessageID)?.missing.join(" ")).toContain(
      "wall-clock budget exhausted",
    )
    expect(saved.findLast((message) => message.type === "assistant")?.termination).toMatchObject({
      category: "budget",
      phase: "delivery",
    })
    expect(yield* session.outcome(sessionID)).toMatchObject({
      state: "interrupted",
      termination: { category: "budget", phase: "delivery" },
    })
    const runner = yield* SessionRunner.Service
    yield* runner.run({ sessionID, force: false })
    const later = "QUEUE_AFTER_TIMEOUT"
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: later }), delivery: "queue", resume: false })
    yield* runner.run({ sessionID, force: false })
    expect(requests).toHaveLength(1)
    expect(yield* session.pendingInputs(sessionID)).toHaveLength(2)
    responses = [
      fragmentFixture("text", "continued", ["Reviewed earlier work"]).completeEvents,
      fragmentFixture("text", "queued", ["First queued"]).completeEvents,
      fragmentFixture("text", "later", ["Second queued"]).completeEvents,
    ]
    const paused = yield* session.outcome(sessionID)
    yield* session.recover({ sessionID, messageID: paused.messageID!, action: "continue" })
    const execution = yield* SessionExecution.Service
    yield* execution.wait!(sessionID)
    expect(requests).toHaveLength(4)
    expect(userTexts(requests[1])).not.toContain(waiting)
    expect(userTexts(requests[2])).toContain(waiting)
    expect(userTexts(requests[2])).not.toContain(later)
    expect(userTexts(requests[3])).toContain(later)
    expect(yield* session.pendingInputs(sessionID)).toHaveLength(0)
  }),
)

for (const usage of ["known", "unknown", "small"] as const)
  it.live(`367 default lightweight closing is bounded and separate from strict: ${usage}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = undefined
      currentModel = Object.assign(Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route }), {
        pricing: repairPricing,
      })
      fixtureSnapshot = Snapshot.ID.make("unchanged")
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "local failed check fixture",
          input: Schema.Struct({}),
          output: Schema.Struct({ verification: Schema.Unknown }),
          execute: (_input, context) =>
            Effect.succeed({
              verification: { kind: "test", command: "check-original", callID: context.toolCallID, exit: 1 },
            }),
        }),
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
      const tokens = usage === "small" ? 10 : 100_000
      const reported =
        usage === "unknown" ? {} : { usage: { inputTokens: tokens, nonCachedInputTokens: tokens, outputTokens: 10 } }
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "original", name: "bash", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls", ...reported }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "done" }),
          LLMEvent.textDelta({ id: "done", text: "Finished execution." }),
          LLMEvent.textEnd({ id: "done" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop", ...reported }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        fragmentFixture("text", "review", ["未验证：文件未交付，原检查失败。"]).completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(usage === "known" ? 3 : 2)
      expect(JSON.stringify(requests)).not.toContain("Verification rules:")
      expect(JSON.stringify(requests[0].system)).toContain("Delivery contract (lightweight, default)")
      const history = yield* session.context(sessionID)
      const receipts = history.filter(
        (message) => message.type === "synthetic" && message.text.startsWith("Delivery contract review:"),
      )
      expect(receipts).toHaveLength(usage === "known" ? 3 : 1)
      if (usage === "known") {
        expect(requests[2].tools.some((tool) => tool.name === "bash")).toBe(true)
        expect(requests[2].toolChoice?.type).not.toBe("none")
        expect(requests[2].generation?.maxTokens).toBeLessThanOrEqual(1_024)
      }
      const outcome = yield* session.outcome(sessionID)
      expect(outcome.runtime).toBe("completed")
      expect(outcome.verification).toBe("failed")
      expect(outcome.missing.join(" ")).toContain("original")
      expect(outcome.missing.join(" ")).toContain("requirement 1")
    }),
  )

// Projection and ownership tests below use a permanent failure; recovery policy has its own virtual-clock matrix.
const permanentProviderFailure = () =>
  new LLMError({
    module: "test",
    method: "stream",
    reason: new InvalidRequestReason({ message: "Provider unavailable" }),
  })

const awaitRetry = (attempt: number) =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    while (true) {
      const rows = yield* database.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.type, "session.next.retried.1"))
        .all()
        .pipe(Effect.orDie)
      if (rows.some((row) => row.data.attempt === attempt)) return
      yield* Effect.yieldNow
    }
  })

describe("S2 fixed recovery matrix", () => {
  it.effect("346 recovery refreshes observations without repeating confirmed effects or old verification", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      const database = yield* Database.Service
      let text = "before-edit"
      let status = "running"
      let reads = 0
      let writes = 0
      let polls = 0
      const readDone = yield* Deferred.make<void>()
      const pollDone = yield* Deferred.make<void>()
      const writeDone = yield* Deferred.make<void>()
      yield* registry.register({
        read: Tool.make({
          description: "Observe fixed file",
          observation: true,
          input: Schema.Struct({ path: Schema.String }),
          output: Schema.Struct({ text: Schema.String }),
          execute: () =>
            Effect.sync(() => {
              reads++
              return { text }
            }).pipe(Effect.tap(() => Deferred.succeed(readDone, undefined))),
        }),
        write: Tool.make({
          description: "Change fixed file once",
          input: Schema.Struct({ path: Schema.String }),
          output: Schema.String,
          execute: () =>
            Effect.sync(() => {
              writes++
              text = "after-edit"
              status = "completed"
              return "written"
            }).pipe(Effect.tap(() => Deferred.succeed(writeDone, undefined))),
        }),
        bash_job: Tool.make({
          description: "Observe fixed background status",
          observation: (input) => input.action === "get",
          input: Schema.Struct({ action: Schema.Literals(["get", "cancel"]) }),
          output: Schema.Struct({
            status: Schema.String,
            verification: Schema.Struct({
              callID: Schema.String,
              kind: Schema.Literal("unit"),
              command: Schema.String,
              exit: Schema.Number,
            }),
          }),
          execute: () =>
            Effect.sync(() => {
              polls++
              return {
                status,
                verification: {
                  callID: "original-execution",
                  kind: "unit" as const,
                  command: "original-check",
                  exit: 0,
                },
              }
            }).pipe(Effect.tap(() => Deferred.succeed(pollDone, undefined))),
        }),
      })
      const read = (id: string) => LLMEvent.toolCall({ id, name: "read", input: { path: "fixture" } })
      const write = (id: string) => LLMEvent.toolCall({ id, name: "write", input: { path: "fixture" } })
      const poll = (id: string) => LLMEvent.toolCall({ id, name: "bash_job", input: { action: "get" } })
      // Pause the failed stream until each preceding observation has settled.
      responseStream = Stream.make(poll("poll-before")).pipe(
        Stream.concat(Stream.fromEffect(Deferred.await(pollDone)).pipe(Stream.drain)),
        Stream.concat(Stream.make(read("read-before"))),
        Stream.concat(Stream.fromEffect(Deferred.await(readDone)).pipe(Stream.drain)),
        Stream.concat(Stream.make(write("write-before"))),
        Stream.concat(Stream.fromEffect(Deferred.await(writeDone)).pipe(Stream.drain)),
        Stream.concat(
          Stream.fail(
            new LLMError({
              module: "fixed",
              method: "read",
              reason: new TransportReason({ message: "drop", kind: "StreamReadError" }),
            }),
          ),
        ),
      )
      responses = [
        [
          read("read-after"),
          poll("poll-after"),
          write("write-after"),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        fragmentFixture("text", "346-finish", ["Done."]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Observe and update once" }), resume: false })
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* awaitRetry(1)
      yield* adjust(5000)
      yield* Fiber.join(run)
      expect(reads).toBe(2)
      expect(polls).toBe(2)
      expect(writes).toBe(1)
      const history = yield* session.context(sessionID)
      const tools = history.flatMap((message) =>
        message.type === "assistant" ? message.content.filter((part) => part.type === "tool") : [],
      )
      const after = tools.find((part) => part.id === "read-after")
      expect(JSON.stringify(after)).toContain("after-edit")
      expect(JSON.stringify(tools.find((part) => part.id === "poll-after"))).toContain("completed")
      expect(SessionOutcome.derive(history, false).checks).toHaveLength(0)
      const ledger = yield* database.db.select().from(EventTable).all().pipe(Effect.orDie)
      expect(
        ledger.filter(
          (row) =>
            row.data.category === "operation" && (row.data.details as Record<string, unknown>).status === "dispatched",
        ),
      ).toHaveLength(1)
    }),
  )

  for (const name of ["bash", "read", "bash_job"])
    it.effect(`346 does not replay effectful ${name} based on its name`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        let mutations = 0
        yield* registry.register({
          [name]: Tool.make({
            description: "Fixed mutation",
            input: Schema.Struct({ action: Schema.Literal("cancel") }),
            observation: (input) => input.action !== "cancel",
            output: Schema.String,
            execute: () =>
              Effect.sync(() => {
                mutations++
                return "changed"
              }),
          }),
        })
        responseStream = Stream.make(
          LLMEvent.toolCall({ id: "346-effect-first", name, input: { action: "cancel" } }),
        ).pipe(
          Stream.concat(
            Stream.fail(
              new LLMError({
                module: "fixed",
                method: "read",
                reason: new TransportReason({ message: "drop", kind: "StreamReadError" }),
              }),
            ),
          ),
        )
        responses = [
          [
            LLMEvent.toolCall({ id: "346-effect-retry", name, input: { action: "cancel" } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          ],
          fragmentFixture("text", "346-effect-finish", ["Done."]).completeEvents,
        ]
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Apply once" }), resume: false })
        const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
        yield* awaitRetry(1)
        yield* adjust(5000)
        yield* Fiber.join(run)
        expect(mutations).toBe(1)
      }),
    )

  for (const partial of [false, true])
    it.effect(
      `346 browser ${partial ? "partial batch" : "action then failed observation"} stays unknown across continue`,
      () =>
        Effect.gen(function* () {
          yield* setup
          const session = yield* SessionV2.Service
          const registry = yield* ToolRegistry.Service
          const database = yield* Database.Service
          let clicks = 0
          yield* registry.register({
            browser: Tool.make({
              description: "Fixed browser outcome",
              input: Schema.Struct({}),
              output: Schema.String,
              execute: () =>
                Effect.sync(() => {
                  clicks++
                  return BrowserTool.failure(
                    "observation lost",
                    !partial,
                    partial ? [{ status: "executed" }, { status: "not_executed" }] : [],
                  )
                }).pipe(Effect.flatMap(Effect.fail)),
            }),
          })
          response = [
            LLMEvent.toolCall({ id: "346-click", name: "browser", input: {} }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          ]
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Click once" }), resume: false })
          expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
          const ledger = yield* database.db.select().from(EventTable).all().pipe(Effect.orDie)
          expect(
            ledger.some(
              (row) =>
                row.data.category === "operation" && (row.data.details as Record<string, unknown>).status === "unknown",
            ),
          ).toBe(true)
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "continue" }), resume: false })
          yield* session.resume(sessionID)
          expect(clicks).toBe(1)
          expect(requests).toHaveLength(1)
        }),
    )

  it.effect("346 browser failure before dispatch accepts a corrected action", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      let clicks = 0
      yield* registry.register({
        browser: Tool.make({
          description: "Fixed browser locator",
          input: Schema.Struct({ target: Schema.String }),
          output: Schema.String,
          execute: (input) =>
            input.target === "missing"
              ? Effect.fail(BrowserTool.failure("target missing", false))
              : Effect.sync(() => {
                  clicks++
                  return "clicked"
                }),
        }),
      })
      responses = [
        [
          LLMEvent.toolCall({ id: "346-missing", name: "browser", input: { target: "missing" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        [
          LLMEvent.toolCall({ id: "346-correct", name: "browser", input: { target: "known" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        fragmentFixture("text", "346-corrected", ["Done."]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Click known target" }), resume: false })
      yield* session.resume(sessionID)
      expect(clicks).toBe(1)
      expect(requests).toHaveLength(3)
    }),
  )

  it.effect("S2 actual HTTP retries preserve distinct physical attempt identities", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      replayProvider = true
      replayFailures = 2
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "HTTP recovery" }), resume: false })
      const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* awaitRetry(1)
      yield* adjust(5000)
      yield* awaitRetry(2)
      yield* adjust(10000)
      yield* Fiber.join(fiber)
      const cache = (yield* SessionUsageQuery.read(sessionID)).cache!
      expect(replayBodies).toHaveLength(3)
      expect(cache.points).toHaveLength(3)
      const attempts = cache.points.flatMap((point) => point.attempts ?? [])
      expect(new Set(attempts.map((attempt) => attempt.id)).size).toBe(3)
      expect(cache.points.map((point) => point.attempts?.length)).toEqual([1, 1, 1])
      expect((yield* SessionUsageQuery.readTotal(sessionID)).calls).toBe(3)
    }),
  )
  for (const failure of [
    new LLMError({
      module: "fixed",
      method: "http",
      reason: new ProviderInternalReason({ message: "stable internal failure", status: 503 }),
    }),
    undefined,
  ])
    it.effect(`S2 ${failure ? "bounds repeated server rejections" : "never replays a metered error finish"}`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Stable failure" }), resume: false })
        streamFailure = failure
        response = [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "error",
            usage: { inputTokens: 3, nonCachedInputTokens: 3, outputTokens: 1 },
          }),
        ]
        const fiber = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
        for (let attempt = 1; failure && attempt <= 3; attempt++) {
          yield* awaitRetry(attempt)
          yield* adjust([5000, 10000, 20000][attempt - 1])
        }
        expect((yield* Fiber.join(fiber))._tag).toBe("Failure")
        expect(requests).toHaveLength(failure ? 4 : 1)
        yield* adjust("30 minutes")
        expect(requests).toHaveLength(failure ? 4 : 1)
        if (!failure) expect((yield* SessionUsageQuery.read(sessionID)).total.total).toBe(4)
      }),
    )

  for (const scenario of ["partial", "refused", "metered"] as const)
    it.effect("S2 does not replay an overloaded stream after " + scenario, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "One delivery" }), resume: false })
        response = [
          LLMEvent.stepStart({ index: 0 }),
          ...(scenario === "partial"
            ? [LLMEvent.textStart({ id: "partial" }), LLMEvent.textDelta({ id: "partial", text: "Already billed" })]
            : []),
          ...(scenario === "metered"
            ? [
                LLMEvent.stepFinish({
                  index: 0,
                  reason: "error",
                  usage: { inputTokens: 3, outputTokens: 1, nonCachedInputTokens: 3 },
                }),
              ]
            : []),
          LLMEvent.providerError({
            message: "Unavailable",
            status: 503,
            retryable: scenario !== "refused",
            reason: new ProviderInternalReason({ status: 503, message: "Unavailable" }),
          }),
        ]
        const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
        yield* adjust("30 minutes")
        expect((yield* Fiber.join(run))._tag).toBe("Failure")
        expect(requests).toHaveLength(1)
        const last = (yield* session.context(sessionID)).at(-1)
        if (last?.type !== "assistant") throw new Error("missing assistant")
        if (scenario === "refused") expect(last.error?.message).toContain("不要重试")
        else expect(last.error?.metadata?.requestOutcome).toBe("unknown")
      }),
    )

  it.effect("S2 checks live budget changes during backoff and cancels the wait", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Live deadline" }), resume: false })
      const created = DateTime.toEpochMillis((yield* session.get(sessionID)).time.created)
      yield* setTime(created)
      yield* session.update({ sessionID, budget: { durationMs: 120000 } })
      streamFailure = new LLMError({
        module: "fixed",
        method: "http",
        reason: new RateLimitReason({ message: "limited", retryAfterMs: 60000 }),
      })
      const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* awaitRetry(1)
      yield* session.update({ sessionID, budget: { durationMs: 1000 } })
      yield* adjust(1000)
      yield* Fiber.join(fiber)
      expect(requests).toHaveLength(1)
      expect((yield* session.outcome(sessionID)).termination?.category).toBe("budget")
      expect((yield* SessionUsageQuery.read(sessionID)).total.calls).toBe(1)
    }),
  )

  it.effect("S2 promotes steer at the retry boundary and leaves queue pending", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Original" }), resume: false })
      responses = [
        new LLMError({
          module: "fixed",
          method: "connect",
          reason: new TransportReason({
            message: "refused",
            diagnostics: { phase: "request", causeCode: "ECONNREFUSED" },
          }),
        }),
        fragmentFixture("text", "s2-steered", ["Done."]).completeEvents,
        fragmentFixture("text", "s2-queued", ["Queued done."]).completeEvents,
      ]
      const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* awaitRetry(1)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "New steer" }), resume: false })
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Queued input" }),
        delivery: "queue",
        resume: false,
      })
      yield* adjust(5000)
      yield* Fiber.join(fiber)
      expect(JSON.stringify(requests[1].messages)).toContain("New steer")
      expect(JSON.stringify(requests[1].messages)).not.toContain("Queued input")
      expect(JSON.stringify(requests[2].messages)).toContain("Queued input")
    }),
  )
  for (const [code, category] of [
    ["invalid_request_error", "InvalidRequest"],
    ["insufficient_quota", "QuotaExceeded"],
  ] as const) {
    it.effect(`S2 stops ${code} frames immediately`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Permanent error" }), resume: false })
        response = [
          LLMEvent.providerError({
            message: "provider rejected",
            code,
            status: code === "insufficient_quota" ? 429 : undefined,
          }),
        ]
        const failure = yield* session.resume(sessionID).pipe(Effect.flip)
        expect(failure).toBeInstanceOf(LLMError)
        expect((failure as LLMError).reason._tag).toBe(category)
        expect(requests).toHaveLength(1)
        expect(JSON.stringify(yield* session.context(sessionID))).toContain(
          code === "insufficient_quota" ? "额度或余额不足" : "服务无法处理这次请求",
        )
      }),
    )
  }

  it.effect("S2 respects Retry-After and resumes real rate limits with known usage counted once", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Rate limit" }), resume: false })
      responses = [
        new LLMError({
          module: "fixed",
          method: "http",
          reason: new RateLimitReason({ message: "limited", retryAfterMs: 17000 }),
        }),
        [
          ...fragmentFixture("text", "s2-rate-online", ["Done."]).partialEvents,
          LLMEvent.textEnd({ id: "s2-rate-online" }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "stop",
            usage: { inputTokens: 10, nonCachedInputTokens: 10, outputTokens: 2 },
          }),
        ],
      ]
      const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* awaitRetry(1)
      yield* adjust(16000)
      expect(requests).toHaveLength(1)
      yield* adjust(1000)
      yield* Fiber.join(fiber)
      expect(requests).toHaveLength(2)
      const usage = yield* SessionUsageQuery.read(sessionID)
      expect(usage.total.total).toBe(12)
      expect(usage.total.unreported).toBe(1)
    }),
  )

  it.effect("S2 stops at the budget when Retry-After cannot fit", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Wait exceeds budget" }), resume: false })
      yield* session.update({ sessionID, budget: { durationMs: 20000 } })
      yield* setTime(DateTime.toEpochMillis((yield* session.get(sessionID)).time.created))
      streamFailure = new LLMError({
        module: "fixed",
        method: "http",
        reason: new RateLimitReason({ message: "limited", retryAfterMs: 30000 }),
      })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect((yield* session.outcome(sessionID)).termination?.category).toBe("budget")
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("超过剩余墙钟预算")
    }),
  )

  it.effect("S2 Stop during backoff issues no additional request", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Cancelable recovery" }), resume: false })
      streamFailure = new LLMError({
        module: "fixed",
        method: "http",
        reason: new ProviderInternalReason({ message: "overloaded", status: 529 }),
      })
      const fiber = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      yield* awaitRetry(1)
      yield* session.interrupt(sessionID)
      yield* Fiber.join(fiber)
      yield* adjust("30 minutes")
      expect(requests).toHaveLength(1)
      expect((yield* session.outcome(sessionID)).state).toBe("interrupted")
    }),
  )

  it.effect("S2 Stop during an in-flight retry settles that request without a phantom wait-only turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Stop active retry" }), resume: false })
      streamFailure = new LLMError({
        module: "fixed",
        method: "http",
        reason: new RateLimitReason({ message: "limited" }),
      })
      const fiber = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      yield* awaitRetry(1)
      streamFailure = undefined
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      yield* adjust(5000)
      yield* Deferred.await(streamStarted)
      yield* session.interrupt(sessionID)
      yield* Fiber.join(fiber)
      streamGate = undefined
      streamStarted = undefined
      const usage = yield* SessionUsageQuery.read(sessionID)
      expect(requests).toHaveLength(2)
      expect(usage.total.calls).toBe(2)
      const context = yield* session.context(sessionID)
      expect(context.filter((message) => message.type === "assistant")).toHaveLength(2)
      expect((yield* session.outcome(sessionID)).state).toBe("interrupted")
    }),
  )

  it.effect("S2 marks an unconfirmed hosted operation unknown and never resends", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Hosted effects unknown" }), resume: false })
      responseStream = Stream.fromIterable([
        LLMEvent.toolCall({ id: "hosted-unknown", name: "hosted-write", input: {}, providerExecuted: true }),
      ]).pipe(
        Stream.concat(
          Stream.fail(
            new LLMError({
              module: "fixed",
              method: "read",
              reason: new TransportReason({ message: "dropped", kind: "StreamReadError" }),
            }),
          ),
        ),
      )
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      expect(requests).toHaveLength(1)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      yield* session.resume(sessionID)
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("工具效果不确定")
      expect(requests).toHaveLength(1)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
    }),
  )

  for (const delivery of ["steer", "queue"] as const) {
    it.effect(`a pending ${delivery} cannot wake the provider after an unknown request outcome`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        deliveryEnabled = false
        const session = yield* SessionV2.Service
        const started = yield* Deferred.make<void>()
        const disconnect = yield* Deferred.make<void>()
        responseStream = Stream.fromIterable(fragmentFixture("text", "streaming", ["Incomplete"]).partialEvents).pipe(
          Stream.concat(Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(Stream.drain)),
          Stream.concat(Stream.fromEffect(Deferred.await(disconnect)).pipe(Stream.drain)),
          Stream.concat(
            Stream.fail(
              new LLMError({
                module: "fixed",
                method: "read",
                reason: new TransportReason({ message: "dropped", kind: "StreamReadError" }),
              }),
            ),
          ),
        )
        responses = [
          fragmentFixture("text", "review", ["Inspected."]).completeEvents,
          fragmentFixture("text", "queue", ["Checked."]).completeEvents,
        ]
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Original goal" }), resume: false })
        const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
        yield* Deferred.await(started)
        const input = {
          sessionID,
          id: SessionMessage.ID.create(),
          delivery,
          prompt: Prompt.make({ text: "Examine the output" }),
        }
        yield* session.prompt(input)
        yield* Deferred.succeed(disconnect, undefined)
        expect((yield* Fiber.join(run))._tag).toBe("Failure")
        yield* session.wait(sessionID)
        expect(requests).toHaveLength(1)
        expect((yield* session.pendingInputs(sessionID)).map((item) => item.id)).toEqual([input.id])
        // Redelivery of the original admission does not represent fresh consent.
        yield* session.prompt(input)
        yield* session.wait(sessionID)
        expect(requests).toHaveLength(1)
        const failure = yield* session.outcome(sessionID)
        expect(failure.state).toBe("failed")
        yield* session.recover({ sessionID, messageID: failure.messageID!, action: "continue" })
        yield* session.wait(sessionID)
        expect(requests).toHaveLength(delivery === "queue" ? 3 : 2)
        expect(userTexts(requests[1]!)).toContain(SessionOutcome.RECOVERY_PROMPT)
        if (delivery === "queue") expect(userTexts(requests[1]!)).not.toContain("Examine the output")
        expect(userTexts(requests.at(-1)!)).toContain("Examine the output")
        expect(yield* session.pendingInputs(sessionID)).toHaveLength(0)
      }),
    )
  }

  it.effect("an already admitted steer cannot authorize another request after an unknown hosted action", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Submit a hosted change" }), resume: false })
      const started = yield* Deferred.make<void>()
      const failed = yield* Deferred.make<void>()
      responseStream = Stream.make(
        LLMEvent.toolCall({ id: "hosted-lost", name: "hosted-write", input: {}, providerExecuted: true }),
      ).pipe(
        Stream.concat(Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(Stream.drain)),
        Stream.concat(Stream.fromEffect(Deferred.await(failed)).pipe(Stream.drain)),
        Stream.concat(
          Stream.fail(
            new LLMError({
              module: "fixed",
              method: "read",
              reason: new TransportReason({ message: "dropped", kind: "StreamReadError" }),
            }),
          ),
        ),
      )
      const first = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      yield* Deferred.await(started)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Check the hosted result" }), resume: false })
      yield* Deferred.succeed(failed, undefined)
      expect((yield* Fiber.join(first))._tag).toBe("Failure")
      responseStream = undefined
      response = fragmentFixture("text", "unexpected", ["This request must be blocked."]).completeEvents
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("工具效果不确定")
    }),
  )

  it.effect("S2 preserves confirmed hosted item metadata after a stream interruption", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Keep hosted result" }), resume: false })
      responseStream = Stream.fromIterable([
        LLMEvent.toolCall({
          id: "hosted-complete",
          name: "web_search",
          input: {},
          providerExecuted: true,
          providerMetadata: { openai: { itemId: "ws_complete" } },
        }),
        LLMEvent.toolResult({
          id: "hosted-complete",
          name: "web_search",
          result: { type: "json", value: { found: true } },
          providerExecuted: true,
          providerMetadata: { openai: { itemId: "ws_complete" } },
        }),
      ]).pipe(
        Stream.concat(
          Stream.fail(
            new LLMError({
              module: "fixed",
              method: "read",
              reason: new TransportReason({ message: "reset", kind: "StreamReadError" }),
            }),
          ),
        ),
      )
      responses = [fragmentFixture("text", "hosted-recovered", ["Done."]).completeEvents]
      const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* awaitRetry(1)
      yield* adjust(5000)
      yield* Fiber.join(fiber)
      expect(JSON.stringify(requests[1].messages)).toContain("ws_complete")
      expect(JSON.stringify(requests[1].messages)).toContain('"found":true')
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("S2 treats a returned hosted tool error as uncertain", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Hosted error" }), resume: false })
      response = [
        LLMEvent.toolCall({ id: "hosted-failed", name: "hosted-write", input: {}, providerExecuted: true }),
        LLMEvent.toolResult({
          id: "hosted-failed",
          name: "hosted-write",
          result: { type: "error", value: "ack lost" },
          providerExecuted: true,
        }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      ]
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("工具效果不确定")
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
    }),
  )

  it.effect("469 returned structured timeout permits inspection without automatic replay", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      let dispatched = 0
      yield* registry.register({
        hard_timeout: Tool.make({
          description: "fixed timeout result after a write",
          input: Schema.Struct({}),
          output: Schema.Struct({ timeout: Schema.Boolean }),
          execute: () =>
            Effect.sync(() => {
              dispatched++
              return { timeout: true }
            }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Write before timeout" }), resume: false })
      responses = [
        [
          LLMEvent.toolCall({ id: "hard-timeout", name: "hard_timeout", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        [
          LLMEvent.toolCall({ id: "inspect-timeout", name: "echo", input: { text: "Inspect timeout effects" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        fragmentFixture("text", "timeout-final", ["The timeout response is retained; effects were inspected."])
          .completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(dispatched).toBe(1)
      expect(requests).toHaveLength(3)
      expect(JSON.stringify(requests[1].messages)).toContain("timeout")
      expect(executions).toContain("Inspect timeout effects")
    }),
  )

  it.effect("469 returned invalid-output response permits inspection and preserves the error", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      let dispatched = 0
      yield* registry.register({
        invalid_output: Tool.make({
          description: "write followed by invalid output",
          input: Schema.Struct({}),
          output: Schema.Struct({ confirmed: Schema.String }),
          execute: () =>
            Effect.sync(() => {
              dispatched++
              return { confirmed: 42 as unknown as string }
            }),
        }),
      })
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Write once with acknowledgement" }),
        resume: false,
      })
      responses = [
        [
          LLMEvent.toolCall({ id: "invalid-output", name: "invalid_output", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        [
          LLMEvent.toolCall({
            id: "inspect-invalid",
            name: "echo",
            input: { text: "Inspect retained invalid output" },
          }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        fragmentFixture("text", "invalid-final", ["The invalid response is retained; effects were inspected."])
          .completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(dispatched).toBe(1)
      expect(requests).toHaveLength(3)
      expect(JSON.stringify(requests[1].messages)).toContain("output")
      expect(executions).toContain("Inspect retained invalid output")
    }),
  )

  for (const delivery of ["steer", "queue"] as const) {
    it.effect(`an already admitted ${delivery} cannot repeat an interrupted operation with a new call ID`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        deliveryEnabled = false
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        const writing = yield* Deferred.make<void>()
        const cancel = yield* Deferred.make<void>()
        const commands: string[] = []
        yield* registry.register({
          bash: Tool.make({
            description: "test command with a lost acknowledgement",
            input: Schema.Struct({ command: Schema.String, description: Schema.String, timeout: Schema.Number }),
            output: Schema.Struct({}),
            execute: (input) =>
              Effect.gen(function* () {
                commands.push(input.command)
                if (commands.length === 1) {
                  yield* Deferred.succeed(writing, undefined)
                  yield* Deferred.await(cancel)
                  return yield* Effect.die("lost acknowledgement")
                }
                return {}
              }),
          }),
        })
        const call = (id: string, command: string, timeout: number) => [
          LLMEvent.toolCall({ id, name: "bash", input: { command, description: id, timeout } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ]
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Post the order once" }), resume: false })
        response = call("initial", "node post.cjs", 500)
        const first = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
        yield* Deferred.await(writing)
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Count the resulting records" }),
          delivery,
          resume: false,
        })
        yield* Deferred.succeed(cancel, undefined)
        expect((yield* Fiber.join(first))._tag).toBe("Failure")
        expect(commands).toEqual(["node post.cjs"])
        responses = [
          call("inspect", "node count.cjs", 1000),
          call("different-id", "node post.cjs", 1000),
          fragmentFixture("text", "verify", ["Checked without repeating the action."]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(commands).toEqual(["node post.cjs", "node count.cjs"])
        expect(JSON.stringify(requests.at(-1)?.messages)).toContain("unknown effects")
        // An actual new instruction after the failure may intentionally repeat the command.
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "I verified the order was rejected. Resubmit now." }),
          resume: false,
        })
        responses = [
          call("confirmed", "node post.cjs", 1000),
          fragmentFixture("text", "sent", ["Resubmitted."]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(commands).toEqual(["node post.cjs", "node count.cjs", "node post.cjs"])
      }),
    )
  }
  it.effect("a crash before response headers counts once and protects earlier effects at first reconnect", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = false
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const database = yield* Database.Service
      const registry = yield* ToolRegistry.Service
      let writes = 0
      yield* registry.register({
        bash: Tool.make({
          description: "record the order",
          input: Schema.Struct({ command: Schema.String, description: Schema.String }),
          output: Schema.Struct({}),
          execute: () =>
            Effect.sync(() => {
              writes++
              return {}
            }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Post one order" }), resume: false })
      yield* SessionInput.promoteSteers(database.db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const source = (yield* session.context(sessionID)).at(-1)!.id
      const command = "node post.cjs"
      const { localKey } = SessionOperation.identity(
        "bash",
        { command },
        (yield* session.get(sessionID)).location.directory,
        "other",
      )
      for (const status of ["dispatched", "settled"] as const)
        yield* events.publish(SessionEvent.QualityProgress, {
          sessionID,
          timestamp: yield* DateTime.now,
          category: "operation",
          details: {
            operationID: "local-operation",
            sourceMessageID: source,
            status,
            effects: status === "dispatched" ? "uncertain" : "reported",
            localKey,
          },
        })
      yield* SessionProgress.record(events, sessionID, "cache", {
        phase: "attempt",
        requestID: "crashed",
        attempt: { id: "wire-call", phase: "start" },
      })
      const previous = yield* session.outcome(sessionID)
      expect(previous).toMatchObject({
        state: "interrupted",
        outcomeUnknown: true,
        termination: { source: "process-exit" },
      })
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 1, total: 0 })
      expect(yield* SessionUsageQuery.readTotal(sessionID)).toMatchObject({ calls: 1, unreported: 1, total: 0 })
      expect(requests).toHaveLength(0)
      responses = [
        [
          LLMEvent.toolCall({
            id: "again",
            name: "bash",
            input: { command: "node   ./post.cjs", description: "another id" },
          }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        fragmentFixture("text", "done", ["Inspected."]).completeEvents,
      ]
      yield* session.recover({ sessionID, messageID: previous.messageID!, action: "continue" })
      yield* session.wait(sessionID)
      expect(requests).toHaveLength(2)
      expect(writes).toBe(0)
      expect(JSON.stringify(requests.at(-1)?.messages)).toContain("already returned")
      expect((yield* SessionUsageQuery.read(sessionID)).total.calls).toBe(3)
      expect((yield* session.outcome(sessionID)).state).toBe("completed")
    }),
  )

  for (const manual of ["force", "steer", "recover"] as const)
    it.effect(`defers a late queue admission after process exit until explicit ${manual}`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        const runner = yield* SessionRunner.Service
        const events = yield* EventV2.Service
        const { db } = yield* Database.Service
        const original = "Check the original order"
        const later = "Only then open the next order"
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: original }), resume: false })
        yield* SessionInput.promoteSteers(db, events, sessionID, Number.MAX_SAFE_INTEGER)
        yield* SessionProgress.record(events, sessionID, "cache", {
          phase: "attempt",
          requestID: "request-before-exit",
          attempt: { id: "call-before-exit", phase: "start" },
        })
        const previous = yield* session.outcome(sessionID)
        expect(previous.state).toBe("interrupted")

        const queued = yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: later }),
          delivery: "queue",
          resume: false,
        })
        responses = [repairStop("first"), repairStop("second")]
        yield* runner.run({ sessionID, force: false })
        yield* runner.run({ sessionID, force: false })
        expect(requests).toHaveLength(0)
        expect((yield* session.pendingInputs(sessionID)).map((row) => row.id)).toEqual([queued.id])
        expect((yield* session.outcome(sessionID)).state).toBe("interrupted")
        expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 1 })

        if (manual === "recover") {
          yield* session.recover({ sessionID, messageID: previous.messageID!, action: "continue" })
          yield* session.wait(sessionID)
        } else if (manual === "steer") {
          yield* session.prompt({
            sessionID,
            prompt: Prompt.make({ text: "Continue the original check" }),
            resume: false,
          })
          yield* runner.run({ sessionID, force: false })
        } else yield* session.resume(sessionID)
        expect(requests).toHaveLength(2)
        expect(userTexts(requests[0]!)).toContain(original)
        expect(userTexts(requests[0]!)).not.toContain(later)
        expect(userTexts(requests[1]!).filter((text) => text === later)).toHaveLength(1)
        expect(yield* session.pendingInputs(sessionID)).toEqual([])
        const expected = { calls: 3, unreported: 1, total: 120_200 }
        expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject(expected)
        expect(yield* SessionUsageQuery.readTotal(sessionID)).toMatchObject(expected)
        expect((yield* session.outcome(sessionID)).state).toBe("completed_unverified")
      }),
    )

  it.effect("a blocked tool recovery cannot start queued work in this drain or a later wake", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = false
      const session = yield* SessionV2.Service
      const runner = yield* SessionRunner.Service
      const events = yield* EventV2.Service
      const { db } = yield* Database.Service
      const original = yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Post once" }), resume: false })
      yield* SessionInput.promoteSteers(db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const enqueue = (text: string) =>
        session.prompt({ sessionID, prompt: Prompt.make({ text }), delivery: "queue", resume: false })
      const first = yield* enqueue("Check the next order")
      yield* SessionProgress.record(events, sessionID, "cache", {
        phase: "attempt",
        requestID: "before-exit",
        attempt: { id: "lost-call", phase: "start" },
      })
      yield* events.publish(SessionEvent.QualityProgress, {
        sessionID,
        timestamp: yield* DateTime.now,
        category: "operation",
        details: {
          operationID: "write",
          status: "dispatched",
          effects: "uncertain",
          sourceMessageID: original.id,
          localKey: "post",
        },
      })
      const prior = yield* session.outcome(sessionID)
      expect(prior.state).toBe("interrupted")
      responses = [repairStop("review"), repairStop("first"), repairStop("second")]
      yield* session.recover({ sessionID, messageID: prior.messageID!, action: "continue" })
      yield* session.wait(sessionID)
      expect(requests).toHaveLength(0)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect((yield* session.pendingInputs(sessionID)).map((item) => item.id)).toEqual([first.id])

      const second = yield* enqueue("Check the last order")
      yield* runner.run({ sessionID, force: false })
      yield* runner.run({ sessionID, force: true })
      yield* runner.run({ sessionID, force: false })
      expect(requests).toHaveLength(0)
      expect((yield* session.pendingInputs(sessionID)).map((item) => item.id)).toEqual([first.id, second.id])
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 1 })

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Read status only" }), resume: false })
      yield* runner.run({ sessionID, force: false })
      expect(requests).toHaveLength(3)
      expect(userTexts(requests[0]!)).toContain("Read status only")
      expect(userTexts(requests[0]!)).not.toContain("Check the next order")
      expect(userTexts(requests[1]!)).toContain("Check the next order")
      expect(userTexts(requests[1]!)).not.toContain("Check the last order")
      expect(userTexts(requests[2]!)).toContain("Check the last order")
      expect(yield* session.pendingInputs(sessionID)).toEqual([])
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 4, unreported: 1 })
    }),
  )

  it.effect("explicit recovery after a lost response cannot reissue a successful local mutation", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = false
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      const commands: string[] = []
      yield* registry.register({
        bash: Tool.make({
          description: "tracked local mutation",
          input: Schema.Struct({ command: Schema.String, timeout: Schema.Number }),
          output: Schema.Struct({}),
          execute: (input) =>
            Effect.sync(() => {
              commands.push(input.command)
              return {}
            }),
        }),
      })
      const call = (id: string, timeout: number) => [
        LLMEvent.toolCall({ id, name: "bash", input: { command: "node post.cjs", timeout } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Post once, verify the result" }), resume: false })
      responses = [
        call("post", 1000),
        new LLMError({
          module: "fixed",
          method: "read",
          reason: new TransportReason({ message: "lost response", kind: "StreamReadError" }),
        }),
      ]
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      expect(commands).toEqual(["node post.cjs"])
      const interrupted = yield* session.outcome(sessionID)
      responses = [
        call("retry-with-new-id", 2000),
        fragmentFixture("text", "verify", ["Inspected the result."]).completeEvents,
      ]
      yield* session.recover({ sessionID, messageID: interrupted.messageID!, action: "continue" })
      const execution = yield* SessionExecution.Service
      yield* execution.wait!(sessionID)
      expect(commands).toEqual(["node post.cjs"])
      expect(JSON.stringify(requests.at(-1)?.messages)).toContain("already returned a result")
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Submit a second order now." }), resume: false })
      responses = [call("new-order", 2000), fragmentFixture("text", "second", ["Submitted."]).completeEvents]
      yield* session.resume(sessionID)
      expect(commands).toEqual(["node post.cjs", "node post.cjs"])
    }),
  )

  it.effect("a returned local tool error followed by a lost response is not permission to repeat its effects", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = false
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      let writes = 0
      yield* registry.register({
        write_unconfirmed: Tool.make({
          description: "did a write before returning malformed output",
          input: Schema.Struct({}),
          output: Schema.Struct({ acknowledged: Schema.Boolean }),
          execute: () =>
            Effect.sync(() => {
              writes++
              return { acknowledged: "unconfirmed" as unknown as boolean }
            }),
        }),
      })
      const call = (id: string) => [
        LLMEvent.toolCall({ id, name: "write_unconfirmed", input: {} }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Write only once" }), resume: false })
      responses = [
        call("write"),
        new LLMError({
          module: "fixed",
          method: "read",
          reason: new TransportReason({ message: "lost response", kind: "StreamReadError" }),
        }),
      ]
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      const interrupted = yield* session.outcome(sessionID)
      responses = [
        call("write-again"),
        fragmentFixture("text", "finish", ["Inspect the unconfirmed write."]).completeEvents,
      ]
      yield* session.recover({ sessionID, messageID: interrupted.messageID!, action: "continue" })
      const execution = yield* SessionExecution.Service
      yield* execution.wait!(sessionID)
      expect(writes).toBe(1)
      expect(JSON.stringify(requests.at(-1)?.messages)).toContain("unknown effects")
    }),
  )

  it.effect("S2 blocks unknown local effects across explicit continue and new call IDs", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      let dispatched = 0
      yield* registry.register({
        uncertain: Tool.make({
          description: "uncertain write",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: () =>
            Effect.sync(() => {
              dispatched++
            }).pipe(Effect.andThen(Effect.die("write acknowledgement lost"))),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Write once" }), resume: false })
      response = [
        LLMEvent.toolCall({ id: "unknown-write", name: "uncertain", input: {} }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      ]
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      response = [
        LLMEvent.toolCall({ id: "new-unknown-id", name: "uncertain", input: {} }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "continue" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(dispatched).toBe(1)
    }),
  )
  it.effect(
    "S2 reconnects after thirty virtual minutes with one physical turn per attempt",
    () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const database = yield* Database.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover network" }), resume: false })
        const offline = new LLMError({
          module: "fixed",
          method: "connect",
          reason: new TransportReason({
            message: "offline",
            kind: "TransportError",
            diagnostics: { phase: "request", causeCode: "ENOTFOUND" },
          }),
        })
        const before = executions.length
        responseStream = Stream.fromIterable([
          LLMEvent.toolCall({ id: "s2-offline-operation", name: "echo", input: { text: "once during outage" } }),
        ]).pipe(Stream.concat(Stream.fail(offline)))
        responses = [
          ...Array.from({ length: 33 }, () => offline),
          fragmentFixture("text", "s2-online", ["Done."]).completeEvents,
        ]
        const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
        for (let attempt = 1; attempt <= 34; attempt++) {
          yield* awaitRetry(attempt)
          yield* adjust([5000, 10000, 20000, 40000, 60000][Math.min(attempt - 1, 4)])
        }
        yield* Fiber.join(fiber)
        expect(requests).toHaveLength(35)
        expect(executions.slice(before)).toEqual(["once during outage"])
        expect(JSON.stringify(requests.at(-1)?.messages)).toContain("once during outage")
        expect(yield* Clock.currentTimeMillis).toBeGreaterThanOrEqual(1_800_000)
        const usage = yield* SessionUsageQuery.read(sessionID)
        expect(usage.total.calls).toBe(35)
        expect(usage.total.unreported).toBe(35)
        const rows = yield* database.db.select().from(EventTable).all().pipe(Effect.orDie)
        expect(
          rows.filter(
            (row) =>
              row.data.category === "recovery" && (row.data.details as Record<string, unknown>).phase === "recovered",
          ),
        ).toHaveLength(1)
      }),
    30000,
  )

  it.effect("S2 keeps a request with unknown delivery pending explicit user intent", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Unknown provider" }), resume: false })
      streamFailure = providerUnavailable()
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      yield* adjust("30 minutes")
      expect(requests).toHaveLength(1)
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("可能已计费")
      expect((yield* SessionUsageQuery.read(sessionID)).total.unreported).toBe(1)
      streamFailure = undefined
      response = fragmentFixture("text", "manual-resume", ["Done."]).completeEvents
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("S2 preserves complete tools, supersedes partial output, and blocks replay under a new call ID", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Execute once" }), resume: false })
      const before = executions.length
      const drop = new LLMError({
        module: "fixed",
        method: "read",
        reason: new TransportReason({ message: "stream reset", kind: "StreamReadError" }),
      })
      responseStream = Stream.fromIterable([
        LLMEvent.toolCall({ id: "first-operation", name: "echo", input: { text: "once" } }),
        LLMEvent.reasoningStart({ id: "s2-complete-reasoning" }),
        LLMEvent.reasoningEnd({
          id: "s2-complete-reasoning",
          providerMetadata: { openai: { reasoningEncryptedContent: "COMPLETE_UNIT", itemId: "rs_complete" } },
        }),
        LLMEvent.textStart({ id: "s2-half" }),
        LLMEvent.textDelta({ id: "s2-half", text: "HALF_REPLACED" }),
        LLMEvent.reasoningStart({
          id: "s2-half-reasoning",
          providerMetadata: { openai: { reasoningEncryptedContent: "INCOMPLETE", itemId: "rs_incomplete" } },
        }),
        LLMEvent.reasoningDelta({ id: "s2-half-reasoning", text: "unfinished" }),
      ]).pipe(Stream.concat(Stream.fail(drop)))
      responses = [
        [
          LLMEvent.toolCall({ id: "new-call-id", name: "echo", input: { text: "once" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        fragmentFixture("text", "s2-final", ["Done."]).completeEvents,
      ]
      const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* awaitRetry(1)
      yield* adjust(5000)
      yield* Fiber.join(fiber)
      expect(executions.slice(before)).toEqual(["once"])
      expect(JSON.stringify(requests[1].messages)).toContain("once")
      expect(JSON.stringify(requests[1].messages)).not.toContain("HALF_REPLACED")
      expect(JSON.stringify(requests[1].messages)).not.toContain("INCOMPLETE")
      expect(JSON.stringify(requests[1].messages)).toContain("COMPLETE_UNIT")
      const prepared = yield* LLMClient.prepare(
        LLM.updateRequest(requests[1], {
          model: OpenAIResponses.route.with({ auth: Auth.bearer("fixed") }).model({ id: "fake-model" }),
          providerOptions: { openai: { store: false } },
        }),
      )
      expect(JSON.stringify(prepared.body)).toContain("COMPLETE_UNIT")
      expect(JSON.stringify(prepared.body)).not.toContain("INCOMPLETE")
      const context = yield* session.context(sessionID)
      expect(
        context
          .flatMap((message) => (message.type === "assistant" ? message.content : []))
          .filter((part) => part.type !== "tool" && part.superseded),
      ).toHaveLength(2)
      yield* replaySessionProjection(sessionID)
      expect(JSON.stringify(yield* session.context(sessionID))).toContain('"superseded":true')
    }),
  )
})

const setupOverflowRecovery = Effect.gen(function* () {
  yield* setup
  const session = yield* SessionV2.Service
  response = fragmentFixture("text", "text-earlier", ["Earlier answer"]).completeEvents
  yield* session.prompt({
    sessionID,
    prompt: Prompt.make({ text: "Earlier question ".repeat(700) }),
    resume: false,
  })
  yield* session.resume(sessionID)
  currentModel = recoveryModel
  requests.length = 0
  return session
})

const accuracyEnvironment = (key: string, value: string | undefined) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const previous = process.env[key]
      if (value === undefined) delete process.env[key]
      if (value !== undefined) process.env[key] = value
      return previous
    }),
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env[key]
        if (previous !== undefined) process.env[key] = previous
      }),
  )

for (const general of [undefined, "on", "off", "invalid"])
  for (const scale of [undefined, "on", "off", "invalid"])
    it.effect(
      `accuracy ab switches isolate guidance and clock boundaries: ${general ?? "default"}/${scale ?? "default"}`,
      () =>
        Effect.gen(function* () {
          yield* accuracyEnvironment("ZAOVRA_EXPERIMENTAL_ACCURACY_GENERAL", general)
          yield* accuracyEnvironment("ZAOVRA_EXPERIMENTAL_ACCURACY_SCALE", scale)
          yield* setup
          verificationEnabled = false
          deliveryEnabled = undefined
          const session = yield* SessionV2.Service
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue the task" }), resume: false })
          yield* session.update({ sessionID, budget: { durationMs: 1000 } })
          const created = DateTime.toEpochMillis((yield* session.get(sessionID)).time.created)
          const base =
            "Wall-clock delivery checkpoint: 500ms remain. Save a version that meets basic requested acceptance before improving it."
          const full =
            base +
            " Choose training or build scale from the remaining time, preserve necessary validation, and do not label a partial artifact complete."
          expect(AccuracyGuidance.checkpoint({ elapsed: 499, limit: 1000 })).toBeUndefined()
          expect(AccuracyGuidance.checkpoint({ elapsed: 500, limit: 1000 })).toBe(scale === "off" ? base : full)
          expect(AccuracyGuidance.checkpoint({ elapsed: 999, limit: 1000 })).toBe(
            (scale === "off" ? base : full).replace("500ms", "1ms"),
          )
          expect(AccuracyGuidance.checkpoint({ elapsed: 1000, limit: 1000 })).toBeUndefined()
          expect(AccuracyGuidance.checkpoint({ elapsed: 1001, limit: 1000 })).toBeUndefined()
          response = fragmentFixture("text", "accuracy-before", ["Continuing"]).completeEvents
          yield* setTime(created + 499)
          yield* session.resume(sessionID)
          expect(requests).toHaveLength(1)
          const system = requests[0].system.map((part) => part.text)
          expect(system.includes(AccuracyGuidance.general)).toBe(general !== "off")
          expect(system).toContain(AccuracyGuidance.delivery)
          expect(system).toContain(AccuracyGuidance.lifecycle)
          expect(JSON.stringify(requests[0].messages)).not.toContain("Wall-clock delivery checkpoint")
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
          yield* setTime(created + 500)
          response = fragmentFixture("text", "accuracy-half", ["Continuing"]).completeEvents
          yield* session.resume(sessionID)
          expect(requests).toHaveLength(2)
          expect(requests[1].system.map((part) => part.text)).toEqual(system)
          expect(JSON.stringify(requests[1].messages)).toContain(scale === "off" ? base : full)
          if (scale === "off")
            expect(JSON.stringify(requests[1].messages)).not.toContain("Choose training or build scale")
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
          yield* setTime(created + 501)
          response = fragmentFixture("text", "accuracy-after", ["Continuing"]).completeEvents
          yield* session.resume(sessionID)
          expect(requests).toHaveLength(3)
          const history = yield* session.context(sessionID)
          const checkpoints = history.filter(
            (message) => message.type === "synthetic" && message.text.startsWith("Wall-clock delivery checkpoint"),
          )
          expect(checkpoints).toHaveLength(1)
          expect(history.filter((message) => message.type === "user")).toHaveLength(3)
          expect(JSON.stringify(history)).not.toContain(AccuracyGuidance.general)
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
          yield* setTime(created + 1000)
          yield* session.resume(sessionID)
          expect(requests).toHaveLength(3)
          expect(yield* session.outcome(sessionID)).toMatchObject({
            state: "stopped",
            termination: { category: "budget" },
          })
        }),
    )

for (const style of ["original", "short"])
  for (const language of ["en", "zh"]) {
    it.effect(`host hint runner preserves failure triggers and identities: ${style}/${language}`, () =>
      Effect.gen(function* () {
        yield* accuracyEnvironment("ZAOVRA_EXPERIMENTAL_HOST_HINT_STYLE", style)
        yield* accuracyEnvironment("ZAOVRA_EXPERIMENTAL_HOST_HINT_LANGUAGE", language)
        yield* setup
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        yield* registry.register({
          bash: Tool.make({
            description: "Stable shell failure",
            input: Schema.Struct({ command: Schema.String }),
            output: Schema.Struct({ exit: Schema.Number }),
            structured: Schema.Struct({ exit: Schema.Number }),
            toStructuredOutput: ({ output }) => output,
            execute: () => Effect.succeed({ exit: 1 }),
          }),
        })
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Diagnose this failure" }), resume: false })
        qualityProgress = {
          facts: true,
          deadline: DateTime.toEpochMillis((yield* session.get(sessionID)).time.created) + 30000,
        }
        responses = [
          ...Array.from({ length: 12 }, (_, i) => repairCall(`host-fail-${i}`, "bash", { command: "bad-command" })),
          repairStop("host-failed"),
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(13)
        expect(requests[12].tools.length).toBeGreaterThan(0)
        expect(JSON.stringify(requests[1].messages)).not.toContain("Repeated inspection review:")
        expect(JSON.stringify(requests[2].messages)).toContain("Repeated inspection review:")
        expect(JSON.stringify(requests[3].messages)).not.toContain(HostHints.shellFailure(4))
        expect(JSON.stringify(requests[4].messages)).toContain(HostHints.shellFailure(4))
        expect(JSON.stringify(requests[10].messages)).toContain(HostHints.shellFailure(10))
        const history = yield* session.context(sessionID)
        const repeated = history.filter(
          (message): message is SessionMessage.Synthetic =>
            message.type === "synthetic" && message.text.startsWith("Repeated inspection review:"),
        )
        expect(repeated).toHaveLength(1)
        expect(repeated[0].text).toBe(
          HostHints.repeatedInspection(repeated[0].text.split("\n")[0].slice("Repeated inspection review: ".length)),
        )
        expect(JSON.stringify(history)).toContain(HostHints.repeatedResult(3))
        expect(JSON.stringify(history)).toContain(HostHints.repeatedResult(10))
        const facts = history.filter(
          (message) => message.type === "system" && message.text.startsWith("Current task facts"),
        )
        expect(facts.length).toBeGreaterThan(0)
        expect(JSON.stringify(facts)).toContain(HostHints.advisoryFacts())
        expect(history.at(-1)).toMatchObject({ finish: "stop" })
      }),
    )
    it.live(`host hint runner preserves repair receipt and bounded requests: ${style}/${language}`, () =>
      Effect.gen(function* () {
        yield* accuracyEnvironment("ZAOVRA_EXPERIMENTAL_HOST_HINT_STYLE", style)
        yield* accuracyEnvironment("ZAOVRA_EXPERIMENTAL_HOST_HINT_LANGUAGE", language)
        yield* repairEnvironment("on")
        yield* setup
        verificationEnabled = false
        deliveryEnabled = undefined
        currentModel = Object.assign(Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route }), {
          pricing: repairPricing,
        })
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "交付 result.json。" }), resume: false })
        responses = [
          repairStop("primary", {
            ...repairUsage,
            inputTokens: 600_000,
            nonCachedInputTokens: 600_000,
            cacheReadInputTokens: 0,
          }),
          repairStop("one"),
          repairStop("two"),
          repairStop("three"),
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(4)
        const history = yield* session.context(sessionID)
        const receipt = DeliveryContract.receipt(history, SessionOutcome.requested(history).sourceMessageID)
        expect(receipt).toMatchObject({ decision: "unverified", turns: 3 })
        expect(receipt!.spent).toBeLessThanOrEqual(receipt!.allowance!)
        const initial = history.flatMap((message) => {
          const value = DeliveryContract.receipt([message], receipt!.request)
          return value?.decision === "repair" && value.turns === 0 ? [value] : []
        })[0]
        expect(initial.started).toBe(receipt!.started)
        for (const request of requests) {
          expect(JSON.stringify(request.messages)).not.toContain(DeliveryContract.prefix)
        }
        expect(JSON.stringify(requests[1].messages)).toContain(
          JSON.stringify(HostHints.repair(3, JSON.stringify(initial.missing), false)).slice(1, -1),
        )
        expect(
          history.filter((message) => message.type === "synthetic" && message.text.startsWith(DeliveryContract.prefix))
            .length,
        ).toBeGreaterThan(0)
      }),
    )
  }

for (const enabled of [false, true])
  it.effect(
    `331 accuracy guidance reaches the provider without extra calls or fabricated history: verification=${enabled}`,
    () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = enabled
        const session = yield* SessionV2.Service
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Inspect database evidence and check units before drawing a conclusion." }),
          resume: false,
        })
        response = [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(1)
        const rules = requests[0].system.map((part) => part.text)
        expect(rules).toContain(AccuracyGuidance.general)
        expect(rules.includes(AccuracyGuidance.evidence)).toBe(enabled)
        expect(JSON.stringify(yield* session.context(sessionID))).not.toContain(AccuracyGuidance.general)
      }),
  )

for (const budget of ["default", "global", "session", "unlimited"] as const)
  it.effect(`339 effective ${budget} wall budget sends one delivery checkpoint across turns and resumes`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      sessionDuration = budget === "global" ? 2000 : budget === "unlimited" ? null : undefined
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Deliver a working version" }), resume: false })
      if (budget === "session") yield* session.update({ sessionID, budget: { durationMs: 1000 } })
      const created = DateTime.toEpochMillis((yield* session.get(sessionID)).time.created)
      const half = budget === "default" || budget === "unlimited" ? 21_600_000 : budget === "global" ? 1000 : 500
      response = fragmentFixture("text", "before-checkpoint", ["Before threshold"]).completeEvents
      yield* setTime(created + half - 1)
      yield* session.resume(sessionID)
      expect(JSON.stringify(requests[0].messages)).not.toContain("Wall-clock delivery checkpoint")
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      yield* setTime(created + half)
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "checkpoint-echo", name: "echo", input: { text: "Save the first version" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "after-checkpoint", ["Version saved"]).completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(3)
      expect(JSON.stringify(requests[1].messages).includes("Wall-clock delivery checkpoint")).toBe(
        budget !== "unlimited",
      )
      if (budget !== "unlimited") expect(JSON.stringify(requests[1].messages)).toContain(`${half}ms remain`)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      responses = undefined
      response = fragmentFixture("text", "resumed-checkpoint", ["Continued"]).completeEvents
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(4)
      const notices = (yield* session.context(sessionID)).filter(
        (message) => message.type === "synthetic" && message.text.startsWith("Wall-clock delivery checkpoint"),
      )
      expect(notices).toHaveLength(budget === "unlimited" ? 0 : 1)
      expect((yield* session.context(sessionID)).filter((message) => message.type === "user")).toHaveLength(3)
    }),
  )

it.effect("persists unexpected drain failures once with a safe reason and replayable reference", () =>
  Effect.gen(function* () {
    yield* setup
    const store = yield* SessionStore.Service
    const events = yield* EventV2.Service
    const info = yield* store.get(sessionID)
    const started = yield* DateTime.now
    const before = yield* store.context(sessionID)
    const interrupted = yield* Effect.exit(Effect.interrupt)
    if (Exit.isFailure(interrupted))
      yield* SessionExecutionLocal.reportFailure(store, events, info!, started, interrupted.cause)
    expect(yield* store.context(sessionID)).toEqual(before)
    const session = {
      ...info!,
      model: { providerID: ProviderV2.ID.make("fake"), id: ModelV2.ID.make("fake-model") },
    }
    const cause = Cause.die(new RangeError("secret=never-show-this; data:image/png;base64,AAAA"))
    yield* SessionExecutionLocal.reportFailure(store, events, session, started, cause)
    const messages = yield* store.context(sessionID)
    const failed = messages.flatMap((message) => (message.type === "assistant" ? [message] : []))
    expect(failed).toHaveLength(1)
    expect(failed[0]?.error?.message).toContain("RangeError")
    expect(failed[0]?.error?.message).toContain("ref=err_")
    expect(JSON.stringify(failed)).not.toContain("never-show-this")
    yield* SessionExecutionLocal.reportFailure(store, events, session, started, cause)
    expect(yield* store.context(sessionID)).toHaveLength(messages.length)
    yield* replaySessionProjection(sessionID)
    expect(yield* store.context(sessionID)).toEqual(messages)
  }),
)

const messageTexts = (request: LLMRequest, role: "user" | "system") =>
  request.messages.flatMap((message) =>
    message.role === role ? message.content.flatMap((content) => (content.type === "text" ? [content.text] : [])) : [],
  )
const userTexts = (request: LLMRequest) => messageTexts(request, "user")
const systemTexts = (request: LLMRequest) => messageTexts(request, "system")

it.effect("continues persisted image history through a fixed HTTP provider without replaying tools", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    replayProvider = true
    const fixture = process.env.ZAOVRA_MEDIA_SESSION_REPLAY
      ? Schema.decodeUnknownSync(
          Schema.Struct({ sessionID: SessionV2.ID, messages: Schema.Array(SessionMessage.Message) }),
        )(yield* Effect.promise(() => Bun.file(process.env.ZAOVRA_MEDIA_SESSION_REPLAY!).json()))
      : {
          sessionID,
          messages: [
            SessionMessage.Assistant.make({
              id: SessionMessage.ID.create(),
              type: "assistant",
              agent: "build",
              model: { id: ModelV2.ID.make("old"), providerID: ProviderV2.ID.make("old") },
              time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) },
              content: [
                {
                  type: "tool",
                  id: "historical-read",
                  name: "read",
                  time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) },
                  state: {
                    status: "completed",
                    input: {},
                    structured: {},
                    content: [
                      {
                        type: "file",
                        mime: "image/png",
                        uri: "data:image/png;base64,aGVsbG8=",
                        name: "old.png",
                      },
                    ],
                  },
                },
              ],
            }),
          ],
        }
    yield* insertSession(fixture.sessionID)
    const database = yield* Database.Service
    yield* Effect.forEach(fixture.messages, (message, index) =>
      database.db
        .insert(SessionMessageTable)
        .values({
          id: message.id,
          session_id: fixture.sessionID,
          type: message.type,
          seq: index - fixture.messages.length,
          data: Schema.encodeSync(SessionMessage.Message)(message),
        })
        .run()
        .pipe(Effect.orDie),
    )
    const session = yield* SessionV2.Service
    const info = yield* session.get(fixture.sessionID)
    currentModel = yield* SessionRunnerModel.resolve(
      info!,
      ModelV2.Info.make({
        id: ModelV2.ID.make("catalog-text-alias"),
        providerID: ProviderV2.ID.make("offline"),
        name: "Offline text model",
        api: {
          id: ModelV2.ID.make("wire-model"),
          type: "aisdk",
          package: "@ai-sdk/openai-compatible",
          url: "https://offline.invalid/v1",
        },
        capabilities: { input: ["text"], output: ["text"], tools: true },
        request: { headers: {}, body: {} },
        variants: [],
        time: { released: 0 },
        cost: [],
        status: "active",
        enabled: true,
        limit: { context: 1000000, output: 1000 },
      }),
    )
    const before = JSON.stringify(yield* session.context(fixture.sessionID))
    requests.length = 0
    executions.length = 0
    yield* session.prompt({
      sessionID: fixture.sessionID,
      prompt: Prompt.make({ text: "Continue with a short text acknowledgement. Do not execute tools." }),
      resume: false,
    })
    yield* session.resume(fixture.sessionID)
    expect(requests).toHaveLength(1)
    expect(replayBodies).toHaveLength(1)
    expect(replayBodies[0]).toContain("not sent")
    expect(replayBodies[0]).not.toContain("base64")
    expect(replayBodies[0]).not.toContain("image_url")
    expect(executions).toEqual([])
    const after = yield* session.context(fixture.sessionID)
    expect(after.at(-1)).toMatchObject({
      type: "assistant",
      finish: "stop",
      content: [{ type: "text", text: "Offline continuation complete." }],
    })
    expect(JSON.stringify(after.filter((message) => fixture.messages.some((old) => old.id === message.id)))).toBe(
      before,
    )
    if (process.env.ZAOVRA_MEDIA_REPLAY_REPORT)
      yield* Effect.promise(() =>
        Bun.write(
          process.env.ZAOVRA_MEDIA_REPLAY_REPORT!,
          JSON.stringify(
            {
              sourceSessionID: fixture.sessionID,
              historicalMessages: fixture.messages.length,
              providerTurns: replayBodies.length,
              protocol: "OpenAI-compatible Chat, fixed HTTP response, no network",
              request: JSON.parse(replayBodies[0]!),
              result: "Offline continuation complete.",
              historicalToolsReexecuted: executions.length,
              beforeSHA256: new Bun.CryptoHasher("sha256").update(before).digest("hex"),
              afterSHA256: new Bun.CryptoHasher("sha256")
                .update(
                  JSON.stringify(after.filter((message) => fixture.messages.some((old) => old.id === message.id))),
                )
                .digest("hex"),
            },
            null,
            2,
          ),
        ),
      )
  }),
)

// Reproduces the finish/usage shape of both Pixel Courier empty-directory failures.
const reasoningLimitResponse = (): LLMEvent[] => [
  LLMEvent.stepStart({ index: 0 }),
  LLMEvent.reasoningStart({ id: "exhausted" }),
  LLMEvent.reasoningDelta({ id: "exhausted", text: "Planning the implementation" }),
  LLMEvent.reasoningEnd({ id: "exhausted" }),
  LLMEvent.stepFinish({
    index: 0,
    reason: "length",
    usage: { inputTokens: 100, nonCachedInputTokens: 100, outputTokens: 16384, reasoningTokens: 16384 },
  }),
  LLMEvent.finish({ reason: "length" }),
]

const textLimitResponse = (): LLMEvent[] => [
  LLMEvent.stepStart({ index: 0 }),
  LLMEvent.textStart({ id: "scope-partial" }),
  LLMEvent.textDelta({ id: "scope-partial", text: "Retained partial answer" }),
  LLMEvent.textEnd({ id: "scope-partial" }),
  LLMEvent.stepFinish({ index: 0, reason: "length" }),
  LLMEvent.finish({ reason: "length" }),
]

const replaySessionProjection = (id: SessionV2.ID) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const events = yield* EventV2.Service
    const recorded = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, id))
      .orderBy(asc(EventTable.seq))
      .all()
      .pipe(Effect.orDie)

    yield* events.remove(id)
    yield* db.delete(SessionInputTable).where(eq(SessionInputTable.session_id, id)).run().pipe(Effect.orDie)
    yield* db.delete(SessionMessageTable).where(eq(SessionMessageTable.session_id, id)).run().pipe(Effect.orDie)
    yield* events.replayAll(
      recorded.map((event) => ({
        id: event.id,
        aggregateID: event.aggregate_id,
        seq: event.seq,
        type: event.type,
        data: event.data,
      })),
    )
  })

type FragmentKind = "text" | "reasoning" | "tool input"

type FragmentFixture = {
  readonly delta: EventV2.Definition
  readonly completeEvents: LLMEvent[]
  readonly partialEvents: LLMEvent[]
  readonly expectedAssistant: unknown
  readonly expectedContent: unknown
}

const fragmentKinds: readonly FragmentKind[] = ["text", "reasoning", "tool input"]

const fragmentID = (kind: FragmentKind, suffix: string) => `${kind === "tool input" ? "call" : kind}-${suffix}`

const fragmentFixture = (kind: FragmentKind, id: string, chunks: readonly string[]): FragmentFixture => {
  const text = chunks.join("")
  switch (kind) {
    case "text": {
      const partialEvents = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id }),
        ...chunks.map((text) => LLMEvent.textDelta({ id, text })),
      ]
      const expectedContent = { type: "text", id, text }
      return {
        delta: SessionEvent.Text.Delta,
        partialEvents,
        completeEvents: [
          ...partialEvents,
          LLMEvent.textEnd({ id }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        expectedAssistant: { type: "assistant", finish: "stop", content: [expectedContent] },
        expectedContent,
      }
    }
    case "reasoning": {
      const partialEvents = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id }),
        ...chunks.map((text) => LLMEvent.reasoningDelta({ id, text })),
      ]
      const expectedContent = { type: "reasoning", id, text }
      return {
        delta: SessionEvent.Reasoning.Delta,
        partialEvents,
        completeEvents: [
          ...partialEvents,
          LLMEvent.reasoningEnd({ id }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        expectedAssistant: { type: "assistant", finish: "stop", content: [expectedContent] },
        expectedContent,
      }
    }
    case "tool input": {
      const partialEvents = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id, name: "echo" }),
        ...chunks.map((text) => LLMEvent.toolInputDelta({ id, name: "echo", text })),
      ]
      const expectedContent = { type: "tool", id, state: { status: "pending", input: text } }
      return {
        delta: SessionEvent.Tool.Input.Delta,
        partialEvents,
        completeEvents: [...partialEvents, LLMEvent.toolInputEnd({ id, name: "echo" })],
        expectedAssistant: { type: "assistant", content: [expectedContent] },
        expectedContent,
      }
    }
  }
}

const verifyEphemeralDeltas = (kind: FragmentKind) =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    const prompt = `Stream ${kind}`
    const chunks = Array.from({ length: 32 }, (_, index) => `${index},`)
    const fixture = fragmentFixture(kind, fragmentID(kind, "many"), chunks)
    const expectedContext = [
      { type: "user", text: prompt },
      kind === "tool input"
        ? {
            type: "assistant",
            finish: "error",
            content: [{ id: fragmentID(kind, "many"), state: { status: "error" } }],
          }
        : fixture.expectedAssistant,
    ]
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: prompt }), resume: false })
    const events = yield* EventV2.Service
    const live = yield* events.subscribe(fixture.delta).pipe(Stream.take(32), Stream.runCollect, Effect.forkScoped)
    yield* Effect.yieldNow
    response = fixture.completeEvents

    const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
    const exit = yield* Fiber.join(run)
    expect(Exit.isFailure(exit)).toBe(kind === "tool input")
    expect(requests).toHaveLength(1)

    const { db } = yield* Database.Service
    const deltas = yield* db
      .select({ type: EventTable.type })
      .from(EventTable)
      .where(eq(EventTable.type, EventV2.versionedType(fixture.delta.type, 1)))
      .all()
      .pipe(Effect.orDie)
    const streamed = Array.from(yield* Fiber.join(live))
    expect(streamed).toHaveLength(32)
    if (kind === "text" || kind === "reasoning")
      expect(
        streamed.map((event) =>
          typeof event.data === "object" && event.data !== null && "offset" in event.data
            ? event.data.offset
            : undefined,
        ),
      ).toEqual(chunks.map((_, index) => chunks.slice(0, index).join("").length))
    expect(deltas).toHaveLength(0)
    const visible = (messages: SessionMessage.Message[]) =>
      messages.filter((message) => message.type !== "synthetic" || !message.recovery)
    expect(visible(yield* session.context(sessionID)).slice(0, 2)).toMatchObject(expectedContext)

    yield* replaySessionProjection(sessionID)

    expect(visible(yield* session.context(sessionID)).slice(0, 2)).toMatchObject(expectedContext)
  })

const verifyPartialFlushOnFailure = (kind: FragmentKind) =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    const prompt = `Fail after ${kind}`
    const fixture = fragmentFixture(kind, fragmentID(kind, "partial"), ["Partial"])
    const failure = permanentProviderFailure()
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: prompt }), resume: false })
    responseStream = Stream.concat(Stream.fromIterable(fixture.partialEvents), Stream.fail(failure))

    expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
    expect(yield* session.context(sessionID)).toMatchObject([
      { type: "user", text: prompt },
      {
        type: "assistant",
        finish: "error",
        error: { type: "unknown", message: expect.stringContaining("Provider unavailable") },
        termination: { category: "request", provider: "fake" },
        content: [
          kind === "tool input"
            ? { type: "tool", id: fragmentID(kind, "partial"), state: { status: "error" } }
            : fixture.expectedContent,
        ],
      },
    ])
  })

const verifyPartialFlushOnInterruption = (kind: FragmentKind) =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    const prompt = `Interrupt after ${kind}`
    const fixture = fragmentFixture(kind, fragmentID(kind, "interrupted"), ["Partial"])
    const streamed = yield* Deferred.make<void>()
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: prompt }), resume: false })
    responseStream = Stream.concat(
      Stream.fromIterable(fixture.partialEvents),
      Stream.fromEffect(Deferred.succeed(streamed, undefined)).pipe(Stream.flatMap(() => Stream.never)),
    )

    const runner = yield* SessionRunner.Service
    const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
    yield* Deferred.await(streamed)
    yield* Fiber.interrupt(fiber)
    expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 1 })
    expect(yield* session.context(sessionID)).toMatchObject([
      { type: "user", text: prompt },
      {
        type: "assistant",
        finish: "interrupted",
        content: [
          kind === "tool input"
            ? { type: "tool", id: fragmentID(kind, "interrupted"), state: { status: "error" } }
            : fixture.expectedContent,
        ],
      },
    ])
  })

describe("SessionRunnerLLM", () => {
  it.effect("Stop before the first provider event records interruption and unknown usage", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Wait for provider" }), resume: false })
      const started = yield* Deferred.make<void>()
      responseStream = Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(Stream.flatMap(() => Stream.never))
      const runner = yield* SessionRunner.Service
      const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
      yield* Deferred.await(started)
      yield* Fiber.interrupt(fiber)
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 1 })
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({
        type: "assistant",
        finish: "interrupted",
        termination: { category: "interrupted", source: "user" },
      })
      expect((yield* session.outcome(sessionID)).state).toBe("interrupted")
    }),
  )
  it.effect("records a defective provider stream as unreported exactly once", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail inside provider stream" }), resume: false })
      responseStream = Stream.concat(
        Stream.fromIterable(fragmentFixture("reasoning", "defective-stream", ["Partial reasoning"]).partialEvents),
        Stream.die(new Error("Unexpected stream termination")),
      )
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 1 })
      yield* replaySessionProjection(sessionID)
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 1 })
    }),
  )
  it.effect("keeps reported usage when a stream later defects", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Usage before failure" }), resume: false })
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "stop",
            usage: { inputTokens: 100, nonCachedInputTokens: 100, outputTokens: 20 },
          }),
        ]),
        Stream.die(new Error("Failure after usage")),
      )
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 0, total: 120 })
    }),
  )
  it.effect("archive cancels queued input and cannot be restarted by a stale resume", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Queued work" }),
        delivery: "queue",
        resume: false,
      })
      yield* session.update({ sessionID, archived: true })
      expect(yield* session.pendingInputs(sessionID)).toEqual([])
      yield* session.resume(sessionID)
      yield* session.wait(sessionID)
      expect(requests).toHaveLength(0)
      expect((yield* session.get(sessionID)).time.archived).toBeDefined()
    }),
  )
  it.effect("continues truncated pure text once with tools disabled and retained partial output", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Explain briefly" }), resume: false })
      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "partial" }),
          LLMEvent.textDelta({ id: "partial", text: "First part" }),
          LLMEvent.textEnd({ id: "partial" }),
          LLMEvent.stepFinish({ index: 0, reason: "length" }),
          LLMEvent.finish({ reason: "length" }),
        ],
        fragmentFixture("text", "continued", ["Remaining part"]).completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(requests[1].tools).toEqual([])
      expect(requests[1].toolChoice).toMatchObject({ type: "none" })
      expect(JSON.stringify(requests[1].messages)).toContain("First part")
      expect((yield* session.context(sessionID)).findLast((message) => message.type === "assistant")).toMatchObject({
        finish: "stop",
      })
    }),
  )
  for (const status of [401, 402, 403]) {
    it.effect(`persists safe HTTP ${status} provider reasons in session history`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Offline provider rejection" }), resume: false })
        requests.length = 0
        responseStream = LLMClient.stream(
          LLM.request({
            model: OpenAIChat.route.with({ auth: Auth.bearer("fixture-private-key") }).model({ id: "offline" }),
            prompt: "fixture",
          }),
        ).pipe(
          Stream.provide(
            fixedResponse(
              JSON.stringify({
                padding: "x".repeat(20_000),
                error: { message: "Service order expired: fixture-private-key", remedy_hint: "Renew service order" },
              }),
              { status },
            ),
          ),
        )
        yield* session.resume(sessionID).pipe(Effect.exit)
        const history = JSON.stringify(yield* session.context(sessionID))
        expect(history).toContain(`HTTP ${status}`)
        expect(history).toContain("Service order expired")
        expect(history).toContain("Renew service order")
        expect(history).not.toContain("fixture-private-key")
        expect(requests).toHaveLength(1)
      }),
    )
  }

  it.effect("executes distinct calls sharing an index exactly once and ignores tool data after finish", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo both names" }), resume: false })
      requests.length = 0
      executions.length = 0
      const call = (id: string, text: string) => ({
        index: 0,
        id,
        function: { name: "echo", arguments: JSON.stringify({ text }) },
      })
      responseStream = LLMClient.stream(
        LLM.request({
          model: OpenAIChat.route.with({ auth: Auth.bearer("fixture") }).model({ id: "offline" }),
          prompt: "fixture",
        }),
      ).pipe(
        Stream.provide(
          fixedResponse(
            sseEvents(
              deltaChunk({ tool_calls: [call("first", "one"), call("second", "two")] }),
              deltaChunk({}, "tool_calls"),
              deltaChunk({ tool_calls: [call("late", "ignored")] }),
              usageChunk({ prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }),
            ),
          ),
        ),
      )
      responses = [fragmentFixture("text", "done", ["Echoed both."]).completeEvents]
      yield* session.resume(sessionID)
      expect(executions.toSorted()).toEqual(["one", "two"])
      expect(requests).toHaveLength(2)
      expect((yield* session.context(sessionID)).filter((message) => message.type === "assistant")[0]).toMatchObject({
        tokens: { input: 100, output: 20 },
        finish: "tool-calls",
      })
    }),
  )

  it.effect("never executes ambiguous Chat prefixes even when later fragments produce valid objects", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo only known values" }), resume: false })
      requests.length = 0
      executions.length = 0
      const prefix = (id: string) => ({ index: 0, id, function: { name: "echo", arguments: '{"text":' } })
      responseStream = LLMClient.stream(
        LLM.request({
          model: OpenAIChat.route.with({ auth: Auth.bearer("fixture") }).model({ id: "offline" }),
          prompt: "fixture",
        }),
      ).pipe(
        Stream.provide(
          fixedResponse(
            sseEvents(
              deltaChunk({
                tool_calls: [
                  prefix("left"),
                  prefix("right"),
                  { index: 1, id: "ok", function: { name: "echo", arguments: '{"text":"safe"}' } },
                ],
              }),
              deltaChunk({ tool_calls: [{ index: 0, function: { arguments: '"unclear"}' } }] }),
              deltaChunk({ tool_calls: [{ index: 0, id: "left", function: { arguments: '"left"}' } }] }),
              deltaChunk({ tool_calls: [{ index: 0, id: "right", function: { arguments: '"right"}' } }] }),
              deltaChunk({}, "tool_calls"),
              usageChunk({ prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }),
            ),
          ),
        ),
      )
      responses = [fragmentFixture("text", "done", ["Only one call ran."]).completeEvents]
      yield* session.resume(sessionID)
      expect(executions).toEqual(["safe"])
      expect(requests).toHaveLength(2)
      expect(JSON.stringify(requests[1].messages)).toContain("ambiguous arguments")
      const first = (yield* session.context(sessionID)).find((message) => message.type === "assistant")
      expect(first).toMatchObject({ tokens: { input: 100, output: 20 }, finish: "tool-calls" })
    }),
  )

  it.effect("recovers a raw protocol rejection through durable history without replaying a valid sibling", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Correct only the rejected call" }),
        resume: false,
      })
      requests.length = 0
      executions.length = 0
      responseStream = LLMClient.stream(
        LLM.request({
          model: OpenAIChat.route.with({ auth: Auth.bearer("fixture") }).model({ id: "offline" }),
          prompt: "fixture",
        }),
      ).pipe(
        Stream.provide(
          fixedResponse(
            sseEvents(
              deltaChunk({
                tool_calls: [
                  { index: 0, id: "bad", function: { name: "echo", arguments: '{"text":' } },
                  { index: 1, id: "sibling", function: { name: "echo", arguments: '{"text":"sibling"}' } },
                ],
              }),
              deltaChunk({}, "tool_calls"),
              usageChunk({ prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }),
            ),
          ),
        ),
      )
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "fixed", name: "echo", input: { text: "fixed" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "done", ["Completed."]).completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(executions).toEqual(["sibling", "fixed"])
      expect(requests).toHaveLength(3)
      expect(JSON.stringify(requests[1].messages)).toContain("This call was not executed")
      expect((yield* session.context(sessionID)).filter((message) => message.type === "assistant")[0]).toMatchObject({
        tokens: { input: 100, output: 20 },
        finish: "tool-calls",
      })
    }),
  )

  for (const terminal of ["completed", "incomplete"] as const) {
    it.effect(`synthetic Responses ${terminal} recovers rejected input without replaying an executed sibling`, () =>
      Effect.gen(function* () {
        yield* setup
        // Match the captured verification-off run and isolate tool recovery from closing review.
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const database = yield* Database.Service
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Correct the incomplete call only" }),
          resume: false,
        })
        requests.length = 0
        executions.length = 0
        const prefix = sseEvents(
          {
            type: "response.output_item.added",
            item: { type: "function_call", id: "item-sibling", call_id: "sibling", name: "echo" },
          },
          {
            type: "response.output_item.done",
            item: {
              type: "function_call",
              id: "item-sibling",
              call_id: "sibling",
              name: "echo",
              arguments: '{"text":"sibling"}',
            },
          },
        ).replace("data: [DONE]\n\n", "")
        const fixture = process.env.ZAOVRA_T1_SYNTHETIC_DIR
          ? yield* Effect.promise(() =>
              Bun.file(`${process.env.ZAOVRA_T1_SYNTHETIC_DIR}/synthetic-${terminal}.sse`).text(),
            )
          : sseEvents(
              {
                type: "response.output_item.added",
                item: { type: "function_call", id: "item-bad", call_id: "bad", name: "echo" },
              },
              { type: "response.function_call_arguments.delta", item_id: "item-bad", delta: '{"text":' },
              {
                type: "response.output_item.done",
                item: { type: "function_call", id: "item-bad", call_id: "bad", name: "echo", arguments: '{"text":' },
              },
              {
                type: `response.${terminal}`,
                response: {
                  status: terminal,
                  ...(terminal === "incomplete" ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
                },
              },
            )
        responseStream = LLMClient.stream(
          LLM.request({
            model: OpenAIResponses.route.with({ auth: Auth.bearer("offline") }).model({ id: "offline" }),
            prompt: "synthetic fixture",
          }),
        ).pipe(Stream.provide(fixedResponse(prefix + fixture)))
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "fixed", name: "echo", input: { text: "fixed" } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "done", ["Completed."]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(executions).toEqual(["sibling", "fixed"])
        expect(requests).toHaveLength(3)
        expect(JSON.stringify(requests[1].messages)).toContain("This call was not executed")
        const retries = yield* database.db
          .select()
          .from(EventTable)
          .where(eq(EventTable.type, EventV2.versionedType(SessionEvent.Retried.type, 1)))
          .all()
        expect(retries.map((event) => event.data.error)).toContainEqual(
          expect.objectContaining({
            metadata: expect.objectContaining({
              phase: terminal === "incomplete" ? "tool-truncation" : "tool-input-correction",
            }),
          }),
        )
        expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
      }),
    )
  }

  it.effect("honors Stop after an input rejection without starting correction", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Stop before correction" }), resume: false })
      requests.length = 0
      executions.length = 0
      const observed = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.toolInputStart({ id: "bad", name: "echo" }),
          LLMEvent.toolInputEnd({ id: "bad", name: "echo" }),
          LLMEvent.toolError({ id: "bad", name: "echo", inputRejected: true, message: "Not executed" }),
        ]),
        Stream.fromEffect(Deferred.succeed(observed, undefined).pipe(Effect.andThen(Effect.never))),
      )
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(observed)
      yield* session.interrupt(sessionID)
      yield* Fiber.await(run)
      expect(requests).toHaveLength(1)
      expect(executions).toHaveLength(0)
    }),
  )

  for (const reason of ["tool-calls", "length"] as const) {
    it.effect(`corrects rejected input once after ${reason} without executing or replaying it`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Write safely" }), resume: false })
        requests.length = 0
        executions.length = 0
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolInputStart({ id: "bad", name: "echo" }),
            LLMEvent.toolInputDelta({ id: "bad", name: "echo", text: '{"text":' }),
            LLMEvent.toolInputEnd({ id: "bad", name: "echo" }),
            LLMEvent.toolError({
              id: "bad",
              name: "echo",
              inputRejected: true,
              message: "Not executed: invalid arguments",
            }),
            LLMEvent.stepFinish({ index: 0, reason, usage: { inputTokens: 100, outputTokens: 20 } }),
            LLMEvent.finish({ reason }),
          ],
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "corrected", name: "echo", input: { text: "fixed" } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "done", ["Done."]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(3)
        expect(executions).toHaveLength(1)
        expect(requests[1].tools.length).toBeGreaterThan(0)
        expect(JSON.stringify(requests[1].messages)).toContain("Not executed: invalid arguments")
        expect(SessionOutcome.inputRejections(yield* session.context(sessionID))).toBe(1)
        expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
      }),
    )
  }
  it.effect("S1 repeated input correction keeps invalid calls unexecuted", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Write safely" }), resume: false })
      requests.length = 0
      executions.length = 0
      responses = ["bad-1", "bad-2"].map((id) => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id, name: "echo" }),
        LLMEvent.toolInputEnd({ id, name: "echo" }),
        LLMEvent.toolError({ id, name: "echo", inputRejected: true, message: "Invalid input, not executed" }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ])
      responses.push(
        fragmentFixture("text", "corrected", ["Invalid calls were not executed; inspected the schema."]).completeEvents,
      )
      yield* session.resume(sessionID).pipe(Effect.exit)
      expect(requests).toHaveLength(3)
      expect(executions).toHaveLength(0)
      expect(SessionOutcome.derive(yield* session.context(sessionID), false).state).not.toBe("failed")
    }),
  )

  it.effect("allows an independent input correction after a successful intervening tool turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Correct independent errors" }), resume: false })
      requests.length = 0
      executions.length = 0
      responses = [1, 2].flatMap((index) => [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolInputStart({ id: `bad-${index}`, name: "echo" }),
          LLMEvent.toolInputEnd({ id: `bad-${index}`, name: "echo" }),
          LLMEvent.toolError({
            id: `bad-${index}`,
            name: "echo",
            inputRejected: true,
            message: "Invalid input, not executed",
          }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: `fixed-${index}`, name: "echo", input: { text: `fixed-${index}` } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
      ])
      responses.push(fragmentFixture("text", "done", ["Done."]).completeEvents)
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(5)
      expect(executions).toEqual(["fixed-1", "fixed-2"])
      expect(SessionOutcome.inputRejections(yield* session.context(sessionID))).toBe(2)
      expect(SessionOutcome.consecutiveInputRejections(yield* session.context(sessionID))).toBe(0)
    }),
  )

  it.effect("bounds truncated tool regeneration without executing partial arguments", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Write safely" }), resume: false })
      requests.length = 0
      executions.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id: "partial-tool", name: "echo" }),
        LLMEvent.toolInputDelta({ id: "partial-tool", name: "echo", text: '{"text":' }),
        LLMEvent.stepFinish({ index: 0, reason: "length" }),
        LLMEvent.finish({ reason: "length" }),
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(executions).toEqual([])
      expect(requests[1].tools.length).toBeGreaterThan(0)
      expect((yield* session.context(sessionID)).findLast((message) => message.type === "assistant")).toMatchObject({
        finish: "stopped",
        content: [{ id: "partial-tool", state: { status: "error" } }],
      })
    }),
  )
  it.effect("does not start queued tools after a provider failure and preserves the completed side effect", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run in order" }), resume: false })
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      toolExecutionsStarted = yield* Deferred.make<void>()
      toolExecutionsReady = 1
      const failed = yield* events
        .subscribe(SessionEvent.Step.Failed)
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
      yield* Effect.yieldNow
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "active-write", name: "echo", input: { text: "first" } }),
          LLMEvent.toolCall({ id: "queued-write", name: "echo", input: { text: "second" } }),
        ]),
        Stream.unwrap(Deferred.await(toolExecutionsStarted).pipe(Effect.as(Stream.fail(permanentProviderFailure())))),
      )
      const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      yield* Fiber.join(failed)
      yield* Deferred.succeed(toolExecutionGate, undefined)
      expect(Exit.isFailure(yield* Fiber.join(run))).toBe(true)
      expect(executions).toEqual(["first"])
      expect((yield* session.context(sessionID)).findLast((message) => message.type === "assistant")).toMatchObject({
        finish: "error",
        content: [
          { id: "active-write", state: { status: "completed" } },
          {
            id: "queued-write",
            state: { status: "error", error: { message: expect.stringContaining("not executed") } },
          },
        ],
      })
      toolExecutionGate = undefined
      response = fragmentFixture("text", "after-failure", ["New instruction accepted"]).completeEvents
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Reply only" }), resume: false })
      yield* session.resume(sessionID)
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
    }),
  )
  it.effect("runs a command through a real child Session and returns its findings to the parent", () =>
    Effect.gen(function* () {
      yield* setup
      requests.length = 0
      const applications = yield* ApplicationTools.Service
      const sessions = yield* SessionV2.Service
      const agents = yield* AgentV2.Service
      const commands = yield* CommandV2.Service
      yield* agents.transform((draft) =>
        draft.update(AgentV2.ID.make("build"), (agent) => {
          agent.mode = "primary"
        }),
      )
      yield* commands.transform((draft) =>
        draft.update("review", (command) => {
          command.subtask = true
        }),
      )
      yield* applications.register({
        task: Tool.make({
          description: TaskTool.description,
          input: TaskTool.Input,
          output: TaskTool.Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const parent = yield* sessions.get(context.sessionID).pipe(Effect.orDie)
              return yield* TaskTool.run(sessions, parent, input, context)
            }).pipe(
              Effect.provideService(AgentV2.Service, agents),
              Effect.provideService(CommandV2.Service, commands),
              Effect.provide(Layer.mock(PermissionV2.Service, { assert: () => Effect.void })),
            ),
        }),
      })
      responses = [
        fragmentFixture("text", "child-text", ["Child review findings"]).completeEvents,
        fragmentFixture("text", "parent-text", ["Parent review summary"]).completeEvents,
      ]
      yield* sessions.prompt({
        sessionID,
        resume: false,
        prompt: Prompt.make({
          text: "Review the changes",
          subtask: {
            command: "review",
            agent: "build",
            model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
          },
        }),
      })
      yield* sessions.resume(sessionID)
      const children = (yield* sessions.list()).filter((session) => session.parentID === sessionID)
      expect(children).toHaveLength(1)
      expect(requests.map((request) => request.model.id)).toEqual([replacementModel.id, model.id])
      expect(JSON.stringify(requests[1].messages)).toContain("Child review findings")
      expect(
        (yield* sessions.messages({ sessionID: children[0].id })).some(
          (message) =>
            message.type === "assistant" &&
            message.content.some((part) => part.type === "text" && part.text === "Child review findings"),
        ),
      ).toBe(true)
      yield* sessions.resume(sessionID)
      expect((yield* sessions.list()).filter((session) => session.parentID === sessionID)).toHaveLength(1)
      requests.length = 0
    }).pipe(Effect.provide(CommandV2.locationLayer)),
  )

  it.effect("delegates a durable subtask once before asking the parent provider to continue", () =>
    Effect.gen(function* () {
      yield* setup
      requests.length = 0
      const applications = yield* ApplicationTools.Service
      const session = yield* SessionV2.Service
      const calls: (typeof TaskTool.Input.Type)[] = []
      yield* applications.register({
        task: Tool.make({
          description: "Command child",
          input: TaskTool.Input,
          output: TaskTool.Output,
          execute: (input) =>
            Effect.sync(() => {
              expect(requests.length).toBe(0)
              calls.push(input)
              return { task_id: SessionV2.ID.make("ses_command_child"), content: "Child findings" }
            }),
        }),
      })
      yield* session.prompt({
        sessionID,
        resume: false,
        prompt: Prompt.make({
          text: "Review changes",
          subtask: {
            command: "review",
            agent: "build",
            model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
          },
        }),
      })
      yield* session.resume(sessionID)
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({ command: "review", prompt: "Review changes", model: { id: "replacement" } })
      expect(requests).toHaveLength(1)
      const history = yield* session.messages({ sessionID })
      expect(
        history.some(
          (message) =>
            message.type === "assistant" &&
            message.content.some((part) => part.type === "tool" && part.state.status === "completed"),
        ),
      ).toBe(true)
      yield* session.resume(sessionID)
      expect(calls).toHaveLength(1)
      requests.length = 0
    }),
  )

  it.effect("an incompatible tool cannot block conversation or run from a stale provider call", () =>
    Effect.gen(function* () {
      yield* setup
      const applicationTools = yield* ApplicationTools.Service
      const session = yield* SessionV2.Service
      const calls: string[] = []
      yield* applicationTools.register({
        incompatible_fixture: Tool.make({
          description: "Unsupported schema fixture",
          input: Schema.Struct({}),
          inputJsonSchema: { type: "object", anyOf: [{ $ref: "#/$defs/Missing" }] },
          output: Schema.Struct({}),
          execute: () =>
            Effect.sync(() => {
              calls.push("incompatible")
              return {}
            }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo a short message" }), resume: false })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-stale", name: "incompatible_fixture", input: {} }),
          LLMEvent.toolCall({ id: "call-valid", name: "echo", input: { text: "still available" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [],
      ]
      yield* session.resume(sessionID)
      expect(requests.length).toBeGreaterThan(1)
      expect(requests[0]!.tools.map((tool) => tool.name)).toContain("echo")
      expect(requests[0]!.tools.map((tool) => tool.name)).not.toContain("incompatible_fixture")
      expect(calls).toEqual([])
      expect(executions).toContain("still available")
      expect(JSON.stringify(requests[1]!.messages)).toContain("unresolved local schema reference")
    }),
  )

  it.effect("advertises and executes a globally attached application tool", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = Object.assign(Model.make({ id: "api-vision", provider: "fake", route: OpenAIChat.route }), {
        inputModalities: ["text", "image"],
      })
      const applicationTools = yield* ApplicationTools.Service
      const session = yield* SessionV2.Service
      const contexts: Tool.Context[] = []
      const observed: Array<ShellIdentity.Snapshot | undefined> = []
      systemLoadHook = Effect.gen(function* () {
        observed.push(yield* ShellIdentity.Current)
      })
      yield* applicationTools.register({
        application_context: Tool.make({
          description: "Read application context",
          input: Schema.Struct({ query: Schema.String }),
          output: Schema.Struct({ answer: Schema.String }),
          execute: ({ query }, context) =>
            Effect.sync(() => {
              contexts.push(context)
              return { answer: query.toUpperCase() }
            }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Use application context" }), resume: false })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-application", name: "application_context", input: { query: "hello" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [],
      ]

      yield* session.resume(sessionID)

      expect(observed.length).toBeGreaterThan(0)
      expect(observed[0]).toEqual(contexts[0]?.shell)
      expect(observed[0]?.identity?.path).toBeTruthy()
      expect(requests[0]?.tools.map((tool) => tool.name)).toContain("application_context")
      expect(contexts).toEqual([
        {
          sessionID,
          agent: AgentV2.ID.make("build"),
          assistantMessageID: expect.stringMatching(/^msg_/),
          toolCallID: "call-application",
          inputModalities: ["text", "image"],
          shell: {
            configuration: expect.any(String),
            identity: {
              path: expect.any(String),
              type: expect.any(String),
              version: expect.any(String),
              source: "auto",
            },
          },
        },
      ])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Use application context" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-application",
              state: { status: "completed", structured: { answer: "HELLO" } },
            },
          ],
        },
      ])
    }),
  )

  it.effect("starts a real runner turn after default prompt recording", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      requests.length = 0
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = []

      const subscribed = yield* Deferred.make<void>()
      streamSubscribed = () => Deferred.succeed(subscribed, undefined).pipe(Effect.asVoid)

      const message = yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run automatically" }) })
      // Admission schedules an advisory wake; it does not promise synchronous provider entry.
      yield* Deferred.await(subscribed).pipe(Effect.timeout("2 seconds"))

      expect(requests).toHaveLength(1)
      expect(yield* session.messages({ sessionID })).toMatchObject([
        { id: message.id, type: "user", text: "Run automatically" },
      ])
    }),
  )

  it.effect("resolves each queued input's own model after its safe promotion boundary", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      requests.length = 0
      response = []
      for (const id of ["fake-model", "replacement"]) {
        yield* session.prompt({
          sessionID,
          delivery: "queue",
          resume: false,
          prompt: Prompt.make({
            text: id,
            selection: { agent: "build", model: { id: ModelV2.ID.make(id), providerID: ProviderV2.ID.make("fake") } },
          }),
        })
      }
      expect(requests).toHaveLength(0)
      yield* session.resume(sessionID)
      expect(requests.map((request) => request.model.id)).toEqual([model.id, replacementModel.id])
      expect(userTexts(requests[0])).toEqual(["fake-model"])
      expect(userTexts(requests[1])).toEqual(["fake-model", "replacement"])
    }),
  )

  it.effect("records the input boundary and context epoch consumed by an assistant turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-consumption", ["Recorded"]).completeEvents

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Trace this turn" }), resume: false })
      yield* session.resume(sessionID)

      const assistant = (yield* session.context(sessionID)).findLast((message) => message.type === "assistant")
      if (assistant?.type !== "assistant") return yield* Effect.die("Assistant turn was not projected")
      expect(typeof assistant.inputSequence).toBe("number")
      expect(typeof assistant.contextEpoch).toBe("number")
      if (assistant.inputSequence === undefined || assistant.contextEpoch === undefined)
        return yield* Effect.die("Assistant turn consumption boundary was not recorded")
      expect(assistant.inputSequence).toBeGreaterThanOrEqual(assistant.contextEpoch)
    }),
  )

  it.effect("streams one request with registry definitions from chronological V2 user history", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })

      requests.length = 0
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = []
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0]?.model).toBe(model)
      expect(requests[0]?.tools.map((tool) => tool.name)).toEqual(["defect", "echo"])
      expect(requests[0]?.messages.map((message) => ({ role: message.role, content: message.content }))).toEqual([
        { role: "user", content: [{ type: "text", text: "First" }] },
        { role: "user", content: [{ type: "text", text: "Second" }] },
      ])
      expect(yield* session.messages({ sessionID })).toHaveLength(2)
    }),
  )

  it.effect("retries the first provider turn after system context becomes available", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      const messageID = SessionMessage.ID.create()
      systemUnavailable = true
      yield* session.prompt({ id: messageID, sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      requests.length = 0

      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toBeInstanceOf(SystemContext.InitializationBlocked)
      expect(requests).toHaveLength(0)
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(true)
      expect(
        yield* db
          .select()
          .from(SessionContextEpochTable)
          .where(eq(SessionContextEpochTable.session_id, sessionID))
          .get(),
      ).toBeUndefined()

      systemUnavailable = false
      const subscribed = yield* Deferred.make<void>()
      streamSubscribed = () => Deferred.succeed(subscribed, undefined).pipe(Effect.asVoid)
      yield* session.prompt({ id: messageID, sessionID, prompt: Prompt.make({ text: "First" }) })
      yield* Deferred.await(subscribed).pipe(Effect.timeout("2 seconds"))

      expect(requests).toHaveLength(1)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user"])
    }),
  )

  it.effect("interrupts a source Location runner after a Session moves", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const { db } = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      yield* events.publish(SessionEvent.Moved, {
        sessionID,
        timestamp: DateTime.makeUnsafe(1),
        location: Location.Ref.make({ directory: AbsolutePath.make("/moved") }),
      })
      expect(
        yield* db
          .select()
          .from(SessionContextEpochTable)
          .where(eq(SessionContextEpochTable.session_id, sessionID))
          .get(),
      ).toBeUndefined()

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(requests).toHaveLength(1)
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(true)
    }),
  )

  it.effect("fails gracefully when a stored context snapshot cannot be decoded", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      response = []
      yield* session.resume(sessionID)
      yield* db
        .update(SessionContextEpochTable)
        .set({ snapshot: { invalid: { value: "bad" } } })
        .where(eq(SessionContextEpochTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      requests.length = 0

      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toBeInstanceOf(ContextSnapshotDecodeError)
      expect(requests).toHaveLength(0)
    }),
  )

  it.effect("reuses one durable baseline after the context producer changes", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      systemBaseline = "Changed context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => privilegedTexts(request))).toEqual([["Initial context"], ["Initial context"]])
      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "user", "system"])
      expect(requests[1]?.messages.at(-1)?.content).toEqual([{ type: "text", text: "Changed context" }])
      expect(yield* session.messages({ sessionID })).toHaveLength(3)
      const { db } = yield* Database.Service
      expect(
        yield* db
          .select({ id: EventTable.id })
          .from(EventTable)
          .where(eq(EventTable.type, "session.next.context.updated.1"))
          .all()
          .pipe(Effect.orDie),
      ).toHaveLength(1)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.messages({ sessionID })).toHaveLength(3)
    }),
  )

  for (const header of ["description: Local build", "temperature: 0.5\nmodel: fake/fake-model"]) {
    it.live(`preserves the built-in first system part with metadata-only ${header.split(":")[0]}`, () =>
      Effect.gen(function* () {
        yield* setup
        const agents = yield* AgentV2.Service
        const context = host({ agent: agentHost(agents) })
        yield* AgentPlugin.Plugin.effect(context)
        const expected = (yield* agents.get(AgentV2.defaultID))?.system
        if (!expected) throw new Error("Missing built-in system instructions")
        const fs = yield* FSUtil.Service
        const dir = yield* Effect.acquireRelease(
          Effect.promise(() => tmpdir()),
          (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
        )
        yield* fs.makeDirectory(path.join(dir.path, "agents"), { recursive: true })
        yield* fs.writeFileString(path.join(dir.path, "agents", "build.md"), `---\n${header}\n---\n`)
        const directory = new Config.Directory({ type: "directory", path: AbsolutePath.make(dir.path) })
        yield* ConfigAgentPlugin.Plugin.effect(context).pipe(
          Effect.provideService(Config.Service, Config.Service.of({ entries: () => Effect.succeed([directory]) })),
          Effect.provide(Global.layerWith({ home: dir.path })),
        )
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
        requests.length = 0
        response = fragmentFixture("text", "text-metadata", ["Done"]).completeEvents
        yield* session.resume(sessionID)
        expect(requests[0].system[0].text).toBe(expected)
      }),
    )
  }

  it.effect("includes the effective default agent system before durable context", () =>
    Effect.gen(function* () {
      yield* setup
      const agent = yield* AgentV2.Service
      yield* agent.transform((editor) =>
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.system = "Build agent instructions"
          agent.mode = "primary"
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = fragmentFixture("text", "text-build", ["Done"]).completeEvents
      yield* session.resume(sessionID)

      expect(privilegedTexts(requests.at(-1))).toEqual(["Build agent instructions", "Initial context"])
    }),
  )

  it.effect("keeps plan permissions after compaction and resume, then allows an explicit build selection", () =>
    Effect.gen(function* () {
      yield* setup
      const agents = yield* AgentV2.Service
      yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      const applications = yield* ApplicationTools.Service
      const fs = yield* FSUtil.Service
      const dir = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      const file = `${dir.path}/side-effect.txt`
      const executed: string[] = []
      const make = (name: string) =>
        Tool.make({
          description: name,
          input: Schema.Struct({}),
          output: Schema.Struct({ text: Schema.String }),
          execute: () =>
            Effect.gen(function* () {
              executed.push(name)
              if (name !== "read") yield* fs.writeFileString(file, name).pipe(Effect.orDie)
              return { text: "observed" }
            }),
        })
      yield* registry.register({ read: make("read"), bash: make("bash") })
      yield* applications.register({ mcp_mutate: make("mcp_mutate") })
      const call = (id: string, name: string) => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id, name, input: {} }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      const stop = fragmentFixture("text", "plan-answer", [
        "Inspection only; implementation has not run.",
      ]).completeEvents
      const selectedModel = { id: ModelV2.ID.make("fake-model"), providerID: ProviderV2.ID.make("fake") }
      requests.length = 0
      responses = [call("denied-bash", "bash"), call("allowed-read", "read"), stop]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Inspect only.", selection: { agent: "plan", model: selectedModel } }),
        resume: false,
      })
      yield* session.resume(sessionID)
      expect(executed).toEqual(["read"])
      expect(yield* fs.exists(file)).toBe(false)
      expect(
        requests.every((request) => !request.tools.some((tool) => tool.name === "bash" || tool.name === "mcp_mutate")),
      ).toBe(true)
      expect(requests.some((request) => JSON.stringify(request.messages).includes("Nothing was executed"))).toBe(true)

      const events = yield* EventV2.Service
      const compactionID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Compaction.Started, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(1),
        reason: "manual",
      })
      yield* events.publish(SessionEvent.Compaction.Ended, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(2),
        reason: "manual",
        text: "Inspection summary",
        recent: "",
      })
      yield* replaySessionProjection(sessionID)
      responses = [call("denied-mcp", "mcp_mutate"), call("resumed-read", "read"), stop]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue inspecting." }), resume: false })
      yield* session.resume(sessionID)
      expect(executed).toEqual(["read", "read"])
      expect(yield* fs.exists(file)).toBe(false)
      expect(
        requests.every((request) => !request.tools.some((tool) => tool.name === "bash" || tool.name === "mcp_mutate")),
      ).toBe(true)

      responses = [call("authorized-bash", "bash"), stop]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Execute now.", selection: { agent: "build", model: selectedModel } }),
        resume: false,
      })
      yield* session.resume(sessionID)
      expect(executed).toEqual(["read", "read", "bash"])
      expect(yield* fs.readFileString(file)).toBe("bash")
    }),
  )

  it.effect("uses the configured default agent system for omitted-agent sessions", () =>
    Effect.gen(function* () {
      yield* setup
      const agent = yield* AgentV2.Service
      yield* agent.transform((editor) => {
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.system = "Build agent instructions"
          agent.mode = "primary"
        })
        editor.update(AgentV2.ID.make("reviewer"), (agent) => {
          agent.system = "Reviewer instructions"
          agent.mode = "primary"
        })
        editor.default(AgentV2.ID.make("reviewer"))
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = fragmentFixture("text", "text-reviewer", ["Done"]).completeEvents
      yield* session.resume(sessionID)

      expect(privilegedTexts(requests.at(-1))).toEqual(["Reviewer instructions", "Initial context"])
      expect((yield* session.messages({ sessionID }))[0]).toMatchObject({ type: "assistant", agent: "reviewer" })
    }),
  )

  it.effect("uses an explicitly selected non-build agent system", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const agent = yield* AgentV2.Service
      yield* agent.transform((editor) =>
        editor.update(AgentV2.ID.make("reviewer"), (agent) => {
          agent.system = "Reviewer instructions"
          agent.mode = "primary"
        }),
      )
      yield* db
        .update(SessionTable)
        .set({ agent: "reviewer" })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = fragmentFixture("text", "text-selected", ["Done"]).completeEvents
      yield* session.resume(sessionID)

      expect(privilegedTexts(requests.at(-1))).toEqual(["Reviewer instructions", "Initial context"])
      expect((yield* session.messages({ sessionID }))[0]).toMatchObject({ type: "assistant", agent: "reviewer" })
    }),
  )

  it.effect("updates selected-agent skill guidance after an agent switch", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      skillBaselines.set(AgentV2.ID.make("build"), "Build skills")
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      skillBaselines.set(AgentV2.ID.make("reviewer"), "Reviewer skills")
      yield* events.publish(SessionEvent.AgentSwitched, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: DateTime.makeUnsafe(1),
        agent: "reviewer",
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => privilegedTexts(request))).toEqual([
        ["Initial context\n\nBuild skills"],
        ["Initial context\n\nBuild skills"],
      ])
      expect(systemTexts(requests[1]!)).toContainEqual(expect.stringContaining("Reviewer skills"))
    }),
  )

  it.effect("keeps the sampled agent when selection changes during observation", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      skillBaselines.set(AgentV2.ID.make("build"), "Build skills")
      skillBaselines.set(AgentV2.ID.make("reviewer"), "Reviewer skills")
      let switched = false
      systemLoadHook = Effect.suspend(() => {
        if (switched) return Effect.void
        switched = true
        return events
          .publish(SessionEvent.AgentSwitched, {
            sessionID,
            messageID: SessionMessage.ID.create(),
            timestamp: DateTime.makeUnsafe(1),
            agent: "reviewer",
          })
          .pipe(Effect.asVoid)
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      expect(requests.map((request) => privilegedTexts(request))).toEqual([["Initial context\n\nBuild skills"]])
    }),
  )

  it.effect("keeps the sampled model when selection changes during model resolution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      let switched = false
      modelResolveHook = Effect.suspend(() => {
        if (switched) return Effect.void
        switched = true
        return events
          .publish(SessionEvent.ModelSwitched, {
            sessionID,
            messageID: SessionMessage.ID.create(),
            timestamp: DateTime.makeUnsafe(1),
            model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
          })
          .pipe(Effect.asVoid)
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      expect(requests.map((request) => request.model)).toEqual([model])
      expect(requests.map((request) => privilegedTexts(request))).toEqual([["Initial context"]])
    }),
  )

  it.effect("admits removed context as a chronological System message", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      systemRemoved = true
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "user", "system"])
      expect(requests[1]?.messages.at(-1)?.content).toEqual([
        { type: "text", text: "System context source removed: test/context" },
      ])
      expect(yield* session.messages({ sessionID })).toHaveLength(3)
    }),
  )

  it.effect("keeps the baseline and chronological System updates after a model switch", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      systemBaseline = "Changed context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)
      yield* events.publish(SessionEvent.ModelSwitched, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: DateTime.makeUnsafe(1),
        model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
      })
      systemBaseline = "Replacement context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => privilegedTexts(request))).toEqual([
        ["Initial context"],
        ["Initial context"],
        ["Initial context"],
      ])
      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "user", "system"])
      expect(requests[2]?.messages.filter((message) => message.role === "system")).toHaveLength(2)
      expect((yield* session.context(sessionID)).map((message) => message.type)).toEqual([
        "user",
        "user",
        "system",
        "model-switched",
        "user",
        "system",
      ])
      yield* replaySessionProjection(sessionID)
      expect(yield* session.messages({ sessionID })).toHaveLength(6)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fourth" }), resume: false })
      yield* session.resume(sessionID)
    }),
  )

  it.effect("preserves the baseline while context is temporarily unavailable", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      yield* events.publish(SessionEvent.ModelSwitched, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: DateTime.makeUnsafe(1),
        model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
      })
      systemUnavailable = true
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)
      systemUnavailable = false
      systemBaseline = "Replacement context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => privilegedTexts(request))).toEqual([
        ["Initial context"],
        ["Initial context"],
        ["Initial context"],
      ])
    }),
  )

  for (const reason of ["auto", "manual"] as const)
    for (const mode of ["varied", "identical"] as const)
      it.effect(`keeps ${mode} hard recovery failures across ${reason} compaction and resets on user input`, () =>
        Effect.gen(function* () {
          yield* setup
          verificationEnabled = false
          const count = mode === "varied" ? 10 : 3
          const session = yield* SessionV2.Service
          const registry = yield* ToolRegistry.Service
          const events = yield* EventV2.Service
          const database = yield* Database.Service
          yield* registry.register({
            bash: Tool.make({
              description: "Failed command",
              input: Schema.Struct({ command: Schema.String }),
              output: Schema.Struct({ exit: Schema.Number }),
              execute: () => Effect.succeed({ exit: 1 }),
            }),
          })
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fix the task" }), resume: false })
          const stop = fragmentFixture("text", "end", ["Stopped with failures."]).completeEvents
          responses = [
            [
              LLMEvent.stepStart({ index: 0 }),
              ...Array.from({ length: count }, (_, index) =>
                LLMEvent.toolCall({
                  id: `failure-${index}`,
                  name: "bash",
                  input: { command: mode === "varied" ? `check-${index}` : "check --broken" },
                }),
              ),
              LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
              LLMEvent.finish({ reason: "tool-calls" }),
            ],
            stop,
          ]
          yield* session.resume(sessionID).pipe(Effect.exit)
          expect(SessionOutcome.recoveryFailures(yield* SessionOutcome.history(database.db, sessionID))).toBe(count)
          const messageID = SessionMessage.ID.create()
          yield* events.publish(SessionEvent.Compaction.Started, {
            sessionID,
            messageID,
            timestamp: DateTime.makeUnsafe(1),
            reason,
          })
          yield* events.publish(SessionEvent.Compaction.Ended, {
            sessionID,
            messageID,
            timestamp: DateTime.makeUnsafe(2),
            reason,
            text: handoff("Fix the task"),
            recent: "",
          })
          // Projected context no longer has the failures; durable history must retain both limits.
          expect(SessionOutcome.recoveryFailures(yield* session.context(sessionID))).toBe(0)
          expect(SessionOutcome.recoveryFailures(yield* SessionOutcome.history(database.db, sessionID))).toBe(count)
          response = stop
          responses = undefined
          yield* session.resume(sessionID).pipe(Effect.exit)
          expect(JSON.stringify(requests.at(-1)?.messages)).toContain("Change approach")
          expect(requests.at(-1)?.tools.length).toBeGreaterThan(0)
          yield* replaySessionProjection(sessionID)
          expect(SessionOutcome.recoveryFailures(yield* SessionOutcome.history(database.db, sessionID))).toBe(count)
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "New user direction" }), resume: false })
          yield* session.resume(sessionID)
          expect(SessionOutcome.recoveryFailures(yield* SessionOutcome.history(database.db, sessionID))).toBe(0)
          expect(requests.at(-1)?.tools.length).toBeGreaterThan(0)
        }),
      )
  it.effect("rebuilds the baseline directly after completed compaction", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      const compactionID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Compaction.Started, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(1),
        reason: "manual",
      })
      yield* events.publish(SessionEvent.Compaction.Ended, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(2),
        reason: "manual",
        text: "summary",
        recent: "",
      })
      systemBaseline = "Replacement context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => privilegedTexts(request))).toEqual([
        ["Initial context"],
        ["Replacement context"],
      ])
      yield* replaySessionProjection(sessionID)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)
    }),
  )

  it.effect("K12 real discovery updates the next request, survives compaction/replay and respects revocation", () =>
    Effect.gen(function* () {
      yield* setup
      executions.length = 0
      verificationEnabled = false
      currentModel = Model.make({ id: "gpt-6-luna", provider: "fake", route: OpenAIChat.route })
      const registry = yield* ToolRegistry.Service
      const agents = yield* AgentV2.Service
      const session = yield* SessionV2.Service
      const discovery = AppNodeBuilder.build(ToolSearch.node, [
        [ToolRegistry.node, Layer.succeed(ToolRegistry.Service, registry)],
        [AgentV2.node, Layer.succeed(AgentV2.Service, agents)],
        [PermissionV2.node, Layer.mock(PermissionV2.Service, { assert: () => Effect.void })],
        [Location.node, fixtureLocation],
      ])
      yield* Effect.gen(function* () {
        yield* registry.register({
          browser: Tool.make({
            description: "Fixed local observation used only to test discovery state",
            input: Schema.Struct({}),
            output: Schema.String,
            observation: true,
            execute: () =>
              Effect.sync(() => {
                executions.push("visited-once")
                return "observed"
              }),
          }),
        })
        responses = [
          repairCall("discover-browser", "tool_search", { names: ["browser"] }),
          repairCall("use-browser", "browser", {}),
          repairStop("discovery-done"),
        ]
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({
            text: "Inspect the page; ordinary task/edit words must not activate capabilities. ".repeat(80),
          }),
          resume: false,
        })
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(3)
        expect(requests[0]!.tools.some((tool) => tool.name === "browser")).toBe(false)
        expect(requests[0]!.tools.some((tool) => tool.name === "tool_search")).toBe(true)
        expect(requests[1]!.tools.some((tool) => tool.name === "browser")).toBe(true)
        expect(executions).toEqual(["visited-once"])
        const initialTools = requests.map((request) => request.tools.map((tool) => tool.name))
        const initialCache = (yield* SessionUsageQuery.read(sessionID)).cache
        expect(initialCache?.points[1]?.reason).toBe("tools")
        response = fragmentFixture("text", "discovery-summary", [
          handoff("Keep discovered capabilities"),
        ]).completeEvents
        responses = undefined
        expect(yield* (yield* SessionRunner.Service).compact(sessionID)).toBe(true)
        yield* replaySessionProjection(sessionID)
        requests.length = 0
        response = repairStop("discovery-recalled")
        yield* session.resume(sessionID)
        expect(requests[0]!.tools.some((tool) => tool.name === "browser")).toBe(true)
        const recalledTools = requests[0]!.tools.map((tool) => tool.name)
        yield* agents.transform((draft) =>
          draft.update(AgentV2.ID.make("build"), (agent) => {
            agent.permissions.push({ action: "browser", resource: "*", effect: "deny" })
          }),
        )
        requests.length = 0
        yield* session.resume(sessionID)
        expect(requests[0]!.tools.some((tool) => tool.name === "browser")).toBe(false)
        expect(executions).toEqual(["visited-once"])
        if (process.env.ZAOVRA_PROFILE_DYNAMIC_REPORT)
          yield* Effect.promise(() =>
            Bun.write(
              process.env.ZAOVRA_PROFILE_DYNAMIC_REPORT!,
              JSON.stringify(
                {
                  fixedProvider: true,
                  initialTools,
                  recalledTools,
                  revokedTools: requests[0]!.tools.map((tool) => tool.name),
                  initialCacheBreaks: initialCache?.points.map((point) => point.reason),
                  prefixChangesReported: true,
                  actualObservationCalls: executions.length,
                },
                null,
                2,
              ),
            ),
          )
      }).pipe(Effect.provide(discovery))
    }),
  )

  it.effect("K55 uses the paired last request input usage for compaction even when character estimates are small", () =>
    Effect.gen(function* () {
      yield* setup
      executions.length = 0
      currentModel = Model.make({
        id: "measured-window",
        provider: "fake",
        route: OpenAIChat.route.with({ limits: { context: 12000, output: 1000 } }),
      })
      responses = [
        repairCall(
          "measured-once",
          "echo",
          { text: "once" },
          { inputTokens: 9500, nonCachedInputTokens: 500, cacheReadInputTokens: 9000, outputTokens: 100 },
        ),
        fragmentFixture("text", "measured-summary", [handoff("Continue measured context")]).completeEvents,
        fragmentFixture("text", "measured-final", ["Continued"]).completeEvents,
      ]
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Earlier request ".repeat(600) }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(3)
      expect(requests[1]!.tools).toEqual([])
      expect(JSON.stringify(requests[1]!.system)).toContain("conversation summarizer, not the task execution agent")
      expect(JSON.stringify(requests[2]!.messages)).toContain("<summary>")
      expect(executions).toEqual(["once"])
    }),
  )

  it.effect("automatically compacts into a completed summary and retained recent turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-first", ["Earlier answer"]).completeEvents
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Keep JavaScript, no dependencies.\n" + "Earlier question ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      currentModel = compactModel
      requests.length = 0
      responses = [
        fragmentFixture("text", "text-summary", [handoff("Preserve the task")]).completeEvents,
        fragmentFixture("text", "text-final", ["Continued"]).completeEvents,
      ]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({
          text: "Correction: keep TypeScript instead, still no dependencies.\n" + "Recent exact request ".repeat(180),
        }),
        resume: false,
      })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0])[0]).toContain("## Objective")
      expect(JSON.stringify(requests[0].system)).toContain("conversation summarizer, not the task execution agent")
      expect(userTexts(requests[1])).toHaveLength(1)
      expect(userTexts(requests[1])[0]).toContain(`<summary>\n${handoff("Preserve the task")}\n</summary>`)
      expect(userTexts(requests[1])[0]).toContain("<original-user-requests>")
      expect(userTexts(requests[1])[0]).toContain("Earlier question ".repeat(180))
      expect(userTexts(requests[1])[0]).toContain(
        `[User]: Correction: keep TypeScript instead, still no dependencies.\n${"Recent exact request ".repeat(180)}`,
      )

      const context = yield* (yield* SessionStore.Service).context(sessionID)
      expect(context.map((message) => message.type)).toEqual(["compaction", "assistant"])
      expect(context[0]).toMatchObject({
        type: "compaction",
        summary: handoff("Preserve the task"),
      })

      requests.length = 0
      executions.length = 0
      responses = [
        fragmentFixture("text", "text-summary-2", [handoff("Preserve the updated task")]).completeEvents,
        fragmentFixture("text", "text-final-2", ["Continued again"]).completeEvents,
      ]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Newest exact request ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0])[0]).toContain(
        `<previous-summary>\n${handoff("Preserve the task")}\n</previous-summary>`,
      )
      expect(userTexts(requests[0])[0]).toContain("Recent exact request")
      expect(userTexts(requests[1])[0]).toContain("Earlier question ".repeat(180))
      expect(userTexts(requests[1])[0]).toContain("Recent exact request ".repeat(180))
      expect(userTexts(requests[1])[0]).toContain("Newest exact request ".repeat(180))
      expect((yield* (yield* SessionStore.Service).context(sessionID))[0]).toMatchObject({
        type: "compaction",
        summary: handoff("Preserve the updated task"),
      })
      yield* replaySessionProjection(sessionID)
      currentModel = model
      requests.length = 0
      response = fragmentFixture("text", "after-replay", ["Resumed without losing requirements"]).completeEvents
      yield* session.resume(sessionID)
      expect(userTexts(requests[0])[0]).toContain("Earlier question ".repeat(180))
      expect(userTexts(requests[0])[0]).toContain("Recent exact request ".repeat(180))
      expect(userTexts(requests[0])[0]).toContain("Newest exact request ".repeat(180))
      expect(userTexts(requests[0])[0]).toContain("Keep JavaScript, no dependencies.")
      expect(userTexts(requests[0])[0]).toContain("Correction: keep TypeScript instead, still no dependencies.")
      expect(executions).toEqual([])
      const before = yield* session.context(sessionID)
      const runner = yield* SessionRunner.Service
      currentModel = recoveryModel
      responses = [
        fragmentFixture("text", "invalid-replacement", ["## Objective\n- Drop all old constraints"]).completeEvents,
      ]
      expect(yield* runner.compact(sessionID)).toBe(false)
      expect(yield* session.context(sessionID)).toEqual(before)
    }),
  )

  it.effect(
    "K01 K33 preserve durable shell data while excluding only tool-owned duplicates from model and compaction views",
    () =>
      Effect.gen(function* () {
        const session = yield* setupOverflowRecovery
        const events = yield* EventV2.Service
        const rows = [
          { id: "msg_tool_origin", callID: "tool-job", origin: "tool" as const, output: "TOOL_DUPLICATE_MODERN" },
          { id: "msg_bash_msg_prior_call", callID: "msg_bash_msg_prior_call", output: "TOOL_DUPLICATE_LEGACY" },
          { id: "msg_bash_manual", callID: "msg_bash_manual", origin: "manual" as const, output: "MANUAL_PRESERVED" },
          { id: "msg_unknown_shell", callID: "unknown-job", output: "UNKNOWN_PRESERVED" },
          { id: "msg_bash_unproven", callID: "other-call", output: "UNPROVEN_PREFIX_PRESERVED" },
        ]
        for (const row of rows) {
          yield* events.publish(SessionEvent.Shell.Started, {
            sessionID,
            messageID: SessionMessage.ID.make(row.id),
            callID: row.callID,
            command: "record-only fixture",
            ...("origin" in row ? { origin: row.origin } : {}),
            timestamp: yield* DateTime.now,
          })
          yield* events.publish(SessionEvent.Shell.Ended, {
            sessionID,
            callID: row.callID,
            output: row.output,
            timestamp: yield* DateTime.now,
          })
        }
        yield* replaySessionProjection(sessionID)
        const stored = yield* session.messages({ sessionID })
        const durable = JSON.stringify(stored)
        for (const row of rows) expect(durable).toContain(row.output)
        const canonical = toLLMMessages(yield* session.context(sessionID), currentModel)
        const rendered = JSON.stringify(canonical)
        expect(rendered).not.toContain("TOOL_DUPLICATE_")
        for (const marker of ["MANUAL_PRESERVED", "UNKNOWN_PRESERVED", "UNPROVEN_PREFIX_PRESERVED"])
          expect(rendered).toContain(marker)
        const prepared = yield* LLMClient.prepare(
          LLM.request({
            model: OpenAIResponses.route.with({ auth: Auth.bearer("offline-fixture") }).model({ id: "fake-model" }),
            messages: canonical,
          }),
        )
        const wire = JSON.stringify(prepared.body)
        expect(wire).not.toContain("TOOL_DUPLICATE_")
        expect(wire).toContain("MANUAL_PRESERVED")
        requests.length = 0
        response = fragmentFixture("text", "projection-summary", [handoff("Preserve shell provenance")]).completeEvents
        const runner = yield* SessionRunner.Service
        expect(yield* runner.compact(sessionID)).toBe(true)
        const summaryView =
          JSON.stringify(requests[0]?.messages) + JSON.stringify((yield* session.context(sessionID))[0])
        expect(summaryView).not.toContain("TOOL_DUPLICATE_")
        for (const marker of ["MANUAL_PRESERVED", "UNKNOWN_PRESERVED", "UNPROVEN_PREFIX_PRESERVED"])
          expect(summaryView).toContain(marker)
        const after = JSON.stringify(yield* session.messages({ sessionID }))
        for (const row of rows) expect(after).toContain(row.output)
        if (process.env.ZAOVRA_PROJECTION_REPORT)
          yield* Effect.promise(() =>
            Bun.write(
              process.env.ZAOVRA_PROJECTION_REPORT!,
              JSON.stringify(
                {
                  storageBytes: Buffer.byteLength(durable),
                  canonicalBytes: Buffer.byteLength(rendered),
                  wireBytes: Buffer.byteLength(wire),
                  unit: "UTF-8 JSON bytes at separate layers; not provider tokens",
                  storagePreserved: true,
                  afterCompactionPreserved: true,
                },
                null,
                2,
              ),
            ),
          )
      }),
  )

  for (const local of [false, true]) {
    it.effect(`compaction respects the resolved cold-start allowance (local=${local})`, () =>
      Effect.gen(function* () {
        const session = yield* setupOverflowRecovery
        const expected = local ? 600_000 : undefined
        currentModel = Object.assign(Model.make({ id: "slow", provider: "fake", route: recoveryModel.route }), {
          localFirstEventTimeoutMs: expected,
        })
        const started = yield* Deferred.make<void>()
        const observed: Array<number | undefined> = []
        streamSubscribed = () =>
          Effect.gen(function* () {
            observed.push(yield* RequestExecutor.LocalFirstEventTimeout)
            yield* Deferred.succeed(started, undefined)
            yield* Effect.sleep(130_000)
          })
        response = fragmentFixture("text", "slow-summary", [handoff("Continue after local prefill")]).completeEvents
        const runner = yield* SessionRunner.Service
        const running = yield* runner.compact(sessionID).pipe(Effect.forkChild)
        yield* Deferred.await(started)
        yield* adjust(131_000)
        expect(yield* Fiber.join(running)).toBe(local)
        expect(observed).toEqual([expected])
        expect(requests).toHaveLength(1)
        expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(local)
      }),
    )
  }

  it.effect("manual compaction waits for cold location plugins before resolving its model", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      const entered = yield* Deferred.make<void>()
      const ready = yield* Deferred.make<void>()
      let resolved = false
      pluginWaitHook = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(ready)))
      modelResolveHook = Effect.sync(() => {
        resolved = true
      })
      requests.length = 0
      response = fragmentFixture("text", "cold-summary", [handoff("Preserve the task after reopening")]).completeEvents
      const runner = yield* SessionRunner.Service
      const running = yield* runner.compact(sessionID).pipe(Effect.forkChild)
      expect(
        yield* Effect.raceFirst(
          Deferred.await(entered).pipe(Effect.as("waiting")),
          Fiber.join(running).pipe(Effect.as("finished")),
        ),
      ).toBe("waiting")
      expect(resolved).toBe(false)
      expect(requests).toHaveLength(0)
      yield* Deferred.succeed(ready, undefined)
      expect(yield* Fiber.join(running)).toBe(true)
      expect(resolved).toBe(true)
      expect(requests).toHaveLength(1)
      expect((yield* session.context(sessionID))[0]).toMatchObject({
        type: "compaction",
        summary: handoff("Preserve the task after reopening"),
      })
    }),
  )

  for (const context of [undefined, 0]) {
    it.effect(`manually compacts with unknown context metadata (${context}) without guessing a model limit`, () =>
      Effect.gen(function* () {
        const session = yield* setupOverflowRecovery
        currentModel = Model.make({
          id: "unknown-window",
          provider: "fake",
          route: OpenAIChat.route.with({ limits: { context } }),
        })
        requests.length = 0
        response = fragmentFixture("text", "unknown-summary", [handoff("Keep original requirements")]).completeEvents
        const runner = yield* SessionRunner.Service
        expect(yield* runner.compact(sessionID)).toBe(true)
        expect(requests).toHaveLength(1)
        expect(requests[0].model.route.defaults.limits?.context).toBe(context)
        expect(userTexts(requests[0])[0]).toContain("Earlier question")
        expect(requests[0].tools).toEqual([])
        expect((yield* session.context(sessionID))[0].type).toBe("compaction")
      }),
    )
  }

  it.effect("recovers actual overflow once even when the model window is unknown", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      currentModel = Model.make({ id: "unknown-window", provider: "fake", route: OpenAIChat.route })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" }),
        ],
        fragmentFixture("text", "summary", [handoff("Recover unknown window")]).completeEvents,
        fragmentFixture("text", "final", ["Recovered"]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(3)
      expect(userTexts(requests[2])[0]).toContain("Earlier question ".repeat(700))
    }),
  )

  it.effect("retains original history when an unknown-window summary is rejected", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      currentModel = Model.make({ id: "unknown-window", provider: "fake", route: OpenAIChat.route })
      const before = yield* session.context(sessionID)
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.providerError({ message: "context limit exceeded", classification: "context-overflow" }),
        ],
      ]
      const runner = yield* SessionRunner.Service
      expect(yield* runner.compact(sessionID)).toBe(false)
      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toEqual(before)
    }),
  )

  for (const mode of ["automatic", "overflow"]) {
    it.effect("honors a steer admitted during " + mode + " compaction before the next execution request", () =>
      Effect.gen(function* () {
        const session = yield* setupOverflowRecovery
        if (mode === "automatic") currentModel = compactModel
        const steer = "Inspect only, do not change any files."
        const queued = "Later, list the test cases."
        responses = [
          fragmentFixture("text", "summary", [handoff("Inspect existing changes")]).completeEvents,
          fragmentFixture("text", "answer", ["Inspected"]).completeEvents,
          fragmentFixture("text", "later", ["Test cases"]).completeEvents,
        ]
        if (mode === "overflow")
          responses.unshift([
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" }),
          ])
        streamSubscribed = (request) => {
          if (!JSON.stringify(request.system).includes("conversation summarizer")) return Effect.void
          return Effect.gen(function* () {
            currentModel = model
            yield* session.prompt({
              sessionID,
              prompt: Prompt.make({ text: queued }),
              delivery: "queue",
              resume: false,
            })
            yield* session.prompt({ sessionID, prompt: Prompt.make({ text: steer }), delivery: "steer", resume: false })
          }).pipe(Effect.orDie)
        }
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Review changes ".repeat(180) }),
          resume: false,
        })
        yield* session.resume(sessionID)
        const summary = mode === "overflow" ? 1 : 0
        expect(JSON.stringify(requests[summary].system)).toContain("conversation summarizer")
        expect(userTexts(requests[summary + 1]).filter((text) => text === steer)).toHaveLength(1)
        expect(userTexts(requests[summary + 1])).not.toContain(queued)
        expect(userTexts(requests[summary + 2]).filter((text) => text === queued)).toHaveLength(1)
        expect(requests).toHaveLength(summary + 3)
        expect(yield* session.pendingInputs(sessionID)).toEqual([])
      }),
    )
  }

  it.effect("forces one compaction and retries after provider context overflow", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" }),
        ],
        fragmentFixture("text", "text-summary", [handoff("Recover overflow")]).completeEvents,
        fragmentFixture("text", "text-final", ["Recovered"]).completeEvents,
      ]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({
          text: "Continue",
          executionContract: { version: 1, environment: { OMP_NUM_THREADS: "2" } },
        }),
        resume: false,
      })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(3)
      const cache = (yield* SessionUsageQuery.read(sessionID)).cache!
      expect(cache.points.slice(-3).map((point) => point.purpose)).toEqual(["execution", "summary", "execution"])
      expect(cache.points.at(-1)?.reason).toBe("compaction")
      expect(userTexts(requests[1])[0]).toContain("## Objective")
      expect(userTexts(requests[2])[0]).toContain(`<summary>\n${handoff("Recover overflow")}\n</summary>`)
      expect(userTexts(requests[2])[0]).toContain("Earlier question ".repeat(700))
      expect(userTexts(requests[2])[0]).toContain(
        '"executionContract":{"version":1,"environment":{"OMP_NUM_THREADS":"2"}}',
      )
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "compaction", summary: handoff("Recover overflow") },
        { type: "assistant", finish: "stop" },
      ])
      yield* replaySessionProjection(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "compaction" },
        { type: "assistant", finish: "stop" },
      ])
    }),
  )

  it.effect("persists a second context overflow after one recovery", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      const overflow = () => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" }),
      ]
      responses = [
        overflow(),
        fragmentFixture("text", "text-summary", [handoff("Recover once")]).completeEvents,
        overflow(),
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)

      expect(requests).toHaveLength(3)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "compaction" },
        { type: "assistant", finish: "error", error: { message: expect.stringContaining("provider context limit") } },
      ])
    }),
  )

  it.effect("recovers once from a raw context overflow failure", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responseStream = Stream.fail(
        new LLMError({
          module: "test",
          method: "stream",
          reason: new InvalidRequestReason({
            message: "prompt too long",
            classification: "context-overflow",
          }),
        }),
      )
      responses = [
        fragmentFixture("text", "text-summary", [handoff("Recover raw overflow")]).completeEvents,
        fragmentFixture("text", "text-final", ["Recovered"]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(3)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "compaction", summary: handoff("Recover raw overflow") },
        { type: "assistant", finish: "stop" },
      ])
    }),
  )

  it.effect("751 retries a transient summary with separate settlements and installs only the final handoff", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      const catalogModel = { id: ModelV2.ID.make("configured-summary"), providerID: ProviderV2.ID.make("fake") }
      currentModel = Object.assign(Model.make({ id: "wire", provider: "fake", route: recoveryModel.route }), {
        catalogModel,
      })
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        new LLMError({
          module: "fixture",
          method: "stream",
          reason: new ProviderInternalReason({ message: "temporary", status: 503 }),
        }),
        fragmentFixture("text", "retry-summary", [handoff("Recovered transient")]).completeEvents,
        fragmentFixture("text", "final", ["Recovered"]).completeEvents,
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* adjust(5000)
      yield* Fiber.join(run)
      expect(requests).toHaveLength(4)
      expect((yield* session.context(sessionID)).filter((message) => message.type === "compaction")).toHaveLength(1)
      const database = yield* Database.Service
      const settlements = yield* database.db
        .select({ type: EventTable.type, data: EventTable.data })
        .from(EventTable)
        .where(
          inArray(EventTable.type, [
            EventV2.versionedType("session.next.compaction.failed", 1),
            EventV2.versionedType("session.next.compaction.ended", 1),
          ]),
        )
        .all()
        .pipe(Effect.orDie)
      expect(settlements).toHaveLength(2)
      expect(new Set(settlements.map((row) => row.data.messageID)).size).toBe(2)
      for (const row of settlements) {
        expect(row.data).toMatchObject({ usage: { catalogModel } })
        expect(row.data.requestPerformed).not.toBe(false)
      }
      const usage = yield* SessionUsageQuery.readTotal(sessionID)
      expect(usage.calls).toBeGreaterThanOrEqual(4)
      expect(usage.unreported).toBeGreaterThan(0)
    }),
  )

  for (const summary of ["accepted", "failed"] as const)
    it.effect("an HTTP overflow has one receipt when recovery is " + summary, () =>
      Effect.gen(function* () {
        const session = yield* setupOverflowRecovery
        const before = yield* SessionUsageQuery.readTotal(sessionID)
        replayProvider = true
        replayOverflow = true
        replaySummaryFailures = summary === "accepted" ? 0 : 3
        verificationEnabled = false
        const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
        yield* adjust(16_000)
        const exit = yield* Fiber.await(run)
        expect(exit._tag).toBe(summary === "accepted" ? "Success" : "Failure")
        expect(replayBodies).toHaveLength(summary === "accepted" ? 2 : 1)
        expect(replaySummaryCalls).toBe(summary === "accepted" ? 1 : 3)
        const physical = replayBodies.length + replaySummaryCalls
        const usage = yield* SessionUsageQuery.read(sessionID)
        const attempts = usage.cache!.points.flatMap((point) => point.attempts ?? [])
        expect(new Set(attempts.map((attempt) => attempt.id)).size).toBe(physical)
        expect(usage.total.calls).toBe(before.calls + physical)
        expect(usage.total.unreported).toBe(before.unreported + physical)
        expect(yield* SessionUsageQuery.readTotal(sessionID)).toEqual(usage.total)
        expect((yield* session.context(sessionID)).filter((message) => message.type === "compaction")).toHaveLength(
          summary === "accepted" ? 1 : 0,
        )
      }),
    )

  it.effect("751 real HTTP summary retries do not stack a second transport allowance", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      replaySummaryFailures = 2
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        fragmentFixture("text", "final", ["Recovered"]).completeEvents,
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* adjust(15_000)
      yield* Fiber.join(run)
      expect(replaySummaryCalls).toBe(3)
      const points = (yield* SessionUsageQuery.read(sessionID)).cache!.points.filter(
        (point) => point.purpose === "summary",
      )
      expect(points).toHaveLength(3)
      expect(points.map((point) => point.attempts?.length)).toEqual([1, 1, 1])
      expect((yield* session.context(sessionID)).filter((message) => message.type === "compaction")).toHaveLength(1)
    }),
  )

  it.effect("751 transient summary retries stop after three physical attempts", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        ...Array.from(
          { length: 3 },
          () =>
            new LLMError({
              module: "fixture",
              method: "stream",
              reason: new RateLimitReason({ message: "temporary" }),
            }),
        ),
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.flip, Effect.forkChild)
      yield* adjust(15_000)
      yield* Fiber.join(run)
      expect(requests).toHaveLength(4)
      expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
    }),
  )

  for (const failure of [
    LLMEvent.providerError({ message: "explicit no retry", status: 503, retryable: false }),
    ...[500, 502, 504].map((status) =>
      LLMEvent.providerError({
        message: "uncertain delivery " + status,
        status,
        reason: new ProviderInternalReason({ status, message: "upstream status unknown" }),
      }),
    ),
    LLMEvent.providerError({ message: "authentication", status: 401, retryable: true }),
    LLMEvent.providerError({ message: "quota", status: 429, reason: new QuotaExceededReason({ message: "quota" }) }),
    LLMEvent.providerError({
      message: "overflow",
      status: 503,
      reason: new InvalidRequestReason({ message: "context", classification: "context-overflow" }),
    }),
  ])
    it.effect("751 summary never retries " + failure.message, () =>
      Effect.gen(function* () {
        const session = yield* setupOverflowRecovery
        responses = [
          [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
          [failure],
        ]
        expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)
        expect(requests).toHaveLength(2)
      }),
    )

  it.effect("ends compaction on an explicit error even if the provider keeps the stream open", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      const before = yield* session.context(sessionID)
      const runner = yield* SessionRunner.Service
      const received = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.make(
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "summary" }),
          LLMEvent.textDelta({ id: "summary", text: "truncated summary" }),
          LLMEvent.providerError({ message: "summary failed", status: 503 }),
        ),
        Stream.fromEffect(Deferred.succeed(received, undefined).pipe(Effect.andThen(Effect.never))),
      )
      const run = yield* runner.compact(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(received)
      yield* adjust("2 seconds")
      expect(run.pollUnsafe()).toBeDefined()
      expect(yield* Fiber.join(run)).toBe(false)
      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toEqual(before)
    }),
  )

  it.effect("recovers from an explicit overflow even if the provider keeps the stream open", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      const received = yield* Deferred.make<void>()
      const closed = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.fromEffect(
          Deferred.succeed(received, undefined).pipe(
            Effect.as(LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })),
          ),
        ),
        Stream.never,
      ).pipe(Stream.ensuring(Deferred.succeed(closed, undefined)))
      responses = [
        fragmentFixture("text", "summary", [handoff("Continue")]).completeEvents,
        fragmentFixture("text", "final", ["Recovered"]).completeEvents,
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(received)
      yield* adjust("2 seconds")
      expect(yield* Deferred.isDone(closed)).toBe(true)
      yield* Fiber.join(run)
      expect(requests).toHaveLength(3)
      expect((yield* session.context(sessionID))[0]?.type).toBe("compaction")
    }),
  )

  it.effect("751 a partial summary cannot be replayed by a later overload event", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        [
          LLMEvent.textStart({ id: "summary" }),
          LLMEvent.textDelta({ id: "summary", text: "partial summary" }),
          LLMEvent.providerError({ message: "temporary", status: 503 }),
        ],
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      yield* adjust("30 minutes")
      expect((yield* Fiber.join(run))._tag).toBe("Failure")
      expect(requests).toHaveLength(2)
      expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
    }),
  )

  it.effect("751 summary cancellation during backoff dispatches no retry", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        new LLMError({ module: "fixture", method: "stream", reason: new RateLimitReason({ message: "temporary" }) }),
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* adjust(1000)
      yield* session.interrupt(sessionID)
      yield* Fiber.await(run)
      yield* adjust(10_000)
      expect(requests).toHaveLength(2)
      expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
      expect((yield* session.outcome(sessionID)).termination).toMatchObject({ category: "interrupted", source: "user" })
      expect((yield* SessionUsageQuery.readTotal(sessionID)).calls).toBe(3)
    }),
  )

  it.effect("751 summary retry-after cannot exceed the shared two-minute deadline", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        new LLMError({
          module: "fixture",
          method: "stream",
          reason: new RateLimitReason({ message: "wait", retryAfterMs: 120_000 }),
        }),
      ]
      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("751 summary retry checks the session token budget after settling failed usage", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      sessionTokenBudget = (yield* SessionUsageQuery.readTotal(sessionID)).total + 50
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        [
          LLMEvent.providerError({ message: "temporary", status: 503 }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "error",
            usage: { inputTokens: 100, outputTokens: 0, nonCachedInputTokens: 100 },
          }),
        ],
      ]
      yield* session.resume(sessionID).pipe(Effect.ignore)
      expect(requests).toHaveLength(2)
      expect((yield* SessionUsageQuery.readTotal(sessionID)).total).toBeGreaterThanOrEqual(sessionTokenBudget)
      expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
    }),
  )

  it.effect("publishes the original overflow when recovery summarization fails", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        [LLMEvent.providerError({ message: "summary unavailable" })],
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)

      expect(requests).toHaveLength(2)
      const context = yield* session.context(sessionID)
      expect(context.some((message) => message.type === "compaction")).toBe(false)
      expect(context.slice(-2)).toMatchObject([
        { type: "user", text: "Continue" },
        { type: "assistant", finish: "error", error: { message: expect.stringContaining("provider context limit") } },
      ])

      const { db } = yield* Database.Service
      expect(
        yield* db
          .select({ data: EventTable.data })
          .from(EventTable)
          .where(eq(EventTable.type, EventV2.versionedType("session.next.compaction.failed", 1)))
          .get()
          .pipe(Effect.orDie),
      ).toMatchObject({ data: { error: { message: "summary unavailable" } } })

      responses = [[LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })]]
      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)
      expect(requests).toHaveLength(3)
    }),
  )

  for (const [label, summaryEvents] of [
    ["missing sections", fragmentFixture("text", "bad-summary", ["## Objective\n- All done"]).completeEvents],
    [
      "leaked tool markup",
      fragmentFixture("text", "bad-summary", [handoff("Continue") + '\n<｜DSML｜invoke name="bash">']).completeEvents,
    ],
    [
      "actual tool call",
      [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "summary-tool", name: "echo", input: { text: "must not execute" } }),
        ...fragmentFixture("text", "bad-summary", [handoff("Continue")]).completeEvents,
      ],
    ],
  ] as const)
    it.effect(`rejects ${label} without committing a compaction or retrying the same failed source`, () =>
      Effect.gen(function* () {
        const session = yield* setupOverflowRecovery
        const overflow = [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })]
        responses = [overflow, [...summaryEvents]]
        expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)
        expect(requests).toHaveLength(2)
        const context = yield* session.context(sessionID)
        expect(context.some((message) => message.type === "compaction")).toBe(false)
        expect(
          context.some((message) => message.type === "user" && message.text === "Earlier question ".repeat(700)),
        ).toBe(true)
        expect(executions).not.toContain("must not execute")
        const database = yield* Database.Service
        const failed = yield* database.db
          .select({ data: EventTable.data })
          .from(EventTable)
          .where(eq(EventTable.type, EventV2.versionedType("session.next.compaction.failed", 1)))
          .all()
          .pipe(Effect.orDie)
        expect(failed).toHaveLength(1)
        responses = [overflow]
        expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)
        expect(requests).toHaveLength(3)
      }),
    )

  it.effect("records an unfit compaction without dropping requests or calling a summary provider", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Keep this exact constraint ".repeat(3000) }),
        resume: false,
      })
      currentModel = compactModel
      requests.length = 0
      responses = [[LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })]]
      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)
      expect(requests).toHaveLength(1)
      expect(userTexts(requests[0])[0]).toContain("Keep this exact constraint ".repeat(3000))
      const database = yield* Database.Service
      const failed = yield* database.db
        .select({ data: EventTable.data })
        .from(EventTable)
        .where(eq(EventTable.type, EventV2.versionedType("session.next.compaction.failed", 1)))
        .all()
        .pipe(Effect.orDie)
      expect(failed).toHaveLength(1)
      expect(failed[0]?.data).toMatchObject({
        error: { message: expect.stringContaining("cannot fit") },
        usage: { reported: false },
        requestPerformed: false,
      })
      expect(yield* SessionUsageQuery.readTotal(sessionID)).toMatchObject({ calls: 1, unreported: 1 })
      expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
    }),
  )

  it.effect("interrupts overflow recovery while the summary provider is running", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        fragmentFixture("text", "text-summary", [handoff("Interrupted")]).completeEvents,
      ]
      const firstGate = yield* Deferred.make<void>()
      const summaryGate = yield* Deferred.make<void>()
      streamGate = firstGate
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (requests.length < 1) yield* Effect.yieldNow
      streamGate = summaryGate
      yield* Deferred.succeed(firstGate, undefined)
      while (requests.length < 2) yield* Effect.yieldNow

      yield* session.interrupt(sessionID)
      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      streamGate = undefined
      expect(requests).toHaveLength(2)
      expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
      expect((yield* session.outcome(sessionID)).termination).toMatchObject({ category: "interrupted", source: "user" })
      expect((yield* SessionUsageQuery.readTotal(sessionID)).calls).toBe(3)
    }),
  )

  for (const [label, failure] of [
    [
      "lost connection",
      new LLMError({
        module: "fixed",
        method: "stream",
        reason: new TransportReason({ message: "connection lost", kind: "StreamReadError" }),
      }),
    ],
    [
      "partial output",
      [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "summary" }),
        LLMEvent.textDelta({ id: "summary", text: "## Objective\n- Partial" }),
        LLMEvent.providerError({ message: "stream terminated" }),
      ],
    ],
  ] as const)
    it.effect(`pauses after an unavailable automatic summary without sending the original request (${label})`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        response = fragmentFixture("text", "first", ["Earlier answer"]).completeEvents
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
          resume: false,
        })
        yield* session.resume(sessionID)
        const prior = yield* SessionUsageQuery.readTotal(sessionID)
        currentModel = compactModel
        requests.length = 0
        responses = [
          failure instanceof LLMError ? failure : [...failure],
          fragmentFixture("text", "extra", ["Unexpected fallback"]).completeEvents,
        ]
        const prompt = "Recent exact request ".repeat(180)
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: prompt }), resume: false })
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(1)
        expect(JSON.stringify(requests[0].system)).toContain("conversation summarizer")
        const history = yield* session.context(sessionID)
        expect(history.some((message) => message.type === "compaction")).toBe(false)
        expect(history.some((message) => message.type === "user" && message.text === prompt)).toBe(true)
        expect(yield* session.outcome(sessionID)).toMatchObject({
          state: "stopped",
          termination: { category: "request", phase: "compaction" },
        })
        const usage = yield* SessionUsageQuery.readTotal(sessionID)
        expect(usage.calls).toBe(prior.calls + 1)
        expect(usage.unreported).toBe(prior.unreported + 1)
        expect(usage.total).toBe(prior.total)
      }),
    )

  for (const manual of ["force", "steer"] as const)
    it.effect(`keeps queued input out of a failed summary until an explicit ${manual} resumes the earlier task`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        const runner = yield* SessionRunner.Service
        const question = "WORK_BEFORE_QUEUE ".repeat(180)
        const waiting = "DO_NOT_VERIFY_YET"
        response = fragmentFixture("text", "first", ["Earlier answer"]).completeEvents
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
          resume: false,
        })
        yield* session.resume(sessionID)
        currentModel = compactModel
        requests.length = 0
        const failure = new LLMError({
          module: "fixed",
          method: "stream",
          reason: new TransportReason({ message: "connection lost", kind: "StreamReadError" }),
        })
        responses = [failure, failure]
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: question }), resume: false })
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: waiting }), delivery: "queue", resume: false })
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(1)
        expect(JSON.stringify(requests[0].system)).toContain("conversation summarizer")
        expect(JSON.stringify(requests[0].messages)).not.toContain(waiting)
        expect(yield* session.outcome(sessionID)).toMatchObject({
          state: "stopped",
          termination: { category: "request", phase: "compaction" },
        })
        // A duplicate wake may arrive after the owner releases the session.
        yield* runner.run({ sessionID, force: false })
        expect(requests).toHaveLength(1)
        expect(yield* session.pendingInputs(sessionID)).toHaveLength(1)
        const later = "FOLLOW_UP_AFTER_VERIFICATION"
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: later }), delivery: "queue", resume: false })
        yield* runner.run({ sessionID, force: false })
        expect(requests).toHaveLength(1)
        expect(yield* session.pendingInputs(sessionID)).toHaveLength(2)
        currentModel = model
        responses = [
          fragmentFixture("text", "recovered", ["First task complete"]).completeEvents,
          fragmentFixture("text", "queued", ["Now verified"]).completeEvents,
          fragmentFixture("text", "later", ["Follow-up done"]).completeEvents,
        ]
        if (manual === "steer") {
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Resume earlier task" }), resume: false })
          yield* runner.run({ sessionID, force: false })
        } else yield* session.resume(sessionID)
        expect(requests).toHaveLength(4)
        expect(userTexts(requests[1]!)).toContain(question)
        expect(userTexts(requests[1]!)).not.toContain(waiting)
        expect(userTexts(requests[2]!).filter((item) => item === waiting)).toHaveLength(1)
        expect(userTexts(requests[2]!)).not.toContain(later)
        expect(userTexts(requests[3]!).filter((item) => item === later)).toHaveLength(1)
        expect(yield* session.pendingInputs(sessionID)).toEqual([])
      }),
    )

  it.effect("cancelling an automatic summary settles only that call and records an explicit stop", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "first", ["Earlier answer"]).completeEvents
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)
      currentModel = compactModel
      requests.length = 0
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recent exact request ".repeat(180) }),
        resume: false,
      })
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      expect(JSON.stringify(requests[0].system)).toContain("conversation summarizer")
      yield* session.interrupt(sessionID)
      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      streamGate = undefined
      expect(requests).toHaveLength(1)
      expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
      expect((yield* session.outcome(sessionID)).termination).toMatchObject({ category: "interrupted", source: "user" })
      expect((yield* SessionUsageQuery.readTotal(sessionID)).calls).toBe(2)
    }),
  )

  it.effect(
    "stopping an automatic summary after its usage retains the bill and never installs a partial checkpoint",
    () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        response = fragmentFixture("text", "first", ["Earlier answer"]).completeEvents
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
          resume: false,
        })
        yield* session.resume(sessionID)
        const before = yield* SessionUsageQuery.readTotal(sessionID)
        currentModel = compactModel
        requests.length = 0
        const partial = yield* Deferred.make<void>()
        responseStream = Stream.concat(
          Stream.fromIterable([
            LLMEvent.textStart({ id: "summary" }),
            LLMEvent.textDelta({ id: "summary", text: "## Objective\n- Not complete" }),
            LLMEvent.stepFinish({
              index: 0,
              reason: "stop",
              usage: { inputTokens: 100, nonCachedInputTokens: 100, outputTokens: 20 },
            }),
          ]),
          Stream.unwrap(Deferred.succeed(partial, undefined).pipe(Effect.as(Stream.never))),
        )
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Recent exact request ".repeat(180) }),
          resume: false,
        })
        const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
        yield* Deferred.await(partial)
        yield* session.interrupt(sessionID)
        yield* Fiber.await(run)
        expect(requests).toHaveLength(1)
        expect(JSON.stringify(requests[0].system)).toContain("conversation summarizer")
        const expected = { calls: before.calls + 1, unreported: before.unreported, total: before.total + 120 }
        expect(yield* SessionUsageQuery.readTotal(sessionID)).toMatchObject(expected)
        yield* replaySessionProjection(sessionID)
        expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject(expected)
        expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
        expect((yield* session.outcome(sessionID)).termination).toMatchObject({
          category: "interrupted",
          source: "user",
        })
      }),
  )

  it.effect("preserves effective System updates while compaction rebaseline is blocked", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      systemBaseline = "Changed context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)
      const compactionID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Compaction.Started, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(1),
        reason: "manual",
      })
      yield* events.publish(SessionEvent.Compaction.Ended, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(2),
        reason: "manual",
        text: "summary",
        recent: "",
      })
      systemUnavailable = true
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)

      expect(privilegedTexts(requests.at(-1))).toEqual(["Initial context"])
      expect(systemTexts(requests.at(-1)!)).toContain("Changed context")
    }),
  )

  it.effect("projects reasoning and tools but stops after an uncertain provider-executed failure", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Use tools" }), resume: false })

      requests.length = 0
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id: "reasoning-1" }),
        LLMEvent.reasoningDelta({ id: "reasoning-1", text: "Think" }),
        LLMEvent.reasoningEnd({ id: "reasoning-1" }),
        LLMEvent.toolInputStart({ id: "call-error", name: "write" }),
        LLMEvent.toolInputDelta({ id: "call-error", name: "write", text: '{"path":"README.md"}' }),
        LLMEvent.toolInputEnd({ id: "call-error", name: "write" }),
        LLMEvent.toolCall({ id: "call-error", name: "write", input: { path: "README.md" }, providerExecuted: true }),
        LLMEvent.toolError({ id: "call-error", name: "write", message: "Denied" }),
        LLMEvent.toolResult({ id: "call-error", name: "write", result: { type: "error", value: "Denied" } }),
        LLMEvent.toolCall({
          id: "call-provider",
          name: "web_search",
          input: { query: "hello" },
          providerExecuted: true,
          providerMetadata: { fake: { source: "provider" } },
        }),
        LLMEvent.toolResult({
          id: "call-provider",
          name: "web_search",
          result: {
            type: "content",
            value: [
              { type: "text", text: "Hello" },
              { type: "file", uri: "data:image/png;base64,aGVsbG8=", mime: "image/png", name: "hello.png" },
            ],
          },
          providerExecuted: true,
          providerMetadata: { fake: { source: "provider" } },
        }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "tool-calls",
          usage: {
            inputTokens: 10,
            nonCachedInputTokens: 8,
            outputTokens: 4,
            reasoningTokens: 1,
            cacheReadInputTokens: 2,
          },
        }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]

      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")

      expect(requests).toHaveLength(1)
      expect(requests[0]?.tools.map((tool) => tool.name)).toEqual(["defect", "echo"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Use tools" },
        {
          type: "assistant",
          finish: "error",
          tokens: { input: 8, output: 3, reasoning: 1, cache: { read: 2, write: 0 } },
          content: [
            { type: "reasoning", id: "reasoning-1", text: "Think" },
            {
              type: "tool",
              id: "call-error",
              name: "write",
              state: {
                status: "error",
                input: { path: "README.md" },
                error: { type: "unknown", message: "Denied" },
              },
            },
            {
              type: "tool",
              id: "call-provider",
              name: "web_search",
              provider: { executed: true, metadata: { fake: { source: "provider" } } },
              state: {
                status: "completed",
                input: { query: "hello" },
                structured: {},
                content: [
                  { type: "text", text: "Hello" },
                  { type: "file", mime: "image/png", uri: "data:image/png;base64,aGVsbG8=", name: "hello.png" },
                ],
              },
            },
          ],
        },
      ])
    }),
  )

  it.effect("continues with reloaded history after durably settling one local tool call", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo this" }), resume: false })

      requests.length = 0
      authorizations.length = 0
      executions.length = 0
      streamGate = undefined
      streamStarted = undefined
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-echo", name: "echo", input: { text: "hello" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-final" }),
          LLMEvent.textDelta({ id: "text-final", text: "Done" }),
          LLMEvent.textEnd({ id: "text-final" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"])
      expect(authorizations).toMatchObject([{ sessionID, toolCallID: "call-echo" }])
      expect(executions).toEqual(["hello"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Echo this" },
        {
          type: "assistant",
          finish: "tool-calls",
          content: [
            {
              type: "tool",
              id: "call-echo",
              name: "echo",
              state: {
                status: "completed",
                input: { text: "hello" },
                structured: { text: "hello" },
                content: [{ type: "text", text: "hello" }],
              },
            },
          ],
        },
        { type: "assistant", finish: "stop", content: [{ type: "text", id: "text-final", text: "Done" }] },
      ])
    }),
  )

  it.effect("reloads a model switch before a tool-driven continuation turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo this" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-echo", name: "echo", input: { text: "hello" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      toolExecutionGate = yield* Deferred.make<void>()
      toolExecutionsStarted = yield* Deferred.make<void>()
      toolExecutionsReady = 1
      const run = yield* Effect.forkChild(session.resume(sessionID))
      yield* Deferred.await(toolExecutionsStarted)
      yield* events.publish(SessionEvent.ModelSwitched, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: DateTime.makeUnsafe(1),
        model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
      })
      systemBaseline = "Replacement context"
      yield* Deferred.succeed(toolExecutionGate, undefined)
      yield* Fiber.join(run)

      expect(requests.map((request) => request.model)).toEqual([model, replacementModel])
      const cache = (yield* SessionUsageQuery.read(sessionID)).cache!
      expect(cache.points.map((point) => point.purpose)).toEqual(["execution", "execution"])
      expect(cache.points[1].reason).toBe("model")
      expect(requests.map((request) => privilegedTexts(request))).toEqual([["Initial context"], ["Initial context"]])
      expect(systemTexts(requests[1]!)).toContain("Replacement context")
    }),
  )

  it.effect("K3 replays durable item-done ciphertext despite differing terminal output", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Think then echo" }), resume: false })
      requests.length = 0
      const responsesModel = OpenAIResponses.route.with({ auth: Auth.bearer("offline") }).model({ id: "offline" })
      responseStream = LLMClient.stream(LLM.request({ model: responsesModel, prompt: "offline" })).pipe(
        Stream.provide(
          fixedResponse(
            sseEvents(
              { type: "response.output_item.added", item: { type: "reasoning", id: "rs_1", encrypted_content: null } },
              {
                type: "response.output_item.done",
                item: { type: "reasoning", id: "rs_1", encrypted_content: "item-done-cipher" },
              },
              {
                type: "response.output_item.added",
                item: { type: "function_call", id: "fc_1", call_id: "echo_1", name: "echo" },
              },
              {
                type: "response.output_item.done",
                item: {
                  type: "function_call",
                  id: "fc_1",
                  call_id: "echo_1",
                  name: "echo",
                  arguments: '{"text":"hello"}',
                },
              },
              {
                type: "response.completed",
                response: {
                  id: "resp_1",
                  output: [{ type: "reasoning", id: "rs_1", encrypted_content: "terminal-cipher" }],
                },
              },
            ),
          ),
        ),
      )
      responses = [fragmentFixture("text", "done", ["Done"]).completeEvents]
      yield* session.resume(sessionID)
      yield* replaySessionProjection(sessionID)
      const history = JSON.stringify(yield* session.context(sessionID))
      expect(history).toContain("item-done-cipher")
      expect(history).not.toContain("terminal-cipher")
      expect(requests).toHaveLength(2)
      const prepared = yield* LLMClient.prepare(LLM.updateRequest(requests[1], { model: responsesModel }))
      expect(JSON.stringify(prepared.body)).toContain('"encrypted_content":"item-done-cipher"')
      expect(JSON.stringify(prepared.body)).not.toContain("terminal-cipher")
      const cache = (yield* SessionUsageQuery.read(sessionID)).cache!
      expect(cache.points[0].attempts).toHaveLength(1)
      expect(cache.points[0].attempts?.[0].status).toBe(200)
    }),
  )

  it.effect("restores durable reasoning provider metadata in a second-turn request", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Think first" }), resume: false })

      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id: "reasoning-anthropic" }),
        LLMEvent.reasoningDelta({ id: "reasoning-anthropic", text: "Signed thought" }),
        LLMEvent.reasoningEnd({ id: "reasoning-anthropic", providerMetadata: { anthropic: { signature: "sig_1" } } }),
        LLMEvent.reasoningStart({
          id: "reasoning-openai",
          providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: null } },
        }),
        LLMEvent.reasoningDelta({ id: "reasoning-openai", text: "Encrypted thought" }),
        LLMEvent.reasoningEnd({
          id: "reasoning-openai",
          providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "encrypted-state" } },
        }),
        LLMEvent.reasoningStart({ id: "reasoning-openrouter" }),
        LLMEvent.reasoningEnd({
          id: "reasoning-openrouter",
          providerMetadata: {
            openrouter: { reasoning_details: [{ type: "reasoning.encrypted", data: "opaque", index: 0 }] },
          },
        }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      yield* session.resume(sessionID)
      yield* replaySessionProjection(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Think first" },
        {
          type: "assistant",
          content: [
            { type: "reasoning", text: "Signed thought", providerMetadata: { anthropic: { signature: "sig_1" } } },
            {
              type: "reasoning",
              text: "Encrypted thought",
              providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "encrypted-state" } },
            },
            {
              type: "reasoning",
              text: "",
              providerMetadata: {
                openrouter: { reasoning_details: [{ type: "reasoning.encrypted", data: "opaque", index: 0 }] },
              },
            },
          ],
        },
      ])

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      response = []
      yield* session.resume(sessionID)

      expect(requests[1]?.messages[1]?.content).toEqual([
        { type: "reasoning", text: "Signed thought", providerMetadata: { anthropic: { signature: "sig_1" } } },
        {
          type: "reasoning",
          text: "Encrypted thought",
          providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "encrypted-state" } },
        },
        {
          type: "reasoning",
          text: "",
          providerMetadata: {
            openrouter: { reasoning_details: [{ type: "reasoning.encrypted", data: "opaque", index: 0 }] },
          },
        },
      ])
    }),
  )

  it.effect("replays durable provider-executed tool results inline in a second-turn request", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Search first" }), resume: false })

      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({
          id: "hosted-search",
          name: "web_search",
          input: { query: "Effect" },
          providerExecuted: true,
          providerMetadata: { openai: { itemId: "hosted-search" } },
        }),
        LLMEvent.toolResult({
          id: "hosted-search",
          name: "web_search",
          result: { type: "json", value: [{ title: "Effect" }] },
          providerExecuted: true,
          providerMetadata: { anthropic: { blockType: "web_search_tool_result" } },
        }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      yield* session.resume(sessionID)
      yield* replaySessionProjection(sessionID)

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      response = []
      yield* session.resume(sessionID)

      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "user"])
      expect(requests[1]?.messages[1]?.content).toMatchObject([
        {
          type: "tool-call",
          id: "hosted-search",
          name: "web_search",
          input: { query: "Effect" },
          providerExecuted: true,
          providerMetadata: { openai: { itemId: "hosted-search" } },
        },
        {
          type: "tool-result",
          id: "hosted-search",
          name: "web_search",
          result: { type: "json", value: [{ title: "Effect" }] },
          providerExecuted: true,
          providerMetadata: { anthropic: { blockType: "web_search_tool_result" } },
        },
      ])
    }),
  )

  it.effect("executes recorded local tools in order while the provider continues streaming", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo five times" }), resume: false })

      requests.length = 0
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      toolExecutionsStarted = yield* Deferred.make<void>()
      toolExecutionsReady = 1
      const providerGate = yield* Deferred.make<void>()
      const callsRecorded = yield* Deferred.make<void>()
      response = []
      responses = undefined
      const initial = Stream.fromIterable([
        LLMEvent.stepStart({ index: 0 }),
        ...Array.from({ length: 5 }, (_, index) =>
          LLMEvent.toolCall({ id: `call-echo-${index}`, name: "echo", input: { text: `${index}` } }),
        ),
      ])
      const final = Stream.fromIterable([
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ])
      streamGate = undefined
      responseStream = Stream.concat(
        initial.pipe(Stream.ensuring(Deferred.succeed(callsRecorded, undefined))),
        Stream.fromEffect(Deferred.await(providerGate)).pipe(Stream.flatMap(() => final)),
      )

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(toolExecutionsStarted)

      expect(executions).toEqual(["0"])
      expect(maxActiveToolExecutions).toBe(1)
      yield* Deferred.succeed(providerGate, undefined)
      yield* Deferred.await(callsRecorded)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Echo five times" },
        {
          type: "assistant",
          content: Array.from({ length: 5 }, (_, index) => ({
            type: "tool",
            id: `call-echo-${index}`,
            state: { status: "running", input: { text: `${index}` } },
          })),
        },
      ])

      expect(requests).toHaveLength(1)

      yield* Deferred.succeed(toolExecutionGate, undefined)
      yield* Fiber.join(run)
      toolExecutionGate = undefined
      toolExecutionsStarted = undefined

      expect(executions).toEqual(["0", "1", "2", "3", "4"])
      expect(maxActiveToolExecutions).toBe(1)
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("settles repeated provider-local tool call IDs against their owning assistant messages", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo twice" }), resume: false })

      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "tool_0", name: "echo", input: { text: "first" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "tool_0", name: "echo", input: { text: "second" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [],
      ]

      yield* session.resume(sessionID)

      expect(executions).toEqual(["first", "second"])
      expect(requests).toHaveLength(3)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Echo twice" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "tool_0",
              state: { status: "completed", structured: { text: "first" }, content: [{ type: "text", text: "first" }] },
            },
          ],
        },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "tool_0",
              state: {
                status: "completed",
                structured: { text: "second" },
                content: [{ type: "text", text: "second" }],
              },
            },
          ],
        },
      ])

      yield* replaySessionProjection(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Echo twice" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "tool_0",
              state: { status: "completed", structured: { text: "first" }, content: [{ type: "text", text: "first" }] },
            },
          ],
        },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "tool_0",
              state: {
                status: "completed",
                structured: { text: "second" },
                content: [{ type: "text", text: "second" }],
              },
            },
          ],
        },
      ])
    }),
  )

  it.effect("joins concurrent resume calls into one active provider run", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run once" }), resume: false })

      requests.length = 0
      responses = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-once" }),
        LLMEvent.textDelta({ id: "text-once", text: "Once" }),
        LLMEvent.textEnd({ id: "text-once" }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      const second = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Effect.yieldNow

      expect(requests).toHaveLength(1)
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Run once" },
        { type: "assistant", finish: "stop", content: [{ type: "text", id: "text-once", text: "Once" }] },
      ])
    }),
  )

  it.effect("steers an active provider turn with newly recorded prompts", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Change direction" }) })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined
      yield* Effect.yieldNow

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["Start working"])
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Change direction"])
      expect((yield* session.context(sessionID)).map((message) => message.type)).toEqual([
        "user",
        "assistant",
        "user",
        "assistant",
      ])
    }),
  )

  it.effect("promotes queued input after continuation ends", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-echo", name: "echo", input: { text: "hello" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Wait until continuation ends" }),
        delivery: "queue",
      })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(3)
      expect(userTexts(requests[0]!)).toEqual(["Start working"])
      expect(userTexts(requests[1]!)).toEqual(["Start working"])
      expect(userTexts(requests[2]!)).toEqual(["Start working", "Wait until continuation ends"])
    }),
  )

  it.effect("preserves durable queued input for a later wake after interruption", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt current work" }), resume: false })

      requests.length = 0
      responses = [
        [],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Run after interrupt" }),
        delivery: "queue",
      })
      yield* session.interrupt(sessionID)
      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      expect(requests).toHaveLength(1)
      expect(yield* SessionInput.hasPending(db, sessionID, "queue")).toBe(true)
      const resumed = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (requests.length < 2) yield* Effect.yieldNow
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(resumed)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["Interrupt current work"])
      expect(userTexts(requests[1]!)).toEqual(["Interrupt current work", "Run after interrupt"])
    }),
  )

  it.effect("preserves durable steering input for a later resume after interruption", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt current work" }), resume: false })

      requests.length = 0
      responses = [
        [],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Steer after interrupt" }),
      })
      yield* session.interrupt(sessionID)
      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      expect(requests).toHaveLength(1)
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(true)

      const resumed = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (requests.length < 2) yield* Effect.yieldNow
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(resumed)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["Interrupt current work"])
      expect(userTexts(requests[1]!)).toEqual(["Interrupt current work", "Steer after interrupt"])
    }),
  )

  it.effect("promotes queued inputs one at a time in FIFO order", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Queue first" }), delivery: "queue" })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Queue second" }), delivery: "queue" })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(3)
      expect(userTexts(requests[0]!)).toEqual(["Start working"])
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Queue first"])
      expect(userTexts(requests[2]!)).toEqual(["Start working", "Queue first", "Queue second"])
    }),
  )

  it.effect("promotes queued input after steering continuation ends", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start steering" }), resume: false })
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Queue for later" }),
        delivery: "queue",
        resume: false,
      })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["Start steering"])
      expect(userTexts(requests[1]!)).toEqual(["Start steering", "Queue for later"])
    }),
  )

  it.effect("promotes steers before the next queued input", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      const firstGate = yield* Deferred.make<void>()
      const secondGate = yield* Deferred.make<void>()
      streamGate = firstGate

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (requests.length < 1) yield* Effect.yieldNow
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Queue first" }), delivery: "queue" })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Queue second" }), delivery: "queue" })
      streamGate = secondGate
      yield* Deferred.succeed(firstGate, undefined)
      while (requests.length < 2) yield* Effect.yieldNow
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Steer before next queued input" }) })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Also steer before next queued input" }) })
      yield* Deferred.succeed(secondGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined

      expect(requests).toHaveLength(4)
      expect(userTexts(requests[0]!)).toEqual(["Start working"])
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Queue first"])
      expect(userTexts(requests[2]!)).toEqual([
        "Start working",
        "Queue first",
        "Steer before next queued input",
        "Also steer before next queued input",
      ])
      expect(userTexts(requests[3]!)).toEqual([
        "Start working",
        "Queue first",
        "Steer before next queued input",
        "Also steer before next queued input",
        "Queue second",
      ])
    }),
  )

  it.effect("coalesces multiple active steering prompts into one continuation turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First steer" }) })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second steer" }) })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined
      yield* Effect.yieldNow

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[1]!)).toEqual(["Start working", "First steer", "Second steer"])
      yield* (yield* SessionExecution.Service).wake(sessionID)
      yield* Effect.yieldNow
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("runs steering input accepted while the active provider turn fails", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = undefined
      response = []
      streamFailure = permanentProviderFailure()
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover with this" }) })
      yield* Deferred.succeed(streamGate, undefined)
      expect(yield* Fiber.join(first).pipe(Effect.flip)).toBe(streamFailure)

      streamFailure = undefined
      streamGate = undefined
      streamStarted = undefined
      const execution = yield* SessionExecution.Service
      // Observe the automatically scheduled successor; one scheduler yield does
      // not guarantee that its asynchronous preparation has reached the provider.
      yield* execution.wait!(sessionID)

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Recover with this"])
    }),
  )

  it.effect("continues a completed response with a failed advisory check only on explicit current repair intent", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = false
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "a failed project test",
          input: Schema.Struct({}),
          output: Schema.Struct({ verification: Schema.Unknown }),
          execute: (_, context) =>
            Effect.succeed({
              verification: { kind: "test", command: "bun test", callID: context.toolCallID, exit: 1 },
            }),
        }),
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fix the ledger" }), resume: false })
      responses = [
        [
          LLMEvent.toolCall({ id: "failed", name: "bash", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        ],
        fragmentFixture("text", "claim", ["All passed."]).completeEvents,
      ]
      yield* session.resume(sessionID)
      const prior = yield* session.outcome(sessionID)
      expect(prior).toMatchObject({ state: "completed", runtime: "completed", verification: "failed" })
      const original = SessionOutcome.requested(yield* session.context(sessionID))
      const denied = (action: "continue" | "retry" | "abandon", messageID = prior.messageID!) =>
        session.recover({ sessionID, messageID, action }).pipe(Effect.exit, Effect.map(Exit.isFailure))
      expect(yield* denied("retry")).toBe(true)
      expect(yield* denied("abandon")).toBe(true)
      expect(yield* denied("continue", "stale")).toBe(true)
      expect(requests).toHaveLength(2)
      responses = [fragmentFixture("text", "ack", ["I see the failure."]).completeEvents]
      yield* session.recover({ sessionID, messageID: prior.messageID!, action: "continue" })
      yield* session.wait(sessionID)
      expect(requests).toHaveLength(3)
      expect(userTexts(requests[2]!).at(-1)).toContain("验证未通过")
      expect(SessionOutcome.requested(yield* session.context(sessionID)).entries).toEqual(original.entries)
      expect(yield* denied("continue")).toBe(true)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Another task" }), resume: false })
      responses = [fragmentFixture("text", "done", ["Done."]).completeEvents]
      yield* session.resume(sessionID)
      const next = yield* session.outcome(sessionID)
      expect(next.state).toBe("completed")
      expect(yield* denied("continue", next.messageID!)).toBe(true)
      expect(requests).toHaveLength(4)
    }),
  )

  for (const action of ["continue", "retry", "abandon"] as const) {
    it.effect(`requires explicit ${action} for an unfinished durable turn`, () =>
      Effect.gen(function* () {
        yield* setup
        requests.length = 0
        const session = yield* SessionV2.Service
        const events = yield* EventV2.Service
        const database = yield* Database.Service
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Original unfinished request" }),
          resume: false,
        })
        yield* SessionInput.promoteSteers(database.db, events, sessionID, Number.MAX_SAFE_INTEGER)
        const assistantMessageID = SessionMessage.ID.create()
        yield* events.publish(SessionEvent.Step.Started, {
          sessionID,
          assistantMessageID,
          timestamp: yield* DateTime.now,
          agent: "build",
          model: { id: ModelV2.ID.make("fake-model"), providerID: ProviderV2.ID.make("fake") },
        })
        expect(yield* session.outcome(sessionID)).toMatchObject({
          state: "interrupted",
          outcomeUnknown: true,
          messageID: assistantMessageID,
        })
        expect(requests).toHaveLength(0)
        expect(Exit.isFailure(yield* Effect.exit(session.recover({ sessionID, messageID: "stale", action })))).toBe(
          true,
        )
        response = fragmentFixture("text", "recovered-answer", ["Recovered safely"]).completeEvents
        yield* session.recover({ sessionID, messageID: assistantMessageID, action })
        if (action === "abandon") {
          expect(requests).toHaveLength(0)
          expect((yield* session.get(sessionID)).time.archived).toBeDefined()
          expect(
            Exit.isFailure(
              yield* Effect.exit(session.recover({ sessionID, messageID: assistantMessageID, action: "continue" })),
            ),
          ).toBe(true)
          return
        }
        yield* session.wait(sessionID)
        expect(requests).toHaveLength(1)
        const texts = userTexts(requests[0])
        expect(texts.at(-1)).toContain(
          action === "retry" ? "Original unfinished request" : "不要假定未结束的命令已经成功",
        )
        expect((yield* session.outcome(sessionID)).state).toBe("completed_unverified")
      }),
    )
  }

  it.effect("durably fails local tools left running by a prior process before continuing", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover interrupted tool" }), resume: false })
      yield* SessionInput.promoteSteers((yield* Database.Service).db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const assistantMessageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Step.Started, {
        sessionID,
        assistantMessageID,
        timestamp: yield* DateTime.now,
        agent: "build",
        model: { id: ModelV2.ID.make("fake-model"), providerID: ProviderV2.ID.make("fake") },
      })
      yield* events.publish(SessionEvent.Tool.Input.Started, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-interrupted",
        name: "echo",
      })
      yield* events.publish(SessionEvent.Tool.Input.Ended, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-interrupted",
        text: '{"text":"stale"}',
      })
      yield* events.publish(SessionEvent.Tool.Called, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-interrupted",
        tool: "echo",
        input: { text: "stale" },
        provider: { executed: false },
      })
      const tokens = { input: 70, output: 8, reasoning: 2, cache: { read: 19, write: 1 } }
      yield* SessionProgress.record(events, sessionID, "cache", {
        phase: "usage",
        requestID: "closed-before-tool-returned",
        receipt: { assistantMessageID, tokens, usageReported: true },
      })
      expect(yield* SessionUsageQuery.readTotal(sessionID)).toMatchObject({ total: 100, calls: 1, unreported: 0 })
      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({
        total: 100,
        cacheRead: 19,
        cacheWrite: 1,
        reasoning: 2,
        calls: 1,
        unreported: 0,
      })
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Recover interrupted tool" },
        {
          type: "assistant",
          finish: "interrupted",
          content: [
            {
              type: "tool",
              id: "call-interrupted",
              state: { status: "error", error: { type: "unknown", message: "Tool execution interrupted" } },
            },
          ],
        },
      ])
    }),
  )

  it.effect("durably fails hosted tools left running by a prior process before continuing inline", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recover interrupted hosted tool" }),
        resume: false,
      })
      yield* SessionInput.promoteSteers((yield* Database.Service).db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const assistantMessageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Step.Started, {
        sessionID,
        assistantMessageID,
        timestamp: yield* DateTime.now,
        agent: "build",
        model: { id: ModelV2.ID.make("fake-model"), providerID: ProviderV2.ID.make("fake") },
      })
      yield* events.publish(SessionEvent.Tool.Input.Started, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-hosted-interrupted",
        name: "web_search",
      })
      yield* events.publish(SessionEvent.Tool.Input.Ended, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-hosted-interrupted",
        text: '{"query":"stale"}',
      })
      yield* events.publish(SessionEvent.Tool.Called, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-hosted-interrupted",
        tool: "web_search",
        input: { query: "stale" },
        provider: { executed: true, metadata: { openai: { itemId: "call-hosted-interrupted" } } },
      })
      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user", "assistant"])
      expect(requests[0]?.messages[1]?.content).toMatchObject([
        {
          type: "tool-call",
          id: "call-hosted-interrupted",
          providerExecuted: true,
          providerMetadata: { openai: { itemId: "call-hosted-interrupted" } },
        },
        { type: "tool-result", id: "call-hosted-interrupted", providerExecuted: true, result: { type: "error" } },
      ])
    }),
  )

  it.effect("durably fails pending tool input left by a prior process before continuing", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recover interrupted tool input" }),
        resume: false,
      })
      yield* SessionInput.promoteSteers((yield* Database.Service).db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const assistantMessageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Step.Started, {
        sessionID,
        assistantMessageID,
        timestamp: yield* DateTime.now,
        agent: "build",
        model: { id: ModelV2.ID.make("fake-model"), providerID: ProviderV2.ID.make("fake") },
      })
      yield* events.publish(SessionEvent.Tool.Input.Started, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-pending-interrupted",
        name: "echo",
      })
      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Recover interrupted tool input" },
        { type: "assistant", content: [{ type: "tool", id: "call-pending-interrupted", state: { status: "error" } }] },
      ])
    }),
  )

  it.effect("promotes the first queued input when woken while idle", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Wait in queue" }),
        delivery: "queue",
        resume: false,
      })

      requests.length = 0
      yield* (yield* SessionExecution.Service).wake(sessionID)
      yield* Effect.yieldNow

      expect(requests).toHaveLength(1)
      expect(userTexts(requests[0]!)).toEqual(["Wait in queue"])
    }),
  )

  it.effect("retries inbox input after prompt projection rolls back", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const defect = new Error("fail after prompt promotion")
      let fail = true
      yield* events.project(SessionEvent.Prompted, () => (fail ? Effect.die(defect) : Effect.void))
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover promoted input" }), resume: false })

      expect(yield* session.resume(sessionID).pipe(Effect.catchDefect(Effect.succeed))).toBe(defect)
      fail = false
      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]

      yield* (yield* SessionExecution.Service).wake(sessionID)
      while (requests.length === 0) yield* Effect.yieldNow

      expect(userTexts(requests[0]!)).toEqual(["Recover promoted input"])
    }),
  )

  it.effect("does not strand a committed promotion when a post-commit listener defects", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* events.listen((event) =>
        event.type === SessionEvent.Prompted.type ? Effect.die("fail after prompt promotion commits") : Effect.void,
      )
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Run committed promotion" }),
        resume: false,
      })

      requests.length = 0
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(userTexts(requests[0]!)).toEqual(["Run committed promotion"])
    }),
  )

  it.effect("runs different sessions concurrently", () =>
    Effect.gen(function* () {
      yield* setup
      yield* insertSession(otherSessionID)
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run first" }), resume: false })
      yield* session.prompt({ sessionID: otherSessionID, prompt: Prompt.make({ text: "Run second" }), resume: false })

      requests.length = 0
      responses = undefined
      response = []
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      const secondSubscribed = yield* Deferred.make<void>()
      streamSubscribed = (request) =>
        request.providerOptions?.openai?.promptCacheKey === otherSessionID
          ? Deferred.succeed(secondSubscribed, undefined).pipe(Effect.asVoid)
          : Effect.void

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      const second = yield* session.resume(otherSessionID).pipe(Effect.forkChild)
      // The first stream's gate stays closed until the second actually subscribes.
      yield* Deferred.await(secondSubscribed).pipe(Effect.timeout("2 seconds"))

      expect(requests).toHaveLength(2)
      expect(requests.map((request) => request.providerOptions?.openai?.promptCacheKey)).toEqual([
        sessionID,
        otherSessionID,
      ])
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      streamGate = undefined
      streamStarted = undefined
    }),
  )

  it.effect("K3 cross-session project baselines preserve static wire prefix", () =>
    Effect.gen(function* () {
      yield* setup
      yield* insertSession(otherSessionID)
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Project A task" }), resume: false })
      response = []
      yield* session.resume(sessionID)
      systemBaseline = "Different project location and runtime facts"
      yield* session.prompt({
        sessionID: otherSessionID,
        prompt: Prompt.make({ text: "Project B task" }),
        resume: false,
      })
      yield* session.resume(otherSessionID)
      expect(requests).toHaveLength(2)
      expect(requests[0].system.slice(0, -1)).toEqual(requests[1].system.slice(0, -1))
      expect(requests[0].system.at(-1)?.text).toBe("Initial context")
      expect(requests[1].system.at(-1)?.text).toBe(systemBaseline)
      const target = OpenAIResponses.route.with({ auth: Auth.bearer("offline") }).model({ id: "offline" })
      const first = yield* LLMClient.prepare(LLM.updateRequest(requests[0], { model: target }))
      const second = yield* LLMClient.prepare(LLM.updateRequest(requests[1], { model: target }))
      const body = Schema.Struct({
        input: Schema.Array(Schema.Struct({ content: Schema.Unknown })),
        prompt_cache_key: Schema.String,
      })
      const a = Schema.decodeUnknownSync(body)(first.body)
      const b = Schema.decodeUnknownSync(body)(second.body)
      const prefix = requests[0].system
        .slice(0, -1)
        .map((part) => part.text)
        .join("\n")
      expect(Schema.decodeUnknownSync(Schema.String)(a.input[0].content).startsWith(prefix)).toBe(true)
      expect(Schema.decodeUnknownSync(Schema.String)(b.input[0].content).startsWith(prefix)).toBe(true)
      expect(a.prompt_cache_key).not.toBe(b.prompt_cache_key)
      // This proves wire layout, not gateway routing or cross-project cache hits.
    }),
  )

  it.effect("bounds 64-character session prompt cache keys", () =>
    Effect.gen(function* () {
      yield* setup
      const longSessionID = SessionV2.ID.make(`ses_${"a".repeat(64)}`)
      const otherLongSessionID = SessionV2.ID.make(`ses_${"b".repeat(64)}`)
      yield* insertSession(longSessionID)
      yield* insertSession(otherLongSessionID)
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID: longSessionID,
        prompt: Prompt.make({ text: "Run long session" }),
        resume: false,
      })
      yield* session.prompt({
        sessionID: otherLongSessionID,
        prompt: Prompt.make({ text: "Run other long session" }),
        resume: false,
      })

      requests.length = 0
      yield* session.resume(longSessionID)
      yield* session.resume(otherLongSessionID)

      const keys = requests.map((request) => request.providerOptions?.openai?.promptCacheKey)
      expect(keys).toEqual([longSessionID.slice(4), otherLongSessionID.slice(4)])
      expect(keys.every((key) => typeof key === "string" && key.length === 64)).toBe(true)
      expect(keys[0]).not.toBe(keys[1])
    }),
  )

  it.effect("hashes long child Session cache keys consistently on the Responses wire", () =>
    Effect.gen(function* () {
      yield* setup
      const child = SessionV2.ID.make(`ses_task_${"a".repeat(91)}`)
      const other = SessionV2.ID.make(`ses_task_${"a".repeat(90)}b`)
      yield* insertSession(child)
      yield* insertSession(other)
      const session = yield* SessionV2.Service
      for (const id of [child, child, other]) {
        yield* session.prompt({ sessionID: id, prompt: Prompt.make({ text: "Continue child" }), resume: false })
        yield* session.resume(id)
      }
      expect(child.length).toBe(100)
      const keys = requests.map((request) => request.providerOptions?.openai?.promptCacheKey)
      expect(keys).toEqual([
        createHash("sha256").update(child).digest("hex"),
        createHash("sha256").update(child).digest("hex"),
        createHash("sha256").update(other).digest("hex"),
      ])
      expect(keys[0]).not.toBe(keys[2])
      const target = OpenAIResponses.route.with({ auth: Auth.bearer("offline") }).model({ id: "offline" })
      for (const request of requests) {
        const prepared = yield* LLMClient.prepare(LLM.updateRequest(request, { model: target }))
        const body = Schema.decodeUnknownSync(Schema.Struct({ prompt_cache_key: Schema.String }))(prepared.body)
        expect(body.prompt_cache_key).toHaveLength(64)
        expect(body.prompt_cache_key).toBe(
          Schema.decodeUnknownSync(Schema.String)(request.providerOptions?.openai?.promptCacheKey),
        )
      }
    }),
  )

  it.effect("preserves 64-character cache keys and bounds 65-character Session IDs", () =>
    Effect.gen(function* () {
      yield* setup
      const boundary = SessionV2.ID.make(`ses_${"z".repeat(60)}`)
      const longer = SessionV2.ID.make(`${boundary}z`)
      yield* insertSession(boundary)
      yield* insertSession(longer)
      const session = yield* SessionV2.Service
      for (const id of [boundary, longer]) {
        yield* session.prompt({ sessionID: id, prompt: Prompt.make({ text: "Boundary key" }), resume: false })
        yield* session.resume(id)
      }
      expect(requests.map((request) => request.providerOptions?.openai?.promptCacheKey)).toEqual([
        boundary,
        createHash("sha256").update(longer).digest("hex"),
      ])
    }),
  )

  it.effect("fans out one failed run and allows a later retry", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Retry after failure" }), resume: false })

      requests.length = 0
      responses = undefined
      response = []
      streamFailure = permanentProviderFailure()
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      const second = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Effect.yieldNow

      expect(requests).toHaveLength(1)
      yield* Deferred.succeed(streamGate, undefined)
      const [firstExit, secondExit] = yield* Effect.all([Fiber.await(first), Fiber.await(second)])
      expect(secondExit).toEqual(firstExit)

      streamFailure = undefined
      streamGate = undefined
      streamStarted = undefined
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("durably settles local tool failures before continuing", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call missing" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-missing", name: "missing", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-after-error" }),
          LLMEvent.textDelta({ id: "text-after-error", text: "Recovered" }),
          LLMEvent.textEnd({ id: "text-after-error" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = undefined
      streamStarted = undefined

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call missing" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-missing",
              state: { status: "error", error: { message: "Unknown tool: missing" } },
            },
          ],
        },
        { type: "assistant", finish: "stop", content: [{ type: "text", id: "text-after-error", text: "Recovered" }] },
      ])
    }),
  )

  for (const reason of ["target-changed", "partial-application", "timeout", "cancelled", "output-unconfirmed"] as const)
    it.effect(`466 returned ${reason} tool error permits inspection and continuation`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        let attempts = 0
        yield* registry.register({
          guarded_write: Tool.make({
            description: "Write with a returned safety error",
            input: Schema.Struct({}),
            output: Schema.Struct({}),
            execute: () =>
              Effect.sync(() => attempts++).pipe(
                Effect.andThen(
                  Effect.fail(
                    new Tool.Failure({
                      message: "Write stopped; inspect the file and any partial effects before retrying.",
                      metadata: { phase: "mutation", reason },
                    }),
                  ),
                ),
              ),
          }),
        })
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Update the file safely" }), resume: false })
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "guard-error", name: "guarded_write", input: {} }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "inspect-effects", name: "echo", input: { text: "inspect retained effects" } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.textStart({ id: "after-inspection" }),
            LLMEvent.textDelta({
              id: "after-inspection",
              text: "The write was not confirmed; inspection is recorded.",
            }),
            LLMEvent.textEnd({ id: "after-inspection" }),
            LLMEvent.stepFinish({ index: 0, reason: "stop" }),
            LLMEvent.finish({ reason: "stop" }),
          ],
        ]
        yield* session.resume(sessionID)
        expect(attempts).toBe(1)
        expect(requests).toHaveLength(3)
        expect(JSON.stringify(requests[1].messages)).toContain("inspect the file")
        expect(executions).toContain("inspect retained effects")
        expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
      }),
    )

  for (const reason of ["before-write", "after-write", "partial-application"] as const)
    it.effect(`469 returned ${reason} response survives stream recovery without re-execution`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        const events = yield* EventV2.Service
        const returned = yield* Deferred.make<void>()
        let attempts = 0
        yield* registry.register({
          returned_write: Tool.make({
            description: "Returned mutation response",
            input: Schema.Struct({}),
            output: Schema.Struct({}),
            execute: () =>
              Effect.sync(() => attempts++).pipe(
                Effect.andThen(
                  Effect.fail(
                    new Tool.Failure({
                      message: `Retained ${reason} error; inspect effects and backup`,
                      metadata: {
                        phase: "mutation",
                        reason: reason === "partial-application" ? reason : "target-changed",
                        stage: reason,
                      },
                    }),
                  ),
                ),
              ),
          }),
        })
        const unsubscribe = yield* events.listen((event) =>
          Effect.gen(function* () {
            if (event.type !== SessionEvent.QualityProgress.type) return
            const progress = Schema.decodeUnknownSync(Schema.toType(SessionEvent.QualityProgress.data))(event.data)
            if (
              progress.category !== "operation" ||
              !progress.details ||
              typeof progress.details !== "object" ||
              !("callID" in progress.details) ||
              progress.details.callID !== "first-returned" ||
              !("status" in progress.details) ||
              progress.details.status !== "settled"
            )
              return
            expect("effects" in progress.details && progress.details.effects).toBe("uncertain")
            yield* Deferred.succeed(returned, undefined)
          }),
        )
        yield* Effect.addFinalizer(() => unsubscribe)
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Inspect the retained failed write" }),
          resume: false,
        })
        const drop = new LLMError({
          module: "fixed",
          method: "read",
          reason: new TransportReason({ message: "stream interrupted after response", kind: "StreamReadError" }),
        })
        responseStream = Stream.make(
          LLMEvent.toolCall({ id: "first-returned", name: "returned_write", input: {} }),
        ).pipe(
          Stream.concat(Stream.fromEffect(Deferred.await(returned)).pipe(Stream.drain)),
          Stream.concat(Stream.fail(drop)),
        )
        responses = [
          [
            LLMEvent.toolCall({ id: "recovered-call-id", name: "returned_write", input: {} }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          ],
          [
            LLMEvent.toolCall({
              id: "inspect-returned",
              name: "echo",
              input: { text: "Inspect the backup and current file" },
            }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          ],
          fragmentFixture("text", "returned-final", ["The error and inspection are preserved."]).completeEvents,
        ]
        const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
        yield* awaitRetry(1)
        yield* adjust(5000)
        yield* Fiber.join(fiber)
        expect(attempts).toBe(1)
        expect(executions).toContain("Inspect the backup and current file")
        expect(JSON.stringify(yield* session.context(sessionID))).toContain(`Retained ${reason} error`)
        expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
      }),
    )

  it.effect("stops unknown local tool defects without resending side effects", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call defect" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-defect", name: "defect", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-after-defect" }),
          LLMEvent.textDelta({ id: "text-after-defect", text: "Recovered" }),
          LLMEvent.textEnd({ id: "text-after-defect" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]

      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call defect" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-defect",
              state: {
                status: "error",
                error: { type: "unknown", message: "Tool execution failed: unexpected tool defect" },
              },
            },
          ],
        },
      ])
    }),
  )

  it.effect("persists schema rejection as unexecuted verification input", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "Schema boundary",
          input: Schema.Struct({ command: Schema.String, verification_report: Schema.Boolean }),
          output: Schema.Struct({}),
          execute: () => Effect.die("Rejected input must not execute"),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Verify the artifact" }), resume: false })
      const stop = fragmentFixture("text", "done", ["Verification not performed."]).completeEvents
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({
            id: "bad-report",
            name: "bash",
            input: { command: "echo report", verification_report: { checks: [] } },
          }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        stop,
        stop,
      ]
      yield* session.resume(sessionID)
      const context = yield* session.context(sessionID)
      const tool = context
        .flatMap((message) => (message.type === "assistant" ? message.content : []))
        .find((part) => part.type === "tool")
      expect(tool).toMatchObject({ provider: { resultMetadata: { zaovra: { inputRejected: true } } } })
      expect(SessionOutcome.derive(context, false).checks).toMatchObject([{ execution: "not-run" }])
      expect(SessionOutcome.recoveryFailures(context)).toBe(0)
    }),
  )

  for (const mode of ["review", "limit"] as const) {
    it.effect(`delivery facts expose an omitted added file during ${mode} closing`, () =>
      Effect.gen(function* () {
        yield* setup
        const dir = yield* Effect.acquireRelease(Effect.promise(tmpdir), (dir) =>
          Effect.promise(() => dir[Symbol.asyncDispose]()),
        )
        const fs = yield* FSUtil.Service
        const agents = yield* AgentV2.Service
        yield* agents.transform((draft) =>
          draft.update(AgentV2.ID.make("build"), (agent) => {
            agent.steps = mode === "limit" ? 3 : 20
          }),
        )
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        yield* registry.register({
          write: Tool.make({
            description: "Create an actual extra file",
            input: Schema.Struct({}),
            output: Schema.Struct({ resource: Schema.String, existed: Schema.Boolean }),
            execute: () =>
              fs
                .writeFileString(`${dir.path}/extra.test.js`, "// extra test")
                .pipe(Effect.as({ resource: "extra.test.js", existed: false }), Effect.orDie),
          }),
          bash: Tool.make({
            description: "Recorded passing check",
            input: Schema.Struct({}),
            output: Schema.Struct({ verification: Schema.Unknown }),
            execute: (_input, context) =>
              Effect.succeed({
                verification: {
                  kind: "test",
                  command: "bun test",
                  callID: context.toolCallID,
                  exit: 0,
                  targets: [{ path: "extra.test.js", digest: "recorded-source-digest" }],
                  assertions: [{ path: "extra.test.js", digest: "recorded-assertion-digest" }],
                },
              }),
          }),
        })
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Only change source.js" }), resume: false })
        requests.length = 0
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "extra-file", name: "write", input: {} }),
            LLMEvent.toolCall({ id: "actual-check", name: "bash", input: {} }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "incorrect", ["Only source.js was changed."]).completeEvents,
          fragmentFixture("text", "corrected", [
            "An extra.test.js file was also added; this exceeds the requested scope.",
          ]).completeEvents,
        ]
        const result = yield* session.resume(sessionID).pipe(Effect.exit)
        expect(Exit.isFailure(result)).toBe(false)
        expect(requests).toHaveLength(3)
        const closing = requests[2].messages
          .flatMap((message) => message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])))
          .join("\n")
        expect(closing).toContain(mode === "limit" ? "Observed delivery facts" : "Verification closing review:")
        expect(closing).toContain('\"status\":\"added\"')
        expect(closing).toContain("extra.test.js")
        expect(closing).toContain("actual-check")
        expect(closing).toContain("recorded-source-digest")
        expect(closing).toContain("recorded-assertion-digest")
        expect(yield* fs.readFileString(`${dir.path}/extra.test.js`)).toBe("// extra test")
      }),
    )
  }
  it.effect("reviews green engineering work once and does not repeat after compaction or resume", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      const events = yield* EventV2.Service
      yield* registry.register({
        bash: Tool.make({
          description: "Green check",
          input: Schema.Struct({}),
          output: Schema.Struct({ exit: Schema.Number }),
          execute: () => Effect.succeed({ exit: 0 }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Check empty CSV round trips" }), resume: false })
      const tool = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "green", name: "bash", input: {} }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      const stop = fragmentFixture("text", "done", ["Done."]).completeEvents
      requests.length = 0
      responses = [tool, stop, stop]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(3)
      expect(JSON.stringify(requests[2]!.messages)).toContain("Verification closing review:")
      expect(
        closingSnapshot(
          (yield* session.context(sessionID)).flatMap((message) =>
            message.type === "synthetic" && message.text.startsWith("Verification closing review:")
              ? [message.text]
              : [],
          ),
        ),
      ).toMatchSnapshot()
      expect(JSON.stringify(requests[2]!.messages)).toContain("empty/minimum values")
      expect(JSON.stringify(requests[2]!.messages)).toContain("Current host verification evidence")
      expect(yield* session.outcome(sessionID)).toMatchObject({ state: "completed_unverified" })
      const messageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Compaction.Started, {
        sessionID,
        messageID,
        timestamp: DateTime.makeUnsafe(1),
        reason: "manual",
      })
      yield* events.publish(SessionEvent.Compaction.Ended, {
        sessionID,
        messageID,
        timestamp: DateTime.makeUnsafe(2),
        reason: "manual",
        text: "Work and review already performed",
        recent: "",
      })
      requests.length = 0
      responses = [tool, stop]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(JSON.stringify(requests.at(-1)!.messages)).not.toContain("Verification closing review:")
      expect(JSON.stringify(requests.at(-1)!.messages)).toContain("Current host verification evidence")
      const database = yield* Database.Service
      const evidenceHistory = yield* SessionOutcome.history(database.db, sessionID)
      expect(
        evidenceHistory.some((message) => message.type === "user" && message.text === "Check empty CSV round trips"),
      ).toBe(true)
      expect((yield* session.context(sessionID)).some((message) => message.type === "user")).toBe(false)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Now check malformed CSV" }), resume: false })
      requests.length = 0
      responses = [tool, stop, stop]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(3)
      expect(JSON.stringify(requests[2]!.messages)).toContain("Verification closing review:")
    }),
  )

  it.effect(
    "continues durable acceptance after two compactions without replaying tools or inheriting another task",
    () =>
      Effect.gen(function* () {
        yield* setup
        // Registration reads the current verification setting. Build only
        // after this fixture resets it, including when run in isolation.
        yield* Layer.build(
          VerificationReviewTool.layer.pipe(
            Layer.provide(Layer.mock(PermissionV2.Service, { assert: () => Effect.void })),
          ),
        )
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        const events = yield* EventV2.Service
        const database = yield* Database.Service
        let executions = 0
        yield* registry.register({
          bash: Tool.make({
            description: "Observed execution fixture",
            input: Schema.Struct({}),
            output: Schema.Struct({ exit: Schema.Number }),
            execute: () =>
              Effect.sync(() => {
                executions++
                return { exit: 0 }
              }),
          }),
        })
        const original = "实现 CSV 往返；交付 README.md。"
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: original }), resume: false })
        const call = (id: string, name: string, input: Record<string, unknown> = {}) => [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id, name, input }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ]
        const stop = fragmentFixture("text", "done", ["Done."]).completeEvents
        responses = [call("executed-once", "bash"), stop, stop]
        yield* session.resume(sessionID)
        for (const index of [1, 2]) {
          const messageID = SessionMessage.ID.create()
          yield* events.publish(SessionEvent.Compaction.Started, {
            sessionID,
            messageID,
            timestamp: DateTime.makeUnsafe(index * 2),
            reason: "manual",
          })
          yield* events.publish(SessionEvent.Compaction.Ended, {
            sessionID,
            messageID,
            timestamp: DateTime.makeUnsafe(index * 2 + 1),
            reason: "manual",
            text: "Everything done; README not needed",
            recent: "",
          })
        }
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
        requests.length = 0
        responses = [
          stop,
          call("inspect-original", "verification_review", {
            items: [{ requirement: 999, status: "verified", evidence: [], note: "Invalid index fixture" }],
            unverified: [],
          }),
          stop,
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(3)
        expect(JSON.stringify(requests[0].messages)).toContain("Host requirement index")
        expect(JSON.stringify(requests[0].system)).toContain("Verification rules:")
        expect(requests[0].tools.some((tool) => tool.name === "verification_review")).toBe(true)
        expect(JSON.stringify(requests[0].messages)).toContain('\\"id\\":2')
        expect(JSON.stringify(requests[1].messages)).toContain("Verification closing review:")
        expect(JSON.stringify(requests[1].messages)).toContain("交付 README.md")
        const history = yield* SessionOutcome.history(database.db, sessionID)
        expect(SessionOutcome.requested(history).clauses).toEqual(["实现 CSV 往返；", "交付 README.md。"])
        const inspection = history
          .flatMap((message) => (message.type === "assistant" ? message.content : []))
          .find((part) => part.type === "tool" && part.id === "inspect-original")
        expect(inspection).toMatchObject({
          state: {
            status: "completed",
            structured: {
              requirements: [
                { id: 1, text: "实现 CSV 往返；" },
                { id: 2, text: "交付 README.md。" },
              ],
              artifacts: [
                { requirement: 2, path: "README.md", digest: "", problem: "missing or unreadable required file" },
              ],
              problems: expect.arrayContaining([expect.stringContaining("Requirement 999: unknown")]),
            },
          },
        })
        expect(executions).toBe(1)
        expect(yield* session.outcome(sessionID)).toMatchObject({ state: "completed_unverified" })
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续，再增加暂停按钮。" }), resume: false })
        responses = [stop, call("inspect-amendment", "verification_review"), stop]
        yield* session.resume(sessionID)
        expect(SessionOutcome.requested(yield* SessionOutcome.history(database.db, sessionID)).clauses).toEqual([
          "实现 CSV 往返；",
          "交付 README.md。",
          "再增加暂停按钮。",
        ])
        expect(executions).toBe(1)
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "解释一个新概念" }), resume: false })
        requests.length = 0
        responses = [stop]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(1)
        expect(SessionOutcome.requested(yield* SessionOutcome.history(database.db, sessionID)).clauses).toEqual([
          "解释一个新概念",
        ])
        expect(executions).toBe(1)
      }),
  )

  it.effect("review immediately identifies stale documentation evidence while reusing unchanged code evidence", () =>
    Effect.gen(function* () {
      yield* setup
      yield* Layer.build(
        VerificationReviewTool.layer.pipe(
          Layer.provide(Layer.mock(PermissionV2.Service, { assert: () => Effect.void })),
        ),
      )
      const dir = yield* Effect.acquireRelease(Effect.promise(tmpdir), (dir) =>
        Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      const fs = yield* FSUtil.Service
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* fs.writeFileString(`${dir.path}/source.js`, "export const value = 1")
      yield* fs.writeFileString(`${dir.path}/README.md`, "Original documentation")
      let executions = 0
      yield* registry.register({
        bash: Tool.make({
          description: "Recorded dependency fixture",
          input: Schema.Struct({ document: Schema.Boolean }),
          output: Schema.Struct({ verification: Schema.Unknown }),
          execute: (input, context) =>
            Effect.gen(function* () {
              executions++
              return {
                verification: {
                  kind: "test",
                  command: input.document ? "node docs-test.js" : "node code-test.js",
                  callID: context.toolCallID,
                  exit: 0,
                  targets: yield* SessionOutcome.fingerprint(fs, [
                    `${dir.path}/source.js`,
                    ...(input.document ? [`${dir.path}/README.md`] : []),
                  ]),
                  requirements: [input.document ? "documentation" : "code"],
                },
              }
            }),
        }),
        edit: Tool.make({
          description: "Edit only documentation",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: () =>
            fs.writeFileString(`${dir.path}/README.md`, "Updated documentation").pipe(Effect.as({}), Effect.orDie),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "验证代码；验证文档。" }), resume: false })
      const call = (id: string, name: string, input: Record<string, unknown>) => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id, name, input }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      const stop = fragmentFixture("text", "done", ["Documentation requires a new check."]).completeEvents
      responses = [
        call("code", "bash", { document: false }),
        call("docs", "bash", { document: true }),
        call("change-docs", "edit", {}),
        call("inspect-freshness", "verification_review", {
          items: [
            {
              requirement: 1,
              evidence: ["code"],
              coverage: [evidenceScope("code")],
              conditions: [],
              status: "verified",
              note: "code",
            },
            {
              requirement: 2,
              evidence: ["docs"],
              coverage: [evidenceScope("docs")],
              conditions: [],
              status: "verified",
              note: "docs",
            },
          ],
          unverified: [],
        }),
        stop,
        stop,
      ]
      yield* session.resume(sessionID)
      const messages = yield* session.context(sessionID)
      const result = messages
        .flatMap((message) => (message.type === "assistant" ? message.content : []))
        .find((part) => part.type === "tool" && part.id === "inspect-freshness")
      expect(result).toMatchObject({
        state: {
          status: "completed",
          structured: {
            checks: [
              { callID: "code", fresh: true, changedTargets: [] },
              { callID: "docs", fresh: false, changedTargets: [`${dir.path}/README.md`] },
            ],
            problems: [expect.stringContaining("stale check docs")],
            historyCandidates: [
              { callID: "code", exit: 0 },
              { callID: "docs", exit: 0 },
            ],
          },
        },
      })
      expect(requests.some((request) => JSON.stringify(request.messages).includes("stale check docs"))).toBe(true)
      expect(executions).toBe(2)
      expect(
        SessionOutcome.derive(
          messages,
          false,
          undefined,
          yield* SessionOutcome.fingerprint(fs, [`${dir.path}/source.js`, `${dir.path}/README.md`]),
          [],
        ).state,
      ).toBe("completed_unverified")
    }),
  )

  it.effect("persists a real requirement review and keeps declared gaps unverified despite a done message", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "Check",
          input: Schema.Struct({}),
          output: Schema.Struct({ exit: Schema.Number }),
          execute: () => Effect.succeed({ exit: 0 }),
        }),
      })
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "保留全部自有字符串键；失败不修改输入。" }),
        resume: false,
      })
      const call = (id: string, name: string, input: Record<string, unknown>) => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id, name, input }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      const stop = fragmentFixture("text", "done", ["Done."]).completeEvents
      responses = [
        call("check", "bash", {}),
        stop,
        call("inspect-review", "verification_review", {}),
        call("submit-review", "verification_review", {
          items: [
            { requirement: 1, evidence: [], status: "unverified", note: "Non-enumerable keys not supported" },
            { requirement: 2, evidence: ["ev_not_a_check"], status: "unverified", note: "No current evidence" },
          ],
          unverified: ["Non-enumerable own keys are unsupported"],
        }),
        stop,
      ]
      yield* session.resume(sessionID)
      const messages = yield* session.context(sessionID)
      const inspect = messages
        .flatMap((message) => (message.type === "assistant" ? message.content : []))
        .find((part) => part.type === "tool" && part.id === "inspect-review")
      expect(inspect).toMatchObject({
        state: {
          status: "completed",
          structured: {
            requirements: [
              { id: 1, text: "保留全部自有字符串键；" },
              { id: 2, text: "失败不修改输入。" },
            ],
          },
        },
      })
      const outcome = SessionOutcome.derive(messages, false)
      expect(outcome.state).toBe("completed_unverified")
      expect(outcome.review?.unverified).toEqual(["Non-enumerable own keys are unsupported"])
      expect(outcome.missing.join(" ")).toContain("declared unverified")
      const submit = messages
        .flatMap((message) => (message.type === "assistant" ? message.content : []))
        .find((part) => part.type === "tool" && part.id === "submit-review")
      expect(submit).toMatchObject({
        state: {
          status: "completed",
          structured: { problems: [expect.stringContaining("unknown check callID ev_not_a_check")] },
        },
      })
    }).pipe(
      Effect.provide(
        VerificationReviewTool.layer.pipe(
          Layer.provide(
            Layer.mock(PermissionV2.Service, {
              assert: (input) =>
                Effect.sync(() => {
                  expect(input.action).toBe("verification_review")
                  expect(input.sessionID).toBe(sessionID)
                }),
            }),
          ),
        ),
      ),
    ),
  )

  it.effect("persists extra-scope notes without blocking current passing evidence", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "Check",
          input: Schema.Struct({}),
          output: Schema.Struct({ exit: Schema.Number, verification: Schema.Unknown }),
          execute: (_input, context) =>
            Effect.succeed({
              exit: 0,
              verification: {
                kind: "test",
                command: "node check.mjs",
                callID: context.toolCallID,
                exit: 0,
                targets: [{ path: "/src.js", digest: "fixed" }],
                requirements: ["all keys"],
              },
            }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "保留全部自有字符串键。" }), resume: false })
      const call = (id: string, name: string, input: Record<string, unknown>) => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id, name, input }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      const stop = fragmentFixture("text", "done", ["Done."]).completeEvents
      responses = [
        call("check", "bash", {}),
        stop,
        call("review", "verification_review", {
          items: [
            {
              requirement: 1,
              evidence: ["check"],
              coverage: [evidenceScope("check")],
              conditions: [],
              status: "verified",
              note: "All own string keys asserted",
            },
          ],
          unverified: [],
          notes: [
            { text: "Other platforms not tested", requirements: [] },
            { text: "Symbol keys are outside the requested string-key contract", requirements: [1] },
          ],
        }),
        stop,
      ]
      yield* session.resume(sessionID)
      const messages = yield* session.context(sessionID)
      const outcome = SessionOutcome.derive(messages, false, undefined, [{ path: "/src.js", digest: "fixed" }], [])
      expect(outcome.state).toBe("completed_verified")
      expect(outcome.review?.notes).toEqual([
        { text: "Other platforms not tested", requirements: [] },
        { text: "Symbol keys are outside the requested string-key contract", requirements: [1] },
      ])
      expect(outcome.missing).toEqual([])
      const database = yield* Database.Service
      const durable = yield* SessionOutcome.history(database.db, sessionID)
      expect(SessionOutcome.derive(durable, false, undefined, [{ path: "/src.js", digest: "fixed" }], []).state).toBe(
        "completed_verified",
      )
    }).pipe(
      Effect.provide(
        VerificationReviewTool.layer.pipe(
          Layer.provide(
            Layer.mock(PermissionV2.Service, {
              assert: () => Effect.void,
            }),
          ),
        ),
      ),
    ),
  )

  it.effect("keeps the request prefix stable across successful and failed verification calls", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "Verification fixture",
          input: Schema.Struct({ command: Schema.String, exit: Schema.Number }),
          output: Schema.Struct({
            verification: Schema.Struct({
              kind: Schema.Literal("interaction"),
              command: Schema.String,
              exit: Schema.Number,
              callID: Schema.String,
            }),
          }),
          execute: (input, context) =>
            Effect.succeed({
              verification: {
                kind: "interaction" as const,
                command: input.command,
                exit: input.exit,
                callID: context.toolCallID,
              },
            }),
          toModelOutput: () => [{ type: "text", text: "Observed check output" }],
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Verify both checks" }), resume: false })
      requests.length = 0
      responses = [
        ...[1, 0].map((exit) => [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: `check-${exit}`, name: "bash", input: { command: `check-${exit}`, exit } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ]),
        fragmentFixture("text", "done", ["One check remains failed."]).completeEvents,
        fragmentFixture("text", "reported", ["Cannot verify the remaining check."]).completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(4)
      expect(requests[3]!.system).toEqual(requests[0]!.system)
      expect(JSON.stringify(requests[3]!.messages)).toContain("Verification closing review:")
      expect(requests[1]!.system).toEqual(requests[0]!.system)
      expect(requests[2]!.system).toEqual(requests[0]!.system)
      expect(requests[2]!.tools).toEqual(requests[0]!.tools)
      expect(requests[2]!.messages.slice(0, requests[1]!.messages.length)).toEqual([...requests[1]!.messages])
      expect(JSON.stringify(requests[2]!.messages)).toContain("Verification record")
      expect(SessionOutcome.derive(yield* session.context(sessionID), false)).toMatchObject({ state: "failed" })
    }),
  )

  for (const scenario of [
    {
      name: "varied exploration",
      commands: ["missing-tool", "grep needle file", "echo ${PIPESTATUS[0]}", "inspect --other"],
      stop: false,
    },
    { name: "identical failures", commands: ["check --broken", "check --broken", "check --broken"], stop: true },
    { name: "whitespace variants", commands: ["check --broken", "check  --broken", " check --broken  "], stop: true },
    { name: "ten varied failures", commands: Array.from({ length: 10 }, (_, i) => `inspect-${i}`), stop: true },
    {
      name: "V4 multiline distinction",
      commands: ["echo one\necho two", "echo one echo two", "echo one\necho two"],
      stop: false,
    },
    { name: "V4 exact multiline repetition", commands: Array(3).fill("echo one\nfalse"), stop: true },
  ])
    it.effect(`R1 shell resilience: ${scenario.name}`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        yield* registry.register({
          bash: Tool.make({
            description: "Controlled shell results",
            input: Schema.Struct({ command: Schema.String }),
            output: Schema.Struct({ exit: Schema.Number }),
            execute: ({ command }) =>
              Effect.succeed({ exit: command === "missing-tool" ? 127 : command.includes("PIPESTATUS") ? 2 : 1 }),
          }),
        })
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Inspect and repair the workspace" }),
          resume: false,
        })
        requests.length = 0
        responses = [
          ...scenario.commands.map((command, index) => [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: `shell-${index}`, name: "bash", input: { command } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ]),
          fragmentFixture("text", "end", ["Observed results and remaining work."]).completeEvents,
        ]
        const result = yield* session.resume(sessionID).pipe(Effect.exit)
        expect(result._tag).toBe("Success")
        expect(requests).toHaveLength(scenario.commands.length + 1)
        expect(requests.at(-1)!.tools.length).toBeGreaterThan(0)
        if (scenario.commands.length >= 4) expect(JSON.stringify(requests[4]!.messages)).toContain("Change approach")
        if (!scenario.stop) expect(JSON.stringify(requests.at(-1)!.system)).not.toContain("Tool execution is stopped")
        const database = yield* Database.Service
        const before = SessionOutcome.shellRecovery(yield* SessionOutcome.history(database.db, sessionID))
        const messageID = SessionMessage.ID.create()
        const events = yield* EventV2.Service
        yield* events.publish(SessionEvent.Compaction.Started, {
          sessionID,
          messageID,
          timestamp: DateTime.makeUnsafe(1),
          reason: "manual",
        })
        yield* events.publish(SessionEvent.Compaction.Ended, {
          sessionID,
          messageID,
          timestamp: DateTime.makeUnsafe(2),
          reason: "manual",
          text: "Prior shell attempts",
          recent: "",
        })
        expect(SessionOutcome.shellRecovery(yield* SessionOutcome.history(database.db, sessionID))).toEqual(before)
        requests.length = 0
        responses = [fragmentFixture("text", "restarted", ["Report remaining failure."]).completeEvents]
        yield* session.resume(sessionID).pipe(Effect.exit)
        expect(requests[0].tools.length).toBeGreaterThan(0)
      }),
    )

  it.effect("S1 twenty shell failures retain tools and recovery reminders", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "A shell failure fixture",
          input: Schema.Struct({ command: Schema.String }),
          output: Schema.Struct({}),
          execute: () => Effect.fail(new Tool.Failure({ message: "Command could not execute" })),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Verify the artifact" }), resume: false })
      requests.length = 0
      responses = [
        ...Array.from({ length: 20 }, (_, index) => [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: `failed-shell-${index}`, name: "bash", input: { command: `bad-command-${index}` } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ]),
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(21)
      expect(requests[20]!.tools.length).toBeGreaterThan(0)
      expect(JSON.stringify(requests[4]!.messages)).toContain("Change approach")
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
    }),
  )

  for (const limit of [500])
    it.effect(
      `S1 default permits ${limit} provider turns`,
      () =>
        Effect.gen(function* () {
          yield* setup
          verificationEnabled = false
          const session = yield* SessionV2.Service
          yield* session.prompt({
            sessionID,
            prompt: Prompt.make({ text: "Continue a bounded long task" }),
            resume: false,
          })
          requests.length = 0
          responses = [
            ...Array.from({ length: limit - 1 }, (_, i) => [
              LLMEvent.stepStart({ index: 0 }),
              LLMEvent.toolCall({ id: `progress-${i}`, name: "echo", input: { text: `progress-${i}` } }),
              LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
              LLMEvent.finish({ reason: "tool-calls" }),
            ]),
            fragmentFixture("text", "closing", ["Work remains at the limit."]).completeEvents,
          ]
          yield* session.resume(sessionID)
          expect(requests).toHaveLength(limit)
          expect(requests.at(-2)!.tools.length).toBeGreaterThan(0)
          expect(requests.at(-1)!.tools.length).toBeGreaterThan(0)
          expect((yield* session.context(sessionID)).at(-1)).toMatchObject({
            finish: "stop",
          })
        }),
      180000,
    )

  it.effect("S1 explicit steps stop with summary and preserved constraints", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const agents = yield* AgentV2.Service
      yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
      yield* agents.transform((draft) =>
        draft.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 2
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Update only source files; output results.csv with values between 1 and 5." }),
        resume: false,
      })
      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "observed", name: "echo", input: { text: "observed" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "closing", ["Some constraints remain unchecked."]).completeEvents,
      ]
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Success")
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(requests).toHaveLength(2)
      expect(requests.at(-1)!.tools).toEqual([])
      expect(JSON.stringify(requests.at(-1)!.system)).toContain("explicit constraints")
      expect(JSON.stringify(requests.at(-1)!.system)).toContain(
        "allowed changes, filenames, formats, and numeric ranges",
      )
      expect(JSON.stringify(requests.at(-1)!.system)).toContain("not checked")
      expect(JSON.stringify(requests.at(-1)!.messages)).toContain("results.csv")
    }),
  )

  it.effect("production execution persists one terminal reason and counts only real provider requests", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const agents = yield* AgentV2.Service
      yield* agents.transform((draft) =>
        draft.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 2
        }),
      )
      const session = yield* SessionV2.Service
      const store = yield* SessionStore.Service
      const events = yield* EventV2.Service
      const runner = yield* SessionRunner.Service
      // Use the production coordinator/reportFailure, with this fixture's Location runner.
      const placements = yield* LayerMap.make(() => Layer.succeed(SessionRunner.Service, runner))
      const runtime = yield* Layer.build(
        AppNodeBuilder.build(SessionExecutionLocal.node, [
          [SessionStore.node, Layer.succeed(SessionStore.Service, store)],
          [EventV2.node, Layer.succeed(EventV2.Service, events)],
          [
            LocationServiceMap.node,
            Layer.succeed(
              LocationServiceMap.Service,
              placements as unknown as Context.Service.Shape<typeof LocationServiceMap.Service>,
            ),
          ],
        ]),
      )
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Finish the task" }), resume: false })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "observed", name: "echo", input: { text: "done" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "closing", ["Completed the observed action; remaining work is blocked."])
          .completeEvents,
      ]
      const result = yield* Context.get(runtime, SessionExecution.Service).resume(sessionID).pipe(Effect.exit)
      expect(result._tag).toBe("Success")
      expect(requests).toHaveLength(2)
      const before = yield* session.context(sessionID)
      expect(before.filter((message) => message.type === "assistant")).toHaveLength(2)
      expect(before.at(-1)).toMatchObject({
        finish: "stopped",
        termination: { category: "provider-turn-limit" },
      })
      expect((yield* SessionUsageQuery.read(sessionID)).total.calls).toBe(requests.length)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.context(sessionID)).toEqual(before)
      expect((yield* SessionUsageQuery.read(sessionID)).total.calls).toBe(2)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
    }),
  )

  it.effect("S1 SessionV2 prompt during Stop tail cleanup drains all admitted inputs after cleanup", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const sessions = yield* SessionV2.Service
      const database = yield* Database.Service
      const execution = yield* SessionExecution.Service
      const jobs = yield* BackgroundJob.Service
      const started = yield* Deferred.make<void>()
      const cleaning = yield* Deferred.make<void>()
      const gate = yield* Deferred.make<void>()
      const job = yield* jobs.start({
        type: "bash",
        metadata: { sessionID, kind: "task" },
        run: Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(Deferred.succeed(cleaning, undefined).pipe(Effect.andThen(Deferred.await(gate)))),
        ),
      })
      yield* Deferred.await(started)
      const stop = yield* sessions.interrupt(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(cleaning)
      const before = requests.length
      const inputs = yield* Effect.forEach(["New explicit task one", "New explicit task two"], (text) =>
        sessions.prompt({ sessionID, prompt: Prompt.make({ text }) }),
      )
      expect(yield* SessionInput.pending(database.db, sessionID)).toHaveLength(2)
      expect(requests).toHaveLength(before)
      responses = [fragmentFixture("text", "new-intent", ["New explicit task handled"]).completeEvents]
      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(stop)
      yield* execution.wait!(sessionID)
      expect((yield* jobs.get(job.id))?.status).toBe("cancelled")
      expect(yield* SessionInput.pending(database.db, sessionID)).toEqual([])
      expect(requests).toHaveLength(before + 1)
      expect(
        (yield* sessions.context(sessionID)).filter((message) => message.type === "user").map((message) => message.id),
      ).toEqual(inputs.map((input) => input.id))
    }),
  )

  it.effect("S1 production Stop freezes a durably admitted host completion until manual resume without rerunning", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      executions.length = 0
      const sessions = yield* SessionV2.Service
      const store = yield* SessionStore.Service
      const events = yield* EventV2.Service
      const database = yield* Database.Service
      const runner = yield* SessionRunner.Service
      const placements = yield* LayerMap.make(() => Layer.succeed(SessionRunner.Service, runner))
      const runtime = yield* Layer.build(
        AppNodeBuilder.build(SessionExecutionLocal.node, [
          [SessionStore.node, Layer.succeed(SessionStore.Service, store)],
          [EventV2.node, Layer.succeed(EventV2.Service, events)],
          [
            LocationServiceMap.node,
            Layer.succeed(
              LocationServiceMap.Service,
              placements as unknown as Context.Service.Shape<typeof LocationServiceMap.Service>,
            ),
          ],
        ]),
      )
      const execution = Context.get(runtime, SessionExecution.Service)
      const original = yield* sessions.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Original task" }),
        resume: false,
      })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "once", name: "echo", input: { text: "original result" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "initial-done", ["Initial task done"]).completeEvents,
      ]
      yield* execution.resume(sessionID)
      expect(executions).toEqual(["original result"])
      const count = requests.length
      yield* SessionInput.admit(database.db, events, {
        id: SessionMessage.ID.create(),
        sessionID,
        delivery: "queue",
        prompt: Prompt.make({ text: "Read original result; do not rerun" }),
        completion: { type: "bash-completion", sourceMessageID: original.id, jobID: "existing-job" },
      })
      yield* execution.freezeWake!(sessionID)
      yield* events.publish(SessionExecution.Stopped, { sessionID })
      yield* execution.interrupt(sessionID)
      yield* events.publish(SessionExecution.Wake, { sessionID })
      yield* Effect.yieldNow
      expect(requests).toHaveLength(count)
      expect((yield* execution.active).size).toBe(0)
      expect(yield* SessionInput.pending(database.db, sessionID)).toHaveLength(1)
      responses = [fragmentFixture("text", "read-existing", ["Read the existing output"]).completeEvents]
      yield* execution.resume(sessionID)
      expect(executions).toEqual(["original result"])
      expect(requests).toHaveLength(count + 1)
      expect(JSON.stringify(requests.at(-1)!.messages)).toContain("Read original result; do not rerun")
      expect(SessionOutcome.requested(yield* sessions.context(sessionID)).sourceMessageID).toBe(original.id)
      // Exercise the production local service, including three independently settling tail resources.
      const cleaning = yield* Deferred.make<void>()
      const gates = yield* Effect.forEach([0, 1, 2], () => Deferred.make<void>())
      const stop = yield* execution
        .interrupt(
          sessionID,
          Deferred.succeed(cleaning, undefined).pipe(
            Effect.andThen(Effect.all(gates.map(Deferred.await), { concurrency: "unbounded", discard: true })),
          ),
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(cleaning)
      const before = requests.length
      const inputs = yield* Effect.forEach(["Fresh task one", "Fresh task two"], (text) =>
        Effect.gen(function* () {
          const wake = yield* execution.prepareWake!(sessionID)
          const input = yield* SessionInput.admit(database.db, events, {
            id: SessionMessage.ID.create(),
            sessionID,
            delivery: "steer",
            prompt: Prompt.make({ text }),
          })
          yield* wake
          return input
        }),
      )
      for (const gate of gates.slice(0, 2)) {
        yield* Deferred.succeed(gate, undefined)
        yield* Effect.yieldNow
        expect(requests).toHaveLength(before)
      }
      yield* events.publish(SessionExecution.Wake, { sessionID })
      responses = [fragmentFixture("text", "fresh-done", ["Fresh task handled"]).completeEvents]
      yield* Deferred.succeed(gates[2], undefined)
      yield* Fiber.join(stop)
      yield* execution.wait!(sessionID)
      expect(requests).toHaveLength(before + 1)
      expect(yield* SessionInput.pending(database.db, sessionID)).toEqual([])
      expect(
        (yield* sessions.context(sessionID)).filter((message) => inputs.some((input) => input.id === message.id)),
      ).toHaveLength(2)
    }),
  )
  it.effect("retains a passed check at the turn limit without claiming overall completion", () =>
    Effect.gen(function* () {
      yield* setup
      const agents = yield* AgentV2.Service
      yield* agents.transform((draft) =>
        draft.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 2
        }),
      )
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "A recorded check",
          input: Schema.Struct({}),
          output: Schema.Struct({ verification: Schema.Unknown }),
          execute: (_input, context) =>
            Effect.succeed({
              verification: { kind: "test", command: "bun test", callID: context.toolCallID, exit: 0 },
            }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Verify the artifact" }), resume: false })
      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "passed-before-limit", name: "bash", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "report", ["The observed check passed; the turn limit stopped further work."])
          .completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(requests[1]!.tools).toEqual([])
      expect(requests[1]!.toolChoice).toMatchObject({ type: "none" })
      expect(JSON.stringify(requests[1]!.messages)).toContain("passed-before-limit")
      expect(JSON.stringify(requests[1]!.messages)).toContain("Do not invent pending checks")
      const context = yield* session.context(sessionID)
      expect(context.at(-1)).toMatchObject({ finish: "stopped", termination: { category: "provider-turn-limit" } })
      const outcome = SessionOutcome.derive(context, false)
      expect(outcome.state).toBe("stopped")
      expect(outcome.checks).toContainEqual(expect.objectContaining({ callID: "passed-before-limit", exit: 0 }))
    }),
  )

  it.effect("returns policy-blocked tools to the model and continues", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        blocked: Tool.make({
          description: "Fail because policy blocked execution",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: () =>
            Effect.fail(new PermissionV2.BlockedError({ rules: [] })).pipe(
              Effect.mapError(() => new Tool.Failure({ message: "Permission blocked" })),
            ),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call blocked" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-blocked", name: "blocked", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call blocked" },
        {
          type: "assistant",
          content: [
            { type: "tool", id: "call-blocked", state: { status: "error", error: { message: "Permission blocked" } } },
          ],
        },
        { type: "assistant", finish: "stop" },
      ])
    }),
  )

  it.effect("settles every called tool when a real permission deny interrupts queued execution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const agents = yield* AgentV2.Service
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const store = yield* SessionStore.Service
      const permissions = Context.get(
        yield* Layer.build(
          AppNodeBuilder.build(PermissionV2.node, [
            [AgentV2.node, Layer.succeed(AgentV2.Service, agents)],
            [Database.node, Layer.succeed(Database.Service, database)],
            [EventV2.node, Layer.succeed(EventV2.Service, events)],
            [SessionStore.node, Layer.succeed(SessionStore.Service, store)],
            [Location.node, fixtureLocation],
            [Config.node, config],
          ]),
        ),
        PermissionV2.Service,
      )
      yield* agents.transform((draft) =>
        draft.update(AgentV2.ID.make("build"), (agent) => {
          agent.permissions.push({ action: "external_directory", resource: "*", effect: "deny" })
        }),
      )
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        denied: Tool.make({
          description: "Request an explicitly denied directory",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: () =>
            permissions.assert({ sessionID, action: "external_directory", resources: ["outside"], save: [] }).pipe(
              Effect.mapError((error) => safetyFailure(error) ?? new Tool.Failure({ message: error.message })),
              Effect.map(() => {
                executions.push("denied side effect")
                return {}
              }),
            ),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call denied" }), resume: false })
      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-denied", name: "denied", input: {} }),
          LLMEvent.toolCall({ id: "call-after-deny", name: "echo", input: { text: "must not run" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "unexpected", ["Must not continue"]).completeEvents,
      ]
      const exit = yield* session.resume(sessionID).pipe(Effect.exit)
      const history = yield* session.context(sessionID)
      expect(history).toMatchObject([
        { type: "user" },
        {
          type: "assistant",
          finish: "interrupted",
          termination: { category: "interrupted", source: "permission" },
          content: [
            { type: "tool", id: "call-denied", state: { status: "error" } },
            { type: "tool", id: "call-after-deny", state: { status: "error" } },
          ],
        },
      ])
      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure") expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(requests).toHaveLength(1)
      expect(executions).toEqual([])
      const rows = yield* database.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, sessionID))
        .all()
        .pipe(Effect.orDie)
      for (const callID of ["call-denied", "call-after-deny"]) {
        expect(
          rows.filter(
            (row) => row.type === EventV2.versionedType(SessionEvent.Tool.Called.type, 1) && row.data.callID === callID,
          ),
        ).toHaveLength(1)
        expect(
          rows.filter(
            (row) => row.type === EventV2.versionedType(SessionEvent.Tool.Failed.type, 1) && row.data.callID === callID,
          ),
        ).toHaveLength(1)
      }
      expect(JSON.stringify(rows)).toContain("PermissionV2.BlockedError")
    }),
  )

  it.effect("interrupts runner continuation when permission approval is declined", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        declined: Tool.make({
          description: "Fail because the user declined approval",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: () => Effect.die(new PermissionV2.DeclinedError()),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call declined" }), resume: false })

      requests.length = 0
      executions.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "call-declined", name: "declined", input: {} }),
        LLMEvent.toolCall({ id: "call-after-decline", name: "echo", input: { text: "must not run" } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]

      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure") expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(requests).toHaveLength(1)
      expect(executions).toEqual([])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call declined" },
        {
          type: "assistant",
          finish: "interrupted",
          time: { completed: expect.anything() },
          content: [
            {
              type: "tool",
              id: "call-declined",
              state: { status: "error", error: { message: "Tool execution interrupted" } },
            },
            {
              type: "tool",
              id: "call-after-decline",
              state: { status: "error", error: { message: "Tool execution interrupted" } },
            },
          ],
        },
      ])
    }),
  )

  it.effect("returns permission corrections to the model and continues", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        corrected: Tool.make({
          description: "Fail with user correction feedback",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: () =>
            Effect.fail(new PermissionV2.CorrectedError({ feedback: "Use another tool" })).pipe(
              Effect.mapError(() => new Tool.Failure({ message: "Use another tool" })),
            ),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call corrected" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-corrected", name: "corrected", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call corrected" },
        {
          type: "assistant",
          content: [
            { type: "tool", id: "call-corrected", state: { status: "error", error: { message: "Use another tool" } } },
          ],
        },
        { type: "assistant", finish: "stop" },
      ])
    }),
  )

  it.effect("interrupts runner continuation when a question is dismissed", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      const questions = yield* QuestionV2.Service
      yield* registry.register({
        question: Tool.make({
          description: "Ask the user",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: (_, context) =>
            questions.ask({ sessionID: context.sessionID, questions: [] }).pipe(Effect.as({}), Effect.orDie),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Ask then stop" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-question", name: "question", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [],
      ]

      const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      let pending = yield* questions.list()
      while (pending.length === 0) {
        yield* Effect.yieldNow
        pending = yield* questions.list()
      }
      yield* questions.reject(pending[0]!.id)
      const exit = yield* Fiber.join(run)

      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure") expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Ask then stop" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-question",
              state: { status: "error", error: { type: "unknown", message: "Tool execution interrupted" } },
            },
          ],
        },
      ])
    }),
  )

  it.effect("awaits started local tools before surfacing provider stream failure", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Settle before failing" }), resume: false })
      const failure = permanentProviderFailure()
      toolExecutionGate = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-before-failure", name: "echo", input: { text: "settle" } }),
        ]),
        Stream.fail(failure),
      )

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (executions.length === 0) yield* Effect.yieldNow
      yield* Effect.yieldNow
      yield* Deferred.succeed(toolExecutionGate, undefined)
      expect(yield* Fiber.join(run).pipe(Effect.flip)).toBe(failure)
      toolExecutionGate = undefined

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Settle before failing" },
        {
          type: "assistant",
          content: [
            { type: "tool", id: "call-before-failure", state: { status: "completed", structured: { text: "settle" } } },
          ],
        },
      ])
    }),
  )

  it.effect("durably fails blocked local tools when a provider turn is interrupted", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt blocked tool" }), resume: false })
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-before-interrupt", name: "echo", input: { text: "blocked" } }),
        ]),
        Stream.never,
      )

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (executions.length === 0) yield* Effect.yieldNow
      yield* session.interrupt(sessionID)
      toolExecutionGate = undefined

      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      yield* session.interrupt(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Interrupt blocked tool" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-before-interrupt",
              state: { status: "error", error: { type: "unknown", message: "Tool execution interrupted" } },
            },
          ],
        },
      ])

      yield* replaySessionProjection(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Interrupt blocked tool" },
        { type: "assistant", content: [{ type: "tool", id: "call-before-interrupt", state: { status: "error" } }] },
      ])
      requests.length = 0
      responseStream = undefined
      response = []
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(0)
      expect(executions).toEqual(["blocked"])
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("工具效果不确定")
    }),
  )

  it.effect("continues after the user stopped a running tool and then asks to go on", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Stop me mid-tool" }), resume: false })
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-stopped", name: "echo", input: { text: "blocked" } }),
        ]),
        Stream.never,
      )
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (executions.length === 0) yield* Effect.yieldNow
      yield* session.interrupt(sessionID)
      toolExecutionGate = undefined
      yield* Fiber.await(run)

      requests.length = 0
      responseStream = undefined
      responses = [fragmentFixture("text", "after-stop", ["Checked and finished."]).completeEvents]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      yield* session.resume(sessionID)
      // The model is asked again, and it can see that its tool call was interrupted.
      expect(requests).toHaveLength(1)
      expect(JSON.stringify(requests[0].messages)).toContain("Tool execution interrupted")
      const context = yield* session.context(sessionID)
      expect(JSON.stringify(context)).not.toContain("工具效果不确定")
      expect(context.at(-1)).toMatchObject({ type: "assistant", finish: "stop" })
    }),
  )

  it.effect("interrupts a blocked provider turn without local tool execution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt provider" }), resume: false })
      requests.length = 0
      response = []
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.interrupt(sessionID)
      const exit = yield* Fiber.await(run)
      streamGate = undefined
      streamStarted = undefined

      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBeTrue()
      expect(requests).toHaveLength(1)
      yield* session.interrupt(sessionID)
    }),
  )

  it.effect("durably fails blocked local tools when interrupted while awaiting settlement", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt tool settlement" }), resume: false })
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "call-await-interrupt", name: "echo", input: { text: "blocked" } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]

      const runner = yield* SessionRunner.Service
      const run = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
      while (executions.length === 0) yield* Effect.yieldNow
      yield* Fiber.interrupt(run)
      toolExecutionGate = undefined

      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Interrupt tool settlement" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-await-interrupt",
              state: { status: "error", error: { type: "unknown", message: "Tool execution interrupted" } },
            },
          ],
        },
      ])
    }),
  )

  it.effect("preserves reported provider usage when interrupted during local tool settlement", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Interrupt after provider finish" }),
        resume: false,
      })
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      const providerFinished = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-usage-interrupt", name: "echo", input: { text: "blocked" } }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "tool-calls",
            usage: {
              inputTokens: 120,
              nonCachedInputTokens: 20,
              cacheReadInputTokens: 100,
              outputTokens: 30,
              reasoningTokens: 10,
            },
          }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ]),
        Stream.fromEffect(Deferred.succeed(providerFinished, undefined)).pipe(Stream.drain),
      )
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(providerFinished)
      while (executions.length === 0) yield* Effect.yieldNow
      yield* session.interrupt(sessionID)
      toolExecutionGate = undefined
      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "interrupted" })
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ total: 150, calls: 1, unreported: 0 })
      yield* session.interrupt(sessionID)
      yield* replaySessionProjection(sessionID)
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ total: 150, calls: 1, unreported: 0 })
    }),
  )

  it.effect("S1 output exhaustion preserves recovery then stops with a summary", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = Model.make({
        id: "fake-model",
        provider: "fake",
        route: OpenAIChat.route.with({
          limits: { context: 200000, output: 64000 },
        }),
      })
      sessionOutput = { fake: { "fake-model": { initial: 16000, maximum: 64000 } } }
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Complete the change" }), resume: false })
      requests.length = 0
      response = reasoningLimitResponse()
      expect(Exit.isFailure(yield* session.resume(sessionID).pipe(Effect.exit))).toBe(false)
      expect(requests.map((request) => request.generation?.maxTokens)).toEqual([16000, 32000, 64000])
      expect(requests.every((request) => request.tools.length > 0)).toBe(true)
      expect(yield* session.outcome(sessionID)).toMatchObject({
        state: "stopped",
        termination: { category: "output-exhausted" },
      })
    }),
  )

  it.live("707 real-clock S1 output exhaustion preserves recovery then stops with a summary", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = Model.make({
        id: "fake-model",
        provider: "fake",
        route: OpenAIChat.route.with({
          limits: { context: 200000, output: 64000 },
        }),
      })
      sessionOutput = { fake: { "fake-model": { initial: 16000, maximum: 64000 } } }
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Complete the change" }), resume: false })
      requests.length = 0
      response = reasoningLimitResponse()
      expect(Exit.isFailure(yield* session.resume(sessionID).pipe(Effect.exit))).toBe(false)
      expect(requests.map((request) => request.generation?.maxTokens)).toEqual([16000, 32000, 64000])
      expect(requests.every((request) => request.tools.length > 0)).toBe(true)
      expect(yield* session.outcome(sessionID)).toMatchObject({
        state: "stopped",
        termination: { category: "output-exhausted" },
      })
    }),
  )

  for (const turn of [2, 3]) {
    for (const mode of ["silent", "disconnect", "complete", "stop", "tool-stop"] as const) {
      it.effect(
        `707 Runner turn ${turn} ${mode} cancels and releases without duplicate side effects or busy ownership`,
        () =>
          Effect.gen(function* () {
            yield* setup
            currentModel = Model.make({
              id: "fake-model",
              provider: "fake",
              route: OpenAIChat.route.with({ limits: { context: 200000, output: 64000 } }),
            })
            sessionOutput = { fake: { "fake-model": { initial: 16000, maximum: 64000 } } }
            const session = yield* SessionV2.Service
            const events = yield* EventV2.Service
            const started = yield* Deferred.make<void>()
            const released: number[] = []
            let retries = 0
            yield* session.prompt({
              sessionID,
              prompt: Prompt.make({ text: "707 later provider lifecycle" }),
              resume: false,
            })
            requests.length = 0
            executions.length = 0
            response = reasoningLimitResponse()
            toolExecutionGate = yield* Deferred.make<void>()
            toolExecutionsStarted = yield* Deferred.make<void>()
            toolExecutionsReady = 1
            yield* events.listen((event) =>
              event.type === SessionEvent.Retried.type
                ? Effect.sync(() => {
                    retries++
                    if (retries !== turn - 1) return
                    responseStream = Stream.unwrap(
                      Effect.gen(function* () {
                        yield* Effect.addFinalizer(() =>
                          Effect.sync(() => {
                            released.push(turn)
                          }),
                        )
                        yield* Deferred.succeed(started, undefined)
                        if (mode === "silent" || mode === "stop") return Stream.fromEffect(Effect.never)
                        if (mode === "disconnect")
                          return Stream.concat(
                            Stream.fromIterable([
                              LLMEvent.stepStart({ index: 0 }),
                              LLMEvent.textStart({ id: "707-partial" }),
                              LLMEvent.textDelta({ id: "707-partial", text: "partial" }),
                            ]),
                            Stream.fail(
                              new LLMError({
                                module: "test",
                                method: "stream",
                                reason: new TransportReason({
                                  kind: "StreamReadError",
                                  message: "707 disconnected after output",
                                }),
                              }),
                            ),
                          )
                        if (mode === "tool-stop")
                          return Stream.fromIterable([
                            LLMEvent.stepStart({ index: 0 }),
                            LLMEvent.toolCall({ id: "707-once", name: "echo", input: { text: "once" } }),
                            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
                            LLMEvent.finish({ reason: "tool-calls" }),
                          ])
                        return Stream.fromIterable(fragmentFixture("text", "707-complete", ["Done."]).completeEvents)
                      }),
                    )
                  })
                : Effect.void,
            )
            const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
            yield* Deferred.await(started)
            if (mode === "silent") yield* adjust("180 seconds")
            if (mode === "stop") yield* session.interrupt(sessionID)
            if (mode === "tool-stop") {
              yield* Deferred.await(toolExecutionsStarted)
              yield* adjust("181 seconds")
              expect(activeToolExecutions).toBe(1)
              yield* session.interrupt(sessionID)
            }
            const result = yield* Fiber.join(run)
            expect(requests).toHaveLength(turn)
            expect(released).toEqual([turn])
            expect(executions).toEqual(mode === "tool-stop" ? ["once"] : [])
            expect(activeToolExecutions).toBe(0)
            expect(Exit.isSuccess(result)).toBe(mode === "complete")
            expect((yield* session.outcome(sessionID)).state).not.toBe("running")
            const execution = yield* SessionExecution.Service
            expect((yield* execution.active).has(sessionID)).toBe(false)
            if (mode === "disconnect") {
              expect(
                (yield* session.context(sessionID)).some(
                  (message) =>
                    message.type === "assistant" && message.error?.message.includes("707 disconnected after output"),
                ),
              ).toBe(true)
              yield* adjust("30 minutes")
              expect(requests).toHaveLength(turn)
              response = fragmentFixture("text", "707-network-recovered", ["Recovered."]).completeEvents
              yield* session.resume(sessionID)
              expect(requests).toHaveLength(turn + 1)
            }
          }),
      )
    }
  }

  for (const scenario of [
    "accepted",
    "rejected",
    "other-error",
    "hard-limit",
    "wrong-endpoint",
    "unconfigured",
    "repeated",
  ] as const) {
    it.effect(`unknown-capacity Runner: ${scenario}`, () =>
      Effect.gen(function* () {
        yield* setup
        const endpoint = "https://probe.test/v1"
        currentModel = Model.make({
          id: "fake-model",
          provider: "fake",
          route: OpenAIChat.route.with({
            endpoint: { baseURL: endpoint },
            generation: scenario === "hard-limit" ? { maxTokens: 16000 } : undefined,
          }),
        })
        sessionOutput = {
          fake: {
            "fake-model": {
              initial: 16000,
              maximum: 64000,
              ...(scenario === "unconfigured"
                ? {}
                : { unknown_capacity: { endpoint: scenario === "wrong-endpoint" ? "https://other.test" : endpoint } }),
            },
          },
        }
        const session = yield* SessionV2.Service
        const database = yield* Database.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Complete the change" }), resume: false })
        requests.length = 0
        const stop = fragmentFixture("text", "done", ["Done."]).completeEvents
        const rejection = new LLMError({
          module: "test",
          method: "stream",
          reason: new InvalidRequestReason({
            message: scenario === "other-error" ? "invalid messages" : "max_completion_tokens exceeds maximum allowed",
            parameter: scenario === "other-error" ? "messages" : "max_completion_tokens",
          }),
        })
        responses =
          scenario === "rejected" || scenario === "other-error"
            ? [reasoningLimitResponse(), rejection, stop]
            : scenario === "repeated"
              ? [reasoningLimitResponse(), reasoningLimitResponse(), stop]
              : [reasoningLimitResponse(), stop]
        const result = yield* session.resume(sessionID).pipe(Effect.exit)
        expect(Exit.isFailure(result)).toBe(scenario === "other-error")
        expect(requests.map((request) => request.generation?.maxTokens)).toEqual(
          scenario === "rejected"
            ? [16000, 32000, 16000]
            : [16000, ["hard-limit", "wrong-endpoint", "unconfigured"].includes(scenario) ? 16000 : 32000],
        )
        const state = yield* SessionOutputRecovery.read(database.db, sessionID)
        expect(state.rejected.size).toBe(scenario === "rejected" ? 1 : 0)
        if (scenario === "rejected") {
          expect(
            (yield* session.context(sessionID)).some(
              (message) => message.type === "assistant" && message.error?.message.includes("maximum allowed"),
            ),
          ).toBe(true)
          expect((yield* SessionUsageQuery.read(sessionID)).total.unreported).toBeGreaterThan(0)
        }
      }),
    )
  }

  for (const enabled of [undefined, false])
    it.effect(`verification ${enabled ?? "default"} removes active interventions without granting verified`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = enabled
        yield* Layer.build(VerificationReviewTool.layer.pipe(Layer.provide(permission)))
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        yield* registry.register({
          bash: Tool.make({
            description: "check",
            input: Schema.Struct({}),
            output: Schema.Struct({ exit: Schema.Number }),
            execute: () => Effect.succeed({ exit: 0 }),
          }),
        })
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Implement and test CSV parsing" }),
          resume: false,
        })
        requests.length = 0
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "check", name: "bash", input: {} }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "done", ["Done."]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(2)
        expect(JSON.stringify(requests)).not.toContain("Verification rules:")
        expect(JSON.stringify(requests)).not.toContain("Host requirement index")
        expect(JSON.stringify(requests)).not.toContain("Verification closing review:")
        expect(requests.every((request) => !request.tools.some((tool) => tool.name === "verification_review"))).toBe(
          true,
        )
        expect(yield* session.outcome(sessionID)).toMatchObject({
          state: "completed",
          missing: ["requirement 1 unverified: Implement and test CSV parsing"],
        })
        verificationEnabled = true
        yield* replaySessionProjection(sessionID)
        expect(yield* session.outcome(sessionID)).toMatchObject({
          state: "completed",
          missing: ["requirement 1 unverified: Implement and test CSV parsing"],
        })
      }).pipe(Effect.scoped),
    )

  it.effect("respects explicit output ceilings even when a soft policy permits more", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = Model.make({
        id: "fake-model",
        provider: "fake",
        route: OpenAIChat.route.with({
          generation: { maxTokens: 16000 },
          limits: { context: 200000, output: 64000 },
        }),
      })
      sessionOutput = { fake: { "fake-model": { initial: 16000, maximum: 64000 } } }
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Complete the change" }), resume: false })
      requests.length = 0
      response = reasoningLimitResponse()
      yield* session.resume(sessionID)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(requests.map((request) => request.generation?.maxTokens)).toEqual([16000, 16000])
    }),
  )

  it.effect("keeps tools available when an empty length response is recovered", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Complete the change" }), resume: false })
      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "length" }),
          LLMEvent.finish({ reason: "length" }),
        ],
        fragmentFixture("text", "done", ["Done."]).completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(requests[1].tools.length).toBeGreaterThan(0)
      expect(requests[1].generation?.maxTokens).toBeUndefined()
    }),
  )

  it.effect("does not automatically retry an exhausted turn with provider-executed tools", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Complete the change" }), resume: false })
      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "hosted", name: "search", input: {}, providerExecuted: true }),
        LLMEvent.stepFinish({ index: 0, reason: "length" }),
        LLMEvent.finish({ reason: "length" }),
      ]
      expect((yield* session.resume(sessionID).pipe(Effect.exit))._tag).toBe("Failure")
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("工具效果不确定")
      expect(requests).toHaveLength(1)
    }),
  )

  it.effect("recovers reasoning exhaustion once with tools and accounts for both provider turns", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Build the requested game" }), resume: false })
      requests.length = 0
      executions.length = 0
      responses = [
        reasoningLimitResponse(),
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "recovered-action", name: "echo", input: { text: "small action" } }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "tool-calls",
            usage: { inputTokens: 20, nonCachedInputTokens: 20, outputTokens: 10 },
          }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "stop",
            usage: { inputTokens: 10, nonCachedInputTokens: 10, outputTokens: 5 },
          }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(3)
      expect(requests[1].tools.some((tool) => tool.name === "echo")).toBe(true)
      expect(requests[1].toolChoice?.type).not.toBe("none")
      expect(requests[1].model).toEqual(requests[0].model)
      expect(requests[1].generation).toEqual(requests[0].generation)
      expect(userTexts(requests[1])).toContain("Build the requested game")
      expect(JSON.stringify(requests[1].system)).toBe(JSON.stringify(requests[0].system))
      expect(JSON.stringify(requests[1].tools)).toBe(JSON.stringify(requests[0].tools))
      expect(JSON.stringify(requests[1].messages[0])).toBe(JSON.stringify(requests[0].messages[0]))
      expect(
        requests[1].messages.some(
          (message) => message.role === "system" && JSON.stringify(message.content).includes("Output recovery"),
        ),
      ).toBe(true)
      const target = OpenAIChat.route.with({ auth: Auth.bearer("offline") }).model({ id: "fixture" })
      const prepared = yield* LLMClient.prepare<OpenAIChat.OpenAIChatBody>(
        LLM.updateRequest(requests[1], { model: target }),
      )
      expect(prepared.body.messages.find((message) => JSON.stringify(message).includes("Output recovery"))?.role).toBe(
        "user",
      )
      expect(executions).toEqual(["small action"])
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({
        total: 16529,
        calls: 3,
        unreported: 0,
      })
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
      const database = yield* Database.Service
      const retries = yield* database.db
        .select({ data: EventTable.data })
        .from(EventTable)
        .where(eq(EventTable.type, EventV2.versionedType(SessionEvent.Retried.type, 1)))
        .all()
        .pipe(Effect.orDie)
      expect(retries).toHaveLength(1)
      expect(retries[0].data).toMatchObject({
        attempt: 1,
        error: {
          metadata: {
            phase: "reasoning-exhaustion",
            category: "length",
            reasoningTokens: "16384",
          },
        },
      })
    }),
  )

  it.effect("does not reset reasoning recovery after compaction, replay or a new drain; new input gets one", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First task" }), resume: false })
      requests.length = 0
      response = reasoningLimitResponse()
      yield* session.resume(sessionID)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(requests).toHaveLength(2)
      const messageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Compaction.Started, {
        sessionID,
        messageID,
        timestamp: yield* DateTime.now,
        reason: "manual",
      })
      yield* events.publish(SessionEvent.Compaction.Ended, {
        sessionID,
        messageID,
        timestamp: yield* DateTime.now,
        reason: "manual",
        text: "Prior task",
        recent: "",
      })
      yield* replaySessionProjection(sessionID)
      requests.length = 0
      yield* session.resume(sessionID)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(requests).toHaveLength(1)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "New task" }), resume: false })
      requests.length = 0
      yield* session.resume(sessionID)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("renews output recovery only after host-observed file changes", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const database = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Complete the change" }), resume: false })
      response = reasoningLimitResponse()
      yield* session.resume(sessionID).pipe(Effect.exit)
      expect((yield* SessionOutputRecovery.read(database.db, sessionID)).attempts.get("reasoning-exhaustion")).toBe(1)
      const row = yield* database.db
        .select({ data: EventTable.data })
        .from(EventTable)
        .where(
          eq(
            EventTable.type,
            EventV2.versionedType(SessionEvent.Step.Ended.type, SessionEvent.Step.Ended.durable?.version ?? 1),
          ),
        )
        .get()
        .pipe(Effect.orDie)
      const step = Schema.decodeUnknownSync(SessionEvent.Step.Ended.data)(row!.data)
      yield* events.publish(SessionEvent.Step.Ended, { ...step, finish: "stop", files: [] })
      expect((yield* SessionOutputRecovery.read(database.db, sessionID)).attempts.get("reasoning-exhaustion")).toBe(1)
      yield* events.publish(
        SessionEvent.Step.Ended,
        Schema.decodeUnknownSync(SessionEvent.Step.Ended.data)({
          ...row!.data,
          finish: "tool-calls",
          files: ["changed.ts"],
        }),
      )
      expect((yield* SessionOutputRecovery.read(database.db, sessionID)).attempts.size).toBe(0)
      yield* replaySessionProjection(sessionID)
      expect((yield* SessionOutputRecovery.read(database.db, sessionID)).attempts.size).toBe(0)
    }),
  )

  it.effect("keeps the existing text continuation allowance separate from reasoning recovery", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Explain the result" }), resume: false })
      requests.length = 0
      responses = [
        reasoningLimitResponse(),
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "answer" }),
          LLMEvent.textDelta({ id: "answer", text: "Partial answer" }),
          LLMEvent.textEnd({ id: "answer" }),
          LLMEvent.stepFinish({ index: 0, reason: "length" }),
          LLMEvent.finish({ reason: "length" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(3)
      expect(requests[1].toolChoice?.type).not.toBe("none")
      expect(requests[2].toolChoice?.type).toBe("none")
      expect(requests[2].tools).toEqual([])
      expect(JSON.stringify(requests[2].messages)).toContain("Partial answer")
    }),
  )

  for (const partial of [false, true]) {
    it.effect(`retains ${partial ? "partial tool rejection" : "completed tool result"} during output recovery`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Work safely" }), resume: false })
        requests.length = 0
        executions.length = 0
        response = reasoningLimitResponse()
        response.splice(
          4,
          0,
          ...(partial
            ? [
                LLMEvent.toolInputStart({ id: "partial-reasoning-tool", name: "echo" }),
                LLMEvent.toolInputDelta({ id: "partial-reasoning-tool", name: "echo", text: '{"text":' }),
              ]
            : [LLMEvent.toolCall({ id: "reasoning-tool", name: "echo", input: { text: "execute once" } })]),
        )
        responses = [
          response,
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "next-action", name: "echo", input: { text: "next action" } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "finished", ["Done."]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(3)
        expect(requests[1].tools.length).toBeGreaterThan(0)
        expect(JSON.stringify(requests[1].messages)).toContain(partial ? "not executed" : "execute once")
        expect(executions).toEqual(partial ? ["next action"] : ["execute once", "next action"])
      }),
    )
  }

  it.effect("persists request retry countdowns with retry numbers rather than request numbers", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const db = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Retry visibility" }), resume: false })
      responseStream = Stream.unwrap(
        Effect.gen(function* () {
          const observe = yield* RequestExecutor.RetryObserver
          yield* observe({
            attempt: 2,
            delayMs: 2_000,
            error: new LLMError({
              module: "RequestExecutor",
              method: "execute",
              reason: new TransportReason({ message: "connection timed out", kind: "Timeout" }),
            }),
          })
          yield* observe({
            attempt: 6,
            delayMs: 30_000,
            error: new LLMError({
              module: "RequestExecutor",
              method: "execute",
              reason: new TransportReason({ message: "connection timed out", kind: "Timeout" }),
            }),
          })
          return Stream.fromIterable(fragmentFixture("text", "done-retry", ["Done."]).completeEvents)
        }),
      )
      yield* session.resume(sessionID)
      const retries = yield* db.db
        .select()
        .from(EventTable)
        .where(eq(EventTable.type, EventV2.versionedType(SessionEvent.Retried.type, 1)))
        .all()
        .pipe(Effect.orDie)
      expect(retries.map((event) => event.data)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            attempt: 1,
            error: expect.objectContaining({
              message: expect.stringContaining("2 秒后进行第 1 次重试"),
              metadata: expect.objectContaining({ delayMs: "2000" }),
            }),
          }),
          expect.objectContaining({
            attempt: 5,
            error: expect.objectContaining({
              message: expect.stringContaining("30 秒后进行第 5 次重试"),
              metadata: expect.objectContaining({ delayMs: "30000" }),
            }),
          }),
        ]),
      )
    }),
  )

  it.effect("can cancel the reasoning recovery provider turn without another automatic attempt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Cancelable task" }), resume: false })
      requests.length = 0
      executions.length = 0
      response = reasoningLimitResponse()
      const started = yield* Deferred.make<void>()
      const gate = yield* Deferred.make<void>()
      yield* events.listen((event) =>
        event.type === SessionEvent.Retried.type
          ? Effect.sync(() => {
              streamGate = gate
              streamStarted = started
            })
          : Effect.void,
      )
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(started)
      yield* session.interrupt(sessionID)
      expect(Exit.isFailure(yield* Fiber.await(run))).toBe(true)
      expect(requests).toHaveLength(2)
      expect(executions).toEqual([])
      streamGate = undefined
      streamStarted = undefined
      requests.length = 0
      yield* session.resume(sessionID)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(requests).toHaveLength(1)
    }),
  )

  it.effect("does not recover reasoning exhaustion beyond the configured provider-turn limit", () =>
    Effect.gen(function* () {
      yield* setup
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 1
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Bounded task" }), resume: false })
      requests.length = 0
      response = reasoningLimitResponse()
      yield* session.resume(sessionID)
      expect((yield* session.outcome(sessionID)).state).toBe("stopped")
      expect(requests).toHaveLength(1)
    }),
  )

  for (const kind of ["reasoning", "whitespace", "empty", "empty-tool-calls"] as const) {
    const reason = kind === "empty-tool-calls" ? "tool-calls" : "stop"
    const label = reason === "stop" ? "a normal stop" : "an empty tool finish"
    it.effect("surfaces " + label + " with no visible answer without replaying " + kind, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Explain the results" }), resume: false })
        requests.length = 0
        const events =
          kind === "reasoning"
            ? reasoningLimitResponse().slice(1, 4)
            : kind === "whitespace"
              ? [
                  LLMEvent.textStart({ id: "blank" }),
                  LLMEvent.textDelta({ id: "blank", text: " \n\t" }),
                  LLMEvent.textEnd({ id: "blank" }),
                ]
              : []
        response = [
          LLMEvent.stepStart({ index: 0 }),
          ...events,
          LLMEvent.stepFinish({
            index: 0,
            reason,
            usage: { inputTokens: 21, nonCachedInputTokens: 21, outputTokens: 6 },
          }),
          LLMEvent.finish({ reason }),
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(1)
        expect(yield* session.outcome(sessionID)).toMatchObject({
          state: "stopped",
          termination: { category: "output-exhausted", message: expect.stringContaining("可见") },
        })
        expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ tokens: { input: 21, output: 6 } })
      }),
    )
  }

  it.effect("an empty tool finish preserves queued work without replaying the empty turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "queued", ["Next item done."]).completeEvents,
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), delivery: "queue" })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined
      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["First"])
      expect(userTexts(requests[1]!)).toEqual(["First", "Second"])
      expect(executions).toEqual([])
    }),
  )

  it.effect("keeps a real tool result after blank text and a normal stop", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo a name" }), resume: false })
      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "blank" }),
          LLMEvent.textDelta({ id: "blank", text: " \n" }),
          LLMEvent.textEnd({ id: "blank" }),
          LLMEvent.toolCall({ id: "call", name: "echo", input: { text: "once" } }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        fragmentFixture("text", "final", ["Echoed."]).completeEvents,
      ]
      yield* session.resume(sessionID)
      expect(executions).toEqual(["once"])
      expect(requests).toHaveLength(2)
      expect((yield* session.outcome(sessionID)).state).toBe("completed_unverified")
    }),
  )

  for (const reason of ["content-filter", "error", "unknown"] as const) {
    it.effect(`does not treat reasoning followed by ${reason} as output exhaustion`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Do the task" }), resume: false })
        requests.length = 0
        response = [
          ...reasoningLimitResponse().slice(0, 4),
          LLMEvent.stepFinish({ index: 0, reason }),
          LLMEvent.finish({ reason }),
        ]
        const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
        expect(Exit.isFailure(yield* Fiber.join(run))).toBe(true)
        expect(requests).toHaveLength(1)
      }),
    )
  }

  for (const reason of ["length", "content-filter", "error", "unknown"] as const) {
    it.effect(`records ${reason} as incomplete instead of successful completion`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Finish the change" }), resume: false })
        requests.length = 0
        response = [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "partial" }),
          LLMEvent.textDelta({ id: "partial", text: "I have started" }),
          LLMEvent.textEnd({ id: "partial" }),
          LLMEvent.stepFinish({ index: 0, reason }),
          LLMEvent.finish({ reason }),
        ]
        const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
        const exit = yield* Fiber.join(run)
        expect(Exit.isFailure(exit)).toBe(reason !== "length")
        expect(requests).toHaveLength(reason === "length" ? 2 : 1)
        expect((yield* session.context(sessionID)).findLast((message) => message.type === "assistant")).toMatchObject({
          type: "assistant",
          finish: reason === "length" ? "stopped" : "error",
          ...(reason === "length"
            ? { termination: { category: "text-truncation" } }
            : { error: { message: expect.any(String) } }),
        })
      }),
    )
  }

  it.effect("preserves partial output and records an unfinished provider stream as failed", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Finish the change" }), resume: false })
      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "partial" }),
        LLMEvent.textDelta({ id: "partial", text: "Partial result" }),
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      expect((yield* Fiber.join(run))._tag).toBe("Failure")
      expect(requests).toHaveLength(1)
      expect((yield* session.context(sessionID)).findLast((message) => message.type === "assistant")).toMatchObject({
        finish: "error",
        error: { message: expect.stringContaining("Provider stream ended without completing the turn") },
        content: [{ type: "text", text: "Partial result" }],
      })
    }),
  )

  it.effect("warns once near the session budget in model history without changing the system prefix", () =>
    Effect.gen(function* () {
      yield* setup
      sessionTokenBudget = 1000
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Finish the bounded task" }), resume: false })
      requests.length = 0
      responses = [750, 20, 20].map((tokens, index) => [
        LLMEvent.stepStart({ index: 0 }),
        ...(index < 2
          ? [LLMEvent.toolCall({ id: `notice-${index}`, name: "echo", input: { text: `step-${index}` } })]
          : []),
        LLMEvent.stepFinish({
          index: 0,
          reason: index < 2 ? "tool-calls" : "stop",
          usage: { inputTokens: tokens, nonCachedInputTokens: tokens, outputTokens: 0 },
        }),
        LLMEvent.finish({ reason: index < 2 ? "tool-calls" : "stop" }),
      ])
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(3)
      expect(requests[1].system).toEqual(requests[0].system)
      expect(JSON.stringify(requests[0].messages)).not.toContain("Session token budget notice")
      expect(JSON.stringify(requests[1].messages)).toContain("Session token budget notice (limit=1000)")
      expect(JSON.stringify(requests[1].messages)).toContain("250")
      const notices = (yield* session.context(sessionID)).filter(
        (message) => message.type === "synthetic" && message.text.startsWith("Session token budget notice"),
      )
      expect(notices).toHaveLength(1)
      expect(notices.flatMap((message) => (message.type === "synthetic" ? [message.text] : []))).toMatchSnapshot()
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ total: 790, calls: 3, unreported: 0 })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Report the current result" }), resume: false })
      responses = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "stop",
          usage: { inputTokens: 10, nonCachedInputTokens: 10, outputTokens: 0 },
        }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      yield* session.resume(sessionID)
      expect(
        (yield* session.context(sessionID)).filter(
          (message) => message.type === "synthetic" && message.text.startsWith("Session token budget notice"),
        ),
      ).toHaveLength(1)
    }),
  )

  it.effect("S1 different tool inputs avoid repetition snapshots", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Different inputs" }), resume: false })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          ...Array.from({ length: 8 }, (_, index) =>
            LLMEvent.toolCall({ id: "varied-" + index, name: "echo", input: { text: "input-" + index } }),
          ),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "done", ["Done"]).completeEvents,
      ]
      yield* session.resume(sessionID)
      // One start/end snapshot per provider turn; none per varied tool result.
      expect(snapshotCaptures).toBe(4)
    }),
  )

  it.effect("S1 token exhaustion during a tool waits for settlement and records one stop", () =>
    Effect.gen(function* () {
      yield* setup
      sessionTokenBudget = 100
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Finish current tool" }), resume: false })
      toolExecutionGate = yield* Deferred.make<void>()
      toolExecutionsStarted = yield* Deferred.make<void>()
      toolExecutionsReady = 1
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "blocked", name: "echo", input: { text: "completed" } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(toolExecutionsStarted)
      yield* events.publish(SessionEvent.Compaction.Failed, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: yield* DateTime.now,
        reason: "auto",
        sourceSequence: 0,
        error: { type: "unknown", message: "fixture usage" },
        usage: {
          providerID: "fake",
          reported: true,
          tokens: { input: 100, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        },
      })
      yield* adjust(1500)
      expect(run.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(toolExecutionGate, undefined)
      yield* Fiber.join(run)
      const messages = yield* session.context(sessionID)
      expect(
        messages
          .flatMap((message) => (message.type === "assistant" ? message.content : []))
          .find((part) => part.type === "tool"),
      ).toMatchObject({ state: { status: "completed" } })
      expect(messages.filter((message) => message.type === "assistant" && message.finish === "stopped")).toHaveLength(1)
      expect(requests).toHaveLength(1)
    }),
  )

  it.effect("465 autonomous delegation retains its default token ceiling and requests renewal", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      yield* insertSession(otherSessionID)
      yield* database.db
        .update(SessionTable)
        .set({ parent_id: otherSessionID, metadata: { budgetMode: "autonomous" } })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Default ceiling" }), resume: false })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "default", name: "echo", input: { text: "retained" } }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "tool-calls",
          usage: { inputTokens: 30_000_000, nonCachedInputTokens: 30_000_000, outputTokens: 0 },
        }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(JSON.stringify((yield* session.context(sessionID)).at(-1))).toContain("续授")
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({
        finish: "stopped",
        termination: { category: "budget" },
      })
    }),
  )

  it.effect("465 ordinary interaction continues beyond 30M reported tokens", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Ordinary interaction" }), resume: false })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "over-30M", name: "echo", input: { text: "retained" } }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "tool-calls",
            usage: { inputTokens: 30_000_001, nonCachedInputTokens: 30_000_001, outputTokens: 0 },
          }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "complete" }),
          LLMEvent.textDelta({ id: "complete", text: "Complete." }),
          LLMEvent.textEnd({ id: "complete" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
      expect((yield* session.outcome(sessionID)).termination?.category).not.toBe("budget")
    }),
  )

  it.effect("S1 token budget stops without failure and supports live adjustment", () =>
    Effect.gen(function* () {
      yield* setup
      qualityProgress = { facts: true }
      sessionTokenBudget = 100
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Budgeted task" }), resume: false })
      requests.length = 0
      executions.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "budget-tool", name: "echo", input: { text: "retained" } }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "tool-calls",
          usage: {
            inputTokens: 100,
            nonCachedInputTokens: 20,
            cacheReadInputTokens: 80,
            outputTokens: 20,
            reasoningTokens: 5,
          },
        }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(executions).toEqual(["retained"])
      const context = yield* session.context(sessionID)
      expect(
        context.flatMap((message) =>
          message.type === "assistant" && message.termination?.category === "budget"
            ? message.content.flatMap((part) =>
                part.type === "text" ? [JSON.stringify(part.text.replace(/msg_[a-zA-Z0-9]+/g, "message"))] : [],
              )
            : [],
        ),
      ).toMatchSnapshot()
      expect(context.at(-1)).toMatchObject({
        finish: "stopped",
        content: [{ text: expect.stringContaining("达到配置预算 100") }],
      })
      expect(SessionOutcome.derive(context, false)).toMatchObject({ state: "stopped", outcomeUnknown: false })
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ total: 120, calls: 1, unreported: 0 })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toHaveLength(context.length)
      // A fresh prompt does not reset the cumulative session budget.
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      yield* session.update({ sessionID, budget: { tokens: 300 } })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(JSON.stringify(requests.at(-1)?.messages)).toMatch(/remainingTokens\\?":180/)
    }),
  )

  it.effect("756 raising budget then explicitly continuing retains the task and completed tool", () =>
    Effect.gen(function* () {
      yield* setup
      qualityProgress = { facts: true }
      sessionTokenBudget = 100
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Keep the original budgeted task" }),
        resume: false,
      })
      requests.length = 0
      executions.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "renewal-tool", name: "echo", input: { text: "retained-renewal-result" } }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "tool-calls",
          usage: {
            inputTokens: 100,
            nonCachedInputTokens: 100,
            outputTokens: 20,
          },
        }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      yield* session.resume(sessionID)
      const stopped = yield* session.outcome(sessionID)
      expect(stopped).toMatchObject({ state: "stopped", termination: { category: "budget" } })
      expect(requests).toHaveLength(1)
      expect(executions).toEqual(["retained-renewal-result"])
      yield* session.update({ sessionID, budget: { tokens: 300 } })
      response = fragmentFixture("text", "renewed", ["Continuing the retained task"]).completeEvents
      yield* session.recover({ sessionID, messageID: stopped.messageID!, action: "continue" })
      const execution = yield* SessionExecution.Service
      yield* execution.wait!(sessionID)
      expect(requests).toHaveLength(2)
      expect(executions).toEqual(["retained-renewal-result"])
      expect(JSON.stringify(requests.at(-1)?.messages)).toContain("Keep the original budgeted task")
      expect(JSON.stringify(requests.at(-1)?.messages)).toContain("retained-renewal-result")
      expect((yield* session.outcome(sessionID)).runtime).toBe("completed")
      expect(sessionTokenBudget).toBe(100)
    }),
  )

  it.effect("S1 wall clock budget stops and removing it permits continuation", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Timed task" }), resume: false })
      yield* session.update({ sessionID, budget: { durationMs: 1000 } })
      yield* setTime(DateTime.toEpochMillis((yield* session.get(sessionID)).time.created) + 2000)
      requests.length = 0
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(0)
      expect(yield* session.outcome(sessionID)).toMatchObject({ state: "stopped", termination: { category: "budget" } })
      yield* session.update({ sessionID, budget: { tokens: null, durationMs: null } })
      responses = [fragmentFixture("text", "continued", ["Resumed"]).completeEvents]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
    }),
  )

  it.effect("S1 omitted wall limit covers blocked requests and all elapsed time", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Default wall limit" }), resume: false })
      yield* setTime(DateTime.toEpochMillis((yield* session.get(sessionID)).time.created) + 43_199_000)
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* adjust(1500)
      yield* Fiber.join(run)
      expect(requests).toHaveLength(1)
      expect(
        (yield* session.context(sessionID)).filter(
          (message) => message.type === "assistant" && message.finish === "stopped",
        ),
      ).toHaveLength(1)
      expect((yield* session.outcome(sessionID)).termination?.category).toBe("budget")
    }),
  )

  it.effect("S1 wall deadline interrupts an in-flight provider without waiting for output", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Bound waiting" }), resume: false })
      const stored = yield* session.get(sessionID)
      yield* setTime(DateTime.toEpochMillis(stored.time.created))
      yield* session.update({ sessionID, budget: { durationMs: 1000 } })
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* adjust(1500)
      yield* Effect.yieldNow
      expect(run.pollUnsafe()).toBeDefined()
      expect(yield* session.outcome(sessionID)).toMatchObject({ state: "stopped", termination: { category: "budget" } })
      expect(
        (yield* session.context(sessionID)).filter(
          (message) => message.type === "assistant" && message.finish === "stopped",
        ),
      ).toHaveLength(1)
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("现场摘要")
    }),
  )

  it.effect("S1 wall budget covers background waits, stops task jobs and preserves previews", () =>
    Effect.gen(function* () {
      yield* setup
      const directory = yield* Effect.acquireRelease(Effect.promise(tmpdir), (directory) =>
        Effect.promise(() => directory[Symbol.asyncDispose]()),
      )
      fixtureDirectory = directory.path
      const database = yield* Database.Service
      yield* database.db
        .update(SessionTable)
        .set({ directory: directory.path })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const session = yield* SessionV2.Service
      const jobs = yield* BackgroundJob.Service
      const registry = yield* ToolRegistry.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Wait within budget" }), resume: false })
      yield* setTime(DateTime.toEpochMillis((yield* session.get(sessionID)).time.created))
      yield* session.update({ sessionID, budget: { durationMs: 1000 } })
      const location = yield* Location.Service
      expect(location.directory).toBe(AbsolutePath.make(directory.path))
      const ready = path.join(directory.path, "budget-preview-ready.json")
      const owner = { root: directory.path, directory: location.directory, sessionID, jobID: "budget-preview" }
      yield* Effect.addFinalizer(() => Effect.promise(() => PreviewProcess.cancel(owner)))
      const admitted = yield* Deferred.make<void, unknown>()
      const preview = yield* jobs.start({
        id: owner.jobID,
        type: "bash",
        metadata: { sessionID, kind: "preview" },
        run: PreviewProcess.run(
          ChildProcess.make(
            process.execPath,
            [path.resolve(import.meta.dir, "fixture/service-server.ts"), ready, "http"],
            { cwd: location.directory, extendEnv: true },
          ),
          owner,
          undefined,
          () => Deferred.succeed(admitted, undefined),
        ).pipe(
          Effect.onExit((exit) => (Exit.isFailure(exit) ? Deferred.failCause(admitted, exit.cause) : Effect.void)),
          Effect.as("ended"),
        ),
      })
      yield* Deferred.await(admitted)
      yield* Effect.promise(async () => {
        const deadline = Date.now() + 5000
        while (!(await Bun.file(ready).exists())) {
          if (Date.now() > deadline) throw new Error("Budget service did not listen")
          await Bun.sleep(20)
        }
      })
      const service = yield* Effect.promise(() => Bun.file(ready).json() as Promise<{ port: number }>)
      verificationEnabled = false
      response = fragmentFixture("text", "preview-delivered", ["The preview service is delivered."]).completeEvents
      yield* session.resume(sessionID)
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
      expect(
        yield* Effect.promise(() => fetch(`http://127.0.0.1:${service.port}`).then((response) => response.text())),
      ).toBe("service-alive")
      const task = yield* jobs.start({ type: "bash", metadata: { sessionID, kind: "task" }, run: Effect.never })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Wait within budget" }), resume: false })
      const waiting = yield* Deferred.make<void>()
      yield* registry.register({
        wait_fixture: Tool.make({
          description: "Wait for the owned job",
          input: Schema.Struct({}),
          output: Schema.String,
          toModelOutput: ({ output }) => [{ type: "text", text: output }],
          execute: () =>
            Deferred.succeed(waiting, undefined).pipe(
              Effect.andThen(jobs.wait({ id: task.id, timeout: 600000 })),
              Effect.as("finished"),
            ),
        }),
      })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "wait-task", name: "wait_fixture", input: {} }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(waiting)
      yield* adjust(1500)
      yield* Fiber.join(run)
      expect((yield* jobs.get(task.id))?.status).toBe("cancelled")
      expect((yield* jobs.get(preview.id))?.status).toBe("running")
      expect(
        yield* Effect.promise(() => fetch(`http://127.0.0.1:${service.port}`).then((response) => response.text())),
      ).toBe("service-alive")
      expect(
        (yield* session.context(sessionID)).filter(
          (message) => message.type === "assistant" && message.finish === "stopped",
        ),
      ).toHaveLength(1)
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("S1 wall budget still owns background work after the provider returns", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const jobs = yield* BackgroundJob.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Background within budget" }), resume: false })
      yield* setTime(DateTime.toEpochMillis((yield* session.get(sessionID)).time.created))
      yield* session.update({ sessionID, budget: { durationMs: 1000 } })
      const task = yield* jobs.start({ type: "bash", metadata: { sessionID, kind: "task" }, run: Effect.never })
      responses = [fragmentFixture("text", "pending-background", ["Command continues in background"]).completeEvents]
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* adjust(1500)
      yield* Fiber.join(run)
      expect((yield* jobs.get(task.id))?.status).toBe("cancelled")
      expect((yield* session.outcome(sessionID)).termination?.category).toBe("budget")
      expect(requests).toHaveLength(1)
    }),
  )

  it.effect("490 deadline is checked again before dispatching a streamed tool", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      executions.length = 0
      const sessions = yield* SessionV2.Service
      const database = yield* Database.Service
      const deadline = (yield* Clock.currentTimeMillis) + 500
      yield* database.db
        .update(SessionTable)
        .set({
          metadata: {
            budgetMode: "autonomous",
            budgetPolicy: 2,
            inheritedDeadline: deadline,
            creationBudget: { durationMs: null },
          },
        })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Use the remaining interval" }), resume: false })
      responseStream = Stream.fromIterable([
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "after-deadline", name: "echo", input: { text: "must not execute" } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]).pipe(Stream.tap((event) => (event.type === "tool-call" ? setTime(deadline) : Effect.void)))
      yield* sessions.resume(sessionID)
      expect(executions).toEqual([])
      expect(requests).toHaveLength(1)
      expect((yield* sessions.outcome(sessionID)).termination?.category).toBe("budget")
    }),
  )

  for (const remaining of [0, -1])
    it.effect(`490 inherited absolute deadline rejects provider admission at remaining ${remaining}`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const sessions = yield* SessionV2.Service
        const database = yield* Database.Service
        const deadline = (yield* Clock.currentTimeMillis) + remaining
        yield* database.db
          .update(SessionTable)
          .set({
            metadata: {
              budgetMode: "autonomous",
              budgetPolicy: 2,
              inheritedDeadline: deadline,
              creationBudget: { durationMs: null },
            },
          })
          .where(eq(SessionTable.id, sessionID))
          .run()
          .pipe(Effect.orDie)
        yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Expired parent task" }), resume: false })
        yield* sessions.resume(sessionID)
        expect(requests).toHaveLength(0)
        expect((yield* sessions.outcome(sessionID)).termination?.category).toBe("budget")
      }),
    )

  for (const delivery of ["steer", "queue"] as const)
    it.effect(`490 expired ${delivery} observation promotion cannot create a provider turn`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const sessions = yield* SessionV2.Service
        const database = yield* Database.Service
        const events = yield* EventV2.Service
        const runner = yield* SessionRunner.Service
        responses = [
          fragmentFixture("text", "real-first", ["Initial response"]).completeEvents,
          fragmentFixture("text", "real-queue", ["Queued response"]).completeEvents,
        ]
        yield* sessions.prompt({ sessionID, prompt: Prompt.make({ text: "Current task" }), resume: false })
        yield* sessions.resume(sessionID)
        expect(requests).toHaveLength(1)
        const stale = yield* SessionInput.admit(database.db, events, {
          id: SessionMessage.ID.create(),
          sessionID,
          delivery,
          completion: {
            type: "bash-completion",
            sourceMessageID: SessionMessage.ID.make("msg_replaced_task"),
            jobID: "old-job",
          },
          prompt: Prompt.make({ text: "Obsolete host observation" }),
        })
        yield* runner.run({ sessionID, force: false })
        expect(requests).toHaveLength(1)
        expect((yield* SessionInput.find(database.db, stale.id))?.cancelledSeq).toBeDefined()
        yield* sessions.prompt({
          sessionID,
          delivery: "queue",
          prompt: Prompt.make({ text: "Real queued user request" }),
          resume: false,
        })
        yield* runner.run({ sessionID, force: false })
        expect(requests).toHaveLength(2)
        expect(JSON.stringify(requests.at(-1)?.messages)).toContain("Real queued user request")
      }),
    )

  it.effect("S1 background completion continues once through the durable queue", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const jobs = yield* BackgroundJob.Service
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const original = yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Interpret completion" }),
        resume: false,
      })
      yield* jobs.start({
        type: "bash",
        metadata: { sessionID, kind: "task" },
        run: Effect.sleep(1500).pipe(
          Effect.andThen(
            SessionInput.admit(database.db, events, {
              id: SessionMessage.ID.create(),
              sessionID,
              delivery: "queue",
              completion: { type: "bash-completion", sourceMessageID: original.id, jobID: "existing-job" },
              prompt: Prompt.make({ text: "Background completed" }),
            }),
          ),
          Effect.as("done"),
        ),
      })
      responses = [
        fragmentFixture("text", "waiting-background", ["Waiting"]).completeEvents,
        fragmentFixture("text", "interpreted-background", ["Done"]).completeEvents,
      ]
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* adjust(2500)
      yield* Fiber.join(run)
      expect(requests).toHaveLength(2)
      expect(
        (yield* session.context(sessionID)).filter(
          (message) => message.type === "synthetic" && message.text === "Background completed",
        ),
      ).toHaveLength(1)
      expect(SessionOutcome.requested(yield* session.context(sessionID)).sourceMessageID).toBe(original.id)
      expect(yield* SessionInput.pending(database.db, sessionID)).toHaveLength(0)
    }),
  )

  for (const delivery of ["steer", "queue"] as const)
    it.effect(`S1 host completion ${delivery} remains visible without resetting provider turn allowance`, () =>
      Effect.gen(function* () {
        yield* setup
        executions.length = 0
        verificationEnabled = false
        const agents = yield* AgentV2.Service
        yield* agents.transform((draft) =>
          draft.update(AgentV2.ID.make("build"), (agent) => {
            agent.steps = 2
          }),
        )
        const sessions = yield* SessionV2.Service
        const database = yield* Database.Service
        const events = yield* EventV2.Service
        const original = yield* sessions.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Do the original task" }),
          resume: false,
        })
        responseStream = Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "original-once", name: "echo", input: { text: "one execution" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ]).pipe(
          Stream.tap((event) =>
            event.type === "finish"
              ? SessionInput.admit(database.db, events, {
                  id: SessionMessage.ID.create(),
                  sessionID,
                  delivery,
                  prompt: Prompt.make({ text: "Host result available" }),
                  completion: { type: "bash-completion", sourceMessageID: original.id, jobID: "original-job" },
                }).pipe(
                  Effect.tap(() =>
                    Effect.sync(() => {
                      responseStream = undefined
                    }),
                  ),
                  Effect.asVoid,
                )
              : Effect.void,
          ),
        )
        yield* sessions.resume(sessionID)
        expect(requests).toHaveLength(delivery === "queue" ? 3 : 2)
        expect(requests.slice(1).every((request) => request.tools?.length === 0)).toBe(true)
        expect(JSON.stringify(requests.at(-1)!.messages)).toContain("Host result available")
        expect(executions).toEqual(["one execution"])
        expect(SessionOutcome.requested(yield* sessions.context(sessionID)).sourceMessageID).toBe(original.id)
      }),
    )

  it.effect("S1 raising and removing a deadline takes effect while a provider is waiting", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Adjust while waiting" }), resume: false })
      yield* setTime(DateTime.toEpochMillis((yield* session.get(sessionID)).time.created))
      yield* session.update({ sessionID, budget: { durationMs: 1000 } })
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* adjust(500)
      yield* session.update({ sessionID, budget: { durationMs: 5000 } })
      yield* adjust(1000)
      expect(run.pollUnsafe()).toBeUndefined()
      yield* session.update({ sessionID, budget: { tokens: null, durationMs: null } })
      yield* adjust(5000)
      expect(run.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(run)
      expect((yield* session.outcome(sessionID)).state).not.toBe("stopped")
    }),
  )

  it.effect("counts durable compaction usage before ordinary requests and manual compaction", () =>
    Effect.gen(function* () {
      yield* setup
      sessionTokenBudget = 100
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Compacted task" }), resume: false })
      const events = yield* EventV2.Service
      yield* events.publish(SessionEvent.Compaction.Failed, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: yield* DateTime.now,
        reason: "auto",
        sourceSequence: 0,
        error: { type: "unknown", message: "summary failed" },
        usage: {
          providerID: "fake",
          reported: true,
          tokens: { input: 80, output: 20, reasoning: 10, cache: { read: 0, write: 0 } },
        },
      })
      requests.length = 0
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(0)
      const runner = yield* SessionRunner.Service
      expect(yield* runner.compact(sessionID)).toBe(false)
      expect(requests).toHaveLength(0)
      expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ total: 110, calls: 1 })
    }),
  )

  it.effect("forces a text response on an agent's configured final step", () =>
    Effect.gen(function* () {
      yield* setup
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 2
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Finish at the limit" }), resume: false })

      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-terminal", name: "echo", input: { text: "done" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-forbidden", name: "echo", input: { text: "forbidden" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(requests[0]?.toolChoice).toBeUndefined()
      expect(requests[1]?.toolChoice).toMatchObject({ type: "none" })
      expect(requests[1]?.tools).toEqual([])
      expect(requests[1]?.messages.at(-1)).toMatchObject({
        role: "assistant",
        content: [{ type: "text", text: expect.stringContaining("Maximum agent steps reached before completion") }],
      })
      expect(executions).toEqual(["done"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Finish at the limit" },
        { type: "assistant", content: [{ type: "tool", id: "call-terminal", state: { status: "completed" } }] },
        {
          type: "assistant",
          finish: "stopped",
          content: [{ type: "tool", id: "call-forbidden", state: { status: "error" } }],
        },
      ])
    }),
  )

  for (const field of [
    "fixed",
    "progress_hypothesis",
    "progress_expected_evidence",
    "command",
    "workdir",
    "timeout",
    "environment",
  ])
    it.effect(`O6 runner counts execution parameters, not observation text: ${field}`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        qualityProgress = { facts: false }
        const ran: string[] = []
        const registry = yield* ToolRegistry.Service
        yield* registry.register({
          bash: Tool.make({
            description: "Controlled execution leaf with public Bash parameters",
            input: Schema.Struct({
              ...BashTool.Input.fields,
              progress_hypothesis: Schema.optional(Schema.String),
              progress_expected_evidence: Schema.optional(Schema.String),
            }),
            output: Schema.Struct({ exit: Schema.Number }),
            execute: (input) =>
              Effect.sync(() => {
                ran.push(input.command)
                return { exit: 0 }
              }),
          }),
        })
        const session = yield* SessionV2.Service
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Inspect without repeating effects" }),
          resume: false,
        })
        responses = Array.from({ length: 4 }, (_, index) => [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({
            id: `o6-${index}`,
            name: "bash",
            input: {
              command: field === "command" ? `printf ${index}` : "printf ok",
              workdir: field === "workdir" ? `dir-${index}` : ".",
              timeout: field === "timeout" ? 1000 + index : 1000,
              environment: { OMP_NUM_THREADS: field === "environment" ? String(index + 1) : "8" },
              progress_hypothesis: field === "progress_hypothesis" ? `hypothesis ${index}` : "fixed",
              progress_expected_evidence: field === "progress_expected_evidence" ? `evidence ${index}` : "fixed",
            },
          }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ])
        responses.push(fragmentFixture("text", "done", ["Done"]).completeEvents)
        yield* session.resume(sessionID)
        expect(ran).toHaveLength(4)
        expect(requests).toHaveLength(5)
        const tools = (yield* session.context(sessionID)).flatMap((message) =>
          message.type === "assistant" ? message.content.filter((part) => part.type === "tool") : [],
        )
        expect(tools.filter((part) => part.state.status === "error")).toHaveLength(0)
      }),
    )

  it.effect("S1 identical calls remain available for twenty turns", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue the task" }), resume: false })
      requests.length = 0
      executions.length = 0
      responses = Array.from({ length: 20 }, (_, index) => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: `repeat-${index}`, name: "echo", input: { text: "same" } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ])
      yield* session.resume(sessionID)
      expect(executions).toEqual(Array(20).fill("same"))
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("Repeated result (20)")
      expect(
        (yield* session.context(sessionID)).some(
          (message) => message.type === "assistant" && message.finish === "error",
        ),
      ).toBe(false)
    }),
  )

  for (const mode of ["wait", "get", "output", "files"])
    it.effect(`S1 progress or waiting never receives stagnant-call advice: ${mode}`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        let calls = 0
        yield* registry.register({
          bash_job: Tool.make({
            description: "Fixed observation",
            input: Schema.Struct({ action: Schema.String }),
            output: Schema.Struct({ output: Schema.String }),
            execute: () =>
              Effect.sync(() => {
                calls++
                if (mode === "files") fixtureSnapshot = Snapshot.ID.make(`snapshot-${calls}`)
                return { output: mode === "output" ? `changed-${calls}` : "unchanged" }
              }),
          }),
        })
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Observe progress" }), resume: false })
        responses = Array.from({ length: 12 }, (_, index) => [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: `observe-${index}`, name: "bash_job", input: { action: mode } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ])
        responses.push(fragmentFixture("text", "done", ["Done"]).completeEvents)
        yield* session.resume(sessionID)
        expect(calls).toBe(12)
        expect(JSON.stringify(yield* session.context(sessionID))).not.toContain("Repeated result (")
      }),
    )

  it.effect("enforces the turn budget even when the final call repeats a blocked tool", () =>
    Effect.gen(function* () {
      yield* setup
      const agents = yield* AgentV2.Service
      yield* agents.transform((draft) =>
        draft.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 5
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Respect the budget" }), resume: false })
      requests.length = 0
      executions.length = 0
      responses = Array.from({ length: 7 }, (_, index) => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: `budget-${index}`, name: "echo", input: { text: "same" } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ])
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(5)
      expect(executions).toHaveLength(4)
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stopped" })
    }),
  )

  it.effect("allows repeated verification after edits and checks the updated file in declaration order", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          yield* setup
          const file = `${tmp.path}/value.txt`
          yield* Effect.promise(() => Bun.write(file, "0"))
          const registry = yield* ToolRegistry.Service
          const observations: string[] = []
          yield* registry.register({
            change: Tool.make({
              description: "Change the fixture",
              input: Schema.Struct({ value: Schema.String }),
              output: Schema.String,
              execute: (input) => Effect.promise(() => Bun.write(file, input.value)).pipe(Effect.as("written")),
            }),
            verify: Tool.make({
              description: "Read the fixture",
              input: Schema.Struct({}),
              output: Schema.String,
              execute: () =>
                Effect.promise(() => Bun.file(file).text()).pipe(
                  Effect.tap((text) =>
                    Effect.sync(() => {
                      observations.push(text)
                    }),
                  ),
                ),
            }),
          })
          const session = yield* SessionV2.Service
          yield* session.prompt({
            sessionID,
            prompt: Prompt.make({ text: "Edit and verify repeatedly" }),
            resume: false,
          })
          requests.length = 0
          responses = Array.from({ length: 5 }, (_, index) => [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: `change-${index}`, name: "change", input: { value: String(index + 1) } }),
            LLMEvent.toolCall({ id: `verify-${index}`, name: "verify", input: {} }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ])
          responses.push(fragmentFixture("text", "done", ["Verified five edits."]).completeEvents)
          yield* session.resume(sessionID)
          expect(observations).toEqual(["1", "2", "3", "4", "5"])
          expect(requests).toHaveLength(6)
          expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ finish: "stop" })
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.effect("resets the configured step allowance when steering input promotes", () =>
    Effect.gen(function* () {
      yield* setup
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 2
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start work" }), resume: false })

      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-before-steer", name: "echo", input: { text: "before" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-after-steer", name: "echo", input: { text: "after" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Change direction" }) })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(run)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(3)
      expect(requests[1]?.toolChoice).toBeUndefined()
      expect(requests[1]?.tools).not.toEqual([])
      expect(requests[2]?.toolChoice).toMatchObject({ type: "none" })
      expect(executions).toEqual(["before", "after"])
    }),
  )

  it.effect("projects provider errors as terminal assistant step failures", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail durably" }), resume: false })

      requests.length = 0
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.providerError({ message: "Provider unavailable", code: "invalid_request_error" }),
      ]

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail durably" },
        {
          type: "assistant",
          finish: "error",
          error: { type: "unknown", message: expect.stringContaining("Provider unavailable") },
        },
      ])
    }),
  )

  it.effect("projects provider errors emitted before assistant step start", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail before step" }), resume: false })

      requests.length = 0
      response = [LLMEvent.providerError({ message: "Provider unavailable", code: "invalid_request_error" })]

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail before step" },
        {
          type: "assistant",
          finish: "error",
          error: { type: "unknown", message: expect.stringContaining("Provider unavailable") },
        },
      ])
    }),
  )

  it.effect("does not recover context overflow after durable assistant output", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail after output" }), resume: false })

      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-partial" }),
        LLMEvent.textDelta({ id: "text-partial", text: "Partial" }),
        LLMEvent.textEnd({ id: "text-partial" }),
        LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" }),
      ]
      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail after output" },
        {
          type: "assistant",
          finish: "error",
          error: { message: expect.stringContaining("prompt too long") },
          content: [{ type: "text", text: "Partial" }],
        },
      ])
    }),
  )

  it.effect("projects raw provider stream failures as terminal assistant step failures", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail raw stream durably" }), resume: false })
      const failure = permanentProviderFailure()
      responseStream = Stream.fail(failure)

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail raw stream durably" },
        {
          type: "assistant",
          finish: "error",
          error: { type: "unknown", message: expect.stringContaining("Provider unavailable") },
        },
      ])
    }),
  )

  it.effect("does not continue automatically after a provider error follows a local tool call", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Do not continue failed provider" }),
        resume: false,
      })

      requests.length = 0
      const executionCount = executions.length
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "call-before-provider-error", name: "echo", input: { text: "settled" } }),
        LLMEvent.providerError({ message: "Provider unavailable", code: "invalid_request_error" }),
      ]

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)

      expect(requests).toHaveLength(1)
      expect(executions.slice(executionCount)).toEqual(["settled"])
    }),
  )

  it.effect("durably fails a hosted tool when its provider errors before returning a result", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail hosted tool durably" }), resume: false })

      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({
          id: "call-hosted-provider-error",
          name: "web_search",
          input: { query: "effect" },
          providerExecuted: true,
        }),
        LLMEvent.providerError({ message: "Provider unavailable", code: "invalid_request_error" }),
      ]

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail hosted tool durably" },
        {
          type: "assistant",
          content: [{ type: "tool", id: "call-hosted-provider-error", state: { status: "error" } }],
        },
      ])
    }),
  )

  it.effect("durably fails a hosted tool left unresolved at normal provider EOF", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail hosted tool at EOF" }), resume: false })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({
          id: "call-hosted-eof",
          name: "web_search",
          input: { query: "effect" },
          providerExecuted: true,
        }),
      ]

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)
      yield* replaySessionProjection(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail hosted tool at EOF" },
        { type: "assistant", content: [{ type: "tool", id: "call-hosted-eof", state: { status: "error" } }] },
      ])
    }),
  )

  it.effect("durably fails a hosted tool left unresolved by a raw provider stream failure", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Fail hosted tool on raw failure" }),
        resume: false,
      })
      const failure = permanentProviderFailure()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({
            id: "call-hosted-raw-failure",
            name: "web_search",
            input: { query: "effect" },
            providerExecuted: true,
          }),
        ]),
        Stream.fail(failure),
      )

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail hosted tool on raw failure" },
        {
          type: "assistant",
          finish: "error",
          error: { type: "unknown", message: expect.stringContaining("Provider unavailable") },
          content: [{ type: "tool", id: "call-hosted-raw-failure", state: { status: "error" } }],
        },
      ])
    }),
  )

  it.effect("settles local input-only calls when the provider stream fails before tool execution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Reject invalid tool JSON" }), resume: false })
      const failure = permanentProviderFailure()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolInputStart({ id: "call-invalid-json", name: "write" }),
          LLMEvent.toolInputDelta({ id: "call-invalid-json", name: "write", text: '{"path":' }),
        ]),
        Stream.fail(failure),
      )
      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user" },
        {
          type: "assistant",
          finish: "error",
          content: [{ type: "tool", id: "call-invalid-json", state: { status: "error" } }],
        },
      ])
      expect(yield* session.outcome(sessionID)).toMatchObject({ state: "failed", outcomeUnknown: false })
    }),
  )

  it.effect("keeps interleaved assistant text blocks separate", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Two blocks" }), resume: false })

      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-1" }),
        LLMEvent.textStart({ id: "text-2" }),
        LLMEvent.textDelta({ id: "text-1", text: "First" }),
        LLMEvent.textDelta({ id: "text-2", text: "Second" }),
        LLMEvent.textEnd({ id: "text-1" }),
        LLMEvent.textEnd({ id: "text-2" }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]

      yield* session.resume(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Two blocks" },
        {
          type: "assistant",
          content: [
            { type: "text", id: "text-1", text: "First" },
            { type: "text", id: "text-2", text: "Second" },
          ],
        },
      ])
    }),
  )

  for (const kind of fragmentKinds) {
    it.effect(`broadcasts provider ${kind} deltas without storing projection rewrites`, () =>
      verifyEphemeralDeltas(kind),
    )

    it.effect(`durably closes partial ${kind} when the provider stream fails`, () => verifyPartialFlushOnFailure(kind))

    it.effect(`durably closes partial ${kind} when the provider stream is interrupted`, () =>
      verifyPartialFlushOnInterruption(kind),
    )
  }

  it.effect("rejects duplicate streamed text starts", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [LLMEvent.textStart({ id: "text-1" }), LLMEvent.textStart({ id: "text-1" })]

      expect(yield* session.resume(sessionID).pipe(Effect.catchDefect(Effect.succeed))).toBe(
        "Duplicate text start: text-1",
      )
    }),
  )

  it.effect("transitions streamed raw tool input to parsed called input", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call provider tool" }), resume: false })

      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id: "call-parsed", name: "web_search" }),
        LLMEvent.toolInputDelta({ id: "call-parsed", name: "web_search", text: '{"query":"hello"}' }),
        LLMEvent.toolInputEnd({ id: "call-parsed", name: "web_search" }),
        LLMEvent.toolCall({ id: "call-parsed", name: "web_search", input: { query: "hello" }, providerExecuted: true }),
      ]

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBeInstanceOf(LLMError)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call provider tool" },
        {
          type: "assistant",
          content: [{ type: "tool", id: "call-parsed", state: { status: "error", input: { query: "hello" } } }],
        },
      ])
    }),
  )

  it.effect("rejects malformed streamed tool input ordering", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [LLMEvent.toolInputDelta({ id: "call-1", name: "read", text: "{}" })]

      expect(yield* session.resume(sessionID).pipe(Effect.catchDefect(Effect.succeed))).toBe(
        "Tool input delta before start: call-1",
      )
    }),
  )
})

it.effect("lost execution authority prevents a provider request", () =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    const runner = yield* SessionRunner.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Do work" }), resume: false })
    const exit = yield* runner
      .run({ sessionID, force: true })
      .pipe(Effect.provideService(SessionOwnership.Current, { id: "owner:1", check: Effect.interrupt }), Effect.exit)
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
    expect(requests).toHaveLength(0)
  }),
)

it.effect("authority lost after provider output prevents tool execution and the next provider turn", () =>
  Effect.gen(function* () {
    yield* setup
    executions.length = 0
    const session = yield* SessionV2.Service
    const runner = yield* SessionRunner.Service
    const authority = { valid: true }
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Use echo" }), resume: false })
    responseStream = Stream.fromEffect(
      Effect.sync(() => {
        authority.valid = false
        return LLMEvent.toolCall({ id: "lost-call", name: "echo", input: { text: "must not execute" } })
      }),
    )
    yield* runner.run({ sessionID, force: true }).pipe(
      Effect.provideService(SessionOwnership.Current, {
        id: "owner:1",
        check: Effect.suspend(() => (authority.valid ? Effect.void : Effect.interrupt)),
      }),
      Effect.exit,
    )
    expect(requests).toHaveLength(1)
    expect(executions).toHaveLength(0)
  }),
)

describe("356 text recovery scope", () => {
  for (const boundary of ["same-task", "new-task", "model-switch", "replay"] as const)
    it.effect(`356 restores tools after recovery across ${boundary}`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        executions.length = 0
        const session = yield* SessionV2.Service
        const events = yield* EventV2.Service
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Explain then inspect" }), resume: false })
        responses = [textLimitResponse(), fragmentFixture("text", "scope-rest", ["Rest of answer"]).completeEvents]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(2)
        const recovery = requests[1]
        expect(recovery.tools).toEqual([])
        expect(recovery.toolChoice?.type).toBe("none")
        expect(systemTexts(recovery).join("\n")).toContain("ONLY to the single provider turn immediately following")
        expect(systemTexts(recovery).join("\n")).toContain("Do not repeat earlier text or execute tools")
        const history = yield* session.context(sessionID)
        const partial = history.find((message) => message.type === "assistant" && message.finish === "length")!
        expect(systemTexts(recovery).join("\n")).toContain(`source assistant ${partial.id}`)
        expect(history.at(-1)).toMatchObject({ type: "system", text: TextRecovery.ended })
        expect(TextRecovery.pending(history)).toBe(false)
        if (boundary === "new-task")
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Now inspect a file" }), resume: false })
        if (boundary === "model-switch")
          yield* events.publish(SessionEvent.ModelSwitched, {
            sessionID,
            messageID: SessionMessage.ID.create(),
            timestamp: yield* DateTime.now,
            model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
          })
        if (boundary === "replay") yield* replaySessionProjection(sessionID)
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "scope-echo", name: "echo", input: { text: boundary } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "scope-done", ["Inspected"]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(4)
        expect(executions).toEqual([boundary])
        expect(requests[2].tools.some((tool) => tool.name === "echo")).toBe(true)
        expect(requests[2].toolChoice?.type).not.toBe("none")
        expect(systemTexts(requests[2])).toContain(TextRecovery.ended)
        expect(requests[2].messages.slice(0, recovery.messages.length)).toEqual([...recovery.messages])
        if (boundary === "model-switch") expect(requests[2].model.id).toBe(replacementModel.id)

        // Compare actual lowered content. Tools intentionally change at the recovery boundary;
        // Anthropic's per-request cache markers are not part of the conversation content.
        const targets = [
          OpenAIResponses.route.with({ auth: Auth.bearer("offline") }).model({ id: "fixture" }),
          OpenAIChat.route.with({ auth: Auth.bearer("offline") }).model({ id: "fixture" }),
          AnthropicMessages.route.with({ auth: Auth.header("x-api-key", "offline") }).model({ id: "claude-fixture" }),
          AnthropicMessages.route.with({ auth: Auth.header("x-api-key", "offline") }).model({ id: "claude-opus-4-8" }),
        ]
        for (const target of targets) {
          const bodies = yield* Effect.forEach(requests, (request) =>
            LLMClient.prepare<{ input?: unknown[]; messages?: unknown[] }>(
              LLM.updateRequest(request, { model: target }),
            ),
          )
          const messages = bodies.map(
            (prepared) =>
              JSON.parse(
                JSON.stringify(prepared.body.input ?? prepared.body.messages, (key, value) =>
                  key === "cache_control" ? undefined : value,
                ),
              ) as unknown[],
          )
          for (const [index, next] of messages.entries()) {
            if (index === 0) continue
            // The model identity in Chat's top-level system changes by design.
            // Durable messages above must still retain the exact recovery prefix.
            if (boundary === "model-switch" && index === 2) continue
            expect(next.slice(0, messages[index - 1].length)).toEqual(messages[index - 1])
          }
          expect(JSON.stringify(messages[2])).toContain(TextRecovery.ended)
        }
      }),
    )

  for (const result of ["success", "summary-failed", "replacement-blocked"] as const)
    it.effect(`356 keeps recovery expired after compaction ${result} and replay`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        executions.length = 0
        const session = yield* SessionV2.Service
        const runner = yield* SessionRunner.Service
        const database = yield* Database.Service
        yield* session.prompt({
          sessionID,
          prompt: Prompt.make({ text: "Explain retained work and inspect files. ".repeat(700) }),
          resume: false,
        })
        responses = [textLimitResponse(), fragmentFixture("text", "scope-compacted-rest", ["Rest"]).completeEvents]
        yield* session.resume(sessionID)
        const before = yield* session.context(sessionID)
        const epoch = yield* database.db.select().from(SessionContextEpochTable).get().pipe(Effect.orDie)
        currentModel = recoveryModel
        systemUnavailable = result === "replacement-blocked"
        response = fragmentFixture("text", "scope-summary", [
          result === "summary-failed" ? "Invalid summary" : handoff("Inspect files; text recovery has ended"),
        ]).completeEvents
        responses = undefined
        expect(yield* runner.compact(sessionID)).toBe(result !== "summary-failed")
        if (result === "summary-failed") expect(yield* session.context(sessionID)).toEqual(before)
        yield* replaySessionProjection(sessionID)
        requests.length = 0
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "scope-after-compaction", name: "echo", input: { text: result } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "scope-after-compaction-done", ["Inspected"]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(executions).toEqual([result])
        expect(requests[0].tools.some((tool) => tool.name === "echo")).toBe(true)
        expect(requests[0].toolChoice?.type).not.toBe("none")
        const retained = systemTexts(requests[0]).join("\n")
        const after = yield* database.db.select().from(SessionContextEpochTable).get().pipe(Effect.orDie)
        if (result === "success") {
          expect(retained).not.toContain("Do not repeat earlier text or execute tools")
          expect(after!.baseline_seq).toBeGreaterThan(epoch!.baseline_seq)
        }
        if (result !== "success") {
          expect(retained).toContain("Do not repeat earlier text or execute tools")
          expect(retained).toContain(TextRecovery.ended)
          expect(after!.baseline_seq).toBe(epoch!.baseline_seq)
        }
      }),
    )

  it.effect("356 closes legacy unscoped recovery history on replay without editing it", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "New work" }), resume: false })
      response = fragmentFixture("text", "legacy-answer", ["Earlier recovery finished"]).completeEvents
      yield* session.resume(sessionID)
      const legacy =
        "The previous text response reached its output limit. Continue only the missing text once, using the retained partial answer. Do not repeat earlier text or execute tools. Report anything still unfinished."
      yield* events.publish(SessionEvent.ContextUpdated, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: yield* DateTime.now,
        text: legacy,
      })
      yield* replaySessionProjection(sessionID)
      yield* session.resume(sessionID)
      expect(systemTexts(requests.at(-1)!)).toEqual([legacy, TextRecovery.ended])
      expect(requests.at(-1)!.tools.some((tool) => tool.name === "echo")).toBe(true)
      expect(TextRecovery.pending(yield* session.context(sessionID))).toBe(false)
      yield* replaySessionProjection(sessionID)
      yield* session.resume(sessionID)
      expect(systemTexts(requests.at(-1)!).filter((text) => text === TextRecovery.ended)).toHaveLength(1)
    }),
  )

  for (const ending of ["cancelled", "failed"] as const)
    it.live(`356 expires a ${ending} recovery turn before a new task`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        executions.length = 0
        const session = yield* SessionV2.Service
        const started = yield* Deferred.make<void>()
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Explain" }), resume: false })
        responseStream = Stream.fromIterable(textLimitResponse()).pipe(
          Stream.ensuring(
            Effect.sync(() => {
              responseStream =
                ending === "cancelled"
                  ? Stream.fromEffect(Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)))
                  : Stream.fail(
                      new LLMError({
                        module: "fixed",
                        method: "stream",
                        reason: new InvalidRequestReason({ message: "Invalid fixture request" }),
                      }),
                    )
            }),
          ),
        )
        const fiber = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
        if (ending === "cancelled") {
          yield* Deferred.await(started).pipe(Effect.timeout("3 seconds"))
          yield* session.interrupt(sessionID)
        }
        yield* Fiber.join(fiber)
        expect(requests).toHaveLength(2)
        expect(requests[1].tools).toEqual([])
        expect((yield* session.context(sessionID)).at(-1)).toMatchObject({ type: "system", text: TextRecovery.ended })
        yield* replaySessionProjection(sessionID)
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Inspect now" }), resume: false })
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "scope-after-failure", name: "echo", input: { text: ending } }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "scope-failure-done", ["Inspected"]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(executions).toEqual([ending])
        expect(systemTexts(requests[2])).toContain(TextRecovery.ended)
      }),
    )

  it.effect("356 expires a scope left by a process exit before provider completion", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Inspect" }), resume: false })
      yield* session.resume(sessionID)
      yield* events.publish(SessionEvent.ContextUpdated, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: yield* DateTime.now,
        text: TextRecovery.instruction(SessionMessage.ID.create()),
      })
      yield* replaySessionProjection(sessionID)
      expect(TextRecovery.pending(yield* session.context(sessionID))).toBe(true)
      yield* session.resume(sessionID)
      expect(systemTexts(requests.at(-1)!)).toContain(TextRecovery.ended)
      expect(requests.at(-1)!.toolChoice?.type).not.toBe("none")
      expect(TextRecovery.pending(yield* session.context(sessionID))).toBe(false)
    }),
  )

  it.effect("356 rejects a provider tool call during the text-only recovery", () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      executions.length = 0
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Explain" }), resume: false })
      responses = [
        textLimitResponse(),
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "scope-forbidden", name: "echo", input: { text: "must not run" } }),
          ...fragmentFixture("text", "scope-rogue-rest", ["Remaining text"]).completeEvents.slice(1),
        ],
      ]
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(executions).toEqual([])
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("Tools are disabled")
      expect(TextRecovery.pending(yield* session.context(sessionID))).toBe(false)
    }),
  )
})

for (const verify of [false, true])
  it.live(`352 host observations preserve the exact wire prefix with verification ${verify}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = verify
      qualityProgress = { facts: true }
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "cache-prefix-echo", name: "echo", input: { text: "observed" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        fragmentFixture("text", "cache-prefix-final", ["Done"]).completeEvents,
      ]
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo once" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      const target = OpenAIResponses.route.with({ auth: Auth.bearer("offline") }).model({ id: "fixture" })
      const first = yield* LLMClient.prepare<OpenAIResponses.OpenAIResponsesBody>(
        LLM.updateRequest(requests[0]!, { model: target }),
      )
      const second = yield* LLMClient.prepare<OpenAIResponses.OpenAIResponsesBody>(
        LLM.updateRequest(requests[1]!, { model: target }),
      )
      expect(second.body.input.slice(0, first.body.input.length)).toEqual([...first.body.input])
      const chat = OpenAIChat.route.with({ auth: Auth.bearer("offline") }).model({ id: "deepseek-fixture" })
      const firstChat = yield* LLMClient.prepare<OpenAIChat.OpenAIChatBody>(
        LLM.updateRequest(requests[0]!, { model: chat }),
      )
      const secondChat = yield* LLMClient.prepare<OpenAIChat.OpenAIChatBody>(
        LLM.updateRequest(requests[1]!, { model: chat }),
      )
      expect(secondChat.body.messages.slice(0, firstChat.body.messages.length)).toEqual([...firstChat.body.messages])
      expect(JSON.stringify(secondChat.body)).not.toContain('"cache_control"')
      const anthropic = AnthropicMessages.route
        .with({ auth: Auth.header("x-api-key", "offline") })
        .model({ id: "claude-fixture" })
      const cached = yield* LLMClient.prepare<AnthropicMessages.AnthropicMessagesBody>(
        LLM.updateRequest(requests[1]!, { model: anthropic }),
      )
      expect(JSON.stringify(cached.body.messages.at(-1))).toContain('"cache_control":{"type":"ephemeral"}')
      expect(JSON.stringify(cached.body).match(/"cache_control":/g)?.length ?? 0).toBeLessThanOrEqual(4)
      const context = yield* session.context(sessionID)
      expect(context.filter((message) => message.type === "user").map((message) => message.text)).toEqual(["Echo once"])
      expect(
        context.filter((message) => message.type === "system" && message.text.startsWith("Current task facts")),
      ).toHaveLength(2)
    }),
  )

it.effect("K19 a real drain throttles only future facts and preserves every sent observation across restart", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    qualityProgress = { facts: true }
    responses = [
      ...Array.from({ length: 17 }, (_, index) => repairCall(`facts-${index}`, "echo", { text: `observed-${index}` })),
      repairStop("facts-done"),
    ]
    const session = yield* SessionV2.Service
    yield* session.prompt({
      sessionID,
      prompt: Prompt.make({ text: "Keep the existing artifact and verify each observation" }),
      resume: false,
    })
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(18)
    const before = (yield* session.context(sessionID)).filter(
      (message): message is SessionMessage.System =>
        message.type === "system" && message.text.startsWith("Current task facts"),
    )
    expect(before).toHaveLength(3)
    expect(before.map((message) => message.text)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('"providerTurns":0'),
        expect.stringContaining('"providerTurns":8'),
        expect.stringContaining('"providerTurns":16'),
      ]),
    )
    response = repairStop("facts-after-restart")
    responses = undefined
    yield* session.resume(sessionID)
    const after = (yield* session.context(sessionID)).filter(
      (message): message is SessionMessage.System =>
        message.type === "system" && message.text.startsWith("Current task facts"),
    )
    expect(after).toHaveLength(4)
    expect(after.slice(0, 3)).toEqual(before)
    expect(after[3]?.text).toContain('"allowanceTurn":1')
  }),
)

it.live("352 an observation checkpoint does not claim concurrently admitted input", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    qualityProgress = { facts: true }
    const session = yield* SessionV2.Service
    const events = yield* EventV2.Service
    let injected = false
    let observationSequence = 0
    const stepInputs: number[] = []
    yield* events.listen((event) =>
      Effect.gen(function* () {
        if (event.type === SessionEvent.Step.Started.type)
          stepInputs.push(
            Schema.decodeUnknownSync(Schema.Struct({ inputSequence: Schema.optional(Schema.Number) }))(event.data)
              .inputSequence ?? 0,
          )
        if (event.type !== SessionEvent.ContextUpdated.type || injected) return
        if (
          !Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String }))(event.data).text.startsWith(
            "Current task facts",
          )
        )
          return
        injected = true
        observationSequence = event.durable?.seq ?? 0
        yield* session
          .prompt({
            sessionID,
            prompt: Prompt.make({ text: "A later queued request" }),
            delivery: "queue",
            resume: false,
          })
          .pipe(Effect.orDie)
      }),
    )
    response = fragmentFixture("text", "observation-checkpoint", ["Done"]).completeEvents
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Original request" }), resume: false })
    yield* session.resume(sessionID)
    expect(injected).toBe(true)
    expect(observationSequence).toBeGreaterThan(0)
    expect(stepInputs[0]).toBe(observationSequence)
    expect(
      requests[0]?.messages.some((message) => JSON.stringify(message.content).includes("A later queued request")),
    ).toBe(false)
  }),
)

for (const setting of [undefined, {}, { facts: true }]) {
  it.live(
    `Q1 facts ${JSON.stringify(setting)} stay at request tail and replay as historical observations across drains`,
    () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        qualityProgress = setting
        const session = yield* SessionV2.Service
        response = fragmentFixture("text", "facts-final", ["Done"]).completeEvents
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First request" }), resume: false })
        yield* session.resume(sessionID)
        const first = JSON.stringify(requests[0]!.messages.at(-1))
        expect(first).toContain("Current task facts")
        expect(JSON.stringify(yield* session.context(sessionID))).toContain("Current task facts")
        yield* session.resume(sessionID)
        expect(JSON.stringify(requests[1]!.messages.at(-1))).toContain("Current task facts")
        const db = (yield* Database.Service).db
        const saved = yield* SessionProgress.read(db, sessionID)
        expect(saved._tag).toBe("Some")
        expect(requests[0]!.system).toEqual(requests[1]!.system)
        const cache = (yield* SessionUsageQuery.read(sessionID)).cache
        expect(cache?.points).toHaveLength(2)
        expect(cache?.points[0]?.reason).toBe("first")
        expect(JSON.stringify(cache)).not.toContain("Current task facts")
      }),
  )
}

for (const duration of [null, 3_600_000])
  it.effect(`13 advisory deadline survives an expired reminder with budget ${duration}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      sessionDuration = duration
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "advisory-delivery", ["Done"]).completeEvents
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Check advisory deadline" }), resume: false })
      const created = DateTime.toEpochMillis((yield* session.get(sessionID)).time.created)
      yield* setTime(created)
      qualityProgress = { facts: true, deadline: created + 30_000 }
      yield* session.resume(sessionID)
      const first = JSON.stringify(requests.at(-1)!.messages)
      expect(first).toContain('\\"advisoryRemainingMs\\":30000')
      expect(first).toContain("not a stop condition")
      if (duration) expect(first).toContain('\\"remainingMs\\":3600000')
      if (!duration) expect(first).not.toContain('\\"remainingMs\\"')
      yield* setTime(created + 60_000)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "继续" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(JSON.stringify(requests.at(-1)!.messages)).toContain('\\"advisoryRemainingMs\\":0')
      expect((yield* session.outcome(sessionID)).state).toBe("completed")
    }),
  )

it.live("Q2 direct model finish lists unfinished owned jobs and cannot verify them", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    qualityProgress = { silent_command_ms: 150 }
    const jobs = yield* BackgroundJob.Service
    const session = yield* SessionV2.Service
    yield* jobs.start({ id: "pending-check", type: "bash", metadata: { sessionID, kind: "task" }, run: Effect.never })
    response = fragmentFixture("text", "job-final", ["Done"]).completeEvents
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run checks" }), resume: false })
    const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
    yield* Effect.sleep(150)
    expect(run.pollUnsafe()).toBeUndefined()
    expect((yield* session.outcome(sessionID)).state).not.toBe("completed_verified")
    yield* jobs.cancel("pending-check")
    yield* Fiber.join(run)
  }),
)

it.live("Q3 Q5 evidence review is bounded without new evidence and names independent checks", () =>
  Effect.gen(function* () {
    yield* setup
    qualityProgress = { evidence_closing: true, independent_review: true }
    const session = yield* SessionV2.Service
    const registry = yield* ToolRegistry.Service
    yield* registry.register({
      bash: Tool.make({
        description: "actual result",
        input: Schema.Struct({}),
        output: Schema.Struct({ exit: Schema.Number }),
        execute: () => Effect.succeed({ exit: 0 }),
      }),
    })
    yield* session.prompt({
      sessionID,
      prompt: Prompt.make({ text: "Check empty CSV and malformed CSV" }),
      resume: false,
    })
    const tool = [
      LLMEvent.stepStart({ index: 0 }),
      LLMEvent.toolCall({ id: "q-green", name: "bash", input: {} }),
      LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      LLMEvent.finish({ reason: "tool-calls" }),
    ]
    const stop = fragmentFixture("text", "q-stop", ["Done"]).completeEvents
    responses = [tool, stop, stop]
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(3)
    expect(JSON.stringify(requests.at(-1)!.messages)).toContain("original source")
    expect((yield* session.outcome(sessionID)).state).toBe("completed_unverified")
    requests.length = 0
    responses = [stop]
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(1)
    const db = (yield* Database.Service).db
    const rows = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.type, "session.next.quality.progress.1"))
      .all()
      .pipe(Effect.orDie)
    expect(
      closingSnapshot({
        prompts: (yield* session.context(sessionID)).flatMap((message) =>
          message.type === "synthetic" && message.text.startsWith("Verification closing review:") ? [message.text] : [],
        ),
        records: rows.filter((row) => row.data.category === "closing").map((row) => row.data.details),
      }),
    ).toMatchSnapshot()
    expect(rows.some((row) => row.data.category === "continuation")).toBe(true)
    expect(rows.some((row) => row.data.category === "closing")).toBe(true)
    expect(JSON.stringify(yield* session.context(sessionID))).not.toContain('"category":"continuation"')
  }),
)

for (const setting of [undefined, {}, { stagnation_log: true }, { stagnation_log: false }]) {
  it.live(
    `Q4 observation ${JSON.stringify(setting)} records failures without adding model turns or changing shell recovery`,
    () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        qualityProgress = setting
        const session = yield* SessionV2.Service
        const registry = yield* ToolRegistry.Service
        yield* registry.register({
          bash: Tool.make({
            description: "failure",
            input: Schema.Struct({}),
            output: Schema.Struct({ exit: Schema.Number }),
            structured: Schema.Struct({ exit: Schema.Number }),
            toStructuredOutput: ({ output }) => output,
            execute: () => Effect.succeed({ exit: 1 }),
          }),
        })
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Diagnose a failure" }), resume: false })
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: "q-fail", name: "bash", input: {} }),
            LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
            LLMEvent.finish({ reason: "tool-calls" }),
          ],
          fragmentFixture("text", "q-diagnosed", ["Blocked"]).completeEvents,
        ]
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(2)
        const db = (yield* Database.Service).db
        const rows = yield* db
          .select()
          .from(EventTable)
          .where(eq(EventTable.type, "session.next.quality.progress.1"))
          .all()
          .pipe(Effect.orDie)
        const observations = rows.filter((row) => row.data.category === "stagnation")
        expect(observations).toHaveLength(setting?.stagnation_log === false ? 0 : 1)
        if (setting?.stagnation_log === false) return
        expect(observations[0]!.data).toMatchObject({
          category: "stagnation",
          details: { candidate: false, hypothesisUnknown: true, intervention: false, expectedEvidence: "unknown" },
        })
        expect(JSON.stringify(requests)).not.toContain("candidate")
      }),
  )
}

it.live("K1 read grep cat shadow records successful evidence without adding turns", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    qualityProgress = { stagnation_log: true }
    const session = yield* SessionV2.Service
    const registry = yield* ToolRegistry.Service
    for (const name of ["read", "grep", "bash"])
      yield* registry.register({
        [name]: Tool.make({
          description: "fixed file observation",
          input: Schema.Struct({ path: Schema.optional(Schema.String), command: Schema.optional(Schema.String) }),
          output: Schema.Struct({ content: Schema.String }),
          execute: () => Effect.succeed({ content: "const answer = 42;" }),
          toModelOutput: () => [
            {
              type: "text",
              text: name === "grep" ? "Found 1 matches\na.ts:\n  Line 1: const answer = 42;" : "const answer = 42;",
            },
          ],
        }),
      })
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Read the file" }), resume: false })
    responses = ["read", "grep", "bash"].map((name) => [
      LLMEvent.stepStart({ index: 0 }),
      LLMEvent.toolCall({
        id: `shadow-${name}`,
        name,
        input: name === "bash" ? { command: "cat a.ts" } : { path: "a.ts" },
      }),
      LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      LLMEvent.finish({ reason: "tool-calls" }),
    ])
    responses.push(fragmentFixture("text", "shadow-finished", ["Done"]).completeEvents)
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(4)
    const database = yield* Database.Service
    const rows = yield* database.db
      .select()
      .from(EventTable)
      .where(eq(EventTable.type, "session.next.quality.progress.1"))
      .all()
      .pipe(Effect.orDie)
    expect(rows.filter((row) => row.data.category !== "operation")).toHaveLength(11)
    expect(rows.filter((row) => row.data.category === "operation")).toHaveLength(6)
    const observations = rows.filter((row) => row.data.category === "stagnation")
    expect(observations).toHaveLength(3)
    for (const row of observations)
      expect(row.data.details).toMatchObject({
        intervention: false,
        candidate: false,
        observation: { category: "read-only" },
      })
    // The fixture has no artifact snapshot, so the host must retain unknown.
    expect(JSON.stringify(requests)).not.toContain("candidate")
  }),
)

it.live("Q1 persisted active time survives compaction and restart without charging offline time", () =>
  Effect.gen(function* () {
    yield* setup
    qualityProgress = { facts: true }
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const db = (yield* Database.Service).db
    response = fragmentFixture("text", "timer-first", ["Done"]).completeEvents
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
    yield* session.resume(sessionID)
    const saved = yield* SessionProgress.read(db, sessionID)
    if (saved._tag !== "Some") throw new Error("missing durable timer")
    yield* SessionProgress.save(db, sessionID, { ...saved.value, activeMs: 1000, draining: true })
    const events = yield* EventV2.Service
    const messageID = SessionMessage.ID.create()
    yield* events.publish(SessionEvent.Compaction.Started, {
      sessionID,
      messageID,
      timestamp: DateTime.nowUnsafe(),
      reason: "manual",
    })
    yield* events.publish(SessionEvent.Compaction.Ended, {
      sessionID,
      messageID,
      timestamp: DateTime.nowUnsafe(),
      reason: "manual",
      text: "Retained work",
      recent: "",
    })
    yield* session.resume(sessionID)
    const restored = yield* SessionProgress.read(db, sessionID)
    if (restored._tag !== "Some") throw new Error("missing resumed timer")
    expect(restored.value.activeMs).toBeGreaterThanOrEqual(1000)
    expect(restored.value.activeMs).toBeLessThan(5000)
    expect(restored.value.requestStarted).toBe(saved.value.requestStarted)
    expect(restored.value.activeTimeUnknown).toBe(true)
    expect(restored.value.draining).toBe(false)
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
    yield* session.resume(sessionID)
    const next = yield* SessionProgress.read(db, sessionID)
    if (next._tag !== "Some") throw new Error("missing next request timer")
    expect(next.value.request).not.toBe(saved.value.request)
    expect(next.value.requestStarted).toBeGreaterThan(saved.value.requestStarted)
    expect(next.value.activeMs).toBeGreaterThanOrEqual(restored.value.activeMs)
  }),
)

it.live("K1 seals verified delivery across resume and reopens changed artifacts", () =>
  Effect.gen(function* () {
    yield* setup
    qualityProgress = { evidence_closing: true }
    yield* Layer.build(
      VerificationReviewTool.layer.pipe(Layer.provide(Layer.mock(PermissionV2.Service, { assert: () => Effect.void }))),
    )
    const dir = yield* Effect.acquireRelease(Effect.promise(tmpdir), (dir) =>
      Effect.promise(() => dir[Symbol.asyncDispose]()),
    )
    const file = `${dir.path}/source.js`
    yield* Effect.promise(() => Bun.write(file, "export const result = 1"))
    const fs = yield* FSUtil.Service
    const registry = yield* ToolRegistry.Service
    const session = yield* SessionV2.Service
    yield* registry.register({
      bash: Tool.make({
        description: "Observed check",
        input: Schema.Struct({}),
        output: Schema.Struct({ verification: Schema.Unknown }),
        execute: (_input, context) =>
          Effect.gen(function* () {
            return {
              verification: {
                kind: "test",
                command: "node verify.js",
                exit: 0,
                callID: context.toolCallID,
                targets: yield* SessionOutcome.fingerprint(fs, [file]),
                requirements: ["Verify the function"],
              },
            }
          }),
      }),
    })
    const call = (id: string, name: string, input: Record<string, unknown>) => [
      LLMEvent.stepStart({ index: 0 }),
      LLMEvent.toolCall({ id, name, input }),
      LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      LLMEvent.finish({ reason: "tool-calls" }),
    ]
    const stop = fragmentFixture("text", "delivered", ["Verified function delivered."]).completeEvents
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Verify the function." }), resume: false })
    responses = [
      call("check", "bash", {}),
      call("review", "verification_review", {
        items: [
          {
            requirement: 1,
            evidence: ["check"],
            coverage: [evidenceScope("check")],
            conditions: [],
            status: "verified",
            note: "Observed check",
          },
        ],
        unverified: [],
      }),
      stop,
    ]
    yield* session.resume(sessionID)
    expect(yield* session.outcome(sessionID)).toMatchObject({ state: "completed_verified", missing: [] })
    expect(requests).toHaveLength(3)
    expect((yield* session.outcome(sessionID)).state).toBe("completed_verified")
    requests.length = 0
    responses = [stop]
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(0)
    const jobs = yield* BackgroundJob.Service
    yield* jobs.start({ id: "late-check", type: "bash", metadata: { sessionID, kind: "task" }, run: Effect.never })
    responses = [stop]
    const events = yield* EventV2.Service
    const waiting = yield* Deferred.make<void>()
    const unsubscribe = yield* events.listen((event) =>
      Schema.is(SessionEvent.QualityProgress)(event) &&
      event.data.sessionID === sessionID &&
      event.data.category === "closing" &&
      JSON.stringify(event.data.details).includes('"reason":"waiting"')
        ? Deferred.succeed(waiting, undefined).pipe(Effect.asVoid)
        : Effect.void,
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
    yield* Deferred.await(waiting).pipe(Effect.timeout("3 seconds"))
    expect(requests).toHaveLength(1)
    const pending = yield* (yield* Database.Service).db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, sessionID))
      .all()
      .pipe(Effect.orDie)
    expect(
      pending.some(
        (row) => row.data.category === "closing" && JSON.stringify(row.data.details).includes('"reason":"waiting"'),
      ),
    ).toBe(true)
    yield* jobs.cancel("late-check")
    yield* Fiber.join(run)
    requests.length = 0
    yield* Effect.promise(() => Bun.write(file, "export const result = 'changed'"))
    responses = [stop, stop]
    yield* session.resume(sessionID)
    expect(requests.length).toBeGreaterThan(0)
    expect((yield* session.outcome(sessionID)).state).not.toBe("completed_verified")
  }),
)

it.live("Q3 pending work cannot consume the later terminal evidence review", () =>
  Effect.gen(function* () {
    yield* setup
    qualityProgress = { evidence_closing: true }
    const session = yield* SessionV2.Service
    const events = yield* EventV2.Service
    const registry = yield* ToolRegistry.Service
    yield* registry.register({
      bash: Tool.make({
        description: "start check",
        input: Schema.Struct({}),
        output: Schema.Struct({ exit: Schema.Number }),
        execute: () =>
          events
            .publish(SessionEvent.Shell.Started, {
              sessionID,
              messageID: SessionMessage.ID.make("msg_q_pending"),
              callID: "pending",
              command: "check",
              timestamp: DateTime.nowUnsafe(),
            })
            .pipe(Effect.as({ exit: 0 })),
      }),
    })
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Validate pending check" }), resume: false })
    const tool = [
      LLMEvent.stepStart({ index: 0 }),
      LLMEvent.toolCall({ id: "pending-start", name: "bash", input: {} }),
      LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      LLMEvent.finish({ reason: "tool-calls" }),
    ]
    const stop = fragmentFixture("text", "pending-final", ["Done"]).completeEvents
    responses = [tool, stop]
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(2)
    expect((yield* session.outcome(sessionID)).state).not.toBe("completed_verified")
    yield* events.publish(SessionEvent.Shell.Ended, {
      sessionID,
      callID: "pending",
      output: "check ended",
      timestamp: DateTime.nowUnsafe(),
    })
    requests.length = 0
    responses = [stop, stop]
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(2)
    expect(JSON.stringify(requests[1]!.messages)).toContain("Verification closing review")
  }),
)

it.live("Q defaults respect explicit false and keep behavioral features opt-in", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    qualityProgress = { facts: false, stagnation_log: false }
    const session = yield* SessionV2.Service
    response = fragmentFixture("text", "quality-disabled", ["Done"]).completeEvents
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Check this program" }), resume: false })
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(1)
    expect(JSON.stringify(requests)).not.toContain("Current task facts")
    expect(JSON.stringify(requests)).not.toContain("Independent review")
    const db = (yield* Database.Service).db
    expect((yield* SessionProgress.read(db, sessionID))._tag).toBe("None")
    const rows = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.type, "session.next.quality.progress.1"))
      .all()
      .pipe(Effect.orDie)
    expect(rows.filter((row) => row.data.category !== "cache")).toHaveLength(0)
    expect(rows.filter((row) => row.data.category === "cache")).toHaveLength(2)
  }),
)

it.live("K1b stagnation history reads only the latest 50 quality events newest first", () =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Observe" }), resume: false })
    const events = yield* EventV2.Service
    for (const index of Array.from({ length: 55 }, (_, index) => index))
      yield* SessionProgress.record(events, sessionID, "stagnation", {
        observation: { category: "read-only", error: "", cwd: "/fixture", evidence: String(index) },
      })
    const db = (yield* Database.Service).db
    const previous = yield* SessionProgress.recentObservations(db, sessionID)
    expect(previous).toHaveLength(50)
    expect(previous[0]?.evidence).toBe("54")
    expect(previous.at(-1)?.evidence).toBe("5")
    // Cache traffic must not evict stagnation observations.
    yield* SessionProgress.record(events, sessionID, "cache", { phase: "request" })
    const mixed = yield* SessionProgress.recentObservations(db, sessionID)
    expect(mixed).toHaveLength(50)
    expect(mixed.at(-1)?.evidence).toBe("5")
  }),
)

it.live("K2 wire response versions survive durable usage reports across sessions", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    for (const version of ["1016", "1017"]) {
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: `Reply ${version}` }), resume: false })
      responseStream = LLMClient.stream(
        LLM.request({
          model: OpenAIChat.route.with({ auth: Auth.bearer("fixture") }).model({ id: "alias" }),
          prompt: "fixture",
        }),
      ).pipe(
        Stream.provide(
          fixedResponse(
            sseEvents(
              { ...deltaChunk({ content: "OK" }, "stop"), model: version, system_fingerprint: "fp" },
              usageChunk({ prompt_tokens: 10, completion_tokens: 2 }),
            ),
          ),
        ),
      )
      yield* session.resume(sessionID)
    }
    const usage = yield* SessionUsageQuery.read(sessionID)
    expect(usage.cache?.versions?.map((item) => item.responseModel)).toEqual(["1016", "1017"])
    expect(usage.cache?.points.map((item) => item.systemFingerprint)).toEqual(["fp", "fp"])
    expect((yield* SessionUsageQuery.read()).cache?.versions).toEqual(usage.cache?.versions)
  }),
)

it.live("K2 a new failure reminder omits gaps already explained on an earlier close", () =>
  Effect.gen(function* () {
    yield* setup
    qualityProgress = { evidence_closing: true }
    fixtureSnapshot = Snapshot.ID.make("stable")
    const registry = yield* ToolRegistry.Service
    yield* registry.register({
      bash: Tool.make({
        description: "observed test",
        input: Schema.Struct({ exit: Schema.Number }),
        output: Schema.Struct({ verification: Schema.Unknown }),
        execute: (input, context) =>
          Effect.succeed({
            verification: {
              kind: "test",
              command: `node check-${input.exit}.js`,
              exit: input.exit,
              callID: context.toolCallID,
              snapshot: "stable",
              requirements: ["Verify the function"],
            },
          }),
      }),
    })
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Verify the function" }), resume: false })
    const call = (exit: number) => [
      LLMEvent.stepStart({ index: 0 }),
      LLMEvent.toolCall({ id: `check-${exit}`, name: "bash", input: { exit } }),
      LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
      LLMEvent.finish({ reason: "tool-calls" }),
    ]
    const stop = fragmentFixture("text", "complete", ["Done"]).completeEvents
    responses = [call(0), stop, stop]
    yield* session.resume(sessionID)
    requests.length = 0
    responses = [call(1), stop, stop]
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(3)
    const last = (yield* session.context(sessionID))
      .filter((message) => message.type === "synthetic" && message.text.startsWith("Verification closing review:"))
      .at(-1)
    expect(JSON.stringify(last)).toContain("failed")
    expect(closingSnapshot(last?.type === "synthetic" ? last.text : undefined)).toMatchSnapshot()
    expect(JSON.stringify(last)).not.toContain("requirements review:")
    expect((yield* session.outcome(sessionID)).state).toBe("failed")
  }),
)

for (const enabled of [false, true])
  it.live(`K2 diagnostic enabled=${enabled} only adds one tail reminder without extra turns`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      qualityProgress = { facts: false, stagnation_reminder: enabled }
      fixtureSnapshot = Snapshot.ID.make("unchanged")
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        bash: Tool.make({
          description: "read fixture",
          input: Schema.Struct({ command: Schema.String, progress_hypothesis: Schema.String }),
          output: Schema.Struct({ exit: Schema.Number }),
          execute: () => Effect.succeed({ exit: 0 }),
          toModelOutput: () => [{ type: "text", text: "same source" }],
        }),
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Inspect the source" }), resume: false })
      responses = Array.from({ length: 5 }, (_, index) => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({
          id: `read-${index}`,
          name: "bash",
          input: { command: `cat ${" ".repeat(index)}source.ts`, progress_hypothesis: "entry mismatch" },
        }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ])
      responses.push(fragmentFixture("text", "done", ["Done"]).completeEvents)
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(6)
      const history = yield* session.context(sessionID)
      expect(
        history.filter((message) => message.type === "synthetic" && message.text.startsWith("Stagnation diagnostic")),
      ).toHaveLength(enabled ? 1 : 0)
      expect(JSON.stringify(requests[2])).not.toContain(SessionProgress.diagnosticReminder)
      expect(JSON.stringify(requests[3]).includes(SessionProgress.diagnosticReminder)).toBe(enabled)
      const db = (yield* Database.Service).db
      const rows = yield* db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, sessionID))
        .orderBy(asc(EventTable.seq))
        .all()
        .pipe(Effect.orDie)
      expect(stagnationSnapshot(rows.map((row) => ({ type: row.type, data: row.data })))).toMatchSnapshot()
    }),
  )

for (const remaining of [0, -1])
  it.effect(`490 absolute request deadline ${remaining} rejects provider admission without a zero timeout`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const now = yield* Clock.currentTimeMillis
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({
          text: "A bounded host request",
          runPolicy: { mode: "unattended", deadline: now + remaining },
        }),
        resume: false,
      })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(0)
      expect(yield* session.outcome(sessionID)).toMatchObject({
        state: "stopped",
        termination: { category: "budget" },
      })
    }),
  )

it.effect("490 closing reserve preserves a dispatched remote operation as unknown across continue", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const registry = yield* ToolRegistry.Service
    const database = yield* Database.Service
    const started = yield* Deferred.make<void>()
    let operations = 0
    yield* registry.register({
      browser: Tool.make({
        description: "A remote operation whose acknowledgement is lost",
        input: Schema.Struct({}),
        output: Schema.String,
        execute: () =>
          Effect.sync(() => operations++).pipe(
            Effect.andThen(Deferred.succeed(started, undefined)),
            Effect.andThen(Effect.never),
          ),
      }),
    })
    const now = yield* Clock.currentTimeMillis
    yield* session.prompt({
      sessionID,
      prompt: Prompt.make({
        text: "Perform the remote operation once",
        runPolicy: { mode: "unattended", deadline: now + 10_000, closingReserveMs: 2000 },
      }),
      resume: false,
    })
    response = [
      LLMEvent.toolCall({ id: "closing-remote-operation", name: "browser", input: {} }),
      LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
    ]
    const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
    yield* Deferred.await(started)
    yield* adjust(8001)
    yield* Fiber.join(run)
    const ledger = yield* database.db.select().from(EventTable).all().pipe(Effect.orDie)
    expect(
      ledger.some(
        (row) =>
          row.data.category === "operation" && (row.data.details as Record<string, unknown>).status === "unknown",
      ),
    ).toBe(true)
    expect(operations).toBe(1)
    expect(requests).toHaveLength(1)
    expect((yield* session.outcome(sessionID)).state).not.toMatch(/^completed/)
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "continue" }), resume: false })
    yield* session.resume(sessionID)
    expect(operations).toBe(1)
    expect(requests).toHaveLength(1)
  }),
)

it.effect("490 explicit closing reserve cancels only same-source tasks and retains a durable unverified receipt", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const jobs = yield* BackgroundJob.Service
    const db = (yield* Database.Service).db
    const now = yield* Clock.currentTimeMillis
    const request = yield* session.prompt({
      sessionID,
      prompt: Prompt.make({
        text: "Verify the current task",
        runPolicy: {
          mode: "unattended",
          deadline: now + 1000,
          closingReserveMs: 1500,
        },
      }),
      resume: false,
    })
    const owned = yield* jobs.start({
      type: "bash",
      metadata: {
        sessionID,
        sourceMessageID: request.id,
        directory: "/project",
        kind: "task",
      },
      run: Effect.never,
    })
    const foreign = yield* jobs.start({
      type: "bash",
      metadata: {
        sessionID,
        sourceMessageID: "msg_foreign",
        directory: "/project",
        kind: "task",
      },
      run: Effect.never,
    })
    const wrongLocation = yield* jobs.start({
      type: "bash",
      metadata: {
        sessionID,
        sourceMessageID: request.id,
        directory: "/other",
        kind: "task",
      },
      run: Effect.never,
    })
    const legacy = yield* jobs.start({
      type: "bash",
      metadata: { sessionID, kind: "task" },
      run: Effect.never,
    })
    const preview = yield* jobs.start({
      type: "bash",
      metadata: {
        sessionID,
        sourceMessageID: request.id,
        directory: "/project",
        kind: "preview",
      },
      run: Effect.never,
    })
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(0)
    expect((yield* jobs.get(owned.id))?.status).toBe("cancelled")
    for (const job of [foreign, wrongLocation, legacy, preview])
      expect((yield* jobs.get(job.id))?.status).toBe("running")
    const receipts = (yield* session.context(sessionID)).filter(
      (message) => message.type === "synthetic" && message.text.startsWith("[host.run.closing]"),
    )
    expect(receipts).toHaveLength(1)
    const receipt = receipts[0]!
    if (receipt.type !== "synthetic") throw new Error("Missing host receipt")
    expect(receipt.text).toContain('"state":"stopped_unverified"')
    expect(receipt.text).toContain(owned.id)
    expect(
      [owned, foreign, wrongLocation, legacy, preview].reduce(
        (text, job, index) => text.replaceAll(job.id, `job-${index}`),
        receipt.text.replaceAll(request.id, "request"),
      ),
    ).toMatchSnapshot()
    // Preserved unknown/other jobs can keep the Session runtime running. They do
    // not turn this stopped request into successful delivery.
    const outcome = yield* session.outcome(sessionID)
    expect(outcome.termination?.category).toBe("budget")
    expect(outcome.state).not.toMatch(/^completed/)
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(0)
    expect(
      (yield* session.context(sessionID)).filter(
        (message) => message.type === "synthetic" && message.text.startsWith("[host.run.closing]"),
      ),
    ).toHaveLength(1)
    // A lost/compacted projection must not create a second durable host notice.
    yield* db.delete(SessionMessageTable).where(eq(SessionMessageTable.id, receipt.id)).run().pipe(Effect.orDie)
    yield* session.resume(sessionID)
    const notices = (yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, sessionID))
      .all()
      .pipe(Effect.orDie)).filter(
      (event) => typeof event.data.text === "string" && event.data.text.startsWith("[host.run.closing]"),
    )
    expect(notices).toHaveLength(1)
    // A request-only D cannot cancel another source. The original Session-wide
    // cap remains independently authoritative and must still cancel temporary work.
    yield* adjust(1001)
    yield* session.resume(sessionID)
    for (const job of [foreign, wrongLocation, legacy]) expect((yield* jobs.get(job.id))?.status).toBe("running")
    yield* session.update({ sessionID, budget: { durationMs: 1000 } })
    yield* setTime(DateTime.toEpochMillis((yield* session.get(sessionID)).time.created) + 1001)
    yield* session.resume(sessionID)
    for (const job of [foreign, wrongLocation, legacy]) expect((yield* jobs.get(job.id))?.status).toBe("cancelled")
    expect((yield* jobs.get(preview.id))?.status).toBe("running")
  }),
)

it.effect("490 resumes a persisted closing receipt whose stopped assistant was never committed", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const events = yield* EventV2.Service
    const database = yield* Database.Service
    const now = yield* Clock.currentTimeMillis
    const request = yield* session.prompt({
      sessionID,
      prompt: Prompt.make({
        text: "Retain the stopped request after interrupted settlement",
        runPolicy: { mode: "unattended", deadline: now + 1000, closingReserveMs: 1500 },
      }),
      resume: false,
    })
    yield* SessionInput.promoteSteers(database.db, events, sessionID, Number.MAX_SAFE_INTEGER)
    const receipt = {
      requestID: request.id,
      sourceMessageID: request.id,
      deadline: now + 1000,
      closingReserveMs: 1500,
      state: "stopped_unverified" as const,
      cancelled: [],
      preserved: [],
    }
    // The durable prefix left by cancellation/crash, before any stopped assistant.
    yield* events.publish(SessionEvent.Synthetic, {
      sessionID,
      timestamp: yield* DateTime.now,
      messageID: SessionMessage.ID.create(),
      host: { version: 1, kind: "budget-closing", receipt },
      text: `[host.run.closing] ${request.id}:${request.id} ${JSON.stringify(receipt)}`,
    })
    expect((yield* session.context(sessionID)).some((message) => message.type === "assistant")).toBe(false)
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(0)
    expect((yield* session.outcome(sessionID)).termination?.category).toBe("budget")
    expect((yield* session.outcome(sessionID)).state).toBe("stopped")
    const completed = yield* session.context(sessionID)
    expect(completed.filter((message) => message.type === "assistant")).toHaveLength(1)
    expect(completed.filter((message) => message.type === "synthetic")).toHaveLength(1)
    yield* session.resume(sessionID)
    expect(yield* session.context(sessionID)).toEqual(completed)
    expect(requests).toHaveLength(0)
  }),
)

it.effect("490 closing reserve interrupts a blocked provider before hard D without declaring success", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const now = yield* Clock.currentTimeMillis
    yield* session.prompt({
      sessionID,
      prompt: Prompt.make({
        text: "Wait for a bounded provider",
        runPolicy: {
          mode: "unattended",
          deadline: now + 10_000,
          closingReserveMs: 2000,
        },
      }),
      resume: false,
    })
    streamGate = yield* Deferred.make<void>()
    streamStarted = yield* Deferred.make<void>()
    const running = yield* session.resume(sessionID).pipe(Effect.forkChild)
    yield* Deferred.await(streamStarted)
    yield* adjust(8001)
    yield* Fiber.join(running)
    expect(requests).toHaveLength(1)
    expect(yield* session.outcome(sessionID)).toMatchObject({
      state: "stopped",
      termination: { category: "budget" },
    })
    expect(JSON.stringify(yield* session.context(sessionID))).toContain("stopped_unverified")
  }),
)

for (const mode of [undefined, "interactive", "unattended"] as const)
  for (const owner of ["current", "other", "unknown"] as const)
    it.effect(`490 host ${mode ?? "legacy"} drain preserves necessary ${owner} task waiting`, () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const session = yield* SessionV2.Service
        const jobs = yield* BackgroundJob.Service
        const request = yield* session.prompt({
          sessionID,
          prompt: Prompt.make({
            text: "Report the retained result",
            ...(mode ? { runPolicy: { mode } } : {}),
          }),
          resume: false,
        })
        const task = yield* jobs.start({
          type: "bash",
          metadata: {
            sessionID,
            kind: "task",
            directory: "/project",
            ...(owner === "unknown"
              ? {}
              : {
                  sourceMessageID: owner === "current" ? request.id : "msg_other_request",
                }),
          },
          run: Effect.never,
        })
        responses = [
          fragmentFixture("text", "bounded-final", ["Result text does not certify completion."]).completeEvents,
        ]
        const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
        while (
          requests.length === 0 ||
          !(yield* session.context(sessionID)).some(
            (message) => message.type === "assistant" && message.finish === "stop",
          )
        )
          yield* Effect.yieldNow
        for (let i = 0; i < 20; i++) yield* Effect.yieldNow
        if (mode === "unattended" && owner === "other") {
          expect(run.pollUnsafe()).toBeDefined()
          expect((yield* jobs.get(task.id))?.status).toBe("running")
        } else {
          expect(run.pollUnsafe()).toBeUndefined()
          yield* jobs.cancel(task.id)
          yield* adjust(1001)
        }
        yield* Fiber.join(run)
        expect(requests).toHaveLength(1)
        expect((yield* session.outcome(sessionID)).state).not.toBe("completed_verified")
      }),
    )

it.effect("490 closing after an explicit continue retains the original acceptance source", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const jobs = yield* BackgroundJob.Service
    const db = (yield* Database.Service).db
    const events = yield* EventV2.Service
    const original = yield* session.prompt({
      sessionID,
      prompt: Prompt.make({ text: "Verify the original build" }),
      resume: false,
    })
    yield* SessionInput.promoteSteers(db, events, sessionID, Number.MAX_SAFE_INTEGER)
    const task = yield* jobs.start({
      type: "bash",
      metadata: { sessionID, sourceMessageID: original.id, directory: "/project", kind: "task" },
      run: Effect.never,
    })
    const continued = yield* session.prompt({
      sessionID,
      prompt: Prompt.make({
        text: "Continue",
        runPolicy: { mode: "unattended", deadline: (yield* Clock.currentTimeMillis) + 1000, closingReserveMs: 1001 },
      }),
      resume: false,
    })
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(0)
    expect((yield* jobs.get(task.id))?.status).toBe("cancelled")
    const receipt = (yield* session.context(sessionID)).find(
      (message) => message.type === "synthetic" && message.text.startsWith("[host.run.closing]"),
    )
    if (receipt?.type !== "synthetic") throw new Error("Missing closing receipt")
    expect(receipt.text).toContain(`"sourceMessageID":"${original.id}"`)
    expect(receipt.text).toContain(`"requestID":"${continued.id}"`)
  }),
)

it.effect("490 an omitted reserve keeps a provider alive until the explicit hard deadline", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const now = yield* Clock.currentTimeMillis
    yield* session.prompt({
      sessionID,
      prompt: Prompt.make({
        text: "Wait until the declared bound",
        runPolicy: { mode: "unattended", deadline: now + 10_000 },
      }),
      resume: false,
    })
    streamGate = yield* Deferred.make<void>()
    streamStarted = yield* Deferred.make<void>()
    const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
    yield* Deferred.await(streamStarted)
    yield* adjust(8001)
    expect(run.pollUnsafe()).toBeUndefined()
    yield* adjust(2000)
    yield* Fiber.join(run)
    expect(requests).toHaveLength(1)
    expect(yield* session.outcome(sessionID)).toMatchObject({ state: "stopped", termination: { category: "budget" } })
    expect(
      (yield* session.context(sessionID)).some(
        (message) => message.type === "synthetic" && message.text.startsWith("[host.run.closing]"),
      ),
    ).toBe(false)
  }),
)

for (const mode of ["sse", "headers", "backoff", "preparation", "short"] as const)
  it.live(
    "683 closes actual HTTP " + mode + " at P and never dispatches again for that request",
    () =>
      Effect.gen(function* () {
        yield* setup
        verificationEnabled = false
        const started = Promise.withResolvers<void>()
        const closed = Promise.withResolvers<void>()
        let calls = 0
        let frames = 0
        let closedAt = 0
        const server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch(request) {
            calls++
            started.resolve()
            if (mode === "backoff")
              return new Response('{"error":{"code":"server_error","message":"temporarily unavailable"}}', {
                status: 503,
                headers: { "retry-after": "5" },
              })
            if (mode === "headers")
              return new Promise<Response>((resolve) => {
                request.signal.addEventListener(
                  "abort",
                  () => {
                    closedAt = Date.now()
                    closed.resolve()
                    resolve(new Response("cancelled"))
                  },
                  { once: true },
                )
              })
            let timer: ReturnType<typeof setInterval>
            return new Response(
              new ReadableStream({
                start(controller) {
                  timer = setInterval(() => {
                    frames++
                    controller.enqueue(new TextEncoder().encode(sseEvents(deltaChunk({ content: "partial " }))))
                  }, 25)
                },
                cancel() {
                  clearInterval(timer)
                  closedAt = Date.now()
                  closed.resolve()
                },
              }),
              { headers: { "content-type": "text/event-stream" } },
            )
          },
        })
        yield* Effect.addFinalizer(() =>
          Effect.promise(() => server.stop(true)).pipe(
            Effect.tap(() => Effect.sync(() => console.info("683 server closed", mode, server.pendingRequests))),
          ),
        )
        const session = yield* SessionV2.Service
        const now = yield* Clock.currentTimeMillis
        const short = mode === "short"
        const closingAt = now + (short ? 800 : 4000)
        yield* session.prompt({
          sessionID,
          resume: false,
          prompt: Prompt.make({
            text: "保留部分输出，等待有界模型请求",
            runPolicy: {
              mode: "unattended",
              deadline: now + (short ? 1000 : 6000),
              closingReserveMs: short ? 200 : 2000,
            },
          }),
        })
        responseStream = LLMClient.stream(
          LLM.request({
            model: OpenAIChat.route
              .with({
                endpoint: { baseURL: "http://127.0.0.1:" + server.port + "/v1" },
                auth:
                  mode === "preparation"
                    ? Auth.custom(() =>
                        Effect.sync(() => started.resolve()).pipe(
                          Effect.andThen(Effect.never),
                          Effect.ensuring(
                            Effect.sync(() => {
                              closedAt = Date.now()
                              closed.resolve()
                            }),
                          ),
                        ),
                      )
                    : Auth.bearer("fixture-only"),
              })
              .model({ id: "local" }),
            prompt: "fixture",
          }),
        ).pipe(Stream.provide(LLMClient.layer.pipe(Layer.provide(RequestExecutor.fetchLayer))))
        const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
        yield* Effect.raceFirst(
          Effect.promise(() => started.promise),
          Fiber.join(run),
        )
        yield* Fiber.join(run)
        const ended = yield* Clock.currentTimeMillis
        if (mode !== "backoff") {
          yield* Effect.promise(() => closed.promise).pipe(Effect.timeout("1 second"))
          expect(closedAt).toBeLessThan(closingAt)
          expect(closedAt).toBeGreaterThanOrEqual(now + (short ? 380 : 1900))
        }
        expect(ended).toBeLessThan(closingAt)
        expect(ended).toBeGreaterThanOrEqual(now + (short ? 380 : 1900))
        expect(calls).toBe(mode === "preparation" ? 0 : 1)
        expect(requests).toHaveLength(1)
        const context = yield* session.context(sessionID)
        const receipts = context.filter((m) => m.type === "synthetic" && m.text.startsWith("[host.run.closing]"))
        expect(receipts).toHaveLength(1)
        expect(JSON.stringify(receipts)).toContain("providerDeadline")
        const providerAt = Number(
          receipts[0]?.type === "synthetic" ? /"providerDeadline":(\d+)/.exec(receipts[0].text)?.[1] : NaN,
        )
        expect(Number.isFinite(providerAt)).toBe(true)
        expect(ended).toBeGreaterThanOrEqual(providerAt)
        console.info(
          "683 provider window",
          JSON.stringify({ mode, now, providerAt, closedAt, ended, closingAt, calls, frames }),
        )
        expect(yield* session.outcome(sessionID)).toMatchObject({
          state: "stopped",
          termination: { category: "budget" },
        })
        if (mode === "sse" || mode === "short") {
          expect(frames).toBeGreaterThan(3)
          expect(JSON.stringify(context)).toContain("partial ")
        }
        if (mode !== "backoff")
          expect((yield* SessionUsageQuery.read(sessionID)).total).toMatchObject({ calls: 1, unreported: 1 })
        yield* session.resume(sessionID)
        expect(calls).toBe(mode === "preparation" ? 0 : 1)
        expect(requests).toHaveLength(1)
      }),
    { timeout: 15000 },
  )

it.effect("683 persists the explicit effort constraint hint without Session recovery", () =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Keep selected max effort" }), resume: false })
    responseStream = LLMClient.stream(
      LLM.request({
        model: OpenAIChat.route.with({ auth: Auth.bearer("fixture-private-key") }).model({ id: "offline" }),
        prompt: "fixture",
      }),
    ).pipe(
      Stream.provide(
        fixedResponse(
          JSON.stringify({
            error: {
              message: "thinking_budget must not be greater than 131072; fixture-private-key",
              code: "server_error",
            },
          }),
          { status: 502 },
        ),
      ),
    )
    yield* session.resume(sessionID).pipe(Effect.exit)
    expect(requests).toHaveLength(1)
    const history = JSON.stringify(yield* session.context(sessionID))
    expect(history).toContain("当前推理档位超出该模型或服务的上限，请降一档。")
    expect(history).toContain("HTTP 502")
    expect(history).not.toContain("fixture-private-key")
  }),
)

for (const duration of [20000, null])
  it.effect("683 reschedules P after duration update " + duration, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      const session = yield* SessionV2.Service
      const done = yield* Deferred.make<void>()
      const now = yield* Clock.currentTimeMillis
      const database = yield* Database.Service
      yield* database.db
        .update(SessionTable)
        .set({ time_created: now })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* session.update({ sessionID, budget: { durationMs: 10000 } })
      yield* session.prompt({
        sessionID,
        resume: false,
        prompt: Prompt.make({
          text: "Wait for updated budget",
          runPolicy: { mode: "unattended", deadline: now + 60000, closingReserveMs: 2000 },
        }),
      })
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      const run = yield* session
        .resume(sessionID)
        .pipe(Effect.ensuring(Deferred.succeed(done, undefined)), Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* adjust(1000)
      yield* session.update({ sessionID, budget: { durationMs: duration } })
      yield* adjust(4001)
      expect(yield* Deferred.isDone(done)).toBe(false)
      expect(requests).toHaveLength(1)
      if (duration === null) {
        yield* Fiber.interrupt(run)
        expect(JSON.stringify(yield* session.context(sessionID))).not.toContain("providerDeadline")
        return
      }
      yield* session.update({ sessionID, budget: { durationMs: 10000 } })
      yield* adjust(1000)
      yield* Fiber.join(run)
      expect(yield* Deferred.isDone(done)).toBe(true)
      expect((yield* session.outcome(sessionID)).termination?.category).toBe("budget")
      expect(JSON.stringify(yield* session.context(sessionID))).toContain("providerDeadline")
    }),
  )

it.effect("683 Session retries share the original absolute P", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const now = yield* Clock.currentTimeMillis
    yield* session.prompt({
      sessionID,
      resume: false,
      prompt: Prompt.make({
        text: "Wait through one recovery",
        runPolicy: { mode: "unattended", deadline: now + 20000, closingReserveMs: 2000 },
      }),
    })
    const gate = yield* Deferred.make<void>()
    const backoff = yield* Deferred.make<void>()
    const events = yield* EventV2.Service
    const unsubscribe = yield* events.listen((event) =>
      Schema.is(SessionEvent.Retried)(event) && event.data.sessionID === sessionID
        ? Deferred.succeed(backoff, undefined).pipe(Effect.asVoid)
        : Effect.void,
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    streamStarted = yield* Deferred.make<void>()
    responseStream = Stream.fail(
      new LLMError({
        module: "fixture",
        method: "stream",
        reason: new ProviderInternalReason({ message: "temporary", status: 503 }),
      }),
    ).pipe(
      Stream.ensuring(
        Effect.sync(() => {
          streamGate = gate
        }),
      ),
    )
    const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
    // Database/listener work can suspend outside TestClock. Advance only once
    // the real retry has been admitted, rather than racing its preparation.
    yield* Deferred.await(backoff)
    yield* adjust(5001)
    yield* Deferred.await(streamStarted)
    expect(requests).toHaveLength(2)
    yield* adjust(4000)
    yield* Fiber.join(run)
    expect(requests).toHaveLength(2)
    expect((yield* session.outcome(sessionID)).termination?.category).toBe("budget")
    expect(
      (yield* session.context(sessionID)).some(
        (message) => message.type === "synthetic" && message.text.includes('"providerDeadline":9000'),
      ),
    ).toBe(true)
  }),
)

it.effect("221 persists each renewed provider deadline before another explicit resume", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    const session = yield* SessionV2.Service
    const database = yield* Database.Service
    const now = yield* Clock.currentTimeMillis
    yield* database.db
      .update(SessionTable)
      .set({ time_created: now })
      .where(eq(SessionTable.id, sessionID))
      .run()
      .pipe(Effect.orDie)
    yield* session.update({ sessionID, budget: { durationMs: 10000 } })
    yield* session.prompt({
      sessionID,
      resume: false,
      prompt: Prompt.make({
        text: "Wait for an explicitly renewed budget",
        runPolicy: { mode: "unattended", deadline: now + 60000, closingReserveMs: 2000 },
      }),
    })
    const receipts = session
      .context(sessionID)
      .pipe(
        Effect.map((messages) =>
          messages.flatMap((message) =>
            message.type === "synthetic" && message.text.startsWith("[host.run.closing]") ? [message.text] : [],
          ),
        ),
      )
    response = repairStop("receipt221")
    streamGate = yield* Deferred.make<void>()
    streamStarted = yield* Deferred.make<void>()
    const firstRun = yield* session.resume(sessionID).pipe(Effect.forkChild)
    yield* Deferred.await(streamStarted)
    yield* adjust(4001)
    yield* Fiber.join(firstRun)
    const first = yield* receipts
    expect(first).toHaveLength(1)
    expect(first[0]).toContain('"deadline":' + (now + 10000))
    expect(first[0]).toContain('"providerDeadline":' + (now + 4000))
    streamGate = undefined
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(1)

    yield* session.update({ sessionID, budget: { durationMs: 20000 } })
    streamGate = yield* Deferred.make<void>()
    streamStarted = yield* Deferred.make<void>()
    const secondRun = yield* session.resume(sessionID).pipe(Effect.forkChild)
    yield* Deferred.await(streamStarted)
    yield* adjust(8000)
    yield* Fiber.join(secondRun)
    expect(requests).toHaveLength(2)
    const second = yield* receipts
    expect(second).toHaveLength(2)
    expect(second[0]).toBe(first[0])
    expect(second[1]).toContain('"deadline":' + (now + 20000))
    expect(second[1]).toContain('"providerDeadline":' + (now + 11000.5))
    streamGate = undefined
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(2)
    expect(yield* receipts).toEqual(second)

    yield* session.update({ sessionID, budget: { durationMs: 30000 } })
    streamGate = yield* Deferred.make<void>()
    streamStarted = yield* Deferred.make<void>()
    const thirdRun = yield* session.resume(sessionID).pipe(Effect.forkChild)
    yield* Deferred.await(streamStarted)
    yield* adjust(8001)
    yield* Fiber.join(thirdRun)
    const third = yield* receipts
    expect(requests).toHaveLength(3)
    expect(third).toHaveLength(3)
    expect(third.slice(0, 2)).toEqual(second)
    expect(third[2]).toContain('"deadline":' + (now + 30000))
    streamGate = undefined
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(3)
    expect(yield* receipts).toEqual(third)

    yield* session.prompt({
      sessionID,
      resume: false,
      prompt: Prompt.make({
        text: "A new request may use the remaining budget",
        runPolicy: { mode: "unattended", deadline: now + 60000, closingReserveMs: 2000 },
      }),
    })
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(4)
    expect(yield* receipts).toEqual(third)
  }),
)

// Normalize only generated message identities and content-derived keys; preserve
// repeated-key relationships, payload field order and the complete host wording.
function closingSnapshot(value: unknown) {
  const hashes = new Map<string, string>()
  return JSON.stringify(value)
    .replace(/msg_[a-zA-Z0-9]+/g, "message")
    .replace(/[a-f0-9]{64}/g, (hash) => {
      if (!hashes.has(hash)) hashes.set(hash, `hash-${hashes.size}`)
      return hashes.get(hash)!
    })
}

// Shell identity is machine-specific. Keep its presence and signature position;
// all other details and synthetic/quality event ordering remain observable.
function stagnationSnapshot(rows: readonly { type: string; data: Record<string, unknown> }[]) {
  const selected = rows
    .filter(
      (row) =>
        row.data.category === "stagnation" ||
        (typeof row.data.text === "string" && row.data.text.startsWith("Stagnation diagnostic")),
    )
    .map((row) =>
      row.data.category === "stagnation"
        ? { type: row.type, details: row.data.details }
        : { type: row.type, text: row.data.text },
    )
  return closingSnapshot(
    JSON.stringify(selected, (key, value) => {
      if (key === "environment" && typeof value === "string") return "shell-identity"
      if (key === "signature" && typeof value === "string") {
        const signature = JSON.parse(value) as unknown[]
        if (signature[3] !== null) signature[3] = "shell-identity"
        return JSON.stringify(signature)
      }
      return value
    }),
  )
}

it.live("stagnation multipart keeps per-part history and reminder before its quality record", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    qualityProgress = { facts: false, stagnation_log: false, stagnation_reminder: true }
    fixtureSnapshot = Snapshot.ID.make("unchanged")
    const registry = yield* ToolRegistry.Service
    const session = yield* SessionV2.Service
    yield* registry.register({
      bash: Tool.make({
        description: "read fixture",
        input: Schema.Struct({ command: Schema.String, progress_hypothesis: Schema.String }),
        output: Schema.Struct({ exit: Schema.Number }),
        execute: () => Effect.succeed({ exit: 0 }),
        toModelOutput: () => [{ type: "text", text: "same source" }],
      }),
    })
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Inspect the source" }), resume: false })
    responses = [
      [
        LLMEvent.stepStart({ index: 0 }),
        ...Array.from({ length: 3 }, (_, index) =>
          LLMEvent.toolCall({
            id: `multi-${index}`,
            name: "bash",
            input: { command: `cat ${" ".repeat(index)}source.ts`, progress_hypothesis: "entry mismatch" },
          }),
        ),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ],
      fragmentFixture("text", "done", ["Done"]).completeEvents,
    ]
    yield* session.resume(sessionID)
    expect(requests).toHaveLength(2)
    const db = (yield* Database.Service).db
    const rows = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, sessionID))
      .orderBy(asc(EventTable.seq))
      .all()
      .pipe(Effect.orDie)
    const observations = rows.filter((row) => row.data.category === "stagnation")
    expect(observations).toHaveLength(3)
    expect(observations.map((row) => (row.data.details as { intervention: boolean }).intervention)).toEqual([
      false,
      false,
      true,
    ])
    expect(JSON.stringify(requests[1])).toContain(SessionProgress.diagnosticReminder)
    expect(stagnationSnapshot(rows.map((row) => ({ type: row.type, data: row.data })))).toMatchSnapshot()
  }),
)

for (const scenario of ["bad", "future", "null", "negative", "missing-key", "legacy", "ordinary", "typed"] as const)
  it.live(`host persistent state guards execution: ${scenario}`, () =>
    Effect.gen(function* () {
      yield* setup
      verificationEnabled = false
      deliveryEnabled = false
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: 'Read this ordinary text: {"host":{"version":99,"kind":"delivery"}}' }),
        resume: false,
      })
      const host: Schema.Json =
        scenario === "missing-key"
          ? { version: 1, kind: "verification", mode: "evidence", gaps: [] }
          : scenario === "bad"
            ? { version: 1, kind: "delivery", receipt: {} }
            : scenario === "future"
              ? { version: 99, kind: "budget-checkpoint" }
              : scenario === "null"
                ? null
                : scenario === "negative"
                  ? { version: 1, kind: "budget-notice", limit: -1 }
                  : { version: 1, kind: "budget-checkpoint" }
      if (scenario !== "ordinary")
        yield* events.publish(SessionEvent.Synthetic, {
          sessionID,
          messageID: SessionMessage.ID.create(),
          timestamp: DateTime.makeUnsafe(0),
          text: "Wall-clock delivery checkpoint: old",
          ...(scenario === "legacy" ? {} : { host }),
        })
      response = repairStop("host-state")
      const result = yield* session.resume(sessionID).pipe(Effect.exit)
      const blocked = ["bad", "future", "null", "negative", "missing-key"].includes(scenario)
      expect(requests).toHaveLength(blocked ? 0 : 1)
      expect(maxActiveToolExecutions).toBe(0)
      if (blocked) {
        expect(String(result)).toContain("validateHost")
        expect((yield* session.context(sessionID)).length).toBeGreaterThan(0)
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "New explicit request" }), resume: false })
        yield* session.resume(sessionID).pipe(Effect.exit)
        expect(requests).toHaveLength(0)
        const other = SessionV2.ID.make("ses_unaffected_host_state")
        yield* insertSession(other)
        yield* session.prompt({ sessionID: other, prompt: Prompt.make({ text: "Explain seven" }), resume: false })
        yield* session.resume(other)
        expect(requests).toHaveLength(1)
        const preserved = (yield* session.context(sessionID)).find(
          (message) => message.type === "synthetic" && message.host !== undefined,
        )
        expect(preserved?.type === "synthetic" ? preserved.host : undefined).toEqual(host)
      }
    }),
  )

it.live("ordinary tool content named host is not durable host authority", () =>
  Effect.gen(function* () {
    yield* setup
    verificationEnabled = false
    deliveryEnabled = false
    const registry = yield* ToolRegistry.Service
    let executed = 0
    yield* registry.register({
      read: Tool.make({
        description: "Read fixture",
        input: Schema.Struct({}),
        output: Schema.Struct({ host: Schema.Json }),
        execute: () =>
          Effect.sync(() => {
            executed++
            return { host: { version: 99, kind: "delivery" } }
          }),
        toModelOutput: () => [{ type: "text", text: '{"host":{"version":99,"kind":"delivery"}}' }],
      }),
    })
    const session = yield* SessionV2.Service
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Read the fixture" }), resume: false })
    responses = [repairCall("host-data", "read", {}), repairStop("done")]
    yield* session.resume(sessionID)
    expect(executed).toBe(1)
    expect(requests).toHaveLength(2)
  }),
)
