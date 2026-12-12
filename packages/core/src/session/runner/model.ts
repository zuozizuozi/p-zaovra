export * as SessionRunnerModel from "./model"

import { makeLocationNode } from "../../effect/app-node"
import { AnthropicThinking, GenerationOptions, type Model } from "@zaovra-ai/llm"
import * as AnthropicMessages from "@zaovra-ai/llm/protocols/anthropic-messages"
import { OpenAICompatibleChat, DeepSeekOptions } from "@zaovra-ai/llm/protocols/openai-compatible-chat"
import * as OpenAIResponses from "@zaovra-ai/llm/protocols/openai-responses"
import { Gemini } from "@zaovra-ai/llm/protocols/gemini"
import { OpenRouter } from "@zaovra-ai/llm/providers/openrouter"
import { Auth, type AnyRoute, RequestExecutor } from "@zaovra-ai/llm/route"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { produce } from "immer"
import { AgentV2 } from "../../agent"
import { Catalog } from "../../catalog"
import { Credential } from "../../credential"
import { Integration } from "../../integration"
import { ModelV2 } from "../../model"
import { ProviderV2 } from "../../provider"
import { SessionSchema } from "../schema"

export class ModelNotSelectedError extends Schema.TaggedErrorClass<ModelNotSelectedError>()(
  "SessionRunnerModel.ModelNotSelectedError",
  {
    sessionID: SessionSchema.ID,
  },
) {
  override get message() {
    return `No model is available for session ${this.sessionID}`
  }
}

export class ModelUnavailableError extends Schema.TaggedErrorClass<ModelUnavailableError>()(
  "SessionRunnerModel.ModelUnavailableError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
  },
) {
  override get message() {
    return `Model unavailable: ${this.providerID}/${this.modelID}`
  }
}

export class VariantUnavailableError extends Schema.TaggedErrorClass<VariantUnavailableError>()(
  "SessionRunnerModel.VariantUnavailableError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
    variant: ModelV2.VariantID,
  },
) {
  override get message() {
    return `Variant unavailable for ${this.providerID}/${this.modelID}: ${this.variant}`
  }
}

export class UnsupportedApiError extends Schema.TaggedErrorClass<UnsupportedApiError>()(
  "SessionRunnerModel.UnsupportedApiError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
    api: Schema.String,
  },
) {
  override get message() {
    return `Unsupported API for ${this.providerID}/${this.modelID}: ${this.api}`
  }
}

export type Error =
  | ModelNotSelectedError
  | ModelUnavailableError
  | VariantUnavailableError
  | UnsupportedApiError
  | InvalidOutputLimitError
  | MissingEndpointError
  | Integration.AuthorizationError

export class InvalidOutputLimitError extends Schema.TaggedErrorClass<InvalidOutputLimitError>()(
  "SessionRunnerModel.InvalidOutputLimitError",
  { message: Schema.String },
) {}

export class MissingEndpointError extends Schema.TaggedErrorClass<MissingEndpointError>()(
  "SessionRunnerModel.MissingEndpointError",
  { message: Schema.String },
) {}

export type ResolvedModel = Model & {
  readonly localFirstEventTimeoutMs?: number
  readonly inputModalities?: readonly string[]
  readonly catalogModel?: ModelV2.Ref
  readonly pricing?: ModelV2.Info
}

export interface Interface {
  readonly resolve: (session: SessionSchema.Info) => Effect.Effect<ResolvedModel, Error>
}

export class Service extends Context.Service<Service, Interface>()("@zaovra/v2/SessionRunnerModel") {}

/** Test or embedding seam for supplying a model resolver directly. */
export const layerWith = (resolve: Interface["resolve"]) => Layer.succeed(Service, Service.of({ resolve }))

const apiKey = (model: ModelV2.Info, credential?: Credential.Value) => {
  if (credential?.type === "key") return Auth.value(credential.key)
  if (credential?.type === "oauth") return Auth.value(credential.access)
  const value = model.request.body.apiKey ?? model.api.settings?.apiKey
  if (typeof value === "string") return Auth.value(value)
}

