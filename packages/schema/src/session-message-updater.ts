import { castDraft, produce, type WritableDraft } from "immer"
import { Effect } from "effect"
import { SessionEvent } from "./session-event"
import { SessionToolDisposition } from "./session-tool-disposition"
import { SessionMessage } from "./session-message"

export type MemoryState = {
  messages: SessionMessage.Message[]
}

export interface Adapter {
  /** Failed rows in one authoritative turn; omit the turn only for structural reverts. */
  readonly getFailedAssistants: (turn?: SessionMessage.ID) => Effect.Effect<SessionMessage.Assistant[]>
  /** The turn of the newest message, which the next non-user message continues. */
  readonly getTurn: () => Effect.Effect<SessionMessage.ID | undefined>
  /** The turn a given message belongs to. A user message is its own turn, recorded or not. */
  readonly getTurnOf: (messageID: SessionMessage.ID) => Effect.Effect<SessionMessage.ID | undefined>
  readonly getCurrentAssistant: () => Effect.Effect<SessionMessage.Assistant | undefined>
  readonly getAssistant: (messageID: SessionMessage.ID) => Effect.Effect<SessionMessage.Assistant | undefined>
  readonly getCurrentShell: (callID: string) => Effect.Effect<SessionMessage.Shell | undefined>
  readonly updateAssistant: (assistant: SessionMessage.Assistant) => Effect.Effect<void>
  readonly updateShell: (shell: SessionMessage.Shell) => Effect.Effect<void>
  readonly appendMessage: (message: SessionMessage.Message) => Effect.Effect<void>
}

export function memory(state: MemoryState): Adapter {
  const assistantIndex = (messageID: SessionMessage.ID) =>
    state.messages.findLastIndex((message) => message.id === messageID)
  // A newer turn supersedes stale incomplete rows; never resume an older assistant projection.
  const latestAssistantIndex = () => state.messages.findLastIndex((message) => message.type === "assistant")
  const activeShellIndex = (callID: string) =>
    state.messages.findLastIndex((message) => message.type === "shell" && message.callID === callID)

  return {
    getFailedAssistants(turn) {
      return Effect.sync(() =>
        state.messages.filter(
          (message): message is SessionMessage.Assistant =>
            message.type === "assistant" &&
            (turn === undefined || message.turn === turn) &&
            message.content.some((part) => part.type === "tool" && part.state.status === "error"),
        ),
      )
    },
    getTurn() {
      return Effect.sync(() => state.messages.at(-1)?.turn)
    },
    getTurnOf(messageID) {
      return Effect.sync(() => {
        const message = state.messages.findLast((item) => item.id === messageID)
        return message?.turn ?? (message?.type === "user" ? message.id : undefined)
      })
    },
    getCurrentAssistant() {
      return Effect.sync(() => {
        const index = latestAssistantIndex()
        if (index < 0) return
        const assistant = state.messages[index]
        return assistant?.type === "assistant" && !assistant.time.completed ? assistant : undefined
      })
    },
    getAssistant(messageID) {
      return Effect.sync(() => {
        const index = assistantIndex(messageID)
        if (index < 0) return
        const assistant = state.messages[index]
        return assistant?.type === "assistant" ? assistant : undefined
      })
    },
    getCurrentShell(callID) {
      return Effect.sync(() => {
        const index = activeShellIndex(callID)
        if (index < 0) return
        const shell = state.messages[index]
        return shell?.type === "shell" ? shell : undefined
      })
    },
    updateAssistant(assistant) {
      return Effect.sync(() => {
        const index = assistantIndex(assistant.id)
        if (index < 0) return
        const current = state.messages[index]
        if (current?.type !== "assistant") return
        state.messages[index] = assistant
      })
    },
    updateShell(shell) {
      return Effect.sync(() => {
        const index = activeShellIndex(shell.callID)
        if (index < 0) return
        const current = state.messages[index]
        if (current?.type !== "shell") return
        state.messages[index] = shell
      })
    },
    appendMessage(message) {
      return Effect.sync(() => {
        state.messages.push(message)
      })
    },
  }
}

