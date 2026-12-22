import { Effect, Option, Schema, Stream } from "effect"
import { Framing } from "../route/framing"
import { Route } from "../route/client"
import { Auth } from "../route/auth"
import { Endpoint } from "../route/endpoint"
import { HttpTransport } from "../route/transport"
import { Protocol } from "../route/protocol"
import {
  LLMEvent,
  Usage,
  type FinishReason,
  type JsonSchema,
  type LLMRequest,
  type MediaPart,
  type ReasoningPart,
  type TextPart,
  type ToolCallPart,
  type ToolDefinition,
  type ToolContent,
} from "../schema"
import { isRecord, JsonObject, optionalArray, optionalNull, ProviderShared } from "./shared"
import { OpenAIOptions } from "./utils/openai-options"
import { DeepSeekOptions } from "./utils/deepseek-options"
import { Lifecycle } from "./utils/lifecycle"
import { ToolSchemaProjection } from "./utils/tool-schema"
import { ToolStream } from "./utils/tool-stream"
import { providerFailure } from "../provider-error"

const ADAPTER = "openai-chat"
const IMAGE_MIMES = new Set<string>(ProviderShared.IMAGE_MIMES)
export const DEFAULT_BASE_URL = "https://api.openai.com/v1"
export const PATH = "/chat/completions"

// =============================================================================
// Request Body Schema
// =============================================================================
// The body schema is the provider-native JSON body. `fromRequest` below builds
// this shape from the common `LLMRequest`, then `Route.make` validates and
// JSON-encodes it before transport.
const OpenAIChatFunction = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  parameters: JsonObject,
})

const OpenAIChatTool = Schema.Struct({
  type: Schema.tag("function"),
  function: OpenAIChatFunction,
})
type OpenAIChatTool = Schema.Schema.Type<typeof OpenAIChatTool>

const OpenAIChatAssistantToolCall = Schema.Struct({
  id: Schema.String,
  type: Schema.tag("function"),
  function: Schema.Struct({
    name: Schema.String,
    arguments: Schema.String,
  }),
})
type OpenAIChatAssistantToolCall = Schema.Schema.Type<typeof OpenAIChatAssistantToolCall>

const OpenAIChatUserContent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("image_url"),
    image_url: Schema.Struct({ url: Schema.String }),
  }),
])

export const OpenAIChatMessage = Schema.Union([
  Schema.Struct({ role: Schema.Literal("system"), content: Schema.String }),
  Schema.Struct({
    role: Schema.Literal("user"),
    content: Schema.Union([Schema.String, Schema.Array(OpenAIChatUserContent)]),
  }),
  Schema.Struct({
    role: Schema.Literal("assistant"),
    content: Schema.NullOr(Schema.String),
    tool_calls: optionalArray(OpenAIChatAssistantToolCall),
    reasoning_content: Schema.optional(Schema.String),
    encrypted_content: Schema.optional(Schema.String),
  }),
  Schema.Struct({ role: Schema.Literal("tool"), tool_call_id: Schema.String, content: Schema.String }),
]).pipe(Schema.toTaggedUnion("role"))
type OpenAIChatMessage = Schema.Schema.Type<typeof OpenAIChatMessage>

const OpenAIChatToolChoice = Schema.Union([
  Schema.Literals(["auto", "none", "required"]),
  Schema.Struct({
    type: Schema.tag("function"),
    function: Schema.Struct({ name: Schema.String }),
  }),
])

export const bodyFields = {
  model: Schema.String,
  messages: Schema.Array(OpenAIChatMessage),
  tools: optionalArray(OpenAIChatTool),
  tool_choice: Schema.optional(OpenAIChatToolChoice),
  stream: Schema.Literal(true),
  stream_options: Schema.optional(Schema.Struct({ include_usage: Schema.Boolean })),
  store: Schema.optional(Schema.Boolean),
  reasoning_effort: Schema.optional(Schema.Union([OpenAIOptions.OpenAIReasoningEffort, DeepSeekOptions.Effort])),
  thinking: Schema.optional(DeepSeekOptions.Thinking),
  max_tokens: Schema.optional(Schema.Number),
  max_completion_tokens: Schema.optional(Schema.Number),
  temperature: Schema.optional(Schema.Number),
  top_p: Schema.optional(Schema.Number),
  frequency_penalty: Schema.optional(Schema.Number),
  presence_penalty: Schema.optional(Schema.Number),
  seed: Schema.optional(Schema.Number),
  stop: optionalArray(Schema.String),
}
const OpenAIChatBody = Schema.Struct(bodyFields)
export type OpenAIChatBody = Schema.Schema.Type<typeof OpenAIChatBody>

