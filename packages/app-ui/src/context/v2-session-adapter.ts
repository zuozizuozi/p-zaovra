import type {
  Message,
  Part,
  Session,
  SessionMessage,
  SessionMessageAssistantTool,
  SessionInputAdmitted,
  SessionV2Info,
} from "@zaovra-ai/sdk/v2/client"
import { toLegacySessionSummary } from "./global-sync/home-session-index"
import { SessionToolDisposition } from "@zaovra-ai/schema/session-tool-disposition"
import { SessionHostState } from "@zaovra-ai/schema/session-host-state"
import { Schema } from "effect"

export type SessionView = Session & Pick<SessionV2Info, "agent" | "model">

function unavailableBackup(tool: SessionMessageAssistantTool) {
  if (tool.state.status !== "completed") return false
  const output = tool.state.structured
  const backup = output.undoBackup ?? output.backup
  if (backup && typeof backup === "object" && "reversible" in backup && backup.reversible === false) return true
  if (!Array.isArray(output.applied)) return false
  return output.applied.some((item) => {
    if (!item || typeof item !== "object" || !("backup" in item)) return false
    const backup = item.backup
    return !!backup && typeof backup === "object" && "reversible" in backup && backup.reversible === false
  })
}

export function adaptPartID(messageID: string, partID: string) {
  // Provider part IDs such as text-0 are only unique within one message.
  return `${messageID}:${partID}`
}

export function adaptSession(session: SessionV2Info): SessionView {
  return { ...toLegacySessionSummary(session), agent: session.agent, model: session.model }
}

export function adaptSessionInput(
  session: Pick<SessionV2Info, "id" | "agent" | "model">,
  input: Pick<SessionInputAdmitted, "id" | "timeCreated" | "prompt"> & Partial<Pick<SessionInputAdmitted, "delivery">>,
) {
  return {
    message: {
      id: input.id,
      sessionID: session.id,
      role: "user" as const,
      time: { created: input.timeCreated },
      agent: input.prompt.selection?.agent ?? session.agent ?? "build",
      model: {
        providerID: input.prompt.selection?.model.providerID ?? session.model?.providerID ?? "unknown",
        modelID: input.prompt.selection?.model.id ?? session.model?.id ?? "unknown",
        variant: input.prompt.selection ? input.prompt.selection.model.variant : session.model?.variant,
      },
    },
    parts: [
      ...(input.prompt.text
        ? [
            {
              id: `${input.id}:text`,
              sessionID: session.id,
              messageID: input.id,
              type: "text" as const,
              text: input.prompt.invocation ?? input.prompt.text,
              ...(input.prompt.invocation || input.delivery
                ? {
                    metadata: {
                      zaovraDelivery: input.delivery,
                      zaovraRequestText: input.prompt.text,
                      zaovraRequestInvocation: input.prompt.invocation,
                    },
                  }
                : {}),
            },
          ]
        : []),
      ...(input.prompt.files ?? []).map((file, index) => ({
        id: `${input.id}:file:${index}`,
        sessionID: session.id,
        messageID: input.id,
        type: "file" as const,
        mime: file.mime,
        filename: file.name,
        url: file.uri,
      })),
      ...(input.prompt.agents ?? []).map((agent, index) => ({
        id: `${input.id}:agent:${index}`,
        sessionID: session.id,
        messageID: input.id,
        type: "agent" as const,
        name: agent.name,
        source: agent.source
          ? { value: agent.source.text, start: agent.source.start, end: agent.source.end }
          : undefined,
      })),
    ],
  }
}

type Adapted = { message: Message; parts: Part[] }
type Shell = Extract<SessionMessage, { type: "shell" }>
type Synthetic = Extract<SessionMessage, { type: "synthetic" }>

const isHostState = Schema.is(SessionHostState.State)

