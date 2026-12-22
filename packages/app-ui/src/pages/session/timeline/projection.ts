import type { AssistantMessage, Message, Part, SessionStatus, UserMessage } from "@zaovra-ai/sdk/v2"
import { SessionRequest } from "@zaovra-ai/schema/session-request"
import { createMemo, mapArray, type Accessor } from "solid-js"
import { reuseTimelineRows } from "./row-reconciliation"
import { Timeline, TimelineRow } from "./rows"
import {
  activeTurnMessage,
  compareTranscript,
  displayTurnOwners,
  isContinuation,
} from "@zaovra-ai/session-ui/turn-ownership"
import { processMessages } from "./process-messages"
import { quietToolFailures } from "@zaovra-ai/session-ui/tool-recovery"
import { processToolFailures } from "./tool-process"
import { placeToolFailuresAfterAnswer } from "./tool-failure-rows"

export { reuseTimelineRows } from "./row-reconciliation"

const emptyAssistantMessages: AssistantMessage[] = []

// Older timelines and sessions without a delivery receipt can end at a
// normal assistant stop. Use missing output and tool evidence to decide whether to query
// the host. Its receipt determines which checks and requirements are current.
function checkRecorded(part: Part) {
  if (part.type !== "tool" || (part.tool !== "bash" && part.tool !== "bash_job")) return false
  // Preflight failures have no completed check metadata. Ask the host at the
  // durable tail, including for older records with just an input rejection.
  // Only the server can distinguish a bad directory from a denied permission.
  if (part.state.status === "error") return part.tool === "bash" && typeof part.state.input.workdir === "string"
  if (part.state.status !== "completed") return false
  const metadata = part.state.metadata
  const reports =
    Array.isArray(metadata.verifications) && metadata.verifications.length
      ? metadata.verifications
      : [metadata.verification]
  return reports.some(
    (report: unknown) => !!report && typeof report === "object" && "exit" in report && typeof report.exit === "number",
  )
}

// An explicit continuation can retain the previous verification even if
// the new answer only reads files or a duplicate command was blocked.
function continuesTask(part: Part) {
  return part.type === "text" && !part.synthetic && SessionRequest.continuationText(part.text) !== undefined
}

function hasAnswer(part: Part) {
  return part.type === "tool" || part.type === "file" || (part.type === "text" && !part.synthetic && !!part.text.trim())
}