// =============================================================================
// Streaming Event Schema
// =============================================================================
// The event schema is one decoded SSE `data:` payload. `Framing.sse` splits the
// byte stream into strings, then `Protocol.jsonEvent` decodes each string into
// this provider-native event shape.
const OpenAIChatUsage = Schema.Struct({
  prompt_tokens: Schema.optional(Schema.Number),
  completion_tokens: Schema.optional(Schema.Number),
  total_tokens: Schema.optional(Schema.Number),
  prompt_cache_hit_tokens: Schema.optional(Schema.Number),
  prompt_cache_miss_tokens: Schema.optional(Schema.Number),
  prompt_tokens_details: optionalNull(
    Schema.Struct({
      cached_tokens: Schema.optional(Schema.Number),
    }),
  ),
  completion_tokens_details: optionalNull(
    Schema.Struct({
      reasoning_tokens: Schema.optional(Schema.Number),
    }),
  ),
})

const OpenAIChatToolCallDeltaFunction = Schema.Struct({
  name: optionalNull(Schema.String),
  arguments: optionalNull(Schema.String),
})

const OpenAIChatToolCallDelta = Schema.Struct({
  index: Schema.Number,
  id: optionalNull(Schema.String),
  function: optionalNull(OpenAIChatToolCallDeltaFunction),
})
type OpenAIChatToolCallDelta = Schema.Schema.Type<typeof OpenAIChatToolCallDelta>

export const OpenAIChatDelta = Schema.Struct({
  content: optionalNull(Schema.String),
  reasoning_content: optionalNull(Schema.String),
  reasoning: optionalNull(Schema.String),
  encrypted_content: optionalNull(Schema.String),
  tool_calls: optionalNull(Schema.Array(OpenAIChatToolCallDelta)),
})

const OpenAIChatChoice = Schema.Struct({
  delta: optionalNull(OpenAIChatDelta),
  finish_reason: optionalNull(Schema.String),
})

export const OpenAIChatEvent = Schema.Struct({
  error: optionalNull(
    Schema.Struct({
      code: optionalNull(Schema.String),
      type: optionalNull(Schema.String),
      message: optionalNull(Schema.String),
    }),
  ),
  model: optionalNull(Schema.String),
  system_fingerprint: optionalNull(Schema.String),
  choices: Schema.Array(OpenAIChatChoice).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  usage: optionalNull(OpenAIChatUsage),
})
type OpenAIChatEvent = Schema.Schema.Type<typeof OpenAIChatEvent>
type OpenAIChatRequestMessage = LLMRequest["messages"][number]

interface ParserState {
  readonly failed?: boolean
  readonly model?: string
  readonly systemFingerprint?: string
  readonly tools: ToolStream.State<number>
  readonly indexes: readonly number[]
  readonly rejected: ReadonlySet<string>
  readonly toolCallEvents: ReadonlyArray<LLMEvent>
  readonly usage?: Usage
  readonly finishReason?: FinishReason
  readonly rawFinishReason?: string
  readonly lifecycle: Lifecycle.State
  readonly encryptedContent?: string
  readonly reasoningStarted?: boolean
  readonly closedCipher?: string
  readonly reasoningOrigin?: { readonly provider: string; readonly model: string; readonly thinking: true }
}

const invalid = ProviderShared.invalidRequest

// =============================================================================
// Request Lowering
// =============================================================================
// Lowering is the only place that knows how common LLM messages map onto the
// OpenAI Chat wire format. Keep provider quirks here instead of leaking native
// fields into `LLMRequest`.
const lowerTool = (tool: ToolDefinition, inputSchema: JsonSchema): OpenAIChatTool => ({
  type: "function",
  function: {
    name: tool.name,
    description: tool.description,
    parameters: ToolSchemaProjection.objectRoot(inputSchema),
  },
})