// A receipt can belong to a continuation of a much earlier request. Bind it
// to the kernel's turn, never to a nearby answer or a model's matching text.
function failedCheck(item: Synthetic) {
  const host = item.host
  if (!item.turn || !host || !isHostState(host) || host.kind !== "delivery") return false
  return (
    host.receipt.decision === "unverified" &&
    host.receipt.missing.some((gap) =>
      /^failed: (?:test|build|lint|typecheck|syntax|smoke|interaction) \(.+\)$/.test(gap),
    )
  )
}

/**
 * Remembers each message's adapted form for as long as the message object itself is unchanged, so
 * following a session re-adapts only what an event touched.
 */
export type AdaptCache = WeakMap<SessionMessage, { key: string; deps: readonly unknown[]; value: Adapted }>

export function adaptSessionMessages(
  session: SessionV2Info,
  messages: SessionMessage[],
  parentID?: string,
  cache?: AdaptCache,
) {
  const result: Adapted[] = []
  const state = { parentID }
  const shells = new Map(messages.flatMap((item) => (item.type === "shell" ? [[item.id, item] as const] : [])))
  const completions = new Map(
    messages.flatMap((item) =>
      item.type === "synthetic" && item.completion ? [[item.completion.jobID, item] as const] : [],
    ),
  )
  // Everything about the session that an adapted message copies.
  const context = JSON.stringify([session.id, session.agent, session.model, session.location])
  // The kernel's creation sequence is the transcript order. Data read from an older kernel has none.
  const ordered = messages.toSorted((a, b) =>
    a.seq !== undefined && b.seq !== undefined
      ? a.seq - b.seq
      : a.time.created - b.time.created || a.id.localeCompare(b.id),
  )

  for (const item of ordered) {
    if (item.type !== "user" && item.type !== "assistant" && item.type !== "synthetic" && item.type !== "shell")
      continue
    if (item.type === "assistant" && !state.parentID && !item.turn) continue
    const parent = item.type === "assistant" ? (state.parentID ?? item.turn) : undefined
    if (item.type !== "assistant") state.parentID = item.id
    // A background command's tool card also shows the state of its job and its completion notice.
    const deps =
      item.type === "assistant"
        ? item.content.flatMap((content) => {
            if (content.type !== "tool" || content.name !== "bash" || content.state.status !== "completed") return []
            const job = String(content.state.structured.job_id ?? "")
            return [shells.get(job), completions.get(job)]
          })
        : []
    const key = `${parent}|${context}`
    const hit = cache?.get(item)
    if (
      hit &&
      hit.key === key &&
      hit.deps.length === deps.length &&
      hit.deps.every((dep, index) => dep === deps[index])
    ) {
      result.push(hit.value)
      continue
    }
    const value = adaptSessionMessage(session, item, parent, shells, completions)
    // Never promote provider metadata to kernel ownership, including on a partial page.
    value.message.turn = item.turn
    value.message.seq = item.seq
    cache?.set(item, { key, deps, value })
    result.push(value)
  }

  return result
}

