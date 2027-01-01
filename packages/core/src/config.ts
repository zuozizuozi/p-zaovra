export * as Config from "./config"

import { makeLocationNode } from "./effect/app-node"
import path from "path"
import { type ParseError, parse, modify, applyEdits } from "jsonc-parser"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Permission } from "@zaovra-ai/schema/permission"
import { FSUtil } from "./fs-util"
import { Global } from "./global"
import { Location } from "./location"
import { Policy } from "./policy"
import { AbsolutePath, PositiveInt } from "./schema"
import { ConfigAgent } from "./config/agent"
import { ConfigFile } from "./config/file"
import { ConfigAttachments } from "./config/attachments"
import { ConfigCompaction } from "./config/compaction"
import { ConfigCommand } from "./config/command"
import { ConfigExperimental } from "./config/experimental"
import { ConfigFormatter } from "./config/formatter"
import { ConfigLSP } from "./config/lsp"
import { ConfigMCP } from "./config/mcp"
import { ConfigMemory } from "./config/memory"
import { ConfigPlugin } from "./config/plugin"
import { ConfigProvider } from "./config/provider"
import { ConfigProviderActivation } from "./config/provider-activation"
import { ConfigReference } from "./config/reference"
import { ConfigToolOutput } from "./config/tool-output"
import { ConfigWatcher } from "./config/watcher"
import { ConfigWork } from "./config/work"
import { ConfigV1 } from "./v1/config/config"
import { ConfigMigrateV1 } from "./v1/config/migrate"
import { ConfigErrorV1 } from "./v1/config/error"

export class Info extends Schema.Class<Info>("Config.Info")({
  $schema: Schema.optional(Schema.String).annotate({
    description: "JSON schema reference for configuration validation",
  }),
  shell: Schema.String.pipe(Schema.optional).annotate({
    description: "Default shell to use for terminal and shell tool execution",
  }),
  memory: ConfigMemory.Info.pipe(Schema.optional).annotate({
    description:
      "Notes kept across conversations. Set enabled to false to stop recording them, giving them to new conversations, and offering the memory tools; existing notes are kept.",
  }),
  session_token_budget: Schema.NullOr(PositiveInt).pipe(Schema.optional).annotate({
    description:
      "Cumulative reported token limit per session (ordinary interaction defaults to no token ceiling; delegated/WorkGraph Sessions default to 30000000; null explicitly disables), including cache and compaction. Unreported in-flight usage may exceed it. Not a monetary or cross-session budget. Session budget updates replace these defaults without restarting.",
  }),
  session_duration_ms: Schema.NullOr(PositiveInt).pipe(Schema.optional).annotate({
    description:
      "Session wall-clock limit in milliseconds since creation. New ordinary interaction defaults to unlimited; autonomous and legacy unknown Sessions default to 43200000. Existing interaction with the previous implicit 12h limit keeps it until explicitly changed. null removes this local axis, but cannot extend an inherited parent/Goal deadline. Checked during provider and tool waits. Patches preserve omitted axes (including {}); null removes only its corresponding limit. Historical whole-object events keep replacement semantics.",
  }),
  session_output: Schema.Record(
    Schema.String,
    Schema.Record(
      Schema.String,
      Schema.Struct({
        initial: PositiveInt,
        maximum: PositiveInt,
        unknown_capacity: Schema.optional(Schema.Struct({ endpoint: Schema.String })),
      }),
    ),
  )
    .pipe(Schema.optional)
    .annotate({
      description:
        "Optional provider ID -> model ID output policy. Initial is a soft budget; maximum and explicit model max_tokens remain hard ceilings. unknown_capacity: { endpoint } opts that exact baseURL into one bounded expansion when capacity is unknown; it does not establish context capacity. Restart after changing this policy.",
    }),
  model: Schema.String.pipe(Schema.optional).annotate({
    description: "Default model to use when no session or agent model is selected",
  }),
  default_agent: Schema.String.pipe(Schema.optional).annotate({
    description: "Default primary agent to use when no session agent is selected",
  }),
  autoupdate: Schema.Union([Schema.Boolean, Schema.Literal("notify")])
    .pipe(Schema.optional)
    .annotate({
      description: "Automatically update or notify when a new version is available",
    }),
  share: Schema.Literals(["manual", "auto", "disabled"]).pipe(Schema.optional).annotate({
    description: "Control whether sessions may be shared manually, automatically, or not at all",
  }),
  enterprise: Schema.Struct({
    url: Schema.String.pipe(Schema.optional),
  })
    .pipe(Schema.optional)
    .annotate({
      description: "Enterprise sharing service configuration",
    }),
  username: Schema.String.pipe(Schema.optional).annotate({
    description: "Username displayed in conversations and used for telemetry identity",
  }),
  permissions: Permission.Ruleset.pipe(Schema.optional).annotate({
    description: "Ordered tool permission rules applied to agent tool use",
  }),
  agents: Schema.Record(Schema.String, ConfigAgent.Info).pipe(Schema.optional).annotate({
    description: "Named built-in agent overrides and custom agent definitions",
  }),
  snapshots: Schema.Boolean.pipe(Schema.optional).annotate({
    description: "Enable snapshots used for undo and revert behavior",
  }),
  watcher: ConfigWatcher.Info.pipe(Schema.optional).annotate({
    description: "Filesystem watcher configuration",
  }),
  formatter: ConfigFormatter.Info.pipe(Schema.optional).annotate({
    description: "Enable built-in formatters or configure formatter overrides",
  }),
  lsp: ConfigLSP.Info.pipe(Schema.optional).annotate({
    description: "Enable built-in language servers or configure server overrides",
  }),
  attachments: ConfigAttachments.Info.pipe(Schema.optional).annotate({
    description: "Attachment processing configuration",
  }),
  tool_output: ConfigToolOutput.Info.pipe(Schema.optional).annotate({
    description: "Tool output truncation thresholds",
  }),
  [ConfigMigrateV1.mcpSwitches]: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
  mcp: ConfigMCP.Info.pipe(Schema.optional).annotate({
    description: "MCP server configuration",
  }),
  compaction: ConfigCompaction.Info.pipe(Schema.optional).annotate({
    description: "Conversation compaction behavior",
  }),
  skills: Schema.String.pipe(Schema.Array, Schema.optional).annotate({
    description: "Additional paths or URLs to discover skills from",
  }),
  disabled_skills: Schema.String.pipe(Schema.Array, Schema.optional).annotate({
    description: "Skill names disabled through customization; applies to slash commands and skill tool loading",
  }),
  commands: Schema.Record(Schema.String, ConfigCommand.Info).pipe(Schema.optional).annotate({
    description: "Named slash command definitions",
  }),
  work: ConfigWork.Info.pipe(Schema.optional).annotate({
    description: "Durable WorkGraph organization configuration",
  }),
  instructions: Schema.String.pipe(Schema.Array, Schema.optional).annotate({
    description: "Additional paths or URLs supplying ambient instructions",
  }),
  references: ConfigReference.Info.pipe(Schema.optional).annotate({
    description: "Named local directories or Git repositories available as external context",
  }),
  plugins: ConfigPlugin.Plugins.pipe(Schema.optional).annotate({
    description: "Ordered external plugin packages to load",
  }),
  experimental: ConfigExperimental.Experimental.pipe(Schema.optional),
  providers: Schema.Record(Schema.String, ConfigProvider.Info).pipe(Schema.optional),
  provider_filter: ConfigProvider.Filter.pipe(Schema.optional),
}) {}