const lowerToolChoice = (toolChoice: NonNullable<LLMRequest["toolChoice"]>) =>
  ProviderShared.matchToolChoice("OpenAI Chat", toolChoice, {
    auto: () => "auto" as const,
    none: () => "none" as const,
    required: () => "required" as const,
    tool: (name) => ({ type: "function" as const, function: { name } }),
  })

const lowerToolCall = (part: ToolCallPart): OpenAIChatAssistantToolCall => ({
  id: part.id,
  type: "function",
  function: {
    name: part.name,
    arguments: ProviderShared.encodeJson(part.input),
  },
})

const lowerMedia = Effect.fn("OpenAIChat.lowerMedia")(function* (part: MediaPart) {
  const media = yield* ProviderShared.validateMedia("OpenAI Chat", part, IMAGE_MIMES)
  return { type: "image_url" as const, image_url: { url: media.dataUrl } }
})

const openAICompatibleField = (native: unknown, field: "reasoning_content" | "encrypted_content") =>
  isRecord(native) && typeof native[field] === "string" ? native[field] : undefined

const lowerUserMessage = Effect.fn("OpenAIChat.lowerUserMessage")(function* (message: OpenAIChatRequestMessage) {
  const content: Array<Schema.Schema.Type<typeof OpenAIChatUserContent>> = []
  for (const part of message.content) {
    if (part.type === "text") {
      content.push({ type: "text", text: part.text })
      continue
    }
    if (part.type === "media") {
      content.push(yield* lowerMedia(part))
      continue
    }
    return yield* ProviderShared.unsupportedContent("OpenAI Chat", "user", ["text", "media"])
  }
  if (content.every((part) => part.type === "text"))
    return { role: "user" as const, content: content.map((part) => part.text).join("") }
  return { role: "user" as const, content }
})

const lowerAssistantMessage = Effect.fn("OpenAIChat.lowerAssistantMessage")(function* (
  message: OpenAIChatRequestMessage,
) {
  const content: TextPart[] = []
  const reasoning: ReasoningPart[] = []
  const toolCalls: OpenAIChatAssistantToolCall[] = []
  for (const part of message.content) {
    if (!ProviderShared.supportsContent(part, ["text", "reasoning", "tool-call"]))
      return yield* ProviderShared.unsupportedContent("OpenAI Chat", "assistant", ["text", "reasoning", "tool-call"])
    if (part.type === "text") {
      content.push(part)
      continue
    }
    if (part.type === "reasoning") {
      reasoning.push(part)
      continue
    }
    if (part.type === "tool-call") {
      toolCalls.push(lowerToolCall(part))
      continue
    }
  }
  return {
    role: "assistant" as const,
    content: content.length === 0 ? null : ProviderShared.joinText(content),
    tool_calls: toolCalls.length === 0 ? undefined : toolCalls,
    reasoning_content:
      reasoning.length > 0
        ? reasoning.map((part) => part.text).join("")
        : openAICompatibleField(message.native?.openaiCompatible, "reasoning_content"),
    encrypted_content:
      reasoning
        .map((part) => openAICompatibleField(part.providerMetadata?.openaiCompatible, "encrypted_content"))
        .find((value) => value !== undefined) ??
      openAICompatibleField(message.native?.openaiCompatible, "encrypted_content"),
  }
})

const lowerToolMessages = Effect.fn("OpenAIChat.lowerToolMessages")(function* (message: OpenAIChatRequestMessage) {
  const messages: OpenAIChatMessage[] = []
  const images: Array<Schema.Schema.Type<typeof OpenAIChatUserContent>> = []
  for (const part of message.content) {
    if (!ProviderShared.supportsContent(part, ["tool-result"]))
      return yield* ProviderShared.unsupportedContent("OpenAI Chat", "tool", ["tool-result"])
    if (part.result.type !== "content") {
      messages.push({ role: "tool", tool_call_id: part.id, content: ProviderShared.toolResultText(part) })
      continue
    }
    const content: ReadonlyArray<ToolContent> = part.result.value
    const text = content.filter((item) => item.type === "text").map((item) => item.text)
    messages.push({ role: "tool", tool_call_id: part.id, content: text.join("\n") })
    const files = content.filter((item) => item.type === "file")
    images.push(
      ...(yield* Effect.forEach(files, (item) =>
        lowerMedia({ type: "media", mediaType: item.mime, data: item.uri, filename: item.name }),
      )),
    )
  }
  return { messages, images }
})