function adaptSessionMessage(
  session: SessionV2Info,
  item: Extract<SessionMessage, { type: "user" | "assistant" | "synthetic" | "shell" }>,
  parentID: string | undefined,
  shells: ReadonlyMap<string, Shell>,
  completions: ReadonlyMap<string, Synthetic>,
): Adapted {
  if (item.type === "user") {
    return {
      message: {
        id: item.id,
        sessionID: session.id,
        role: "user",
        time: item.time,
        agent: item.selection?.agent ?? session.agent ?? "build",
        model: {
          providerID: item.selection?.model.providerID ?? session.model?.providerID ?? "unknown",
          modelID: item.selection?.model.id ?? session.model?.id ?? "unknown",
          variant: item.selection ? item.selection.model.variant : session.model?.variant,
        },
      },
      parts: [
        ...(item.text
          ? [
              {
                id: `${item.id}:text`,
                sessionID: session.id,
                messageID: item.id,
                type: "text" as const,
                text: item.invocation ?? item.text,
                ...(item.invocation || item.subtask
                  ? {
                      metadata: {
                        zaovraRequestText: item.text,
                        zaovraRequestInvocation: item.invocation,
                        zaovraRequestSubtask: !!item.subtask,
                      },
                    }
                  : {}),
              },
            ]
          : []),
        ...(item.files ?? []).map((file, index) => ({
          id: `${item.id}:file:${index}`,
          sessionID: session.id,
          messageID: item.id,
          type: "file" as const,
          mime: file.mime,
          filename: file.name,
          url: file.uri,
        })),
        ...(item.agents ?? []).map((agent, index) => ({
          id: `${item.id}:agent:${index}`,
          sessionID: session.id,
          messageID: item.id,
          type: "agent" as const,
          name: agent.name,
          source: agent.source
            ? { value: agent.source.text, start: agent.source.start, end: agent.source.end }
            : undefined,
        })),
      ],
    }
  }

  if (item.type === "assistant") {
    return {
      message: {
        id: item.id,
        sessionID: session.id,
        role: "assistant",
        time: item.time,
        error: item.error
          ? item.error.metadata
            ? {
                name: "APIError",
                data: {
                  message: item.error.message,
                  isRetryable: false,
                  statusCode: Number(item.error.metadata.statusCode) || undefined,
                  metadata: item.error.metadata,
                },
              }
            : { name: "UnknownError", data: { message: item.error.message } }
          : undefined,
        parentID: parentID ?? "",
        modelID: item.model.id,
        providerID: item.model.providerID,
        mode: "build",
        agent: item.agent,
        path: { cwd: session.location.directory, root: session.location.directory },
        cost: item.cost ?? 0,
        tokens: item.tokens ?? {
          input: 0,
          output: 0,
          reasoning: 0,
          cache: { read: 0, write: 0 },
        },
        variant: item.model.variant,
        finish: item.finish,
        // Why the step ended early, for the timeline to say more than "interrupted".
        ...(item.termination
          ? {
              structured: {
                zaovraTermination: { category: item.termination.category, source: item.termination.source },
              },
            }
          : {}),
      },
      parts: item.content.flatMap((content): Part[] => {
        if (content.type === "text")
          return [
            {
              id: adaptPartID(item.id, content.id),
              sessionID: session.id,
              messageID: item.id,
              type: "text",
              text: content.superseded ? `[被替代的未完成输出]\n${content.text}` : content.text,
              metadata:
                content.superseded || typeof item.metadata?.responseModel === "string"
                  ? {
                      ...(content.superseded ? { superseded: true } : {}),
                      ...(typeof item.metadata?.responseModel === "string"
                        ? { zaovraResponseModel: item.metadata.responseModel }
                        : {}),
                    }
                  : undefined,
            },
          ]
        if (content.type === "reasoning")
          return [
            {
              id: adaptPartID(item.id, content.id),
              sessionID: session.id,
              messageID: item.id,
              type: "reasoning",
              text: content.superseded ? `[被替代的未完成推理]\n${content.text}` : content.text,
              metadata: { ...content.providerMetadata, ...(content.superseded ? { superseded: true } : {}) },
              time: {
                start: content.time?.created ?? item.time.created,
                end: content.time?.completed,
              },
            },
          ]
        const part = adaptTool(session.id, item.id, content)
        if (part.type === "tool" && part.tool === "bash" && part.state.status === "completed") {
          const job = shells.get(String(part.state.metadata.job_id ?? ""))
          const completion = completions.get(String(part.state.metadata.job_id ?? ""))
          const completed = completion?.completion?.sourceMessageID === item.id ? completion : undefined
          if ((job && (job.origin === "tool" || job.callID === content.id)) || completed) {
            part.state.metadata = {
              ...part.state.metadata,
              zaovraBackgroundState: completed || job?.time.completed !== undefined ? "completed" : "running",
              zaovraBackgroundOutput: job?.output ?? completed?.text,
              zaovraBackgroundCompleted: job?.time.completed ?? completed?.time.created,
            }
          }
        }
        if (
          part.type === "tool" &&
          part.state.status === "completed" &&
          ["write", "edit", "apply_patch", "publish_artifact", "bash"].includes(content.name) &&
          (!item.snapshot?.start ||
            (item.time.completed !== undefined && !item.snapshot.end) ||
            (content.name === "bash" && item.snapshot.start.startsWith("nongit:")) ||
            unavailableBackup(content))
        )
          part.state.metadata = { ...part.state.metadata, zaovraSnapshotUnavailable: true }
        return [part]
      }),
    }
  }

  return {
    message: {
      id: item.id,
      sessionID: session.id,
      role: "user",
      time: { created: item.time.created },
      agent: session.agent ?? "build",
      model: {
        providerID: session.model?.providerID ?? "unknown",
        modelID: session.model?.id ?? "unknown",
        variant: session.model?.variant,
      },
    },
    parts: [
      {
        id: `${item.id}:text`,
        sessionID: session.id,
        messageID: item.id,
        type: "text",
        // Keep the synthetic parent and its verdict, but never render the host's
        // private instructions as job output. Older receipts lacked a host field.
        text:
          item.type === "shell"
            ? `$ ${item.command}\n\n${item.output}`
            : !item.completion && (item.host !== undefined || item.text.startsWith("Delivery contract review: "))
              ? ""
              : item.text,
        synthetic: true,
        metadata: {
          // The user message this record was produced for, as the kernel recorded it.
          ...(item.turn ? { zaovraTurn: item.turn } : {}),
          ...(item.type === "synthetic" && failedCheck(item) ? { zaovraFailedCheck: true } : {}),
          ...(item.type === "synthetic" && item.completion
            ? {
                zaovraSourceMessageID: item.completion.sourceMessageID,
                zaovraCompletionJobID: item.completion.jobID,
              }
            : {}),
          ...(item.type === "shell"
            ? {
                zaovraShellPending: item.time.completed === undefined,
                zaovraShellJobID: item.id,
                zaovraShellCommand: item.command,
                zaovraShellOutput: item.output,
                zaovraShellCompleted: item.time.completed,
              }
            : {}),
        },
      },
    ],
  }
}

