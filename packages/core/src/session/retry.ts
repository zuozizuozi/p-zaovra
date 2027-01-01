export * as SessionRetry from "./retry"

import { LLMError } from "@zaovra-ai/llm"

export const invalidRequestMessage =
  "服务无法处理这次请求。可新建对话或切换模型后继续；若仍失败，请通过“反馈这个问题”提交错误信息。"

export const uncertainMessage = "无法确认模型请求是否完成，可能已计费。已停止自动重发，请核对结果后再决定是否继续。"

export type Input = {
  error: LLMError
  attempt: number
  repeated?: number
  committed: boolean
  operations: "settled" | "unknown"
  responseStarted?: boolean
  retryForbidden?: boolean
  /** This attempt durably added a tool result, so the next turn can consume it instead of replaying the prompt. */
  newToolResult?: boolean
  remainingMs?: number
  cancelled: boolean
}

/** Automatic retries of a transient failure in a session with no wall-clock budget: about five minutes. */
export const interactiveAttempts = 8

/** A gateway timeout or generic server error does not establish whether upstream work ran. */
export function rejected(reason: LLMError["reason"] | undefined, status?: number) {
  if (!reason) return status === 429 || status === 503 || status === 529
  return reason._tag === "RateLimit" || (reason._tag === "ProviderInternal" && [503, 529].includes(reason.status))
}

/** Recovery is session-owned; a timeout alone is not evidence of a transient connection failure. */
export function decide(input: Input) {
  if (input.cancelled) return { action: "stop" as const, category: "cancelled", message: "已停止重试。" }
  if (input.remainingMs !== undefined && input.remainingMs <= 0)
    return { action: "stop" as const, category: "budget", message: "墙钟预算已到期，已停止重试。" }
  if (input.operations === "unknown")
    return {
      action: "stop" as const,
      category: "operation",
      message: "工具效果不确定，已停止自动重试；请核对现场后继续。",
    }
  const reason = input.error.reason
  if (reason._tag === "Transport" && reason.kind === "ProgressTimeout")
    return {
      action: "stop" as const,
      category: "timeout",
      message: "模型长时间没有返回数据。" + uncertainMessage,
    }
  const permanent: Record<string, string> = {
    QuotaExceeded: "额度或余额不足，请检查套餐或切换提供商后继续。",
    Authentication: "鉴权或权限失败，请检查密钥和访问权限后继续。",
    InvalidRequest: invalidRequestMessage,
    NoRoute: "模型线路不可用，请修正配置后继续。",
    ContentPolicy: "内容被提供商过滤，请调整请求后继续。",
  }
  if (permanent[reason._tag]) return { action: "stop" as const, category: reason._tag, message: permanent[reason._tag] }
  // A reset before response headers can still mean the entire POST reached the
  // provider. Only failures known to precede delivery are safe to replay.
  const notConnected =
    reason._tag === "Transport" &&
    reason.diagnostics?.phase === "request" &&
    (reason.kind === "TransportError" || reason.kind === undefined) &&
    ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(
      reason.diagnostics.causeCode ?? "",
    )
  const continuation =
    input.newToolResult && (notConnected || (reason._tag === "Transport" && reason.kind === "StreamReadError"))
  if (!continuation && (input.responseStarted || (!notConnected && !rejected(reason))))
    return { action: "stop" as const, category: "request-unknown", message: uncertainMessage }
  if (input.retryForbidden)
    return { action: "stop" as const, category: "no-retry", message: "模型服务已明确要求不要重试，本次执行已停止。" }
  if (reason._tag === "ProviderInternal" && (input.repeated ?? 0) >= 3)
    return {
      action: "stop" as const,
      category: "environment",
      message: "同类错误已探测三次，等待环境或请求修正；可核对原因后继续。",
    }
  // Without a wall-clock budget nothing else ends the loop: an unreachable service would be
  // retried every minute until the user noticed. A budgeted run is bounded by that budget.
  if (input.remainingMs === undefined && input.attempt >= interactiveAttempts)
    return {
      action: "stop" as const,
      category: "network",
      message: `连续 ${interactiveAttempts} 次重试仍未成功，已停止自动重试。请检查网络或模型服务后发送“继续”。`,
    }
  const delayMs = Math.max(
    [5_000, 10_000, 20_000, 40_000, 60_000][Math.min(input.attempt, 4)],
    input.error.retryAfterMs ?? 0,
  )
  if (input.remainingMs !== undefined && delayMs >= input.remainingMs)
    return { action: "stop" as const, category: "budget", message: "下次重试超过剩余墙钟预算，已按预算停止。" }
  if (input.error.retryAfterMs !== undefined && !input.error.retryable)
    return {
      action: "stop" as const,
      category: "no-retry",
      message: "服务要求的等待时间过长，已停止自动重试。请稍后再试。",
    }
  return { action: "retry" as const, category: reason._tag, delayMs, committed: input.committed }
}
