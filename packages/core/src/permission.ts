export * as PermissionV2 from "./permission"

import { makeLocationNode } from "./effect/app-node"
import { Context, Deferred, Effect as EffectRuntime, Layer, Schema } from "effect"
import { Permission } from "@zaovra-ai/schema/permission"
import { EventV2 } from "./event"
import { Location } from "./location"
import { AgentV2 } from "./agent"
import { SessionV2 } from "./session"
import { SessionStore } from "./session/store"
import { Wildcard } from "./util/wildcard"
import { PermissionSaved } from "./permission/saved"

export { Effect, Rule, Ruleset } from "@zaovra-ai/schema/permission"
const missingAgentPermissions: Permission.Ruleset = [{ action: "*", resource: "*", effect: "deny" }]

export const ID = Permission.ID
export type ID = typeof ID.Type

export const Source = Permission.Source
export type Source = typeof Source.Type

const RequestFields = {
  sessionID: Permission.Request.fields.sessionID,
  action: Permission.Request.fields.action,
  resources: Permission.Request.fields.resources,
  save: Permission.Request.fields.save,
  saveMode: Permission.Request.fields.saveMode,
  metadata: Permission.Request.fields.metadata,
  source: Permission.Request.fields.source,
}

export const Request = Permission.Request
export type Request = typeof Request.Type

export const Reply = Permission.Reply
export type Reply = typeof Reply.Type

export const AssertInput = Schema.Struct({
  id: ID.pipe(Schema.optional),
  ...RequestFields,
  agent: AgentV2.ID.pipe(Schema.optional),
  // Set by the HTTP boundary itself, never copied from client metadata/source.
  origin: Schema.Literals(["internal", "api"]).pipe(Schema.optional),
}).annotate({ identifier: "PermissionV2.AssertInput" })
export type AssertInput = typeof AssertInput.Type & {
  /** Unresolved external-path risk from trusted leaf preflight; absent from the HTTP schema. */
  readonly requireConfirmation?: true
}

export const ReplyInput = Schema.Struct({
  requestID: ID,
  reply: Reply,
  message: Schema.String.pipe(Schema.optional),
}).annotate({ identifier: "PermissionV2.ReplyInput" })
export type ReplyInput = typeof ReplyInput.Type & {
  /** Bound by the HTTP route, never inferred from client metadata. */
  readonly sessionID?: SessionV2.ID
}

export const AskResult = Schema.Struct({
  id: ID,
  effect: Permission.Effect,
}).annotate({ identifier: "PermissionV2.AskResult" })
export type AskResult = typeof AskResult.Type

export const Event = Permission.Event

export class DeclinedError extends Schema.TaggedErrorClass<DeclinedError>()("PermissionV2.DeclinedError", {}) {}

export class CorrectedError extends Schema.TaggedErrorClass<CorrectedError>()("PermissionV2.CorrectedError", {
  feedback: Schema.String,
}) {}

export class BlockedError extends Schema.TaggedErrorClass<BlockedError>()("PermissionV2.BlockedError", {
  rules: Permission.Ruleset,
}) {}

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("PermissionV2.NotFoundError", {
  requestID: ID,
}) {}

export type Error = BlockedError | CorrectedError

type SavedRule = Permission.Rule & { readonly matchMode?: "literal" | "pattern" }
// Rule identity comes from the built-in constructor, never config/API fields.
// Agent transforms replay these same objects; explicit rules are separate objects.
const builtinRules = new WeakSet<Permission.Rule>()

export function evaluate(action: string, resource: string, ...rulesets: ReadonlyArray<SavedRule>[]): Permission.Rule {
  return (
    rulesets
      .flat()
      .findLast((rule) =>
        rule.matchMode === "literal"
          ? action === rule.action && resource === rule.resource
          : Wildcard.match(action, rule.action) && Wildcard.match(resource, rule.resource),
      ) ?? {
      action,
      resource: "*",
      effect: "ask",
    }
  )
}

export function merge(...rulesets: Permission.Ruleset[]): Permission.Ruleset {
  return rulesets.flat()
}

/** Internal built-in Agent rules only. Config and saved permissions remain explicit. */
export function defaults(...rulesets: Permission.Ruleset[]): Permission.Ruleset {
  const rules = merge(...rulesets)
  for (const rule of rules) builtinRules.add(rule)
  return rules
}