export class Document extends Schema.Class<Document>("Config.Document")({
  type: Schema.Literal("document"),
  path: Schema.String.pipe(Schema.optional),
  info: Info,
}) {}

export class Directory extends Schema.Class<Directory>("Config.Directory")({
  type: Schema.Literal("directory"),
  path: AbsolutePath,
}) {}

export type Entry = Document | Directory

export function latest<K extends keyof Info>(entries: readonly Entry[], key: K): Info[K] | undefined {
  if (key === "mcp") return latestMCP(entries) as Info[K]
  // The first directory marker closes the host's global configuration.
  // Project files may narrow consent, but cannot undo an explicit global off.
  if (key === "memory") {
    const boundary = entries.findIndex((entry) => entry.type === "directory")
    if (boundary > 0) {
      const global = entries
        .slice(0, boundary)
        .findLast((entry): entry is Document => entry.type === "document" && entry.info.memory?.enabled !== undefined)
      if (global?.info.memory?.enabled === false) return global.info[key]
    }
  }
  return entries
    .filter((entry): entry is Document => entry.type === "document")
    .findLast((entry) => entry.info[key] !== undefined)?.info[key]
}

// A first full definition replaces the parent list. Removing the last one
// restores it. Neither edit may silently hide or start unrelated servers.
export function mcpInheritanceError(info: Info, earlier: readonly Entry[], change: "add" | "remove") {
  const switches = info[ConfigMigrateV1.mcpSwitches]
  if (!switches || Object.keys(info.mcp?.servers ?? {}).length !== (change === "add" ? 0 : 1)) return
  const inherited = latest(earlier, "mcp")?.servers ?? {}
  if (Object.keys(inherited).some((key) => !Object.hasOwn(switches, key)))
    return "This change would also affect inherited MCP servers. Edit the MCP configuration file directly."
}