export function createTimelineProjection(input: {
  messages: Accessor<Message[]>
  userMessages: Accessor<UserMessage[]>
  parts: (messageID: string) => Part[]
  status: Accessor<SessionStatus>
  showReasoningSummaries: Accessor<boolean>
  inlineComments: Accessor<boolean>
  historyComplete?: Accessor<boolean>
  stopped?: (messageID: string) => boolean
  pending?: (messageID: string) => boolean
  recoveryID?: Accessor<string | undefined>
}) {
  const messageByID = createMemo(() => new Map(input.messages().map((message) => [message.id, message] as const)))
  const chronologicalMessages = createMemo(() => input.messages().toSorted(compareTranscript))
  const displayTurns = createMemo(() => displayTurnOwners(input.messages(), input.parts))
  const assistantMessagesByParent = createMemo(() => {
    const result = new Map<string, AssistantMessage[]>()
    chronologicalMessages().forEach((message) => {
      if (message.role !== "assistant") return
      const messages = result.get(message.parentID)
      if (messages) {
        messages.push(message)
        return
      }
      result.set(message.parentID, [message])
    })
    return result
  })
  const assistantMessagesByTurn = createMemo(() => {
    const result = new Map<string, AssistantMessage[]>()
    chronologicalMessages().forEach((message) => {
      if (message.role !== "assistant") return
      const owner = displayTurns().get(message.parentID) ?? message.parentID
      const messages = result.get(owner)
      if (messages) {
        messages.push(message)
        return
      }
      result.set(owner, [message])
    })
    return result
  })
  const quietParts = createMemo(() => {
    const result = new Set<string>()
    const parts = Object.fromEntries(input.messages().map((message) => [message.id, input.parts(message.id)]))
    input.messages().forEach((message) => {
      if (message.role !== "assistant") return
      quietToolFailures({
        message,
        messages: input.messages(),
        parts,
        working: input.status().type !== "idle",
        historyComplete: input.historyComplete?.(),
      }).forEach((part) => result.add(part.id))
    })
    return result
  })
  const activeMessageID = createMemo(() =>
    activeTurnMessage(input.messages(), input.parts, input.status(), input.pending),
  )
  const answerMessages = createMemo(() => {
    const result = new Map<string, string>()
    assistantMessagesByTurn().forEach((messages, owner) => {
      const working =
        input.status().type !== "idle" && (displayTurns().get(activeMessageID() ?? "") ?? activeMessageID()) === owner
      const answer = messages.findLast(
        (message) =>
          (working || message.finish !== "tool-calls") &&
          input
            .parts(message.id)
            .some((part) => part.type === "text" && part.text.trim() && !part.metadata?.superseded),
      )
      if (answer) result.set(owner, answer.id)
    })
    return result
  })
  const processParts = createMemo(() => {
    const result = new Set<string>()
    assistantMessagesByTurn().forEach((messages, owner) => {
      const working =
        input.status().type !== "idle" && (displayTurns().get(activeMessageID() ?? "") ?? activeMessageID()) === owner
      processToolFailures(messages, input.parts, working).forEach((id) => result.add(id))
    })
    return result
  })
  const messageRowMemos = createMemo(
    mapArray(input.userMessages, (userMessage, indexAccessor) =>
      createMemo((previous: TimelineRow.TimelineRow[] | undefined) =>
        reuseTimelineRows(
          previous,
          Timeline.constructMessageRows(
            userMessage,
            input.parts,
            assistantMessagesByParent().get(userMessage.id) ?? emptyAssistantMessages,
            indexAccessor(),
            input.showReasoningSummaries(),
            input.status().type,
            activeMessageID() === userMessage.id,
            input.inlineComments(),
            input.stopped?.(userMessage.id) ?? false,
          ),
        ),
      ),
    ),
  )
  const rows = createMemo((previous: TimelineRow.TimelineRow[] | undefined) => {
    const groups = new Map<string, TimelineRow.TimelineRow[]>()
    messageRowMemos().forEach((memo) =>
      memo().forEach((row) => {
        const owner = displayTurns().get(row.userMessageID) ?? row.userMessageID
        const group = groups.get(owner)
        if (group) group.push(row)
        if (!group) groups.set(owner, [row])
      }),
    )
    const recoveryID = input.status().type === "idle" ? input.recoveryID?.() : undefined
    const projected = [...groups]
      .sort(([a], [b]) => {
        const left = messageByID().get(a)
        const right = messageByID().get(b)
        return left && right ? compareTranscript(left, right) : a.localeCompare(b)
      })
      .flatMap(([owner, rows]) => {
        const continuations = rows.flatMap((row) =>
          row._tag === "UserMessage" && isContinuation(input.parts(row.userMessageID)) ? [row.userMessageID] : [],
        )
        const continuationIDs = new Set(continuations)
        const jobs = new Set(
          (assistantMessagesByTurn().get(owner) ?? []).flatMap((message) =>
            input
              .parts(message.id)
              .flatMap((part) =>
                part.type === "tool" &&
                part.tool === "bash" &&
                part.state.status === "completed" &&
                typeof part.state.metadata.job_id === "string"
                  ? [part.state.metadata.job_id]
                  : [],
              ),
          ),
        )
        const notices = continuations.flatMap(input.parts)
        const process = processMessages(notices, jobs)
        const filtered = rows.filter(
          (row) =>
            !(
              (row._tag === "UserMessage" || row._tag === "TurnGap" || row._tag === "CommentStrip") &&
              continuationIDs.has(row.userMessageID)
            ),
        )
        if (process.length)
          filtered.push(new TimelineRow.ProcessMessages({ userMessageID: owner, messageIDs: continuations }))
        const last = assistantMessagesByTurn().get(owner)?.at(-1)
        const working =
          input.status().type !== "idle" && (displayTurns().get(activeMessageID() ?? "") ?? activeMessageID()) === owner
        // A killed process never got to set time.completed. Ask the server
        // for the outcome only at the confirmed tail, even with queued inputs.
        const interrupted = recoveryID && (displayTurns().get(recoveryID) ?? recoveryID) === owner
        // Only the tail can query /outcome. Keep a prior turn's own failed
        // receipt visible after queued work takes over, even across a reload.
        const failedCheck = notices.some(
          (part) =>
            part.type === "text" &&
            part.synthetic &&
            part.metadata?.zaovraTurn === owner &&
            part.metadata.zaovraFailedCheck === true,
        )
        if (interrupted)
          filtered.push(new TimelineRow.Recovery({ userMessageID: owner, messageID: recoveryID, failedCheck }))
        else if (
          !working &&
          last &&
          (failedCheck ||
            (last.id === recoveryID &&
              (last.time.completed === undefined ||
                last.finish === "tool-calls" ||
                (last.finish === "stop" &&
                  (!input.parts(last.id).some(hasAnswer) ||
                    input.parts(last.parentID).some(continuesTask) ||
                    assistantMessagesByTurn()
                      .get(owner)
                      ?.some((message) => input.parts(message.id).some(checkRecorded)))))) ||
            (last.time.completed !== undefined &&
              (last.error || (last.finish && last.finish !== "stop" && last.finish !== "tool-calls"))))
        )
          filtered.push(new TimelineRow.Recovery({ userMessageID: owner, messageID: last.id, failedCheck }))
        return placeToolFailuresAfterAnswer(
          filtered,
          input.parts,
          new Set([...quietParts(), ...processParts()]),
          !working && typeof last?.time.completed === "number" && last.finish !== "tool-calls",
        )
      })
    const headings = new Set(
      projected.flatMap((row) =>
        row._tag === "AssistantHeading" ? [displayTurns().get(row.userMessageID) ?? row.userMessageID] : [],
      ),
    )
    return reuseTimelineRows(
      previous,
      projected.flatMap<TimelineRow.TimelineRow>((row) => {
        if (row._tag === "AssistantHeading")
          return isContinuation(input.parts(row.userMessageID)) &&
            (displayTurns().get(row.userMessageID) ?? row.userMessageID) === row.userMessageID
            ? [row]
            : []
        if (row._tag === "UserMessage" && headings.has(row.userMessageID))
          return [row, new TimelineRow.AssistantHeading({ userMessageID: row.userMessageID })]
        return [row]
      }),
    )
  })
  const rowByKey = createMemo(() => new Map(rows().map((row) => [TimelineRow.key(row), row] as const)))
  const messageRowIndex = createMemo(() => {
    const result = new Map<string, number>()
    rows().forEach((row, index) => {
      if (!("userMessageID" in row) || result.has(row.userMessageID)) return
      result.set(row.userMessageID, index)
    })
    return result
  })
  const messageLastRowIndex = createMemo(() => {
    const result = new Map<string, number>()
    rows().forEach((row, index) => {
      if ("userMessageID" in row) result.set(row.userMessageID, index)
    })
    return result
  })
  const lastAssistantGroupKey = createMemo(() => {
    const result = new Map<string, string>()
    rows().forEach((row) => {
      if (row._tag === "AssistantPart") result.set(row.userMessageID, row.group.key)
    })
    return result
  })

  return {
    activeMessageID,
    chronologicalMessages,
    answerMessages,
    processParts,
    quietParts,
    assistantMessagesByParent,
    assistantMessagesByTurn,
    displayTurns,
    lastAssistantGroupKey,
    messageByID,
    messageRowIndex,
    messageLastRowIndex,
    rowByKey,
    rows,
  }
}