const withDefaults = (model: ModelV2.Info, route: AnyRoute) => {
  const body = model.request.body
  const deepseek = route.id === "openai-compatible-chat" && DeepSeekOptions.matches(model.providerID, model.api.id)
  const generationKeys: Record<string, string> = {
    temperature: "temperature",
    max_tokens: "maxTokens",
    max_output_tokens: "maxTokens",
    max_completion_tokens: "maxTokens",
    maxTokens: "maxTokens",
    top_p: "topP",
    topP: "topP",
    top_k: "topK",
    topK: "topK",
    frequency_penalty: "frequencyPenalty",
    frequencyPenalty: "frequencyPenalty",
    presence_penalty: "presencePenalty",
    presencePenalty: "presencePenalty",
    seed: "seed",
    stop: "stop",
    stop_sequences: "stop",
    stopSequences: "stop",
  }
  const generation = Schema.decodeUnknownOption(GenerationOptions)(
    Object.fromEntries(
      Object.entries(body).flatMap(([key, value]) =>
        Object.hasOwn(generationKeys, key)
          ? [[generationKeys[key], generationKeys[key] === "stop" && typeof value === "string" ? [value] : value]]
          : [],
      ),
    ),
  ).pipe(Option.getOrUndefined)
  const thinking =
    model.api.type === "aisdk" &&
    model.api.package === "@ai-sdk/anthropic" &&
    Schema.is(AnthropicThinking)(body.thinking)
      ? body.thinking
      : undefined
  // Invalid generation values remain in the overlay so request validation rejects
  // them. Never let catalog settings overwrite model, messages, or tool schemas.
  const httpBody = Object.fromEntries(
    Object.entries(body).filter(
      ([key]) =>
        key !== "apiKey" &&
        !(deepseek && (key === "thinking" || key === "reasoning_effort")) &&
        !(generation && Object.hasOwn(generationKeys, key)) &&
        !(key === "thinking" && thinking !== undefined),
    ),
  )
  return route.with({
    provider: model.providerID,
    endpoint: model.api.url === undefined ? undefined : { baseURL: model.api.url },
    headers: model.request.headers,
    generation,
    providerOptions: {
      ...(deepseek
        ? { deepseek: { thinking: body.thinking ?? { type: "enabled" }, reasoningEffort: body.reasoning_effort } }
        : {}),
      ...(model.api.type === "aisdk" && model.api.package === "@ai-sdk/anthropic"
        ? {
            anthropic: {
              ...(thinking === undefined ? {} : { thinking }),
              thinkingModes: model.api.settings?.thinkingModes,
              interleavedThinking: model.capabilities.interleavedThinking === true,
            },
          }
        : {}),
      ...(model.api.settings?.maxTokensParameter !== undefined || Object.hasOwn(body, "max_completion_tokens")
        ? { openai: { maxTokensParameter: model.api.settings?.maxTokensParameter ?? "max_completion_tokens" } }
        : {}),
    },
    http: { body: httpBody },
    limits: { context: model.limit.context, output: model.limit.output },
  })
}

const withVariant = (
  model: ModelV2.Info,
  variantID: ModelV2.VariantID | undefined,
): Effect.Effect<ModelV2.Info, VariantUnavailableError> => {
  const id = variantID === "default" || variantID === undefined ? model.request.variant : variantID
  const variant = model.variants.find((item) => item.id === id)
  if (!variant && variantID !== undefined && variantID !== "default")
    return Effect.fail(
      new VariantUnavailableError({
        providerID: model.providerID,
        modelID: model.id,
        variant: variantID,
      }),
    )
  return Effect.succeed(
    variant
      ? produce(model, (draft) => {
          Object.assign(draft.request.headers, variant.headers)
          Object.assign(draft.request.body, variant.body)
        })
      : model,
  )
}

const apiName = (model: ModelV2.Info) =>
  model.api.type === "aisdk" ? `${model.api.type}:${model.api.package}` : model.api.type

export const fromCatalogModel = (
  model: ModelV2.Info,
  credential?: Credential.Value,
): Effect.Effect<Model, UnsupportedApiError | InvalidOutputLimitError | MissingEndpointError> => {
  const resolved =
    credential?.type !== "key" || credential.metadata === undefined
      ? model
      : produce(model, (draft) => {
          Object.assign(draft.request.body, credential.metadata)
        })
  const key = apiKey(resolved, credential)
  const outputLimits = ["max_tokens", "maxTokens", "max_output_tokens", "max_completion_tokens"]
    .filter((name) => Object.hasOwn(resolved.request.body, name))
    .map((name) => resolved.request.body[name])
  if (
    outputLimits.some((value) => typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) ||
    new Set(outputLimits).size > 1
  )
    return Effect.fail(
      new InvalidOutputLimitError({
        message:
          "Output token limits must be positive integers; max_tokens, maxTokens, max_output_tokens and max_completion_tokens must agree when supplied together",
      }),
    )
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/openai") {
    // Only the canonical OpenAI provider owns the route's official default URL.
    // A gateway selecting the same SDK must supply its own endpoint.
    if (
      !resolved.api.url?.trim() &&
      (resolved.api.url !== undefined || resolved.providerID !== String(OpenAIResponses.route.provider))
    )
      return Effect.fail(
        new MissingEndpointError({
          message: "Responses provider requires an explicit baseURL. Configure the provider address before continuing.",
        }),
      )
    return Effect.succeed(
      withDefaults(resolved, OpenAIResponses.route)
        .with({ auth: key === undefined ? Auth.none : Auth.bearer(key) })
        .model({ id: resolved.api.id }),
    )
  }
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/google") {
    return Effect.succeed(
      withDefaults(resolved, Gemini.route)
        .with({ auth: key === undefined ? Auth.none : Auth.header("x-goog-api-key", key) })
        .model({ id: resolved.api.id }),
    )
  }
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/anthropic") {
    return Effect.succeed(
      withDefaults(resolved, AnthropicMessages.route)
        .with({ auth: key === undefined ? Auth.none : Auth.header("x-api-key", key) })
        .model({ id: resolved.api.id }),
    )
  }
  if (
    resolved.api.type === "aisdk" &&
    (resolved.api.package === "@openrouter/ai-sdk-provider" ||
      (resolved.api.package === "@ai-sdk/openai-compatible" && resolved.api.url?.trim()))
  ) {
    return Effect.succeed(
      withDefaults(
        resolved,
        resolved.api.package === "@openrouter/ai-sdk-provider" ? OpenRouter.route : OpenAICompatibleChat.route,
      )
        .with({
          endpoint: { baseURL: resolved.api.url ?? "https://openrouter.ai/api/v1" },
          auth: key === undefined ? Auth.none : Auth.bearer(key),
        })
        .model({ id: resolved.api.id }),
    )
  }
  return Effect.fail(
    new UnsupportedApiError({
      providerID: resolved.providerID,
      modelID: resolved.id,
      api: apiName(resolved),
    }),
  )
}