/** Unfinished history is not proof that a process is still alive after reconnecting. */
export function hasUnfinishedShell(messages: readonly Message[], parts: Readonly<Record<string, Part[]>>) {
  return messages.some((message) =>
    parts[message.id]?.some((part) => part.type === "text" && part.metadata?.zaovraShellPending === true),
  )
}

function adaptTool(sessionID: string, messageID: string, tool: SessionMessageAssistantTool): Part {
  const disposition = SessionToolDisposition.read(tool.failureDisposition, tool.settledSeq)
  const content = tool.state.status === "pending" ? [] : tool.state.content
  const output = content
    .map((item) => (item.type === "text" ? item.text : `[${item.name ?? item.uri}](${item.uri})`))
    .join("\n\n")
  const rawInput = tool.state.status === "pending" ? {} : tool.state.input
  const rawStructured = withoutDisposition(tool.state.status === "pending" ? {} : tool.state.structured)
  const lsp = rawStructured.lsp
  const diagnostics = lsp && typeof lsp === "object" && "diagnostics" in lsp ? lsp.diagnostics : undefined
  const filePath = rawInput.filePath ?? rawInput.path
  const structured =
    ["write", "edit"].includes(tool.name) &&
    diagnostics &&
    typeof diagnostics === "object" &&
    !Array.isArray(diagnostics)
      ? {
          ...rawStructured,
          diagnostics: {
            ...diagnostics,
            ...(typeof filePath === "string" &&
            typeof rawStructured.target === "string" &&
            rawStructured.target in diagnostics
              ? { [filePath]: diagnostics[rawStructured.target as keyof typeof diagnostics] }
              : {}),
          },
        }
      : rawStructured
  const input = ["read", "write", "edit"].includes(tool.name)
    ? {
        ...rawInput,
        filePath: rawInput.filePath ?? rawInput.path,
        ...(tool.name === "write" && typeof structured.content === "string" ? { content: structured.content } : {}),
      }
    : rawInput
  const metadata =
    tool.name === "task" && typeof structured.task_id === "string"
      ? { ...structured, sessionId: structured.task_id }
      : tool.name === "edit" && Array.isArray(structured.files) && structured.files[0]
        ? { ...structured, filediff: structured.files[0] }
        : tool.name === "apply_patch" && Array.isArray(structured.files)
          ? {
              ...structured,
              ...(Array.isArray(structured.applied)
                ? {
                    diagnostics: Object.fromEntries(
                      structured.applied.flatMap((item: unknown) => {
                        if (
                          !item ||
                          typeof item !== "object" ||
                          !("resource" in item) ||
                          typeof item.resource !== "string" ||
                          !("target" in item) ||
                          typeof item.target !== "string" ||
                          !("lsp" in item) ||
                          !item.lsp ||
                          typeof item.lsp !== "object" ||
                          !("diagnostics" in item.lsp)
                        )
                          return []
                        const diagnostics = item.lsp.diagnostics
                        if (!diagnostics || typeof diagnostics !== "object" || !(item.target in diagnostics)) return []
                        const issues = diagnostics[item.target as keyof typeof diagnostics]
                        return Array.isArray(issues) ? [[item.resource, issues]] : []
                      }),
                    ),
                  }
                : {}),
              files: structured.files.map((file: unknown) => {
                if (!file || typeof file !== "object" || !("file" in file) || typeof file.file !== "string") return file
                const status = "status" in file ? file.status : undefined
                return {
                  ...file,
                  filePath: file.file,
                  relativePath: file.file,
                  type: status === "added" ? "add" : status === "deleted" ? "delete" : "update",
                }
              }),
            }
          : structured
  const state = (() => {
    if (tool.state.status === "pending") return { status: "pending" as const, input, raw: tool.state.input }
    if (tool.state.status === "running")
      return {
        status: "running" as const,
        input,
        title: tool.name,
        metadata,
        time: { start: tool.time.ran ?? tool.time.created },
      }
    if (tool.state.status === "error")
      return {
        status: "error" as const,
        input,
        error: tool.state.error.message,
        metadata: { ...withoutDisposition(tool.state.error.metadata ?? {}), ...metadata },
        time: { start: tool.time.ran ?? tool.time.created, end: tool.time.completed ?? tool.time.created },
      }
    return {
      status: "completed" as const,
      input,
      output,
      title: tool.name,
      metadata: {
        ...metadata,
        ...(tool.state.outputPaths?.length ? { zaovraOutputPaths: tool.state.outputPaths } : {}),
      },
      time: { start: tool.time.ran ?? tool.time.created, end: tool.time.completed ?? tool.time.created },
      attachments: tool.state.attachments?.map((file, index) => ({
        id: `${tool.id}:attachment:${index}`,
        sessionID,
        messageID,
        type: "file" as const,
        mime: file.mime,
        filename: file.name,
        url: file.uri,
      })),
    }
  })()

  return {
    id: adaptPartID(messageID, tool.id),
    sessionID,
    messageID,
    type: "tool",
    callID: tool.id,
    tool: tool.name,
    state,
    ...(Number.isSafeInteger(tool.settledSeq) && tool.settledSeq! >= 0 ? { settledSeq: tool.settledSeq } : {}),
    ...(disposition ? { failureDisposition: disposition } : {}),
    metadata: tool.provider?.resultMetadata ? withoutDisposition(tool.provider.resultMetadata) : undefined,
  }
}

function withoutDisposition(metadata: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(metadata).filter(([key]) => !["failureDisposition", "settledSeq", "settlement"].includes(key)),
  )
}
