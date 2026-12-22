import path from "path"
import { Context, Duration, Effect, Fiber, Layer, Option, Schedule, Schema, Semaphore } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/unstable/http"
import { ModelsDev } from "@zaovra-ai/schema/models-dev"
import { Global } from "./global"
import { Flag } from "./flag/flag"
import { Flock } from "./util/flock"
import { Hash } from "./util/hash"
import { FSUtil } from "./fs-util"
import { InstallationChannel, InstallationVersion } from "./installation/version"
import { EventV2 } from "./event"
import { makeGlobalNode } from "./effect/app-node"
import { httpClient } from "./effect/app-node-platform"

export const CatalogModelStatus = Schema.Literals(["alpha", "beta", "deprecated"])
export type CatalogModelStatus = typeof CatalogModelStatus.Type

const USER_AGENT = `zaovra/${InstallationChannel}/${InstallationVersion}/${Flag.ZAOVRA_CLIENT}`

const CostTier = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  cache_read: Schema.optional(Schema.Finite),
  cache_write: Schema.optional(Schema.Finite),
  tier: Schema.Struct({
    type: Schema.Literal("context"),
    size: Schema.Finite,
  }),
})

const Cost = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  cache_read: Schema.optional(Schema.Finite),
  cache_write: Schema.optional(Schema.Finite),
  tiers: Schema.optional(Schema.Array(CostTier)),
  context_over_200k: Schema.optional(
    Schema.Struct({
      input: Schema.Finite,
      output: Schema.Finite,
      cache_read: Schema.optional(Schema.Finite),
      cache_write: Schema.optional(Schema.Finite),
    }),
  ),
})

const ReasoningOption = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("effort"),
    values: Schema.Array(Schema.NullOr(Schema.String)),
  }),
  Schema.Struct({
    type: Schema.Literal("toggle"),
  }),
  Schema.Struct({
    type: Schema.Literal("budget_tokens"),
    min: Schema.optional(Schema.Finite),
    max: Schema.optional(Schema.Finite),
  }),
])

export const Model = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  family: Schema.optional(Schema.String),
  release_date: Schema.String,
  attachment: Schema.Boolean,
  reasoning: Schema.Boolean,
  temperature: Schema.optional(Schema.Boolean),
  tool_call: Schema.Boolean,
  reasoning_options: Schema.optional(Schema.Array(ReasoningOption)),
  interleaved: Schema.optional(
    Schema.Union([
      Schema.Literal(true),
      Schema.Struct({
        field: Schema.Literals(["reasoning", "reasoning_content", "reasoning_details"]),
      }),
    ]),
  ),
  cost: Schema.optional(Cost),
  limit: Schema.Struct({
    context: Schema.Finite,
    input: Schema.optional(Schema.Finite),
    output: Schema.Finite,
  }),
  modalities: Schema.optional(
    Schema.Struct({
      input: Schema.Array(Schema.Literals(["text", "audio", "image", "video", "pdf"])),
      output: Schema.Array(Schema.Literals(["text", "audio", "image", "video", "pdf"])),
    }),
  ),
  experimental: Schema.optional(
    Schema.Struct({
      modes: Schema.optional(
        Schema.Record(
          Schema.String,
          Schema.Struct({
            cost: Schema.optional(Cost),
            provider: Schema.optional(
              Schema.Struct({
                body: Schema.optional(Schema.Record(Schema.String, Schema.MutableJson)),
                headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
              }),
            ),
          }),
        ),
      ),
    }),
  ),
  status: Schema.optional(CatalogModelStatus),
  provider: Schema.optional(
    Schema.Struct({ npm: Schema.optional(Schema.String), api: Schema.optional(Schema.String) }),
  ),
})
export type Model = Schema.Schema.Type<typeof Model>

export const Provider = Schema.Struct({
  api: Schema.optional(Schema.String),
  name: Schema.String,
  env: Schema.Array(Schema.String),
  id: Schema.String,
  npm: Schema.optional(Schema.String),
  models: Schema.Record(Schema.String, Model),
})