const lowerMessage = Effect.fn("OpenAIChat.lowerMessage")(function* (message: OpenAIChatRequestMessage) {
  if (message.role === "user") return [yield* lowerUserMessage(message)]
  if (message.role === "assistant") return [yield* lowerAssistantMessage(message)]
  return (yield* lowerToolMessages(message)).messages
})

const hasEmptyReasoningOrigin = (message: OpenAIChatRequestMessage, request: LLMRequest) =>
  message.content.some((part) => {
    if (part.type !== "reasoning" || part.text !== "") return false
    const metadata = part.providerMetadata?.openaiCompatible
    if (!isRecord(metadata) || !isRecord(metadata.emptyReasoning)) return false
    return (
      metadata.emptyReasoning.provider === request.model.provider &&
      metadata.emptyReasoning.model === request.model.id &&
      metadata.emptyReasoning.thinking === true
    )
  })

/**
 * Whether this history cannot be continued in DeepSeek's thinking mode. With tools, DeepSeek
 * refuses a thinking request unless every earlier assistant turn carries the reasoning it produced,
 * which a turn answered by another model, or without thinking, never can.
 */
export const lacksReplayableReasoning = (request: LLMRequest) =>
  request.messages.some(
    (message) =>
      message.role === "assistant" &&
      !message.content.some((part) => part.type === "reasoning" && part.text.trim()) &&
      !openAICompatibleField(message.native?.openaiCompatible, "reasoning_content")?.trim() &&
      !hasEmptyReasoningOrigin(message, request),
  )

/**
 * Whether the request will be sent without thinking although it asked for it, because its history
 * cannot be continued in thinking mode. Callers use this to tell the user.
 */
export const thinkingUnavailable = (request: LLMRequest) => {
  // The same precedence the client applies when it compiles the request: request, model, route.
  const options = [
    request.providerOptions?.deepseek,
    request.model.defaults?.providerOptions?.deepseek,
    request.model.route.defaults.providerOptions?.deepseek,
  ].filter((item) => item !== undefined)
  const thinking = options.find((item) => item.thinking !== undefined)?.thinking
  return (
    options.length > 0 &&
    DeepSeekOptions.matches(request.model.provider, request.model.id) &&
    (thinking === undefined || (Schema.is(DeepSeekOptions.Thinking)(thinking) && thinking.type === "enabled")) &&
    request.tools.length > 0 &&
    lacksReplayableReasoning(request)
  )
}

const lowerMessages = Effect.fn("OpenAIChat.lowerMessages")(function* (request: LLMRequest, requireReasoning: boolean) {
  const system: OpenAIChatMessage[] =
    request.system.length === 0 ? [] : [{ role: "system", content: ProviderShared.joinText(request.system) }]
  const messages = [...system]
  const pendingImages: Array<Schema.Schema.Type<typeof OpenAIChatUserContent>> = []
  const flushImages = () => {
    if (pendingImages.length === 0) return
    messages.push({ role: "user", content: pendingImages.splice(0) })
  }
  for (const message of request.messages) {
    if (message.role === "system") {
      const part = yield* ProviderShared.wrappedSystemUpdate("OpenAI Chat", message)
      if (pendingImages.length > 0) {
        messages.push({ role: "user", content: [...pendingImages.splice(0), { type: "text", text: part.text }] })
        continue
      }
      const previous = messages.at(-1)
      if (previous?.role === "user" && typeof previous.content === "string")
        messages[messages.length - 1] = { role: "user", content: `${previous.content}\n${part.text}` }
      else if (previous?.role === "user" && Array.isArray(previous.content))
        messages[messages.length - 1] = {
          role: "user",
          content: [...previous.content, { type: "text", text: part.text }],
        }
      else messages.push({ role: "user", content: part.text })
      continue
    }
    if (message.role === "tool") {
      const lowered = yield* lowerToolMessages(message)
      messages.push(...lowered.messages)
      pendingImages.push(...lowered.images)
      continue
    }
    flushImages()
    const lowered = yield* lowerMessage(message)
    if (
      requireReasoning &&
      lowered.some((item) => item.role === "assistant" && !item.reasoning_content?.trim()) &&
      !hasEmptyReasoningOrigin(message, request)
    )
      return yield* invalid(
        "DeepSeek thinking with tools requires original reasoning_content for every assistant turn. Start a new session or disable thinking to continue. Existing tool results remain saved; do not repeat completed tools.",
      )
    messages.push(...lowered)
  }
  flushImages()
  return messages
})