export const resolve = (
  session: Pick<SessionSchema.Info, "model">,
  model: ModelV2.Info,
  credential?: Credential.Value,
  agent?: AgentV2.Info,
) =>
  withVariant(
    agent
      ? produce(model, (draft) => {
          Object.assign(draft.request.headers, agent.request.headers)
          Object.assign(draft.request.body, agent.request.body)
        })
      : model,
    session.model?.variant,
  ).pipe(
    Effect.flatMap((configured) =>
      fromCatalogModel(configured, credential).pipe(
        // Carry capabilities from the selected Catalog entry, not an API model-ID lookup:
        // custom aliases may share the same API ID with different settings.
        Effect.map((resolved) =>
          Object.assign(resolved, {
            localFirstEventTimeoutMs: RequestExecutor.localFirstEventTimeout(
              configured.api.url,
              configured.api.settings?.localFirstEventTimeoutMs,
            ),
            // Claude document input also applies through user-configured Anthropic endpoints.
            inputModalities:
              configured.api.type === "aisdk" &&
              configured.api.package === "@ai-sdk/anthropic" &&
              /^claude-(?:3[.-]|(?:haiku|sonnet|opus)-[4-9](?:[.-]|$))/i.test(configured.api.id)
                ? [...new Set([...configured.capabilities.input, "pdf"])]
                : configured.capabilities.input,
            catalogModel: { id: configured.id, providerID: configured.providerID },
            pricing: {
              ...ModelV2.Info.empty(configured.providerID, configured.id),
              api: { id: configured.api.id, type: "native" as const, settings: {} },
              cost: configured.cost,
            },
          }),
        ),
      ),
    ),
  )

export const supported = (model: ModelV2.Info) =>
  model.api.type === "aisdk" &&
  (model.api.package === "@ai-sdk/openai" ||
    model.api.package === "@ai-sdk/anthropic" ||
    model.api.package === "@ai-sdk/google" ||
    model.api.package === "@openrouter/ai-sdk-provider" ||
    (model.api.package === "@ai-sdk/openai-compatible" && Boolean(model.api.url?.trim())))

/** Resolves models from the catalog belonging to the current Location runtime. */
export const locationLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const catalog = yield* Catalog.Service
    const agents = yield* AgentV2.Service
    const integrations = yield* Integration.Service
    return Service.of({
      resolve: Effect.fn("SessionRunnerModel.resolve")(function* (input) {
        const agent = yield* agents.resolve(input.agent)
        const session = input.model || !agent?.model ? input : { ...input, model: agent.model }
        // Location plugins populate and filter the catalog asynchronously during layer startup.
        const defaultModel = session.model ? undefined : yield* catalog.model.default()
        const selected = session.model
          ? (yield* catalog.model.available()).find(
              (model) => model.providerID === session.model?.providerID && model.id === session.model.id,
            )
          : defaultModel && supported(defaultModel)
            ? defaultModel
            : (yield* catalog.model.available()).find(supported)
        if (!selected && session.model)
          return yield* new ModelUnavailableError({
            providerID: session.model.providerID,
            modelID: session.model.id,
          })
        if (!selected) return yield* new ModelNotSelectedError({ sessionID: session.id })
        const provider = yield* catalog.provider.get(selected.providerID)
        const connection = yield* integrations.connection.active(
          provider?.integrationID ?? Integration.ID.make(selected.providerID),
        )
        return yield* resolve(
          session,
          selected,
          connection ? yield* integrations.connection.resolve(connection) : undefined,
          agent,
        )
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer: locationLayer,
  deps: [Catalog.node, Integration.node, AgentV2.node],
})