export type Provider = Schema.Schema.Type<typeof Provider>

const parseCatalog = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)
const isProvider = Schema.is(
  Schema.Struct({ ...Provider.fields, models: Schema.Record(Schema.String, Schema.Unknown) }),
)
const isModel = Schema.is(Model)

// A 2xx response can contain an error envelope. Keep extensions and deprecated
// entries, but never publish an unusable catalog or pass a malformed row to a plugin.
function catalog(data: unknown): Record<string, Provider> | undefined {
  if (typeof data !== "object" || !data || Array.isArray(data)) return
  const entries: [string, Provider][] = []
  for (const [key, provider] of Object.entries(data)) {
    if (!isProvider(provider) || !provider.id.trim() || !provider.name.trim() || Array.isArray(provider.models))
      continue
    const models = Object.entries(provider.models).filter(
      (item): item is [string, Model] => isModel(item[1]) && !!item[1].id.trim() && !!item[1].name.trim(),
    )
    if (models.length) entries.push([key, { ...provider, models: Object.fromEntries(models) }])
  }
  if (entries.length) return Object.fromEntries(entries)
}

export const Event = ModelsDev.Event

declare const ZAOVRA_MODELS_DEV: Record<string, Provider> | undefined

export interface Interface {
  readonly get: () => Effect.Effect<Record<string, Provider>>
  readonly refresh: (force?: boolean) => Effect.Effect<void>
  readonly network: () => Effect.Effect<{ autoRefresh: boolean; locked: boolean; source: string }>
  readonly setAutoRefresh: (enabled: boolean) => Effect.Effect<void, Error>
}