const lowerOptions = Effect.fn("OpenAIChat.lowerOptions")(function* (request: LLMRequest) {
  const store = OpenAIOptions.store(request)
  if (
    request.providerOptions?.deepseek !== undefined &&
    DeepSeekOptions.matches(request.model.provider, request.model.id)
  )
    return { ...(store !== undefined ? { store } : {}), ...(yield* DeepSeekOptions.lower(request)) }
  const reasoningEffort = OpenAIOptions.reasoningEffort(request)
  if (reasoningEffort && !OpenAIOptions.isReasoningEffort(reasoningEffort))
    return yield* invalid(`OpenAI Chat does not support reasoning effort ${reasoningEffort}`)
  return {
    ...(store !== undefined ? { store } : {}),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  }
})

const fromRequest = Effect.fn("OpenAIChat.fromRequest")(function* (request: LLMRequest) {
  // `fromRequest` returns the provider body only. Endpoint, auth, framing,
  // validation, and HTTP execution are composed by `Route.make`.
  const generation = request.generation
  const outputParameter = request.providerOptions?.openai?.maxTokensParameter ?? "max_tokens"
  if (outputParameter !== "max_tokens" && outputParameter !== "max_completion_tokens")
    return yield* invalid("OpenAI Chat maxTokensParameter must be max_tokens or max_completion_tokens")
  const requested = yield* lowerOptions(request)
  const thinking = "thinking" in requested && requested.thinking?.type === "enabled" && request.tools.length > 0
  // A conversation DeepSeek cannot continue in thinking mode continues without it. Refusing would
  // leave the user no way forward but a new conversation.
  const downgraded = thinking && lacksReplayableReasoning(request)
  const { reasoning_effort: _effort, ...rest } = requested as typeof requested & { reasoning_effort?: unknown }
  const options = downgraded ? { ...rest, thinking: { type: "disabled" as const } } : requested
  const messages = yield* lowerMessages(request, thinking && !downgraded)
  const toolSchemaCompatibility = request.model.compatibility?.toolSchema
  return {
    model: request.model.id,
    messages,
    tools:
      request.tools.length === 0
        ? undefined
        : yield* Effect.forEach(request.tools, (tool) =>
            ToolSchemaProjection.lower(tool, toolSchemaCompatibility, lowerTool),
          ),
    tool_choice: request.toolChoice ? yield* lowerToolChoice(request.toolChoice) : undefined,
    stream: true as const,
    stream_options: { include_usage: true },
    max_tokens: outputParameter === "max_tokens" ? generation?.maxTokens : undefined,
    max_completion_tokens: outputParameter === "max_completion_tokens" ? generation?.maxTokens : undefined,
    temperature: generation?.temperature,
    top_p: generation?.topP,
    frequency_penalty: generation?.frequencyPenalty,
    presence_penalty: generation?.presencePenalty,
    seed: generation?.seed,
    stop: generation?.stop,
    ...options,
  }
})

// =============================================================================
// Stream Parsing
// =============================================================================
// Streaming parsers are small state machines: every event returns a new state
// plus the common `LLMEvent`s produced by that event. Tool calls are accumulated
// because OpenAI streams JSON arguments across multiple deltas.
const mapFinishReason = (reason: string | null | undefined): FinishReason => {
  if (reason === "stop") return "stop"
  if (reason === "length") return "length"
  if (reason === "content_filter") return "content-filter"
  if (reason === "function_call" || reason === "tool_calls") return "tool-calls"
  return "unknown"
}

