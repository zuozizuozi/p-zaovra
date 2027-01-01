export * as ConfigMigrateV1 from "./migrate"

import { Option, Schema } from "effect"
import { ConfigMCP } from "../../config/mcp"
import { ModelV2 } from "../../model"
import { ConfigV1 } from "./config"
import { ConfigAgentV1 } from "./agent"
import { ConfigMCPV1 } from "./mcp"
import { ConfigPermissionV1 } from "./permission"
import { ConfigProviderV1 } from "./provider"
import { ConfigProviderOptionsV1 } from "./provider-options"

const keys = new Set([
  "logLevel",
  "server",
  "command",
  "reference",
  "snapshot",
  "plugin",
  "autoshare",
  "disabled_providers",
  "enabled_providers",
  "small_model",
  "mode",
  "agent",
  "provider",
  "permission",
  "tools",
  "attachment",
  "layout",
])

export function isV1(input: unknown) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false
  return Object.keys(input).some((key) => keys.has(key))
}

// MCP can retain its old layout independently of other V1 fields.
export function legacyMcpLayout(input: unknown) {
  if (typeof input !== "object" || !input || !("mcp" in input)) return isV1(input)
  return Option.isNone(Schema.decodeUnknownOption(ConfigMCP.Info, { onExcessProperty: "error" })(input.mcp))
}

export function legacyMcpConfig(config: typeof ConfigMCP.Server.Type) {
  if (config.type === "local") {
    return {
      type: config.type,
      command: config.command,
      cwd: config.cwd,
      environment: config.environment,
      enabled: config.disabled === undefined ? undefined : !config.disabled,
      timeout: config.timeout?.request,
    }
  }
  return {
    type: config.type,
    url: config.url,
    headers: config.headers,
    oauth: config.oauth && {
      clientId: config.oauth.client_id,
      clientSecret: config.oauth.client_secret,
      scope: config.oauth.scope,
      callbackPort: config.oauth.callback_port,
      redirectUri: config.oauth.redirect_uri,
    },
    enabled: config.disabled === undefined ? undefined : !config.disabled,
    timeout: config.timeout?.request,
  }
}

// Carry legacy intent between config layers without exposing a new writable JSON field.
export const mcpSwitches = Symbol("ConfigV1.mcpSwitches")

export function migrate(info: typeof ConfigV1.Info.Type) {
  return {
    session_token_budget: info.session_token_budget,
    session_duration_ms: info.session_duration_ms,
    $schema: info.$schema,
    shell: info.shell,
    memory: info.memory,
    model: info.model,
    default_agent: info.default_agent,
    autoupdate: info.autoupdate,
    share: info.share ?? (info.autoshare ? "auto" : undefined),
    enterprise: info.enterprise,
    username: info.username,
    permissions: permissions(info.permission, info.tools),
    agents: agents(info),
    snapshots: info.snapshot,
    watcher: info.watcher,
    formatter: info.formatter,
    lsp: info.lsp,
    attachments: info.attachment,
    tool_output: info.tool_output,
    ...mcp(info),
    compaction: info.compaction && {
      auto: info.compaction.auto,
      prune: info.compaction.prune,
      keep: {
        tokens: info.compaction.preserve_recent_tokens,
      },
      buffer: info.compaction.reserved,
    },
    skills: info.skills && [...(info.skills.paths ?? []), ...(info.skills.urls ?? [])],
    commands: info.command,
    instructions: info.instructions,
    references: info.references ?? info.reference,
    plugins: info.plugin?.map((plugin) =>
      typeof plugin === "string" ? plugin : { package: plugin[0], options: plugin[1] },
    ),
    experimental: info.experimental?.policies && { policies: info.experimental.policies },
    providers: providers(info.provider),
    provider_filter:
      info.enabled_providers !== undefined || info.disabled_providers !== undefined
        ? { allow: info.enabled_providers, deny: info.disabled_providers }
        : undefined,
  }
}

function permissions(info?: ConfigPermissionV1.Info, tools?: Readonly<Record<string, boolean>>) {
  const rules: Array<{ action: string; resource: string; effect: ConfigPermissionV1.Action }> = Object.entries(
    tools ?? {},
  ).map(([action, enabled]) => ({
    action: normalizeAction(action),
    resource: "*",
    effect: enabled ? ("allow" as const) : ("deny" as const),
  }))
  for (const [action, rule] of Object.entries(info ?? {})) {
    if (!rule) continue
    if (typeof rule === "string") {
      rules.push({ action, resource: "*", effect: rule })
      continue
    }
    rules.push(...Object.entries(rule).map(([resource, effect]) => ({ action, resource, effect })))
  }
  return rules.length ? rules : undefined
}

function normalizeAction(action: string) {
  return action === "write" || action === "patch" ? "edit" : action
}

function agents(info: typeof ConfigV1.Info.Type) {
  const entries = [
    ...Object.entries(info.agent ?? {}),
    ...Object.entries(info.mode ?? {}).map(([name, agent]) => [name, { ...agent, mode: "primary" as const }] as const),
  ]
  if (!entries.length) return undefined
  return Object.fromEntries(entries.flatMap(([name, agent]) => (agent ? [[name, migrateAgent(agent)]] : [])))
}