export class Service extends Context.Service<Service, Interface>()("@zaovra/ModelsDev") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const events = yield* EventV2.Service
    const scope = yield* Effect.scope
    const preferencesPath = path.join(Global.Path.config, "models-network.json")
    const preferences = yield* fs
      .readJson(preferencesPath)
      .pipe(
        Effect.catch(() =>
          fs.existsSafe(preferencesPath).pipe(Effect.map((exists) => (exists ? { autoRefresh: false } : undefined))),
        ),
      )
    let autoRefresh = !(
      typeof preferences === "object" &&
      preferences !== null &&
      "autoRefresh" in preferences &&
      preferences.autoRefresh === false
    )
    const locked = Flag.ZAOVRA_DISABLE_MODELS_FETCH || process.argv.includes("--get-yargs-completions")
    let background: Fiber.Fiber<void> | undefined
    const changes = Semaphore.makeUnsafe(1)
    const http = HttpClient.filterStatusOk(
      (yield* HttpClient.HttpClient).pipe(
        HttpClient.retryTransient({
          retryOn: "errors-and-responses",
          times: 2,
          schedule: Schedule.exponential(200).pipe(Schedule.jittered),
        }),
      ),
    )

    const source = Flag.ZAOVRA_MODELS_URL || "https://models.dev"
    const filepath = path.join(
      Global.Path.cache,
      source === "https://models.dev" ? "models.json" : `models-${Hash.fast(source)}.json`,
    )
    const ttl = Duration.minutes(5)
    const lockKey = `models-dev:${filepath}`

    const fresh = Effect.fnUntraced(function* () {
      const stat = yield* fs.stat(filepath).pipe(Effect.catch(() => Effect.succeed(undefined)))
      if (!stat) return false
      const mtime = Option.getOrElse(stat.mtime, () => new Date(0)).getTime()
      return Date.now() - mtime < Duration.toMillis(ttl)
    })

    const fetchApi = Effect.fn("ModelsDev.fetchApi")(function* () {
      return yield* HttpClientRequest.get(`${source}/api.json`).pipe(
        HttpClientRequest.setHeader("User-Agent", USER_AGENT),
        http.execute,
        Effect.flatMap((res) => res.text),
        Effect.timeout("10 seconds"),
      )
    })

    const loadFromDisk = fs.readJson(Flag.ZAOVRA_MODELS_PATH ?? filepath).pipe(
      Effect.catch((error) => {
        if (Flag.ZAOVRA_MODELS_PATH === undefined && error._tag === "FileSystemError" && error.method === "readJson") {
          return fs.remove(filepath, { force: true }).pipe(Effect.ignore, Effect.as(undefined))
        }
        return Effect.succeed(undefined)
      }),
      // Explicit local files may intentionally define integrations without any models.
      Effect.map((value) =>
        Flag.ZAOVRA_MODELS_PATH === undefined ? catalog(value) : (value as Record<string, Provider> | undefined),
      ),
    )

    const loadSnapshot = Effect.sync(() => (typeof ZAOVRA_MODELS_DEV === "undefined" ? undefined : ZAOVRA_MODELS_DEV))

    const fetchAndWrite = Effect.fn("ModelsDev.fetchAndWrite")(function* () {
      const parsed = parseCatalog(yield* fetchApi())
      const next = Option.isSome(parsed) ? catalog(parsed.value) : undefined
      if (!next) return yield* Effect.fail(new Error("Invalid models.dev catalog. Keeping the previous model list."))
      const text = JSON.stringify(next)
      const tempfile = `${filepath}.${process.pid}.${Date.now()}.tmp`
      yield* fs.writeWithDirs(tempfile, text).pipe(
        Effect.andThen(fs.rename(tempfile, filepath)),
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* fs.remove(tempfile, { force: true }).pipe(Effect.ignore)
            return yield* Effect.fail(error)
          }),
        ),
      )
    })

    const populate = Effect.gen(function* () {
      const fromDisk = yield* loadFromDisk
      if (fromDisk) return fromDisk
      const snapshot = yield* loadSnapshot
      if (snapshot) return snapshot
      // Catalog hydration must never block application startup. Packaged builds carry a
      // snapshot; source builds start with an empty catalog and the background refresh
      // below publishes an event that reloads Catalog and Integration when ready.
      return {}
    }).pipe(Effect.withSpan("ModelsDev.populate"), Effect.orDie)

    const [cachedGet, invalidate] = yield* Effect.cachedInvalidateWithTTL(populate, Duration.infinity)

    const get = (): Effect.Effect<Record<string, Provider>> => cachedGet

    const refresh = Effect.fn("ModelsDev.refresh")(function* (force = false) {
      if (!autoRefresh) return
      if (!force && (yield* fresh())) return
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Flock.effect(lockKey)
          // Re-check under the lock: another process may have refreshed between
          // our outer check and lock acquisition.
          if (!force && (yield* fresh())) return
          yield* fetchAndWrite()
          yield* invalidate
          yield* events.publish(Event.Refreshed, {})
        }),
      ).pipe(
        Effect.tapCause((cause) => Effect.logError("Failed to fetch models.dev", { cause: cause })),
        Effect.ignore,
      )
    })

    const restart = Effect.gen(function* () {
      if (background) yield* Fiber.interrupt(background)
      background = undefined
      if (locked || !autoRefresh) return
      background = yield* refresh().pipe(
        Effect.repeat(Schedule.spaced("60 minutes")),
        Effect.ignore,
        Effect.forkIn(scope),
      )
    })
    yield* restart

    return Service.of({
      get,
      refresh,
      network: () => Effect.succeed({ autoRefresh: !locked && autoRefresh, locked, source }),
      setAutoRefresh: (enabled) =>
        changes.withPermit(
          Effect.gen(function* () {
            const temporary = `${preferencesPath}.${process.pid}.tmp`
            yield* fs.writeWithDirs(temporary, JSON.stringify({ autoRefresh: enabled }))
            yield* fs.rename(temporary, preferencesPath)
            autoRefresh = enabled
            yield* restart
          }),
        ),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer: layer, deps: [FSUtil.node, EventV2.node, httpClient] })

export * as ModelsDev from "./models-dev"