export interface Interface {
  readonly ask: (input: AssertInput) => EffectRuntime.Effect<AskResult, SessionV2.NotFoundError>
  readonly assert: (input: AssertInput) => EffectRuntime.Effect<void, Error | SessionV2.NotFoundError>
  readonly reply: (input: ReplyInput) => EffectRuntime.Effect<void, NotFoundError>
  readonly get: (id: ID) => EffectRuntime.Effect<Request | undefined>
  readonly forSession: (sessionID: SessionV2.ID) => EffectRuntime.Effect<ReadonlyArray<Request>>
  readonly list: () => EffectRuntime.Effect<ReadonlyArray<Request>>
}

export class Service extends Context.Service<Service, Interface>()("@zaovra/v2/Permission") {}

interface Pending {
  readonly request: Request
  readonly agent?: AgentV2.ID
  readonly locationID: string
  readonly owner: symbol
  readonly origin: "internal" | "api"
  readonly requireConfirmation?: true
  readonly deferred: Deferred.Deferred<void, DeclinedError | CorrectedError>
}

// Session execution and HTTP control can be materialized through separate
// Location layer consumers in one process. Pending approvals must still refer
// to the same Deferred so a UI reply can resume the owning tool fiber.
const pending = new Map<ID, Pending>()

// Shared across Location consumers, just like pending. A claimed ID is no
// longer answerable, but cannot be reused while its outcome is being delivered.
const settling = new Set<ID>()

function forget(item: Pending) {
  const id = item.request.id
  return pending.get(id) === item && pending.delete(id)
}

// The identity check and the move must run in one synchronous turn. A Stop,
// owner cleanup or another decision can win during the preceding rules lookup.
function claim(item: Pending) {
  if (!forget(item)) return false
  settling.add(item.request.id)
  return true
}