// OpenAI Chat reports `prompt_tokens` (inclusive total) with a
// `cached_tokens` subset, and `completion_tokens` (inclusive total) with
// a `reasoning_tokens` subset. We pass the inclusive totals through and
// derive the non-cached breakdown so the `LLM.Usage` contract is
// satisfied on both sides.
const mapUsage = (usage: OpenAIChatEvent["usage"]): Usage | undefined => {
  if (!usage) return undefined
  const input =
    usage.prompt_tokens ??
    (usage.prompt_cache_hit_tokens !== undefined && usage.prompt_cache_miss_tokens !== undefined
      ? usage.prompt_cache_hit_tokens + usage.prompt_cache_miss_tokens
      : undefined)
  const cached =
    usage.prompt_tokens_details?.cached_tokens ??
    usage.prompt_cache_hit_tokens ??
    (usage.prompt_cache_miss_tokens === undefined
      ? undefined
      : ProviderShared.subtractTokens(input, usage.prompt_cache_miss_tokens))
  const reasoning = usage.completion_tokens_details?.reasoning_tokens
  const nonCached = input === undefined ? usage.prompt_cache_miss_tokens : ProviderShared.subtractTokens(input, cached)
  return new Usage({
    inputTokens: input,
    outputTokens: usage.completion_tokens,
    nonCachedInputTokens: nonCached,
    cacheReadInputTokens: cached,
    reasoningTokens: reasoning,
    totalTokens: ProviderShared.totalTokens(input, usage.completion_tokens, usage.total_tokens),
    providerMetadata: { openai: usage },
  })
}

// Some Chat gateways give parallel calls the same wire index. Keep the slot
// assigned at first sight of a call ID for the lifetime of this choice.
function toolSlot(
  indexes: readonly number[],
  tools: ToolStream.State<number>,
  delta: typeof OpenAIChatToolCallDelta.Type,
) {
  const index = delta.index
  const name = delta.function?.name
  const siblings = indexes.flatMap((value, slot) => (value === index ? [slot] : []))
  if (delta.id) {
    const known = indexes.findIndex((_, slot) => tools[slot]?.id === delta.id)
    if (known < 0) return indexes.length
    if (indexes[known] !== index) return [known, ...siblings]
    return name && name !== tools[known]?.name ? [known] : known
  }
  if (siblings.length === 0) return indexes.length
  if (siblings.length > 1) {
    // With no ID, only a single unfinished object can accept a continuation.
    // Never guess between two prefixes, even if a concatenation would parse.
    if (!name && !delta.function?.arguments) return []
    const pending = siblings.filter((slot) => {
      const raw = tools[slot]?.input.trimEnd()
      return !raw?.endsWith("}") || Option.isNone(decodeFrame(raw))
    })
    if (pending.length !== 1) return pending.length ? pending : siblings
    return name && name !== tools[pending[0]]?.name ? pending : pending[0]
  }
  return name && name !== tools[siblings[0]]?.name ? siblings : siblings[0]
}