function project(source: Adapter, event: SessionEvent.Event) {
  // Every new message records where it sits in the transcript and which user message it belongs to.
  // A user message starts its own turn; a background completion returns to the turn of the message
  // it names as its source (the task it reports on); anything else continues the turn of the
  // message before it.
  const adapter: Adapter = {
    ...source,
    appendMessage: (message) =>
      Effect.gen(function* () {
        const launched =
          message.type === "synthetic" && message.completion
            ? ((event.type === "session.next.prompted" ? event.data.turn : undefined) ??
              (yield* source.getTurnOf(message.completion.sourceMessageID)))
            : undefined
        const turn = message.type === "user" ? message.id : (launched ?? (yield* source.getTurn()))
        yield* source.appendMessage({
          ...message,
          ...(event.durable ? { seq: event.durable.seq } : {}),
          ...(turn ? { turn } : {}),
        })
      }),
  }
  type DraftAssistant = WritableDraft<SessionMessage.Assistant>
  type DraftTool = WritableDraft<SessionMessage.AssistantTool>
  type DraftText = WritableDraft<SessionMessage.AssistantText>
  type DraftReasoning = WritableDraft<SessionMessage.AssistantReasoning>

  const latestTool = (assistant: DraftAssistant | undefined, callID?: string) =>
    assistant?.content.findLast(
      (item): item is DraftTool => item.type === "tool" && (callID === undefined || item.id === callID),
    )

  const latestText = (assistant: DraftAssistant | undefined, textID: string) =>
    assistant?.content.findLast((item): item is DraftText => item.type === "text" && item.id === textID)

  const latestReasoning = (assistant: DraftAssistant | undefined, reasoningID: string) =>
    assistant?.content.findLast((item): item is DraftReasoning => item.type === "reasoning" && item.id === reasoningID)

  const updateOwnedAssistant = (messageID: SessionMessage.ID, recipe: (draft: DraftAssistant) => void) =>
    Effect.gen(function* () {
      const assistant = yield* adapter.getAssistant(messageID)
      if (assistant) yield* adapter.updateAssistant(produce(assistant, recipe))
    })

  return Effect.gen(function* () {
    yield* SessionEvent.All.match(event, {
      "session.next.created": () => Effect.void,
      "session.next.agent.switched": (event) => {
        return adapter.appendMessage(
          SessionMessage.AgentSwitched.make({
            id: event.data.messageID,
            type: "agent-switched",
            metadata: event.metadata,
            agent: event.data.agent,
            time: { created: event.data.timestamp },
          }),
        )
      },
      "session.next.model.switched": (event) => {
        return adapter.appendMessage(
          SessionMessage.ModelSwitched.make({
            id: event.data.messageID,
            type: "model-switched",
            metadata: event.metadata,
            model: event.data.model,
            time: { created: event.data.timestamp },
          }),
        )
      },
      "session.next.moved": () => Effect.void,
      "session.next.updated": () => Effect.void,
      "session.next.deleted": () => Effect.void,
      "session.next.prompted": (event) => {
        if (event.data.completion)
          return adapter.appendMessage(
            SessionMessage.Synthetic.make({
              id: event.data.messageID,
              sessionID: event.data.sessionID,
              type: "synthetic",
              text: event.data.prompt.text,
              completion: event.data.completion,
              time: { created: event.data.timestamp },
            }),
          )
        return adapter.appendMessage(
          SessionMessage.User.make({
            id: event.data.messageID,
            type: "user",
            metadata: event.metadata,
            text: event.data.prompt.text,
            executionContract: event.data.prompt.executionContract,
            runPolicy: event.data.prompt.runPolicy,
            invocation: event.data.prompt.invocation,
            files: event.data.prompt.files,
            agents: event.data.prompt.agents,
            selection: event.data.prompt.selection,
            subtask: event.data.prompt.subtask,
            time: {
              created: event.data.timestamp,
              ...(event.data.promotedAt ? { promoted: event.data.promotedAt } : {}),
            },
          }),
        )
      },
      "session.next.prompt.admitted": () => Effect.void,
      "session.next.prompt.cancelled": () => Effect.void,
      "session.next.context.updated": (event) =>
        adapter.appendMessage(
          SessionMessage.System.make({
            id: event.data.messageID,
            type: "system",
            text: event.data.text,
            host: event.data.host,
            time: { created: event.data.timestamp },
          }),
        ),
      "session.next.synthetic": (event) => {
        return adapter.appendMessage(
          SessionMessage.Synthetic.make({
            sessionID: event.data.sessionID,
            text: event.data.text,
            host: event.data.host,
            recovery: event.data.recovery,
            id: event.data.messageID,
            type: "synthetic",
            time: { created: event.data.timestamp },
          }),
        )
      },
      "session.next.shell.started": (event) => {
        return adapter.appendMessage(
          SessionMessage.Shell.make({
            id: event.data.messageID,
            type: "shell",
            metadata: event.metadata,
            callID: event.data.callID,
            command: event.data.command,
            ...(event.data.origin === undefined ? {} : { origin: event.data.origin }),
            output: "",
            time: { created: event.data.timestamp },
          }),
        )
      },
      "session.next.shell.ended": (event) => {
        return Effect.gen(function* () {
          const currentShell = yield* adapter.getCurrentShell(event.data.callID)
          if (currentShell) {
            yield* adapter.updateShell({
              ...currentShell,
              output: event.data.output,
              executionRecord: event.data.executionRecord,
              checks: event.data.checks,
              time: { ...currentShell.time, completed: event.data.timestamp },
            })
          }
        })
      },
      "session.next.step.started": (event) => {
        return Effect.gen(function* () {
          const currentAssistant = yield* adapter.getCurrentAssistant()
          if (currentAssistant) {
            yield* adapter.updateAssistant(
              produce(currentAssistant, (draft) => {
                draft.time.completed = event.data.timestamp
              }),
            )
          }
          yield* adapter.appendMessage(
            SessionMessage.Assistant.make({
              id: event.data.assistantMessageID,
              type: "assistant",
              agent: event.data.agent,
              model: event.data.model,
              inputSequence: event.data.inputSequence,
              contextEpoch: event.data.contextEpoch,
              ...(event.data.verificationEnabled === undefined
                ? {}
                : { metadata: { verificationEnabled: event.data.verificationEnabled } }),
              time: { created: event.data.timestamp },
              content: [],
              snapshot: event.data.snapshot ? { start: event.data.snapshot } : undefined,
            }),
          )
        })
      },
      "session.next.step.ended": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          draft.time.completed = event.data.timestamp
          draft.finish = event.data.finish
          if (event.data.responseModel) draft.metadata = { ...draft.metadata, responseModel: event.data.responseModel }
          if (event.data.termination) draft.termination = event.data.termination
          if (event.data.error) draft.error = event.data.error
          draft.cost = event.data.cost
          draft.tokens = event.data.tokens
          if (event.data.snapshot || event.data.files)
            draft.snapshot = {
              ...draft.snapshot,
              end: event.data.snapshot,
              files: event.data.files ? Array.from(event.data.files) : undefined,
            }
        })
      },
      "session.next.step.failed": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          draft.time.completed = event.data.timestamp
          draft.finish = "error"
          draft.error = event.data.error
          if (event.data.termination) draft.termination = event.data.termination
        })
      },
      "session.next.text.started": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          draft.content.push(
            castDraft(SessionMessage.AssistantText.make({ type: "text", id: event.data.textID, text: "" })),
          )
        })
      },
      "session.next.text.delta": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestText(draft, event.data.textID)
          if (match) match.text += event.data.delta
        })
      },
      "session.next.text.ended": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestText(draft, event.data.textID)
          if (match) {
            match.text = event.data.text
            if (event.data.superseded) match.superseded = true
          }
        })
      },
      "session.next.tool.disposition": (event) =>
        Effect.forEach(
          event.data.reports,
          (report) =>
            updateOwnedAssistant(SessionMessage.ID.make(report.assistantMessageID), (draft) => {
              const tool = latestTool(draft, report.callID)
              const current = SessionToolDisposition.read(tool?.failureDisposition)
              if (
                !event.durable ||
                event.durable.seq <= report.basisSeq ||
                !SessionToolDisposition.read(report, tool?.settledSeq) ||
                (report.evidence && tool?.settledSeq === undefined) ||
                !tool ||
                tool.state.status !== "error" ||
                !current ||
                report.sessionID !== event.data.sessionID ||
                report.turnID !== draft.turn ||
                report.assistantMessageID !== draft.id ||
                current.sessionID !== report.sessionID ||
                current.assistantMessageID !== report.assistantMessageID ||
                current.turnID !== report.turnID ||
                current.callID !== report.callID ||
                current.basisSeq !== report.basisSeq ||
                (draft.seq ?? -1) < 0
              )
                return
              tool.failureDisposition = castDraft(report)
            }),
          { discard: true },
        ),
      "session.next.tool.input.started": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          draft.content.push(
            castDraft(
              SessionMessage.AssistantTool.make({
                type: "tool",
                id: event.data.callID,
                name: event.data.name,
                time: { created: event.data.timestamp },
                state: SessionMessage.ToolStatePending.make({ status: "pending", input: "" }),
              }),
            ),
          )
        })
      },
      "session.next.tool.input.delta": () => Effect.void,
      "session.next.tool.input.ended": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestTool(draft, event.data.callID)
          if (match && match.state.status === "pending") match.state.input = event.data.text
        })
      },
      "session.next.tool.called": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestTool(draft, event.data.callID)
          if (match) {
            match.provider = event.data.provider
            match.time.ran = event.data.timestamp
            match.state = castDraft(
              SessionMessage.ToolStateRunning.make({
                status: "running",
                input: event.data.input,
                structured: {},
                content: [],
              }),
            )
          }
        })
      },
      "session.next.tool.progress": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestTool(draft, event.data.callID)
          if (match && match.state.status === "running") {
            match.state.structured = event.data.structured
            match.state.content = [...event.data.content]
          }
        })
      },
      "session.next.tool.success": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestTool(draft, event.data.callID)
          if (match && match.state.status === "running") {
            match.provider = {
              executed: event.data.provider.executed || match.provider?.executed === true,
              metadata: match.provider?.metadata,
              resultMetadata: event.data.provider.metadata,
            }
            match.time.completed = event.data.timestamp
            if (event.durable) match.settledSeq = event.durable.seq
            match.state = castDraft(
              SessionMessage.ToolStateCompleted.make({
                status: "completed",
                input: match.state.input,
                structured: event.data.structured,
                content: [...event.data.content],
                outputPaths: event.data.outputPaths ? [...event.data.outputPaths] : [],
                result: event.data.result,
              }),
            )
          }
        })
      },
      "session.next.tool.failed": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestTool(draft, event.data.callID)
          if (match && (match.state.status === "pending" || match.state.status === "running")) {
            match.provider = {
              executed: event.data.provider.executed || match.provider?.executed === true,
              metadata: match.provider?.metadata,
              resultMetadata: event.data.provider.metadata,
            }
            match.time.completed = event.data.timestamp
            if (event.durable) match.settledSeq = event.durable.seq
            if (event.data.settlement) match.settlement = event.data.settlement
            match.state = castDraft(
              SessionMessage.ToolStateError.make({
                status: "error",
                error: event.data.error,
                input: typeof match.state.input === "string" ? {} : match.state.input,
                structured: match.state.status === "running" ? match.state.structured : {},
                content: match.state.status === "running" ? match.state.content : [],
                result: event.data.result,
              }),
            )
          }
        })
      },
      "session.next.reasoning.started": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          draft.content.push(
            castDraft(
              SessionMessage.AssistantReasoning.make({
                type: "reasoning",
                id: event.data.reasoningID,
                text: "",
                providerMetadata: event.data.providerMetadata,
                time: { created: event.data.timestamp },
              }),
            ),
          )
        })
      },
      "session.next.reasoning.delta": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestReasoning(draft, event.data.reasoningID)
          if (match) match.text += event.data.delta
        })
      },
      "session.next.reasoning.ended": (event) => {
        return updateOwnedAssistant(event.data.assistantMessageID, (draft) => {
          const match = latestReasoning(draft, event.data.reasoningID)
          if (match) {
            match.text = event.data.text
            if (event.data.superseded) {
              match.superseded = true
              delete match.providerMetadata
            }
            match.time = {
              created: match.time?.created ?? event.data.timestamp,
              completed: match.time?.completed ?? event.data.timestamp,
            }
            if (!event.data.superseded && event.data.providerMetadata !== undefined)
              match.providerMetadata = event.data.providerMetadata
          }
        })
      },
      "session.next.retried": () => Effect.void,
      "session.next.compaction.started": () => Effect.void,
      "session.next.compaction.delta": () => Effect.void,
      "session.next.compaction.ended": (event) => {
        return adapter.appendMessage(
          SessionMessage.Compaction.make({
            id: event.data.messageID,
            type: "compaction",
            metadata: event.metadata,
            reason: event.data.reason,
            summary: event.data.text,
            recent: event.data.recent,
            time: { created: event.data.timestamp },
          }),
        )
      },
      "session.next.compaction.failed": () => Effect.void,
      "session.next.revert.staged": () => Effect.void,
      "session.next.revert.cleared": () => Effect.void,
      "session.next.revert.committed": () => Effect.void,
    })
  })
}