function latestMCP(entries: readonly Entry[]) {
  return entries.reduce<ConfigMCP.Info | undefined>((previous, entry) => {
    if (entry.type !== "document" || !entry.info.mcp) return previous
    const next = entry.info.mcp
    const switches = entry.info[ConfigMigrateV1.mcpSwitches]
    if (!switches) return next
    // Full lists replace previous lists. A switch-only layer edits the current list in place
    // conceptually, but must never change the parent document or persist its secrets.
    const inherited = previous?.servers ?? {}
    const replace = Object.keys(next.servers ?? {}).length > 0
    const overrides = Object.entries(switches).flatMap(([name, enabled]) => {
      if (!Object.hasOwn(inherited, name)) return []
      const server = inherited[name]
      const disabled = !enabled
      return [
        [
          name,
          server.type === "local"
            ? new ConfigMCP.Local({ ...server, disabled })
            : new ConfigMCP.Remote({ ...server, disabled }),
        ] as const,
      ]
    })
    const timeout =
      replace || !previous?.timeout ? next.timeout : new ConfigMCP.Timeout({ ...previous.timeout, ...next.timeout })
    return new ConfigMCP.Info({
      servers: { ...(replace ? next.servers : inherited), ...Object.fromEntries(overrides) },
      timeout,
    })
  }, undefined)
}

const decodeOptions = { errors: "all", onExcessProperty: "ignore", propertyOrder: "original" } as const
const decodeInfo = Schema.decodeUnknownOption(Info, decodeOptions)
const decodeV1Info = Schema.decodeUnknownOption(ConfigV1.Info, decodeOptions)

export function unknownKeys(input: unknown) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return []
  return Object.keys(input).filter(
    (key) => !Object.hasOwn(Info.fields, key) && !Object.hasOwn(ConfigV1.Info.fields, key),
  )
}

export function decode(input: unknown): Option.Option<Info> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return Option.none<Info>()

  // Classify shared fields by their shape: MCP, skills and compaction changed
  // shape between versions. One legacy setting must not discard native fields.
  const nativeKeys = new Set(
    Object.entries(input)
      .filter(
        ([key, value]) =>
          Object.hasOwn(Info.fields, key) &&
          (!Object.hasOwn(ConfigV1.Info.fields, key) ||
            Option.isSome(
              Schema.decodeUnknownOption(Info.fields[key as keyof typeof Info.fields], {
                onExcessProperty: "error",
              })(value),
            )),
      )
      .map(([key]) => key),
  )

  return decodeV1Info(Object.fromEntries(Object.entries(input).filter(([key]) => !nativeKeys.has(key)))).pipe(
    Option.flatMap((legacy) => {
      const migrated = ConfigMigrateV1.migrate(legacy)
      return decodeInfo(Object.fromEntries(Object.entries(input).filter(([key]) => nativeKeys.has(key)))).pipe(
        Option.flatMap((native) =>
          decodeInfo({
            ...migrated,
            ...native,
            providers: native.providers ? { ...migrated.providers, ...native.providers } : migrated.providers,
            agents: native.agents ? { ...migrated.agents, ...native.agents } : migrated.agents,
            commands: native.commands ? { ...migrated.commands, ...native.commands } : migrated.commands,
          }),
        ),
      )
    }),
  )
}

export interface Interface {
  /** Returns location config documents and supplemental directories from lowest to highest priority. */
  readonly entries: () => Effect.Effect<Entry[]>
  /** Persists only previously selected models belonging to saved credentials. */
  readonly activateModels?: (connected: readonly string[]) => Effect.Effect<Entry[]>
}

