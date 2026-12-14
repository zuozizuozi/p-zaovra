import type { AssistantMessage, Message, Part, ToolPart } from "@zaovra-ai/sdk/v2"
import { useI18n } from "@zaovra-ai/ui/context/i18n"
import { renderable, shellOperation } from "@zaovra-ai/session-ui/message-part"
import { toolFailureDisposition } from "@zaovra-ai/session-ui/tool-recovery"
import { Show, createMemo } from "solid-js"
import { turnPartFoldable } from "./turn-part-visibility"

export function hasTurnProcessContent(
  parts: readonly Part[],
  input: {
    answerMessageID?: string
    showReasoning: boolean
    coveredFailure: (partID: string) => boolean
    processes: number
  },
) {
  return (
    input.processes > 0 ||
    parts.some(
      (part) =>
        renderable(part, input.showReasoning) &&
        turnPartFoldable(part, {
          answer: part.messageID === input.answerMessageID,
          coveredFailure: input.coveredFailure(part.id),
        }),
    )
  )
}

export function settledTurnStatus(messages: readonly AssistantMessage[], unresolved: boolean, stopped = false) {
  const last = messages.at(-1)
  if (stopped) return "stopped"
  if (last?.finish === "stopped") return "stopped"
  if (last?.finish === "interrupted" || last?.error?.name === "MessageAbortedError") return "interrupted"
  if (last?.error || unresolved) return "error"
}

export function TurnProcessSummary(props: {
  seconds?: number
  tools: readonly ToolPart[]
  messageByID?: ReadonlyMap<string, Message>
  thoughts?: number
  processes?: number
  status?: ReturnType<typeof settledTurnStatus>
  working?: boolean
  hasContent?: boolean
  folded: boolean
  onToggle: () => void
}) {
  const i18n = useI18n()
  const counts = createMemo(() => {
    const tools = props.tools.filter((part) => !["todowrite", "question"].includes(part.tool))
    const count = { edit: 0, command: 0, job: 0, jobQuery: 0, jobCancel: 0, other: 0, failed: 0, recovered: 0 }
    for (const part of tools) {
      if (part.state.status === "error") {
        count.failed++
        const owner = props.messageByID?.get(part.messageID)
        if (owner?.role === "assistant" && toolFailureDisposition(owner, part)?.status === "recovered")
          count.recovered++
      }
      if (["edit", "write", "apply_patch"].includes(part.tool)) count.edit++
      else count[shellOperation(part) ?? "other"]++
    }
    return [
      [
        props.thoughts && i18n.t("session.process.thought", { count: props.thoughts }),
        count.edit && i18n.t("session.process.edit", { count: count.edit }),
        count.command && i18n.t("session.process.command", { count: count.command }),
        count.jobQuery && i18n.t("session.process.jobQuery", { count: count.jobQuery }),
        count.jobCancel && i18n.t("session.process.jobCancel", { count: count.jobCancel }),
        count.job && i18n.t("session.process.job", { count: count.job }),
        count.other && i18n.t("session.process.other", { count: count.other }),
        props.processes && i18n.t("session.process.record", { count: props.processes }),
      ]
        .filter(Boolean)
        .join(i18n.t("session.process.separator")),
      count.recovered
        ? i18n.t("session.process.recovered", { count: count.failed, recovered: count.recovered })
        : count.failed
          ? i18n.t("session.process.failed", { count: count.failed })
          : "",
    ].join("")
  })
  return (
    <div data-component="turn-process-summary" class="flex h-9 min-w-0 items-center gap-2 text-xs text-text-weak">
      <Show when={!props.working && props.status}>
        {(status) => (
          <span data-slot="turn-terminal-status" class="shrink-0">
            {i18n.t(`session.turn.${status()}`)}
          </span>
        )}
      </Show>
      <Show
        when={props.hasContent ?? !!counts()}
        fallback={
          <Show when={props.seconds !== undefined}>
            <span>{i18n.t("session.turn.duration", { seconds: props.seconds! })}</span>
          </Show>
        }
      >
        <button
          type="button"
          class="flex h-9 min-w-0 items-center gap-2 text-left"
          aria-expanded={!props.folded}
          onClick={props.onToggle}
        >
          <Show when={counts()}>
            <span
              data-slot="process-counts"
              class="min-w-0 truncate"
              style={{ "font-variant-numeric": "tabular-nums" }}
            >
              {counts()}
            </span>
          </Show>
          <span class="shrink-0">
            {props.seconds === undefined
              ? counts()
                ? ""
                : i18n.t("session.process.details")
              : i18n.t("session.turn.duration", { seconds: props.seconds })}
          </span>
          <span aria-hidden="true" class="shrink-0">
            {props.folded ? "⌄" : "⌃"}
          </span>
        </button>
      </Show>
    </div>
  )
}