const layer = Layer.effect(
  Service,
  EffectRuntime.gen(function* () {
    const events = yield* EventV2.Service
    const location = yield* Location.Service
    const agents = yield* AgentV2.Service
    const sessions = yield* SessionStore.Service
    const saved = yield* PermissionSaved.Service
    const owner = Symbol()
    const locationID = `${location.project.id}\0${location.directory}\0${location.workspaceID ?? ""}`

    yield* EffectRuntime.addFinalizer(() => {
      const owned = Array.from(pending.values()).filter((item) => item.owner === owner)
      for (const item of owned) forget(item)
      return EffectRuntime.forEach(owned, (item) => Deferred.fail(item.deferred, new DeclinedError()), {
        discard: true,
      })
    })

    const savedRules = EffectRuntime.fnUntraced(function* () {
      // Old records cannot prove whether a glob came from a command, API or a
      // deliberate pattern. Keep them visible/removable, but require approval.
      return (yield* saved.list({ projectID: location.project.id })).flatMap((item): SavedRule[] =>
        item.version === 2 && item.matchMode !== "legacy" && item.origin !== "legacy"
          ? [{ action: item.action, resource: item.resource, effect: "allow", matchMode: item.matchMode }]
          : [],
      )
    })

    const configured = EffectRuntime.fn("PermissionV2.configured")(function* (
      sessionID: SessionV2.ID,
      agentID?: AgentV2.ID,
    ) {
      const session = yield* sessions.get(sessionID)
      if (!session) return yield* new SessionV2.NotFoundError({ sessionID })
      const agent = yield* agents.resolve(agentID ?? session.agent)
      return agent?.permissions ?? missingAgentPermissions
    })

    function denied(input: AssertInput, rules: Permission.Ruleset) {
      return input.resources.some((resource) => evaluate(input.action, resource, rules).effect === "deny")
    }

    function relevant(input: AssertInput, rules: Permission.Ruleset) {
      return rules.filter((rule) => Wildcard.match(input.action, rule.action))
    }

    function decision(input: AssertInput, rules: Permission.Ruleset, remembered: SavedRule[]) {
      if (denied(input, rules)) return { effect: "deny" as const, rules }
      const all = [...rules, ...remembered]
      // A remembered shell command cannot override an effective directory deny.
      if (input.requireConfirmation && evaluate("external_directory", "*", rules).effect === "deny")
        return { effect: "deny" as const, rules }
      if (input.requireConfirmation) {
        const directories = rules.filter((rule) => Wildcard.match("external_directory", rule.action))
        const exceptions = directories.slice(directories.findLastIndex((rule) => rule.resource === "*") + 1)
        // Unknown targets may hit any live exception. A shell grant, including a
        // saved literal or a UI reply, cannot approve that separate resource.
        if (
          exceptions.some(
            (rule, index) =>
              rule.effect !== "allow" && !exceptions.slice(index + 1).some((later) => later.resource === rule.resource),
          )
        )
          return { effect: "deny" as const, rules, unresolvedExternal: true }
      }
      const external = evaluate("external_directory", "*", all)
      const externalAllowed = external.effect === "allow" && (external.action !== "*" || !builtinRules.has(external))
      const confirm = input.requireConfirmation && !externalAllowed
      const effects = input.resources.map((resource) => {
        const rule = evaluate(input.action, resource, all)
        return rule.effect === "allow" && confirm && builtinRules.has(rule) ? "ask" : rule.effect
      })
      const effect: Permission.Effect = effects.includes("deny") ? "deny" : effects.includes("ask") ? "ask" : "allow"
      return { effect, rules: all }
    }

    const evaluateInput = EffectRuntime.fnUntraced(function* (input: AssertInput) {
      return decision(input, yield* configured(input.sessionID, input.agent), yield* savedRules())
    })

    function request(input: AssertInput): Request {
      return {
        id: input.id ?? ID.create(),
        sessionID: input.sessionID,
        action: input.action,
        resources: input.resources,
        save: input.save,
        saveMode: input.saveMode ?? (input.action === "bash" ? "literal" : "pattern"),
        metadata: input.metadata,
        source: input.source,
      }
    }

    const create = (
      request: Request,
      agent?: AgentV2.ID,
      origin: "internal" | "api" = "internal",
      requireConfirmation?: true,
    ) =>
      EffectRuntime.uninterruptible(
        EffectRuntime.gen(function* () {
          const deferred = yield* Deferred.make<void, DeclinedError | CorrectedError>()
          const item = { request, agent, deferred, locationID, owner, origin, requireConfirmation }
          if (pending.has(request.id) || settling.has(request.id))
            return yield* EffectRuntime.die(`Duplicate pending permission ID: ${request.id}`)
          pending.set(request.id, item)
          yield* events
            .publish(Event.Asked, request)
            .pipe(EffectRuntime.onError(() => EffectRuntime.sync(() => forget(item))))
          return item
        }),
      )

    const ask = EffectRuntime.fn("PermissionV2.ask")(function* (input: AssertInput) {
      const result = yield* evaluateInput(input)
      const value = request(input)
      if (result.effect === "ask") yield* create(value, input.agent, input.origin, input.requireConfirmation)
      return { id: value.id, effect: result.effect }
    })

    const assert = EffectRuntime.fn("PermissionV2.assert")((input: AssertInput) =>
      EffectRuntime.uninterruptibleMask((restore) =>
        EffectRuntime.gen(function* () {
          const result = yield* evaluateInput(input)
          if (result.effect === "deny") {
            if ("unresolvedExternal" in result)
              return yield* new CorrectedError({
                feedback:
                  "Unresolved external paths may match a directory restriction. Use concrete paths so their targets can be authorized independently.",
              })
            return yield* new BlockedError({
              rules: relevant(input, result.rules),
            })
          }
          if (result.effect === "allow") return
          const item = yield* create(request(input), input.agent, input.origin, input.requireConfirmation)
          return yield* restore(Deferred.await(item.deferred)).pipe(
            EffectRuntime.catchTag("PermissionV2.DeclinedError", (error) => EffectRuntime.die(error)),
            EffectRuntime.ensuring(EffectRuntime.sync(() => forget(item))),
          )
        }),
      ),
    )

    // A reply reports a decision already taken. A broken notification consumer
    // cannot revoke a committed grant, turn a rejection into an approval or
    // strand the waiting tool. Never send "always" before persistence succeeds.
    const finish = EffectRuntime.fnUntraced(function* (
      item: Pending,
      outcome: "once" | "always" | DeclinedError | CorrectedError,
    ) {
      const requestID = item.request.id
      yield* EffectRuntime.suspend(() =>
        events.publish(
          Event.Replied,
          { sessionID: item.request.sessionID, requestID, reply: typeof outcome === "string" ? outcome : "reject" },
          { isolateListeners: true },
        ),
      ).pipe(
        EffectRuntime.catchCause(() => EffectRuntime.logError("Permission reply notification failed", { requestID })),
        EffectRuntime.ensuring(
          typeof outcome === "string"
            ? Deferred.succeed(item.deferred, undefined)
            : Deferred.fail(item.deferred, outcome),
        ),
        EffectRuntime.ensuring(EffectRuntime.sync(() => settling.delete(requestID))),
      )
    })

    const reply = EffectRuntime.fn("PermissionV2.reply")((input: ReplyInput) =>
      EffectRuntime.uninterruptible(
        EffectRuntime.gen(function* () {
          const existing = pending.get(input.requestID)
          if (
            existing?.locationID !== locationID ||
            (input.sessionID !== undefined && input.sessionID !== existing.request.sessionID)
          )
            return yield* new NotFoundError({ requestID: input.requestID })

          if (input.reply === "reject") {
            // Claim the whole batch before a listener can answer one of its siblings.
            const batch = [existing]
            if (!claim(existing)) return yield* new NotFoundError({ requestID: input.requestID })
            for (const item of pending.values()) {
              if (item.locationID !== locationID || item.request.sessionID !== existing.request.sessionID) continue
              if (claim(item)) batch.push(item)
            }
            for (const item of batch) {
              const feedback = item === existing && input.message
              yield* finish(item, feedback ? new CorrectedError({ feedback }) : new DeclinedError())
            }
            return
          }

          const rules = yield* configured(existing.request.sessionID, existing.agent).pipe(
            EffectRuntime.catchTag("Session.NotFoundError", () => EffectRuntime.succeed(undefined)),
          )
          if (!claim(existing)) return yield* new NotFoundError({ requestID: input.requestID })
          if (
            !rules ||
            decision({ ...existing.request, requireConfirmation: existing.requireConfirmation }, rules, []).effect ===
              "deny"
          ) {
            return yield* finish(
              existing,
              new CorrectedError({
                feedback:
                  "This approval is no longer valid: the Session is unavailable or its permission rules now deny the action.",
              }),
            )
          }

          const resources = existing.request.save
          if (input.reply !== "always" || !resources?.length) return yield* finish(existing, input.reply)

          // Once claimed, explicit consent owns the save even if the tool stops later.
          const result = yield* EffectRuntime.exit(
            EffectRuntime.suspend(() =>
              saved.add({
                projectID: location.project.id,
                action: existing.request.action,
                resources,
                matchMode: existing.request.saveMode ?? "literal",
                origin: existing.origin,
              }),
            ),
          )
          if (result._tag === "Failure") {
            yield* finish(
              existing,
              new CorrectedError({ feedback: "Saving permission failed. This action was not approved." }),
            )
            return yield* EffectRuntime.failCause(result.cause)
          }
          yield* finish(existing, "always")

          for (const item of Array.from(pending.values())) {
            if (item.locationID !== locationID) continue
            const result = yield* evaluateInput({
              ...item.request,
              agent: item.agent,
              requireConfirmation: item.requireConfirmation,
            }).pipe(EffectRuntime.catchTag("Session.NotFoundError", () => EffectRuntime.succeed(undefined)))
            if (result?.effect === "allow" && claim(item)) yield* finish(item, "always")
          }
        }),
      ),
    )

    const list = EffectRuntime.fn("PermissionV2.list")(function* () {
      return Array.from(pending.values())
        .filter((item) => item.locationID === locationID)
        .map((item) => item.request)
    })

    const get = EffectRuntime.fn("PermissionV2.get")(function* (id: ID) {
      const item = pending.get(id)
      return item?.locationID === locationID ? item.request : undefined
    })

    const forSession = EffectRuntime.fn("PermissionV2.forSession")(function* (sessionID: SessionV2.ID) {
      return Array.from(pending.values())
        .filter((item) => item.locationID === locationID && item.request.sessionID === sessionID)
        .map((item) => item.request)
    })

    return Service.of({ ask, assert, reply, get, forSession, list })
  }),
)

export const locationLayer = layer.pipe(Layer.provideMerge(AgentV2.locationLayer))

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [EventV2.node, Location.node, AgentV2.node, SessionStore.node, PermissionSaved.node],
})