export class Service extends Context.Service<Service, Interface>()("@zaovra/v2/Config") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const location = yield* Location.Service
    const policy = yield* Policy.Service
    const names = ["zaovra.json", "zaovra.jsonc"]
    const loadText = Effect.fnUntraced(function* (text: string, filepath?: string) {
      const errors: ParseError[] = []
      const input: unknown = parse(text, errors, { allowTrailingComma: true })
      if (errors.length)
        throw new ConfigErrorV1.JsonError({
          path: filepath ?? "ZAOVRA_CONFIG_CONTENT",
          message: "Invalid configuration JSON",
        })
      const extra = unknownKeys(input)
      if (extra.length)
        yield* Effect.logWarning("Ignoring unknown top-level configuration fields", {
          path: filepath ?? "ZAOVRA_CONFIG_CONTENT",
          fields: extra,
        })
      const info = Option.getOrUndefined(decode(input))
      if (!info)
        throw new ConfigErrorV1.InvalidError({
          path: filepath ?? "ZAOVRA_CONFIG_CONTENT",
          message: "Invalid configuration values",
        })
      return new Document({ type: "document", path: filepath, info })
    })

    const loadFile = Effect.fnUntraced(function* (filepath: string) {
      const text = yield* fs.readFileStringSafe(filepath)
      if (!text) return
      return yield* loadText(text, filepath)
    })

    const loadDirectory = Effect.fnUntraced(function* (directory: AbsolutePath) {
      return [
        ...(yield* Effect.forEach(names, (file) => loadFile(path.join(directory, file))).pipe(
          Effect.map((configs) => configs.filter((config): config is Document => config !== undefined)),
        )),
        new Directory({ type: "directory", path: directory }),
      ]
    })

    const globalDirectory = AbsolutePath.make(global.config)
    const locationIsGlobal = path.resolve(location.directory) === path.resolve(global.config)
    // Read configuration once when this location opens. Later calls reuse these
    // values until the location is reopened.
    const discovered = locationIsGlobal
      ? []
      : yield* fs
          .up({
            targets: [".zaovra", ...names.toReversed()],
            start: location.directory,
            stop: location.project.directory,
          })
          .pipe(Effect.orDie)
    const directories = [
      globalDirectory,
      ...discovered
        .filter((item) => path.basename(item) === ".zaovra")
        .toReversed()
        .map((directory) => AbsolutePath.make(directory)),
    ]
    // A config closer to the opened directory should win over one higher up.
    // Search starts nearby, so reverse the results before applying them.
    const directPaths = discovered.filter((item) => path.basename(item) !== ".zaovra").toReversed()
    const direct = yield* Effect.forEach(directPaths, loadFile).pipe(
      Effect.orDie,
      Effect.map((configs) => configs.filter((config): config is Document => config !== undefined)),
    )
    const supplementary = yield* Effect.forEach(directories, loadDirectory).pipe(Effect.orDie)
    // Apply general settings first and more specific settings last:
    // global config, project files, then `.zaovra` files.
    const injected = process.env.ZAOVRA_CONFIG_CONTENT ? yield* loadText(process.env.ZAOVRA_CONFIG_CONTENT) : undefined
    const configs = [
      ...(supplementary[0] ?? []),
      ...direct,
      ...supplementary.slice(1).flat(),
      ...(injected ? [injected] : []),
    ]
    // Rules use the opposite order so a user-global rule can override a
    // repository rule. Statement order inside each file stays unchanged.
    yield* policy.load(
      configs
        .filter((config): config is Document => config.type === "document")
        .toReversed()
        .flatMap((config) => config.info.experimental?.policies ?? []),
    )

    const rewriteActivation = Effect.fnUntraced(function* (index: number, edit: (text: string) => string) {
      const document = configs[index]
      if (document?.type !== "document" || !document.path) return
      const saved = yield* ConfigFile.update(fs, document.path, (text) =>
        Effect.gen(function* () {
          if (!text) return
          const current = yield* loadText(text, document.path)
          // Only migrate the snapshot that was planned. A newer Settings save wins.
          if (JSON.stringify(current.info) !== JSON.stringify(document.info)) return text
          return edit(text)
        }),
      ).pipe(
        Effect.catch(() =>
          Effect.gen(function* () {
            yield* Effect.logWarning("Selected model migration could not be saved; configure models in Settings")
            return { text: yield* fs.readFileStringSafe(document.path!).pipe(Effect.orDie) }
          }),
        ),
      )
      if (saved.text) configs[index] = yield* loadText(saved.text, document.path)
    })

    return Service.of({
      entries: Effect.fn("Config.entries")(function* () {
        return configs
      }),
      activateModels: Effect.fn("Config.activateModels")(function* (connected) {
        if (!connected.length) return configs
        for (const item of ConfigProviderActivation.plan(configs, connected)) {
          const index = item.index
          const document = configs[index]
          if (document?.type !== "document") continue
          if (document.path) {
            yield* rewriteActivation(index, (text) => {
              const input = parse(text) as ActivationDocument
              const key =
                input.providers?.[item.providerID] !== undefined
                  ? "providers"
                  : input.provider?.[item.providerID] !== undefined
                    ? "provider"
                    : input.providers !== undefined || input.provider === undefined
                      ? "providers"
                      : "provider"
              return applyEdits(
                text,
                modify(
                  text,
                  [key, item.providerID, "models", item.modelID],
                  {},
                  {
                    formattingOptions: { insertSpaces: true, tabSize: 2 },
                  },
                ),
              )
            })
            continue
          }
          configs[index] = new Document({
            ...document,
            info: new Info({
              ...document.info,
              providers: {
                ...document.info.providers,
                [item.providerID]: {
                  ...document.info.providers?.[item.providerID],
                  models: {
                    ...document.info.providers?.[item.providerID]?.models,
                    [item.modelID]: {},
                  },
                },
              },
            }),
          })
        }
        return configs
      }),
    })
  }),
)

type ActivationDocument = Pick<typeof ConfigV1.Info.Type, "provider"> & {
  providers?: Record<string, ConfigProvider.Info>
}

export const locationLayer = layer.pipe(Layer.provideMerge(Policy.locationLayer))

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Global.node, Location.node, Policy.node],
})