export * as SessionMessageUpdater from "./session-message-updater"

// Invalidation is projection only. Business conclusions come from Core after the source commit.
const invalidates = new Set<string>([
  "session.next.step.started",
  "session.next.step.ended",
  "session.next.step.failed",
  "session.next.tool.input.started",
  "session.next.tool.input.ended",
  "session.next.tool.called",
  "session.next.tool.success",
  "session.next.tool.failed",
  "session.next.text.ended",
  "session.next.shell.ended",
  "session.next.prompted",
  "session.next.context.updated",
  "session.next.revert.staged",
  "session.next.revert.cleared",
  "session.next.revert.committed",
])

export function update(source: Adapter, event: SessionEvent.Event) {
  return Effect.gen(function* () {
    yield* project(source, event)
    if (!event.durable || !invalidates.has(event.type)) return
    const turn =
      "assistantMessageID" in event.data
        ? yield* source.getTurnOf(event.data.assistantMessageID)
        : event.type === "session.next.shell.ended"
          ? (yield* source.getCurrentShell(event.data.callID))?.turn
          : "messageID" in event.data
            ? yield* source.getTurnOf(event.data.messageID)
            : yield* source.getTurn()
    const reverting = event.type.startsWith("session.next.revert.")
    if (!turn && !reverting) return
    const failed = yield* source.getFailedAssistants(reverting ? undefined : turn)
    for (const message of failed) {
      if (!message.turn || (!event.type.startsWith("session.next.revert.") && message.turn !== turn)) continue
      yield* source.updateAssistant(
        produce(message, (draft) => {
          for (const tool of draft.content) {
            if (tool.type !== "tool" || tool.state.status !== "error") continue
            const current = SessionToolDisposition.read(tool.failureDisposition)
            if (
              current &&
              current.sessionID === event.data.sessionID &&
              current.assistantMessageID === message.id &&
              current.turnID === message.turn &&
              current.callID === tool.id &&
              current.basisSeq >= event.durable!.seq
            )
              continue
            tool.failureDisposition = {
              version: 1,
              sessionID: event.data.sessionID,
              turnID: message.turn!,
              assistantMessageID: message.id,
              callID: tool.id,
              basisSeq: event.durable!.seq,
              status: "unknown",
              reason: "invalidated",
            }
          }
        }),
      )
    }
  })
}
