import {
  ToolOutput,
  providerEventError,
  type LLMEvent,
  type ProviderMetadata,
  type ToolResultValue,
} from "@zaovra-ai/llm"
import { ProviderDiagnostics } from "../provider-diagnostics"
import { SessionRetry } from "../retry"
import { DateTime, Effect } from "effect"
import { SessionOutcome } from "@zaovra-ai/schema/session-outcome"
import { EventV2 } from "../../event"
import { ReadReceipt } from "../../read-receipt"
import { ModelV2 } from "../../model"
import { SessionEvent } from "../event"
import { SessionMessage } from "../message"
import { SessionSchema } from "../schema"
import { usageTokens, usageReported } from "../usage-tokens"

type Input = {
  readonly sessionID: SessionSchema.ID
  readonly agent: string
  readonly model: ModelV2.Ref
  readonly catalogModel?: ModelV2.Ref
  readonly inputSequence: number
  readonly contextEpoch: number
  readonly verificationEnabled?: boolean
  readonly snapshot?: string
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : { value }

const message = (value: unknown) => {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

type SettledOutput =
  | { readonly structured: Record<string, unknown>; readonly content: ToolOutput["content"] }
  | { readonly error: { readonly type: "unknown"; readonly message: string } }

const settledOutput = (value: ToolOutput | undefined, result: ToolResultValue): SettledOutput => {
  if (result.type === "error") return { error: { type: "unknown", message: message(result.value) } }
  const settled = value ?? ToolOutput.fromResultValue(result)
  if (!settled) throw new Error(`Unsupported tool result: ${message(result)}`)
  return { structured: record(settled.structured), content: settled.content }
}

/** Persist one provider turn without executing tools or starting a continuation turn. */
export const createLLMEventPublisher = (events: EventV2.Interface, input: Input) => {
  const tools = new Map<
    string,
    {
      readonly assistantMessageID: SessionMessage.ID
      readonly name: string
      inputEnded: boolean
      called: boolean
      settled: boolean
      providerExecuted: boolean
      providerMetadata?: ProviderMetadata
    }
  >()
  const timestamp = DateTime.now
  // A provider can reject the request before there is anything to display.
  // Reserve the same ID for the transport receipt and any later assistant turn.
  let reserved: SessionMessage.ID | undefined
  const reserve = () => (reserved ??= SessionMessage.ID.create())
  let assistantMessageID: SessionMessage.ID | undefined
  let assistantActive = false
  let assistantFailed = false
  let providerFailed = false
  let failureMessage: string | undefined
  let responseModel: string | undefined
  let stepSettlement:
    | { readonly finish: string; readonly tokens: ReturnType<typeof usageTokens>; readonly usageReported: boolean }
    | undefined

  const startAssistant = Effect.fnUntraced(function* () {
    if (assistantMessageID !== undefined) return assistantMessageID
    assistantMessageID = reserve()
    assistantActive = true
    yield* events.publish(SessionEvent.Step.Started, {
      ...input,
      assistantMessageID,
      timestamp: yield* timestamp,
      snapshot: input.snapshot,
    })
    return assistantMessageID
  })
  const currentAssistantMessageID = () =>
    assistantMessageID === undefined
      ? Effect.die("Tool event before assistant step start")
      : Effect.succeed(assistantMessageID)

  const fragments = (
    name: string,
    ended: (
      id: string,
      value: string,
      providerMetadata?: ProviderMetadata,
      superseded?: boolean,
    ) => Effect.Effect<void>,
  ) => {
    const chunks = new Map<string, { values: string[]; length: number }>()
    const completed = new Map<string, string>()
    const start = (id: string) =>
      Effect.suspend(() => {
        if (chunks.has(id)) return Effect.die(`Duplicate ${name} start: ${id}`)
        chunks.set(id, { values: [], length: 0 })
        return Effect.void
      })
    const append = (id: string, value: string) =>
      Effect.suspend(() => {
        const current = chunks.get(id)
        if (!current) return Effect.die(`${name} delta before start: ${id}`)
        const offset = current.length
        current.values.push(value)
        current.length += value.length
        return Effect.succeed(offset)
      })
    const end = Effect.fnUntraced(function* (id: string, providerMetadata?: ProviderMetadata, superseded?: boolean) {
      const current = chunks.get(id)
      // Chat may finalize opaque metadata after visible reasoning already ended.
      // Preserve its text and identity without starting or displaying it again.
      const value =
        current?.values.join("") ??
        (name === "reasoning" && providerMetadata !== undefined ? completed.get(id) : undefined)
      if (value === undefined) return yield* Effect.die(`${name} end before start: ${id}`)
      yield* ended(id, value, providerMetadata, superseded)
      if (name === "reasoning") completed.set(id, value)
      chunks.delete(id)
    })
    const flush = Effect.fnUntraced(function* () {
      for (const id of chunks.keys()) yield* end(id, undefined, true)
    })
    return { start, append, end, flush }
  }

  const text = fragments("text", (textID, value, _, superseded) =>
    Effect.gen(function* () {
      yield* events.publish(SessionEvent.Text.Ended, {
        sessionID: input.sessionID,
        assistantMessageID: yield* currentAssistantMessageID(),
        timestamp: yield* timestamp,
        textID,
        text: value,
        ...(superseded ? { superseded: true } : {}),
      })
    }),
  )
  const reasoning = fragments("reasoning", (reasoningID, value, providerMetadata, superseded) =>
    Effect.gen(function* () {
      yield* events.publish(SessionEvent.Reasoning.Ended, {
        sessionID: input.sessionID,
        assistantMessageID: yield* currentAssistantMessageID(),
        timestamp: yield* timestamp,
        reasoningID,
        text: value,
        providerMetadata,
        ...(superseded ? { superseded: true } : {}),
      })
    }),
  )
  const toolInput = fragments("tool input", (callID, value) =>
    Effect.gen(function* () {
      const tool = tools.get(callID)
      if (!tool) return yield* Effect.die(`Tool input end before start: ${callID}`)
      yield* events.publish(SessionEvent.Tool.Input.Ended, {
        sessionID: input.sessionID,
        timestamp: yield* timestamp,
        assistantMessageID: tool.assistantMessageID,
        callID,
        text: value,
      })
      tool.inputEnded = true
    }),
  )

  const flushFragments = Effect.fnUntraced(function* () {
    yield* text.flush()
    yield* reasoning.flush()
    yield* toolInput.flush()
  })

  const startToolInput = Effect.fnUntraced(function* (event: { readonly id: string; readonly name: string }) {
    if (tools.has(event.id)) return yield* Effect.die(`Duplicate tool input start: ${event.id}`)
    const assistantMessageID = yield* startAssistant()
    tools.set(event.id, {
      assistantMessageID,
      name: event.name,
      inputEnded: false,
      called: false,
      settled: false,
      providerExecuted: false,
    })
    yield* toolInput.start(event.id)
    yield* events.publish(SessionEvent.Tool.Input.Started, {
      sessionID: input.sessionID,
      timestamp: yield* timestamp,
      assistantMessageID,
      callID: event.id,
      name: event.name,
    })
  })

  const endToolInput = Effect.fnUntraced(function* (event: { readonly id: string; readonly name: string }) {
    const tool = tools.get(event.id)
    if (!tool) return yield* Effect.die(`Tool input end before start: ${event.id}`)
    if (tool.name !== event.name)
      return yield* Effect.die(`Tool input name changed for ${event.id}: ${tool.name} -> ${event.name}`)
    if (tool.inputEnded) return yield* Effect.die(`Duplicate tool input end: ${event.id}`)
    yield* toolInput.end(event.id)
  })

  const flush = Effect.fn("SessionRunner.flush")(function* () {
    yield* flushFragments()
  })

  const failAssistant = Effect.fnUntraced(function* (message: string, metadata?: Record<string, string>) {
    if (assistantFailed) return
    const categories: Record<string, SessionOutcome.Termination["category"]> = {
      Authentication: "auth",
      QuotaExceeded: "quota",
      RateLimit: "rate_limit",
      ProviderInternal: "overload",
      Transport: "network",
      InvalidRequest: "request",
      NoRoute: "request",
      ContentPolicy: "content_filter",
      InvalidProviderOutput: "provider_output",
      Internal: "internal",
    }
    const category = categories[metadata?.category ?? ""] ?? "provider_output"
    if (category === "auth" || category === "quota")
      message = `提供商 ${input.model.providerID}：${category === "auth" ? "鉴权失败，请检查 API 密钥或访问权限" : "额度或余额不足，请检查余额或服务套餐"}，也可切换模型或提供商后继续。\n${message}`
    if (category === "request" && !message.startsWith(SessionRetry.invalidRequestMessage))
      message = `${SessionRetry.invalidRequestMessage}\n${message}`
    if (category === "content_filter") message = `内容被提供商过滤，请调整请求后继续。\n${message}`
    failureMessage = message
    yield* flush()
    const assistantMessageID = yield* startAssistant()
    assistantActive = false
    assistantFailed = true
    if (stepSettlement?.usageReported)
      yield* events.publish(SessionEvent.Step.Ended, {
        sessionID: input.sessionID,
        timestamp: yield* timestamp,
        assistantMessageID,
        finish: "error",
        responseModel,
        cost: 0,
        tokens: stepSettlement.tokens,
        usageReported: true,
      })
    yield* events.publish(SessionEvent.Step.Failed, {
      sessionID: input.sessionID,
      timestamp: yield* timestamp,
      assistantMessageID,
      error: { type: "unknown", message, ...(metadata ? { metadata } : {}) },
      termination: {
        category,
        message,
        provider: input.model.providerID,
        ...(metadata?.statusCode ? { statusCode: Number(metadata.statusCode) } : {}),
      },
    })
  })

  const failUnsettledTools = Effect.fn("SessionRunner.failUnsettledTools")(function* (
    message: string,
    hostedOnly = false,
    settlement?: "interrupted",
  ) {
    for (const [callID, tool] of tools) {
      if (tool.settled || (hostedOnly && !tool.providerExecuted)) continue
      tool.settled = true
      yield* events.publish(SessionEvent.Tool.Failed, {
        sessionID: input.sessionID,
        timestamp: yield* timestamp,
        assistantMessageID: tool.assistantMessageID,
        callID,
        error: { type: "unknown", message },
        ...(settlement ? { settlement } : {}),
        provider: {
          executed: tool.providerExecuted,
          ...(tool.providerMetadata === undefined ? {} : { metadata: tool.providerMetadata }),
        },
      })
    }
  })

  const assistantMessageIDForTool = (callID: string) => {
    const tool = tools.get(callID)
    return tool ? Effect.succeed(tool.assistantMessageID) : Effect.die(`Unknown tool call: ${callID}`)
  }

  const publish = Effect.fn("SessionRunner.publishLLMEvent")(function* (
    event: LLMEvent,
    outputPaths: ReadonlyArray<string> = [],
    errorMetadata?: Record<string, string>,
  ) {
    if ("providerMetadata" in event) {
      const metadata =
        event.providerMetadata?.openai ?? event.providerMetadata?.anthropic ?? event.providerMetadata?.google
      if (
        metadata &&
        typeof metadata === "object" &&
        "model" in metadata &&
        typeof metadata.model === "string" &&
        metadata.model.trim()
      )
        responseModel = metadata.model.trim()
    }
    switch (event.type) {
      case "step-start":
        return
      case "text-start":
        yield* text.start(event.id)
        yield* events.publish(SessionEvent.Text.Started, {
          sessionID: input.sessionID,
          assistantMessageID: yield* startAssistant(),
          timestamp: yield* timestamp,
          textID: event.id,
        })
        return
      case "text-delta":
        yield* events.publish(SessionEvent.Text.Delta, {
          sessionID: input.sessionID,
          assistantMessageID: yield* currentAssistantMessageID(),
          timestamp: yield* timestamp,
          textID: event.id,
          delta: event.text,
          offset: yield* text.append(event.id, event.text),
        })
        return
      case "text-end":
        yield* text.end(event.id)
        return
      case "reasoning-start":
        yield* reasoning.start(event.id)
        yield* events.publish(SessionEvent.Reasoning.Started, {
          sessionID: input.sessionID,
          assistantMessageID: yield* startAssistant(),
          timestamp: yield* timestamp,
          reasoningID: event.id,
          providerMetadata: event.providerMetadata,
        })
        return
      case "reasoning-delta":
        yield* events.publish(SessionEvent.Reasoning.Delta, {
          sessionID: input.sessionID,
          assistantMessageID: yield* currentAssistantMessageID(),
          timestamp: yield* timestamp,
          reasoningID: event.id,
          delta: event.text,
          offset: yield* reasoning.append(event.id, event.text),
        })
        return
      case "reasoning-end":
        yield* reasoning.end(event.id, event.providerMetadata)
        return
      case "tool-input-start":
        yield* startToolInput(event)
        return
      case "tool-input-delta": {
        const tool = tools.get(event.id)
        if (!tool) return yield* Effect.die(`Tool input delta before start: ${event.id}`)
        if (tool.name !== event.name)
          return yield* Effect.die(`Tool input name changed for ${event.id}: ${tool.name} -> ${event.name}`)
        if (tool.inputEnded) return yield* Effect.die(`Tool input delta after end: ${event.id}`)
        yield* toolInput.append(event.id, event.text)
        yield* events.publish(SessionEvent.Tool.Input.Delta, {
          sessionID: input.sessionID,
          timestamp: yield* timestamp,
          assistantMessageID: tool.assistantMessageID,
          callID: event.id,
          delta: event.text,
        })
        return
      }
      case "tool-input-end":
        yield* endToolInput(event)
        return
      case "tool-call": {
        if (!tools.has(event.id)) yield* startToolInput(event)
        const tool = tools.get(event.id)!
        if (!tool.inputEnded) yield* endToolInput(event)
        if (tool.name !== event.name)
          return yield* Effect.die(`Tool call name changed for ${event.id}: ${tool.name} -> ${event.name}`)
        if (tool.called) return yield* Effect.die(`Duplicate tool call: ${event.id}`)
        tool.called = true
        tool.providerExecuted = event.providerExecuted === true
        tool.providerMetadata = event.providerMetadata
        yield* events.publish(SessionEvent.Tool.Called, {
          sessionID: input.sessionID,
          timestamp: yield* timestamp,
          assistantMessageID: tool.assistantMessageID,
          callID: event.id,
          tool: event.name,
          input: record(event.input),
          provider: {
            executed: tool.providerExecuted,
            ...(event.providerMetadata === undefined ? {} : { metadata: event.providerMetadata }),
          },
        })
        return
      }
      case "tool-result": {
        const tool = tools.get(event.id)
        if (!tool?.called) return yield* Effect.die(`Tool result before call: ${event.id}`)
        if (tool.name !== event.name)
          return yield* Effect.die(`Tool result name changed for ${event.id}: ${tool.name} -> ${event.name}`)
        if (tool.settled) {
          if (event.result.type === "error") return
          return yield* Effect.die(`Duplicate tool result: ${event.id}`)
        }
        tool.settled = true
        const result = settledOutput(event.output, event.result)
        const provider = {
          executed: event.providerExecuted === true || tool.providerExecuted,
          ...(event.providerMetadata === undefined ? {} : { metadata: event.providerMetadata }),
        }
        if ("error" in result) {
          yield* events.publish(SessionEvent.Tool.Failed, {
            sessionID: input.sessionID,
            timestamp: yield* timestamp,
            assistantMessageID: tool.assistantMessageID,
            callID: event.id,
            error: { ...result.error, ...(errorMetadata ? { metadata: errorMetadata } : {}) },
            result: event.result,
            provider,
          })
          return
        }
        yield* events.publish(
          SessionEvent.Tool.Success,
          {
            sessionID: input.sessionID,
            timestamp: yield* timestamp,
            assistantMessageID: tool.assistantMessageID,
            callID: event.id,
            ...result,
            outputPaths,
            ...(provider.executed ? { result: event.result } : {}),
            provider,
          },
          provider.executed
            ? undefined
            : {
                commit: ReadReceipt.commit(event.output, {
                  sessionID: input.sessionID,
                  assistantMessageID: tool.assistantMessageID,
                  toolCallID: event.id,
                }),
              },
        )
        return
      }
      case "tool-error": {
        const tool = tools.get(event.id)
        if (!tool || (!tool.called && !event.inputRejected))
          return yield* Effect.die(`Tool error before call: ${event.id}`)
        if (event.inputRejected && tool.called) return yield* Effect.die(`Input rejection after call: ${event.id}`)
        if (tool.name !== event.name)
          return yield* Effect.die(`Tool error name changed for ${event.id}: ${tool.name} -> ${event.name}`)
        if (tool.settled) return yield* Effect.die(`Duplicate tool error: ${event.id}`)
        tool.settled = true
        yield* events.publish(SessionEvent.Tool.Failed, {
          sessionID: input.sessionID,
          timestamp: yield* timestamp,
          assistantMessageID: tool.assistantMessageID,
          callID: event.id,
          error: { type: "unknown", message: event.message },
          provider: {
            executed: tool.providerExecuted,
            ...(event.inputRejected
              ? { metadata: { zaovra: { inputRejected: true } } }
              : event.providerMetadata === undefined
                ? {}
                : { metadata: event.providerMetadata }),
          },
        })
        return
      }
      case "step-finish":
        yield* flush()
        assistantActive = false
        if (stepSettlement) return yield* Effect.die("Duplicate step finish")
        stepSettlement = {
          finish: event.reason,
          tokens: usageTokens(event.usage),
          usageReported: usageReported(event.usage),
        }
        return
      case "finish":
        return
      case "provider-error":
        providerFailed = true
        yield* failAssistant(event.message, {
          category: providerEventError(event).reason._tag,
          ...ProviderDiagnostics.metadata(event),
          ...(event.status !== undefined ? { statusCode: String(event.status) } : {}),
        })
        return
    }
  })

  return {
    publish,
    flush,
    failAssistant,
    failUnsettledTools,
    hasActiveAssistant: () => assistantActive,
    hasAssistantStarted: () => assistantMessageID !== undefined,
    reserve,
    startedAssistantID: () => assistantMessageID,
    hasProviderError: () => providerFailed,
    failureMessage: () => failureMessage,
    stepSettlement: () => stepSettlement && { ...stepSettlement, responseModel },
    startAssistant,
    assistantMessageID: assistantMessageIDForTool,
  }
}
