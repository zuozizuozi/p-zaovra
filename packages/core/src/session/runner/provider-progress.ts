import type { Stream } from "effect"
import { LLMError, TransportReason } from "@zaovra-ai/llm"
import { RequestExecutor } from "@zaovra-ai/llm/route"

/** Bound silent requests for both streaming and buffered HTTP transports. */
export function providerProgress<A, E, R>(stream: Stream.Stream<A, E, R>, timeoutMs = 180_000, firstMs?: number) {
  return RequestExecutor.withPullTimeout(
    stream,
    timeoutMs,
    firstMs,
    (ms) =>
      new LLMError({
        module: "SessionRunner",
        method: "stream",
        reason: new TransportReason({
          kind: "ProgressTimeout",
          message: `模型连接连续 ${ms / 1000} 秒没有有效事件；请求已停止。可检查模型服务状态后重新发送。`,
        }),
      }),
  )
}