export function migrateAgent(info: ConfigAgentV1.Info) {
  const body = {
    ...info.options,
    ...(info.temperature === undefined ? {} : { temperature: info.temperature }),
    ...(info.top_p === undefined ? {} : { top_p: info.top_p }),
  }
  return {
    model: info.model,
    variant: info.variant,
    request: Object.keys(body).length ? { body } : undefined,
    system: info.prompt,
    description: info.description,
    mode: info.mode,
    hidden: info.hidden,
    color: info.color,
    steps: info.steps,
    disabled: info.disable,
    permissions: permissions(info.permission),
  }
}

function mcp(info: typeof ConfigV1.Info.Type) {
  const entries = Object.entries(info.mcp ?? {})
  const timeout = info.experimental?.mcp_timeout
  if (!timeout && !entries.length) return { mcp: undefined }
  const servers = Object.fromEntries(
    entries.flatMap(([name, server]) => ("type" in server ? [[name, migrateMcp(server)] as const] : [])),
  )
  const switches = entries.flatMap(([name, server]) => ("type" in server ? [] : [[name, server.enabled] as const]))
  return {
    mcp: { timeout: timeout === undefined ? undefined : { request: timeout }, servers },
    ...(switches.length ? { [mcpSwitches]: Object.fromEntries(switches) } : {}),
  }
}

function migrateMcp(info: ConfigMCPV1.Info) {
  const disabled = info.enabled === undefined ? undefined : !info.enabled
  if (info.type === "local")
    return {
      type: info.type,
      command: info.command,
      cwd: info.cwd,
      environment: info.environment,
      disabled,
      timeout: info.timeout === undefined ? undefined : { request: info.timeout },
    }
  return {
    type: info.type,
    url: info.url,
    headers: info.headers,
    oauth: info.oauth && {
      client_id: info.oauth.clientId,
      client_secret: info.oauth.clientSecret,
      scope: info.oauth.scope,
      callback_port: info.oauth.callbackPort,
      redirect_uri: info.oauth.redirectUri,
    },
    disabled,
    timeout: info.timeout === undefined ? undefined : { request: info.timeout },
  }
}

function providers(info?: Readonly<Record<string, ConfigProviderV1.Info>>) {
  if (!info) return undefined
  return Object.fromEntries(Object.entries(info).map(([name, provider]) => [name, migrateProvider(provider, name)]))
}

function migrateProvider(info: ConfigProviderV1.Info, providerID: string) {
  const lowerer = ConfigProviderOptionsV1.get(info.npm)
  const options = lowerer.provider(info.options ?? {})
  const url = info.api ?? options.url
  return {
    name: info.name,
    filter:
      info.whitelist !== undefined || info.blacklist !== undefined
        ? { allow: info.whitelist, deny: info.blacklist }
        : undefined,
    env: info.env,
    api: info.npm
      ? {
          type: "aisdk" as const,
          package: info.npm,
          ...(url === undefined ? {} : { url }),
          settings: options.settings ?? {},
        }
      : undefined,
    request: info.options && { headers: options.headers, body: options.body },
    models:
      info.models &&
      Object.fromEntries(
        Object.entries(info.models).map(([name, model]) => [name, migrateModel(model, info.npm, providerID, name)]),
      ),
  }
}

function migrateModel(
  info: typeof ConfigProviderV1.Model.Type,
  packageName: string | undefined,
  providerID: string,
  modelID: string,
) {
  const packageID = info.provider?.npm ?? packageName
  const lowerer = ConfigProviderOptionsV1.get(packageID)
  const request = info.options && lowerer.request(info.options)
  const costs = info.cost && [
    {
      input: info.cost.input,
      output: info.cost.output,
      cache: { read: info.cost.cache_read, write: info.cost.cache_write },
    },
    ...(info.cost.context_over_200k
      ? [
          {
            tier: { type: "context" as const, size: 200_000 },
            input: info.cost.context_over_200k.input,
            output: info.cost.context_over_200k.output,
            cache: { read: info.cost.context_over_200k.cache_read, write: info.cost.context_over_200k.cache_write },
          },
        ]
      : []),
  ]
  const capabilities =
    info.tool_call !== undefined || info.modalities?.input !== undefined || info.modalities?.output !== undefined
      ? {
          tools: info.tool_call ?? false,
          input:
            info.modalities?.input ??
            (ModelV2.defaultInput(providerID, modelID).length ? ModelV2.defaultInput(providerID, modelID) : ["text"]),
          output: info.modalities?.output ?? ["text"],
        }
      : undefined
  return {
    family: info.family,
    name: info.name,
    api:
      info.provider?.npm || (info.provider?.api !== undefined && packageName)
        ? {
            ...(info.id === undefined ? {} : { id: info.id }),
            type: "aisdk" as const,
            package: packageID!,
            ...(info.provider?.api === undefined ? {} : { url: info.provider.api }),
            settings: {},
          }
        : info.id === undefined
          ? undefined
          : { id: info.id },
    capabilities,
    memoryNote: info.memoryNote,
    request: (info.headers || request) && {
      headers: info.headers,
      body: request,
    },
    variants:
      info.variants &&
      Object.entries(info.variants).map(([id, options]) => ({
        id,
        body: lowerer.request(options),
      })),
    cost: costs,
    disabled: info.status === "deprecated" ? true : undefined,
    limit: info.limit && {
      context: int(info.limit.context),
      input: info.limit.input === undefined ? undefined : int(info.limit.input),
      output: int(info.limit.output),
    },
  }
}

function int(value: number) {
  return Math.max(Number.MIN_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(value)))
}
