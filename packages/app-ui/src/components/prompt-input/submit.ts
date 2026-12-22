import { submissions } from "@/measurement"
import type { Message, Session, SessionInputAdmitted, CommandView } from "@zaovra-ai/sdk/v2/client"
import { openFeedbackSlash } from "@/feedback"
import { showToast } from "@/utils/toast"
import { base64Encode } from "@zaovra-ai/core/util/encode"
import { Binary } from "@zaovra-ai/core/util/binary"
import { useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { batch, startTransition, type Accessor } from "solid-js"
import { useTabs } from "@/context/tabs"
import { useServerSync, type ServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useLocal, type ModelSelection } from "@/context/local"
import { useModels } from "@/context/models"
import { usePermission } from "@/context/permission"
import { type ContextItem, type ImageAttachmentPart, type Prompt, type usePrompt } from "@/context/prompt"
import { useSDK, type DirectorySDK } from "@/context/sdk"
import { useSync, type DirectorySync } from "@/context/sync"
import { Identifier } from "@/utils/id"
import { Worktree as WorktreeState } from "@/utils/worktree"
import { buildRequestParts } from "./build-request-parts"
import { setCursorPosition } from "./editor-dom"
import { ScopedKey } from "@/utils/server-scope"
import { pathKey } from "@/utils/path-key"
import { createPromptSubmissionState } from "./submission-state"
import { toLegacySessionSummary } from "@/context/global-sync/home-session-index"
import { adaptSessionInput } from "@/context/v2-session-adapter"

type PendingPrompt = {
  abort: AbortController
  cleanup: VoidFunction
}

const pending = new Map<string, PendingPrompt>()
const interruptions = new Map<string, Promise<void>>()
const submitting = new Set<string>()

class CancelledFollowupInput extends Error {
  constructor() {
    super("This queued input has already been cancelled.")
  }
}

export type FollowupDraft = {
  resolvedCommand?: CommandView
  admission?: SessionInputAdmitted["prompt"]
  subtask?: SessionInputAdmitted["prompt"]["subtask"]
  sessionID: string
  sessionDirectory: string
  prompt: Prompt
  context: (ContextItem & { key: string })[]
  agent: string
  model: { providerID: string; modelID: string }
  variant?: string
}

type FollowupSendInput = {
  measurementRevision?: number
  client: DirectorySDK["client"]
  serverSync: ServerSync
  sync: DirectorySync
  draft: FollowupDraft
  messageID?: string
  delivery?: "steer" | "queue"
  resume?: boolean
  optimisticBusy?: boolean
  before?: () => Promise<boolean> | boolean
}

const draftText = (prompt: Prompt) => prompt.map((part) => ("content" in part ? part.content : "")).join("")

const draftImages = (prompt: Prompt) => prompt.filter((part): part is ImageAttachmentPart => part.type === "image")

export function expandCommandTemplate(template: string, argumentsText: string) {
  const args = (argumentsText.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []).map((arg) =>
    arg.replace(/^(['"])(.*)\1$/, "$2"),
  )
  const placeholders = template.match(/\$[1-9][0-9]*/g) ?? []
  const last = Math.max(0, ...placeholders.map((item) => Number(item.slice(1))))
  const withPositionals = template.replaceAll(/\$([1-9][0-9]*)/g, (_item, index: string) => {
    const position = Number(index)
    if (position > args.length) return ""
    if (position === last) return args.slice(position - 1).join(" ")
    return args[position - 1] ?? ""
  })
  const expanded = withPositionals.replaceAll("$ARGUMENTS", argumentsText)
  if (placeholders.length > 0 || template.includes("$ARGUMENTS") || !argumentsText.trim()) return expanded.trim()
  return `${expanded}\n\n${argumentsText}`.trim()
}

const commandPrompt = (prompt: Prompt, template: string, argumentsText: string, rendered = false): Prompt => {
  const content = rendered ? template : expandCommandTemplate(template, argumentsText)
  return [{ type: "text", content, start: 0, end: content.length }, ...prompt.filter((part) => part.type !== "text")]
}

const toV2Prompt = (parts: ReturnType<typeof buildRequestParts>["requestParts"]) => ({
  text: parts.flatMap((part) => (part.type === "text" && part.text.trim() ? [part.text] : [])).join("\n\n"),
  files: parts.flatMap((part) => {
    if (part.type !== "file") return []
    const text = part.source?.text
    return [
      {
        uri: part.url,
        mime: part.mime,
        name: part.filename,
        source: text ? { text: text.value, start: text.start, end: text.end } : undefined,
      },
    ]
  }),
  agents: parts.flatMap((part) =>
    part.type === "agent"
      ? [
          {
            name: part.name,
            source: part.source
              ? { text: part.source.value, start: part.source.start, end: part.source.end }
              : undefined,
          },
        ]
      : [],
  ),
})

export function prepareFollowupDraft(input: Pick<FollowupSendInput, "draft" | "sync">): FollowupDraft {
  if (input.draft.admission) return input.draft
  const originalText = draftText(input.draft.prompt)
  const invocation = originalText.match(/^\/(\S+)(?:\s+([\s\S]*))?$/)
  const command =
    input.draft.resolvedCommand ??
    (invocation ? input.sync.data.command.find((item) => item.name === invocation[1]) : undefined)
  if (command && (command.source === "skill" || command.source === "mcp") && !input.draft.resolvedCommand)
    throw new Error(`Resolve /${command.name} before preparing its admission.`)
  const prompt = command
    ? commandPrompt(input.draft.prompt, command.template, invocation?.[2] ?? "", !!input.draft.resolvedCommand)
    : input.draft.prompt
  const agent = command?.agent ?? input.draft.agent
  const separator = command?.model?.indexOf("/") ?? -1
  if (command?.model && (separator < 1 || separator === command.model.length - 1))
    throw new Error(`Invalid model configured for /${command.name}`)
  const model = command?.model
    ? { providerID: command.model.slice(0, separator), modelID: command.model.slice(separator + 1) }
    : input.draft.model
  const variant = command?.model ? command.variant : input.draft.variant
  const subtask = command?.subtask
    ? { command: command.name, agent, model: { id: model.modelID, providerID: model.providerID, variant } }
    : input.draft.subtask
  const selection = subtask
    ? {
        agent: input.draft.agent,
        model: {
          id: input.draft.model.modelID,
          providerID: input.draft.model.providerID,
          variant: input.draft.variant,
        },
      }
    : { agent, model: { id: model.modelID, providerID: model.providerID, variant } }
  const text = draftText(prompt)
  const images = draftImages(prompt)
  const { requestParts } = buildRequestParts({
    prompt,
    context: input.draft.context,
    images,
    text,
    sessionID: input.draft.sessionID,
    messageID: "",
    sessionDirectory: input.draft.sessionDirectory,
  })
  return {
    ...input.draft,
    admission: { ...toV2Prompt(requestParts), invocation: command ? originalText : undefined, selection, subtask },
  }
}

export async function resolveSlashCommand(input: {
  client: DirectorySDK["client"]
  sync: DirectorySync
  prompt: Prompt
  directory: string
  agent: string
}) {
  const invocation = draftText(input.prompt).match(/^\/(\S+)(?:\s+([\s\S]*))?$/)
  const command =
    invocation &&
    (input.sync.data.command.find((item) => item.name === invocation[1]) ??
      (/^(skill|mcp):/.test(invocation[1]!)
        ? {
            name: invocation[1]!,
            source: invocation[1]!.startsWith("skill:") ? ("skill" as const) : ("mcp" as const),
            template: "",
            hints: [],
          }
        : undefined))
  if (!command || (command.source !== "skill" && command.source !== "mcp")) return
  const rendered = await input.client.v2.command.render(
    {
      name: command.name,
      arguments: invocation?.[2] ?? "",
      agent: input.agent,
      location: { directory: input.directory },
    },
    { throwOnError: true },
  )
  return { ...command, template: rendered.data.data.template }
}

export async function sendFollowupDraft(input: FollowupSendInput) {
  const revision = input.measurementRevision ?? submissions.capture()
  const draft =
    input.draft.admission || input.draft.resolvedCommand
      ? input.draft
      : {
          ...input.draft,
          resolvedCommand: await resolveSlashCommand({
            client: input.client,
            sync: input.sync,
            prompt: input.draft.prompt,
            directory: input.draft.sessionDirectory,
            agent: input.draft.agent,
          }),
        }
  const admission = prepareFollowupDraft({ sync: input.sync, draft }).admission!
  // A lost acknowledgement retries the same durable input, including remotely rendered content.
  input.draft.admission = admission
  const setBusy = () => {
    if (input.delivery === "queue" || input.resume === false) return
    if (!input.optimisticBusy) return
    input.serverSync.session.set("session_status", input.draft.sessionID, { type: "busy" })
  }

  const setIdle = () => {
    if (input.delivery === "queue" || input.resume === false) return
    if (!input.optimisticBusy) return
    input.serverSync.session.set("session_status", input.draft.sessionID, { type: "idle" })
  }

  const wait = async () => {
    const ok = await input.before?.()
    if (ok === false) return false
    return true
  }

  const messageID = input.messageID ?? Identifier.ascending("message")
  // The V2 admission owns part identities and context lowering. Use its adapter
  // for optimism too, so confirmation and reload reconcile the same parts.
  const optimistic = adaptSessionInput(
    {
      id: input.draft.sessionID,
      agent: input.draft.agent,
      model: { id: input.draft.model.modelID, providerID: input.draft.model.providerID, variant: input.draft.variant },
    },
    { id: messageID, timeCreated: Date.now(), prompt: admission, delivery: input.delivery ?? "steer" },
  )

  const add = () =>
    input.sync.session.optimistic.add({
      directory: input.draft.sessionDirectory,
      sessionID: input.draft.sessionID,
      message: optimistic.message,
      parts: optimistic.parts,
      delivery: input.delivery ?? "steer",
    })

  const remove = () =>
    input.sync.session.optimistic.remove({
      directory: input.draft.sessionDirectory,
      sessionID: input.draft.sessionID,
      messageID,
    })

  batch(() => {
    setBusy()
    if (input.resume !== false) add()
  })

  try {
    if (!(await wait())) {
      batch(() => {
        setIdle()
        remove()
      })
      return false
    }

    // The ACK can mean queued. Only a matching, promoted user prompt marks the day active.
    if (input.resume !== false) submissions.start(messageID, revision)
    const admitted = await input.client.v2.session.prompt({
      sessionID: input.draft.sessionID,
      id: messageID,
      prompt: admission,
      delivery: input.delivery ?? "steer",
      resume: input.resume,
    })
    if (admitted.data?.data.cancelledSeq !== undefined) throw new CancelledFollowupInput()
    if (!admitted.data) submissions.forget(messageID)
    if (input.resume !== false && input.delivery !== "queue")
      void input.serverSync.session.watchExecution(input.draft.sessionID).catch(() => {})
    return true
  } catch (err) {
    submissions.forget(messageID)
    batch(() => {
      setIdle()
      remove()
    })
    throw err
  }
}

export async function cancelFollowupDraft(input: {
  client: DirectorySDK["client"]
  sessionID: string
  messageID: string
  admitted?: boolean
  cancelID?: string
}) {
  // A failed queue-to-steer conversion may still have its original input.
  if (input.cancelID)
    await input.client.v2.session.cancelInput(
      { sessionID: input.sessionID, messageID: input.cancelID },
      { throwOnError: true },
    )
  // Sending the draft with resume=false would still allow a running drain
  // to promote it before the cancellation arrived. Send only its ID.
  await input.client.v2.session.cancelInput(
    { sessionID: input.sessionID, messageID: input.messageID, ifMissing: input.admitted ? undefined : "reserve" },
    { throwOnError: true },
  )
  submissions.forget(input.messageID)
}

type PromptSubmitInput = {
  prompt: ReturnType<typeof usePrompt>
  info: Accessor<Pick<Session, "id" | "revert"> | undefined>
  imageAttachments: Accessor<ImageAttachmentPart[]>
  commentCount: Accessor<number>
  autoAccept: Accessor<boolean>
  mode: Accessor<"normal" | "shell">
  working: Accessor<boolean>
  editor: () => HTMLDivElement | undefined
  queueScroll: () => void
  promptLength: (prompt: Prompt) => number
  addToHistory: (prompt: Prompt, mode: "normal" | "shell") => void
  resetHistoryNavigation: () => void
  setMode: (mode: "normal" | "shell") => void
  setPopover: (popover: "at" | "slash" | null) => void
  newSessionWorktree?: Accessor<string | undefined>
  onNewSessionWorktreeReset?: () => void
  shouldQueue?: Accessor<boolean>
  onQueue?: (draft: FollowupDraft) => void
  onAbort?: () => void
  onSubmit?: () => void
  model?: ModelSelection
}

export function createPromptSubmit(input: PromptSubmitInput) {
  const navigate = useNavigate()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const local = useLocal()
  const models = useModels()
  const permission = usePermission()
  const prompt = input.prompt
  const layout = useLayout()
  const language = useLanguage()
  const params = useParams()
  const [search] = useSearchParams<{ draftId?: string }>()
  const tabs = useTabs()
  const pendingKey = (sessionID: string) => ScopedKey.from(sdk().scope, sessionID)

  const errorMessage = (err: unknown) => {
    if (err && typeof err === "object" && "data" in err) {
      const data = (err as { data?: { message?: string } }).data
      if (data?.message) return data.message
    }
    if (err instanceof Error) return err.message
    return language.t("common.requestFailed")
  }

  const abort = async () => {
    const sessionID = params.id
    if (!sessionID || sdk().serverExited) return Promise.resolve()

    const key = pendingKey(sessionID)
    const stopping = interruptions.get(key)
    if (stopping) return stopping
    const queued = pending.get(key)
    if (queued) {
      queued.abort.abort()
      queued.cleanup()
      pending.delete(key)
      input.onAbort?.()
      return Promise.resolve()
    }
    const request = serverSync()
      .session.interrupt(sessionID)
      .then(() => {
        input.onAbort?.()
      })
      .catch((error: unknown) => {
        showToast({
          title: language.t("common.requestFailed"),
          description: `${language.t("prompt.action.stop")}: ${errorMessage(error)}`,
        })
      })
      .finally(() => {
        interruptions.delete(key)
      })
    interruptions.set(key, request)
    return request
  }

  const restoreCommentItems = (
    target: ReturnType<ReturnType<typeof usePrompt>["capture"]>,
    items: (ContextItem & { key: string })[],
  ) => {
    for (const item of items) {
      target.context.add({
        type: "file",
        path: item.path,
        selection: item.selection,
        comment: item.comment,
        commentID: item.commentID,
        commentOrigin: item.commentOrigin,
        preview: item.preview,
      })
    }
  }

  const clearContext = (target: ReturnType<ReturnType<typeof usePrompt>["capture"]>) => {
    for (const item of target.context.items()) {
      target.context.remove(item.key)
    }
  }

  const seed = (dir: string, info: Session) => {
    serverSync().session.remember(info)
    const [, setStore] = serverSync().child(dir)
    setStore("session", (list: Session[]) => {
      const result = Binary.search(list, info.id, (item) => item.id)
      const next = [...list]
      if (result.found) {
        next[result.index] = info
        return next
      }
      next.splice(result.index, 0, info)
      return next
    })
  }

  const handleSubmit = async (event: Event) => {
    event.preventDefault()
    if (tabs.composerPending() || sdk().serverExited) return
    const draftID = search.draftId
    const key = params.id
      ? JSON.stringify([sdk().scope, sdk().directory, "session", params.id])
      : JSON.stringify([sdk().scope, sdk().directory, "draft", draftID ?? ""])
    if (submitting.has(key)) return
    submitting.add(key)
    try {
      await submit(draftID, draftID ? tabs.draft(draftID).server : undefined)
    } finally {
      submitting.delete(key)
    }
  }

  const submit = async (
    draftID: string | undefined,
    draftServer: ReturnType<typeof tabs.draft>["server"] | undefined,
  ) => {
    const measurementRevision = submissions.capture()
    const target = prompt.capture()
    const submission = createPromptSubmissionState({
      target,
      prompt: target.current(),
      context: target.context.items().slice(),
    })
    const currentPrompt = submission.prompt
    const context = submission.context
    const text = currentPrompt.map((part) => ("content" in part ? part.content : "")).join("")
    const images = input.imageAttachments().slice()
    const mode = input.mode()
    if (mode === "normal" && openFeedbackSlash(text)) return

    if (text.trim().length === 0 && images.length === 0 && input.commentCount() === 0) {
      if (input.working()) void abort()
      return
    }

    const modelSelection = input.model ?? local.model
    const currentModel = modelSelection.current()
    const currentAgent = local.agent.current()
    const variant = currentModel?.reasoningModels ? undefined : modelSelection.variant.current()
    if (!currentModel) {
      showToast({
        title: language.t("prompt.toast.modelUnavailable.title"),
        description: language.t("prompt.toast.modelUnavailable.description"),
      })
      return
    }
    const modelType = models.type({ providerID: currentModel.provider.id, modelID: currentModel.id })
    if (mode === "normal" && modelType !== "chat") {
      showToast({
        title: language.t(`provider.custom.modelType.${modelType}`),
        description: language.t("provider.custom.modelType.notice"),
      })
      return
    }
    if (!currentAgent) {
      const target = sync()
      const server = serverSync()
      const directory = pathKey(sdk().directory)
      showToast({
        title: language.t("prompt.toast.agentUnavailable.title"),
        description: language.t("prompt.toast.agentUnavailable.description"),
        actions: [
          {
            label: language.t("prompt.agent.reload"),
            onClick: () =>
              void server.queryClient
                .fetchQuery(server.queryOptions.agents(directory))
                .then((agents) => target.set("agent", agents))
                .catch((error: unknown) =>
                  showToast({ title: language.t("common.requestFailed"), description: errorMessage(error) }),
                ),
          },
        ],
      })
      return
    }

    input.addToHistory(currentPrompt, mode)
    input.resetHistoryNavigation()

    const projectDirectory = sdk().directory
    const permissionState = permission.currentServerState()
    const isNewSession = !params.id
    let session = input.info()
    const shouldAutoAccept = isNewSession && input.autoAccept()
    const worktreeSelection = input.newSessionWorktree?.() || "main"

    let sessionDirectory = projectDirectory
    let client = sdk().client

    if (isNewSession) {
      if (worktreeSelection === "create") {
        const createdWorktree = await client.worktree
          .create({ directory: projectDirectory })
          .then((x) => x.data)
          .catch((err) => {
            showToast({
              title: language.t("prompt.toast.worktreeCreateFailed.title"),
              description: errorMessage(err),
            })
            return undefined
          })

        if (!createdWorktree?.directory) {
          showToast({
            title: language.t("prompt.toast.worktreeCreateFailed.title"),
            description: language.t("common.requestFailed"),
          })
          return
        }
        WorktreeState.pending(sdk().scope, createdWorktree.directory)
        sessionDirectory = createdWorktree.directory
      }

      if (worktreeSelection !== "main" && worktreeSelection !== "create") {
        sessionDirectory = worktreeSelection
      }

      if (sessionDirectory !== projectDirectory) {
        client = sdk().createClient({
          directory: sessionDirectory,
          throwOnError: true,
        })
        serverSync().child(sessionDirectory)
      }

      input.onNewSessionWorktreeReset?.()
    }

    const resolvedCommand =
      mode === "normal"
        ? await resolveSlashCommand({
            client,
            sync: sync(),
            prompt: currentPrompt,
            directory: sessionDirectory,
            agent: currentAgent.name,
          })
            .then((command) => ({ command, ok: true as const }))
            .catch((error: unknown) => {
              showToast({ title: language.t("prompt.toast.promptSendFailed.title"), description: errorMessage(error) })
              return { command: undefined, ok: false as const }
            })
        : { command: undefined, ok: true as const }
    if (!resolvedCommand.ok) return

    if (!session && isNewSession) {
      const created = await client.v2.session
        .create({
          agent: currentAgent.name,
          model: {
            id: currentModel.id,
            providerID: currentModel.provider.id,
            variant,
          },
          location: { directory: sessionDirectory },
        })
        .then((x) => x.data?.data)
        .catch((err) => {
          showToast({
            title: language.t("prompt.toast.sessionCreateFailed.title"),
            description: errorMessage(err),
          })
          return undefined
        })
      if (created) {
        const createdSession = toLegacySessionSummary(created)
        session = createdSession
        seed(sessionDirectory, createdSession)
        await startTransition(() => {
          if (!session) return
          if (shouldAutoAccept) permissionState.enableAutoAccept(session.id, sessionDirectory)
          local.session.promote(sessionDirectory, session.id, {
            agent: currentAgent.name,
            model: { providerID: currentModel.provider.id, modelID: currentModel.id },
            variant: variant ?? null,
          })
          layout.handoff.setTabs(base64Encode(sessionDirectory), session.id)
          if (draftID && draftServer) tabs.promoteDraft(draftID, { server: draftServer, sessionId: session.id })
          else if (!params.id && search.draftId === draftID)
            navigate(`/${base64Encode(sessionDirectory)}/session/${session.id}`)
          submission.retarget(prompt.capture({ dir: base64Encode(sessionDirectory), id: session.id }))
        })
      }
    }
    if (!session) {
      showToast({
        title: language.t("prompt.toast.promptSendFailed.title"),
        description: language.t("prompt.toast.promptSendFailed.description"),
      })
      return
    }

    const model = {
      modelID: currentModel.id,
      providerID: currentModel.provider.id,
    }
    const agent = currentAgent.name
    const draft: FollowupDraft = {
      sessionID: session.id,
      sessionDirectory,
      resolvedCommand: resolvedCommand.command,
      prompt: currentPrompt,
      context,
      agent,
      model,
      variant,
    }

    const clearInput = () => {
      submission.clear()
      input.setMode("normal")
      input.setPopover(null)
    }

    const restoreInput = () => {
      const restored = submission.restore()
      if (!restored) return false
      restored.target.set(restored.prompt, input.promptLength(restored.prompt))
      if (!submission.current(prompt.capture())) return true
      input.setMode(mode)
      input.setPopover(null)
      requestAnimationFrame(() => {
        const editor = input.editor()
        if (!editor) return
        editor.focus()
        setCursorPosition(editor, input.promptLength(currentPrompt))
        input.queueScroll()
      })
      return true
    }

    // Command resolution and session creation can outlive the local service.
    if (sdk().serverExited) return
    if (!isNewSession && mode === "normal" && input.shouldQueue?.()) {
      input.onQueue?.(draft)
      clearContext(submission.target())
      clearInput()
      return
    }

    // Sending from a staged rewind starts a new branch of the conversation.
    // Commit the existing rewind before admitting new input; clear() would
    // restore the old files, while leaving it staged hides the new messages.
    if (session.revert) {
      const committed = await client.v2.session.revert
        .commit({ sessionID: session.id }, { throwOnError: true })
        .then(() => true)
        .catch((error: unknown) => {
          showToast({ title: language.t("prompt.toast.promptSendFailed.title"), description: errorMessage(error) })
          return false
        })
      if (!committed) return
    }

    input.onSubmit?.()

    if (mode === "shell") {
      clearContext(submission.target())
      clearInput()
      await client.v2.session.shell({ sessionID: session.id, command: text.trim() }).catch((err) => {
        restoreInput()
        showToast({
          title: language.t("prompt.toast.shellSendFailed.title"),
          description: errorMessage(err),
        })
      })
      return
    }

    const commentItems = context.filter((item) => item.type === "file" && !!item.comment?.trim())
    const messageID = Identifier.ascending("message")

    const removeOptimisticMessage = () => {
      sync().session.optimistic.remove({
        directory: sessionDirectory,
        sessionID: session.id,
        messageID,
      })
    }

    for (const item of commentItems) submission.target().context.remove(item.key)
    clearInput()

    const waitForWorktree = async () => {
      const worktree = WorktreeState.get(sdk().scope, sessionDirectory)
      if (!worktree || worktree.status !== "pending") return true

      if (sessionDirectory === projectDirectory) {
        sync().set("session_status", session.id, { type: "busy" })
      }

      const controller = new AbortController()
      const cleanup = () => {
        if (sessionDirectory === projectDirectory) {
          sync().set("session_status", session.id, { type: "idle" })
        }
        removeOptimisticMessage()
        if (restoreInput()) restoreCommentItems(submission.target(), commentItems)
      }

      pending.set(pendingKey(session.id), { abort: controller, cleanup })

      const abortWait = new Promise<Awaited<ReturnType<typeof WorktreeState.wait>>>((resolve) => {
        if (controller.signal.aborted) {
          resolve({ status: "failed", message: "aborted" })
          return
        }
        controller.signal.addEventListener(
          "abort",
          () => {
            resolve({ status: "failed", message: "aborted" })
          },
          { once: true },
        )
      })

      const timeoutMs = 5 * 60 * 1000
      const timer = { id: undefined as number | undefined }
      const timeout = new Promise<Awaited<ReturnType<typeof WorktreeState.wait>>>((resolve) => {
        timer.id = window.setTimeout(() => {
          resolve({
            status: "failed",
            message: language.t("workspace.error.stillPreparing"),
          })
        }, timeoutMs)
      })

      const result = await Promise.race([
        WorktreeState.wait(sdk().scope, sessionDirectory),
        abortWait,
        timeout,
      ]).finally(() => {
        if (timer.id === undefined) return
        clearTimeout(timer.id)
      })
      pending.delete(pendingKey(session.id))
      if (controller.signal.aborted) return false
      if (result.status === "failed") throw new Error(result.message)
      return true
    }

    await sendFollowupDraft({
      measurementRevision,
      client,
      sync: sync(),
      serverSync: serverSync(),
      draft,
      messageID,
      optimisticBusy: sessionDirectory === projectDirectory,
      before: waitForWorktree,
    }).catch((err) => {
      pending.delete(pendingKey(session.id))
      if (sessionDirectory === projectDirectory) {
        sync().set("session_status", session.id, { type: "idle" })
      }
      showToast({
        title: language.t("prompt.toast.promptSendFailed.title"),
        description: errorMessage(err),
      })
      removeOptimisticMessage()
      if (restoreInput()) restoreCommentItems(submission.target(), commentItems)
    })
  }

  return {
    abort,
    handleSubmit,
  }
}
