export * as DeliveryContract from "./delivery-contract"

import { Schema, Option } from "effect"
import { SessionHostState } from "@zaovra-ai/schema/session-host-state"
import { SessionHost } from "./host-state"
import { Model } from "@zaovra-ai/schema/model"
import { Token } from "../util/token"
import { SessionUsageQuery } from "./usage"
import { DeliveryAudit } from "./delivery-audit"
import type { SessionMessage } from "./message"
import type { SessionOutcome } from "@zaovra-ai/schema/session-outcome"

/** One repair cycle, independent of strict verification and ordinary execution. */
export const budget = { turns: 3, output: 1_024, durationMs: 180_000, tools: 12, ratio: 0.15 } as const
export const timeoutReason = "wall-clock budget exhausted"
export const timeout = {
  category: "budget",
  phase: "delivery",
  message: "自动修复已超时，交付结果尚未确认。请先核对文件和运行记录，再决定是否继续。",
} as const
export const prefix = "Delivery contract review: "
export const Receipt = SessionHostState.DeliveryReceipt

export function receipt(messages: readonly SessionMessage.Message[], request: string | undefined) {
  return messages
    .flatMap((message) => {
      if (message.type !== "synthetic") return []
      if (message.host !== undefined) {
        const host = SessionHost.read(message)
        if (!host)
          return [
            {
              request: request ?? "",
              started: 0,
              tokens: 0,
              decision: "unverified" as const,
              missing: ["invalid durable host state"],
              reason: "invalid-host-state",
              id: message.id,
            },
          ]
        return host?.kind === "delivery" && host.receipt.request === request
          ? [{ ...host.receipt, id: message.id }]
          : []
      }
      if (!message.text.startsWith(prefix)) return []
      const decoded = Schema.decodeUnknownOption(Schema.UnknownFromJsonString.pipe(Schema.decodeTo(Receipt)))(
        message.text.slice(prefix.length),
      )
      return Option.isSome(decoded) && decoded.value.request === request ? [{ ...decoded.value, id: message.id }] : []
    })
    .at(-1)
}

export function allowance(available: number, costs: readonly Model.Cost[], cacheRead: number, request: unknown) {
  const input = Token.estimate(JSON.stringify(request)) + 512
  const cached = Math.max(0, Math.min(cacheRead, input))
  const tokens = (output: number) => ({
    input: input - cached,
    output,
    reasoning: 0,
    cacheRead: cached,
    cacheWrite: 0,
    total: input + output,
    calls: 1,
    unreported: 0,
  })
  const base = SessionUsageQuery.estimateRequest(tokens(0), costs)
  const full = SessionUsageQuery.estimateRequest(tokens(budget.output), costs)
  const pricingAvailable = base.priceConfigured && full.priceConfigured
  if (base.amount === null || full.amount === null || base.amount > available)
    return { output: 0, estimatedCost: base.amount ?? 0, input, cacheRead: cached, pricingAvailable }
  const rate = (full.amount - base.amount) / budget.output
  const output = Math.max(
    0,
    Math.min(budget.output, rate > 0 ? Math.floor((available - base.amount) / rate) : budget.output),
  )
  return { output, estimatedCost: base.amount + rate * output, input, cacheRead: cached, pricingAvailable }
}

/** Unknown coverage alone never launches extra model work. */
export function gaps(
  entries: Parameters<typeof DeliveryAudit.expected>[0],
  artifacts: readonly DeliveryAudit.Observation[],
  checks: readonly SessionOutcome.Check[],
) {
  return [
    ...artifacts
      .filter(
        (item) =>
          item.problem && !item.problem.startsWith("unverified:") && !item.problem.startsWith("outside workspace"),
      )
      .map((item) => `requirement ${item.requirement} (${item.path}): ${item.problem}`),
    ...entries
      .filter(
        (entry) =>
          !entry.withdrawnBy &&
          !entry.data &&
          /^(?:(?:请)?实际(?:运行|执行)|(?:please\s+)?actually\s+(?:run|execute))/iu.test(entry.text.trim()),
      )
      .filter(
        (entry) =>
          !checks.some(
            (check) =>
              check.exit === 0 &&
              !check.execution &&
              !check.supersededBy &&
              ["smoke", "interaction"].includes(check.kind) &&
              check.requirements?.includes(entry.text),
          ),
      )
      .map((entry) => `requirement ${entry.id}: actual execution evidence missing: ${entry.text}`),
    ...checks
      .filter((check) => check.exit !== 0 && !check.supersededBy && !check.execution)
      .map((check) => `failed: ${check.kind} (${check.callID})`),
  ]
}

/** Decide from already observed evidence and pricing; the runner owns effects and receipt timing. */
export function decide(input: {
  observed: boolean
  outcomeUnknown?: boolean
  pending: boolean
  turns: number
  toolCalls: number
  reviewing: boolean
  reported: boolean
  unreported: number
  previousUnreported: number
  output: number
  pricingAvailable?: boolean
  needsContinuation: boolean
  hard: readonly string[]
  missing: readonly string[]
  spent: number
  allowance: number
}) {
  const report = input.reviewing && !input.hard.length
  // An estimate for the next request cannot revoke a prior settlement.
  const overBudget = input.spent > input.allowance
  const continuing =
    input.observed &&
    !overBudget &&
    !input.outcomeUnknown &&
    !input.pending &&
    input.turns < budget.turns &&
    input.toolCalls < budget.tools &&
    (!input.reviewing || input.unreported <= input.previousUnreported) &&
    input.output >= 256 &&
    (!input.reviewing || !input.reported) &&
    (input.hard.length > 0 || (input.reviewing && input.needsContinuation))
  const accountingUnknown = input.reviewing && input.unreported > input.previousUnreported
  const exhausted = input.turns >= budget.turns || input.toolCalls >= budget.tools || input.output < 256
  const reason = !input.observed
    ? "host inspection budget exhausted"
    : input.pending
      ? "unfinished background jobs; no retry"
      : input.outcomeUnknown
        ? "unknown effects; no retry"
        : accountingUnknown
          ? "unknown repair usage; no further allowance"
          : overBudget
            ? "reported repair usage exceeded estimated allowance; no further requests"
            : exhausted && (input.hard.length || input.needsContinuation)
              ? input.pricingAvailable === false && input.turns < budget.turns && input.toolCalls < budget.tools
                ? "repair pricing unavailable; cannot establish allowance"
                : "repair budget exhausted"
              : report
                ? "deterministic hard gaps closed; report remaining scope"
                : continuing
                  ? "one bounded local repair cycle"
                  : "repair budget exhausted or usage unavailable"
  return {
    continuing,
    decision: continuing
      ? ("repair" as const)
      : input.hard.length || accountingUnknown || overBudget || !input.observed
        ? ("unverified" as const)
        : ("finished" as const),
    missing: [
      ...new Set([...input.hard, ...input.missing]),
      ...(!input.observed ? ["unverified: host inspection budget exhausted"] : []),
      ...(accountingUnknown ? ["unverified: repair usage unavailable; allowance remains consumed"] : []),
      ...(overBudget ? ["unverified: actual repair usage exceeded admission estimate"] : []),
      ...(!continuing && input.hard.length ? ["unverified: bounded repair ended; " + reason] : []),
    ],
    reason,
    report,
  }
}

export const repairTools = new Set([
  "read",
  "write",
  "edit",
  "apply_patch",
  "bash",
  "bash_job",
  "glob",
  "grep",
  "list",
  "ls",
  "evidence_read",
  "evidence_search",
  "publish_artifact",
])