const step = (state: ParserState, event: OpenAIChatEvent) =>
  Effect.gen(function* () {
    if (state.failed) return [state, []] as const
    if (event.error) {
      const code = event.error.code ?? event.error.type ?? undefined
      const message = event.error.message ?? code ?? "Provider stream error"
      return [
        { ...state, failed: true },
        [
          LLMEvent.providerError({
            message,
            code,
            reason: providerFailure({ message, code, type: event.error.type ?? undefined }),
          }),
        ],
      ] as const
    }
    const events: LLMEvent[] = []
    const usage = mapUsage(event.usage) ?? state.usage
    const choice = event.choices[0]
    const finishReason = choice?.finish_reason ? mapFinishReason(choice.finish_reason) : state.finishReason
    const delta = choice?.delta
    const encryptedContent =
      delta?.encrypted_content == null
        ? state.encryptedContent
        : (state.encryptedContent ?? "") + delta.encrypted_content
    const metadata =
      encryptedContent === undefined ? undefined : { openaiCompatible: { encrypted_content: encryptedContent } }
    // A gateway may leave the stream open for usage or reasoning metadata.
    // Once calls have settled, late tool frames cannot start another operation.
    const toolDeltas = state.finishReason === undefined ? (delta?.tool_calls ?? []) : []
    let tools = state.tools
    let indexes = state.indexes
    let rejected = state.rejected

    let lifecycle = state.lifecycle

    // Ciphertext can arrive without a visible summary, or after the tool delta.
    if (delta?.encrypted_content != null && !state.reasoningStarted)
      lifecycle = Lifecycle.reasoningStart(lifecycle, events, "reasoning-0", metadata)
    const reasoning = delta?.reasoning_content || delta?.reasoning
    if (reasoning) lifecycle = Lifecycle.reasoningDelta(lifecycle, events, "reasoning-0", reasoning, metadata)

    if (delta?.content) {
      lifecycle = Lifecycle.reasoningEnd(lifecycle, events, "reasoning-0", metadata)
      lifecycle = Lifecycle.textDelta(lifecycle, events, "text-0", delta.content)
    }

    if (toolDeltas.length) lifecycle = Lifecycle.reasoningEnd(lifecycle, events, "reasoning-0", metadata)

    for (const tool of toolDeltas) {
      const slot = toolSlot(indexes, tools, tool)
      if (Array.isArray(slot)) {
        if (slot.length) rejected = new Set([...rejected, ...slot.map((key) => tools[key]!.id)])
        continue
      }
      // Compatible providers may repeat empty identity placeholders on later indexed deltas.
      const result = ToolStream.appendOrStart(
        ADAPTER,
        tools,
        slot,
        { id: tool.id || undefined, name: tool.function?.name || undefined, text: tool.function?.arguments ?? "" },
        "OpenAI Chat tool call delta is missing id or name",
      )
      if (ToolStream.isError(result)) return yield* result
      if (slot === indexes.length) indexes = [...indexes, tool.index]
      tools = result.tools
      if (result.events.length) lifecycle = Lifecycle.stepStart(lifecycle, events)
      events.push(...result.events)
    }

    // Reject invalid calls individually, but retain the terminal reason and drain
    // trailing usage. Rejected arguments must never become executable calls.
    const finished =
      finishReason !== undefined && state.finishReason === undefined && Object.keys(tools).length > 0
        ? finishReason === "tool-calls" || finishReason === "stop"
          ? yield* ToolStream.finishAll(ADAPTER, tools)
          : {
              tools: ToolStream.empty<number>(),
              events: Object.values(tools).flatMap((tool) =>
                tool
                  ? [
                      LLMEvent.toolInputEnd({ id: tool.id, name: tool.name }),
                      LLMEvent.toolError({
                        id: tool.id,
                        name: tool.name,
                        inputRejected: true,
                        message: `Provider ended with ${finishReason}; this call was not executed. Inspect the retained work and submit only the missing work with smaller arguments if appropriate.`,
                      }),
                    ]
                  : [],
              ),
            }
        : undefined

    return [
      {
        tools: finished?.tools ?? tools,
        indexes,
        rejected,
        toolCallEvents:
          finished?.events.map((call) =>
            LLMEvent.is.toolCall(call) && rejected.has(call.id)
              ? LLMEvent.toolError({
                  id: call.id,
                  name: call.name,
                  inputRejected: true,
                  message: "Conflicting Chat tool identity or ambiguous arguments. This call was not executed.",
                })
              : call,
          ) ?? state.toolCallEvents,
        usage,
        finishReason,
        rawFinishReason: choice?.finish_reason ?? state.rawFinishReason,
        model: event.model ?? state.model,
        systemFingerprint: event.system_fingerprint ?? state.systemFingerprint,
        lifecycle,
        encryptedContent,
        reasoningStarted: state.reasoningStarted || !!reasoning || delta?.encrypted_content != null,
        closedCipher: events.some((event) => event.type === "reasoning-end") ? encryptedContent : state.closedCipher,
        reasoningOrigin: state.reasoningOrigin,
      },
      events,
    ] as const
  })

const finishEvents = (state: ParserState): ReadonlyArray<LLMEvent> => {
  if (state.failed) return []
  const events: LLMEvent[] = []
  const hasToolCalls = state.toolCallEvents.length > 0
  const reason = state.finishReason === "stop" && hasToolCalls ? "tool-calls" : state.finishReason
  // Only a completed thinking response can attest that the upstream trace was
  // empty. Persist the observation so replay cannot bless unrelated history.
  const emptyReasoning =
    reason && state.reasoningOrigin && !state.reasoningStarted
      ? { openaiCompatible: { emptyReasoning: state.reasoningOrigin } }
      : undefined
  const observed = emptyReasoning
    ? Lifecycle.reasoningEnd(
        Lifecycle.reasoningStart(state.lifecycle, events, "reasoning-0", emptyReasoning),
        events,
        "reasoning-0",
        emptyReasoning,
      )
    : state.lifecycle
  // A late ciphertext chunk finalizes metadata on the existing reasoning part;
  // it must not reopen that ID and create a second durable part.
  if (
    state.encryptedContent !== undefined &&
    state.encryptedContent !== state.closedCipher &&
    !state.lifecycle.reasoning.has("reasoning-0")
  )
    events.push(
      LLMEvent.reasoningEnd({
        id: "reasoning-0",
        providerMetadata: {
          openaiCompatible: { encrypted_content: state.encryptedContent },
        },
      }),
    )
  const closed =
    state.encryptedContent === undefined
      ? observed
      : Lifecycle.reasoningEnd(state.lifecycle, events, "reasoning-0", {
          openaiCompatible: { encrypted_content: state.encryptedContent },
        })
  const lifecycle = state.toolCallEvents.length ? Lifecycle.stepStart(closed, events) : closed
  events.push(...state.toolCallEvents)
  if (reason)
    Lifecycle.finish(lifecycle, events, {
      reason,
      usage: state.usage,
      providerMetadata: {
        openai: {
          finishReason: state.rawFinishReason,
          model: state.model,
          system_fingerprint: state.systemFingerprint,
        },
      },
    })
  return events
}

// =============================================================================
// Protocol And OpenAI Route
// =============================================================================
/**
 * The OpenAI Chat protocol — request body construction, body schema, and the
 * streaming-event state machine. Reused by every route that speaks OpenAI Chat
 * over HTTP+SSE: native OpenAI, DeepSeek, TogetherAI, Cerebras, Baseten,
 * Fireworks, DeepInfra, and (once added) Azure OpenAI Chat.
 */
export const protocol = Protocol.make({
  id: ADAPTER,
  body: {
    schema: OpenAIChatBody,
    from: fromRequest,
  },
  stream: {
    event: Protocol.jsonEvent(OpenAIChatEvent),
    terminal: (event) => event.error != null,
    initial: (request) => {
      const thinking = request.providerOptions?.deepseek?.thinking
      return {
        tools: ToolStream.empty<number>(),
        indexes: [],
        rejected: new Set<string>(),
        toolCallEvents: [],
        lifecycle: Lifecycle.initial(),
        reasoningOrigin:
          request.providerOptions?.deepseek !== undefined &&
          DeepSeekOptions.matches(request.model.provider, request.model.id) &&
          (thinking === undefined || (Schema.is(DeepSeekOptions.Thinking)(thinking) && thinking.type === "enabled")) &&
          // What the reply is vouched for is the mode the request actually went out in.
          !thinkingUnavailable(request)
            ? { provider: request.model.provider, model: request.model.id, thinking: true as const }
            : undefined,
      }
    },
    step,
    onHalt: finishEvents,
  },
})

// Chat servers sometimes send role-only or empty deltas as JSON keep-alives.
// Drop only known no-ops before the transport's progress timer. Preserve usage,
// finish/error frames and unknown extensions (including signed reasoning).
const decodeFrame = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)
export const framing: Framing.Framing<string> = {
  id: "sse/chat",
  frame: (bytes) =>
    Stream.suspend(() => {
      const identity = new Map<string, string>()
      return Framing.sse.frame(bytes).pipe(
        Stream.filter((frame) => {
          const value = decodeFrame(frame).pipe(Option.getOrUndefined)
          if (!isRecord(value)) return true
          // Some providers report identity only in the initial role-only frame.
          // Preserve new identity while repeated identity-only keepalives stay no-ops.
          const changed = ["model", "system_fingerprint"]
            .map((key) => {
              const text = value[key]
              if (typeof text !== "string" || !text.trim()) return false
              const previous = identity.get(key)
              identity.set(key, text)
              return previous !== text
            })
            .some(Boolean)
          if (changed || value.usage != null || value.error != null || !Array.isArray(value.choices)) return true
          return !value.choices.every(
            (choice) =>
              isRecord(choice) &&
              choice.finish_reason == null &&
              (choice.delta == null ||
                (isRecord(choice.delta) &&
                  Object.entries(choice.delta).every(
                    ([key, item]) =>
                      key === "role" || item == null || item === "" || (Array.isArray(item) && item.length === 0),
                  ))),
          )
        }),
      )
    }),
}

export const httpTransport = HttpTransport.httpJson<OpenAIChatBody, string>({ framing })

export const route = Route.make({
  id: ADAPTER,
  provider: "openai",
  protocol,
  endpoint: Endpoint.path(PATH, { baseURL: DEFAULT_BASE_URL }),
  auth: Auth.none,
  transport: httpTransport,
})

export * as OpenAIChat from "./openai-chat"
