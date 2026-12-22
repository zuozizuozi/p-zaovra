import type { Message, Part } from "@zaovra-ai/sdk/v2"
import { compareTranscript } from "@zaovra-ai/session-ui/turn-ownership"
import { artifactPath, resultPreviewable } from "./artifact-path"

export type TurnDeliverable = {
  target: string
  kind: "file" | "link"
  source: "tool" | "reply"
  // A reply alone is a candidate until an exact, safe file inspection proves this turn changed it.
  after?: number
  before?: number
}

export type TurnResults = { items: TurnDeliverable[]; previews: string[] }

// Scope the invitation to one live turn. A user opening a pane, switching
// sessions, or dismissing a preview wins even if file inspection returns late.
export function createTurnPreview(seen = new Set<string>()) {
  let turn: string | undefined
  let armed = false
  return (input: {
    id?: string
    working: boolean
    available: boolean
    previews: readonly string[]
    files?: Record<string, boolean>
  }) => {
    if (turn !== input.id) {
      turn = input.id
      armed = false
    }
    if (!turn || seen.has(turn)) return
    if (input.working) armed = true
    if (!armed) return
    const target = input.available ? input.previews.find((path) => input.files?.[path]) : undefined
    if (!input.available || target) {
      seen.add(turn)
      if (seen.size > 64) seen.delete(seen.values().next().value!)
    }
    return target
  }
}

// Derive from one admitted human turn, never from a workspace inventory or file watcher.
export function turnDeliverables(input: {
  messages: readonly Message[]
  parts: Readonly<Record<string, Part[] | undefined>>
  messageID: string
  directory: string
  working?: boolean
}): TurnResults {
  // Live text and reasoning alone cannot publish a file. Avoid parsing any
  // of them (including the prompt) until we have a completed tool or a reply.
  if (
    input.working &&
    !input.messages.some(
      (message) =>
        message.role === "assistant" &&
        input.parts[message.id]?.some((part) => part.type === "tool" && part.state.status === "completed"),
    )
  )
    return { items: [], previews: [] }
  const messages = input.messages.toSorted(compareTranscript)
  const start = messages.findIndex((message) => message.id === input.messageID)
  if (start < 0) return { items: [], previews: [] }
  const outputs = new Map<string, TurnDeliverable>()
  const declared = new Set<string>()
  const published = new Set<string>()
  const requested = new Set<string>()
  const attached = new Set<string>()
  const produced = new Set<string>()
  const edited = new Set<string>()
  const logs = new Set<string>()
  const prompt = (input.parts[input.messageID] ?? [])
    .flatMap((part) => (part.type === "text" && !part.synthetic && !part.ignored ? [part.text] : []))
    .join("\n")
    .replaceAll("\\", "/")
  const normalize = (target: string, encoded = false) => artifactPath(target, input.directory, encoded)?.path
  const record = (path: string, created: boolean) => {
    if (created) edited.delete(path)
    else if (!produced.has(path)) edited.add(path)
    produced.add(path)
    if (!created || !resultPreviewable(path) || !prompt.includes(path)) return
    const escaped = path.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&")
    if (!new RegExp("(?<![\\w./-])" + escaped + "(?![\\w/-])", "u").test(prompt)) return
    requested.add(path)
    outputs.set(path, { target: path, kind: "file", source: "tool" })
  }
  const following = messages.slice(start + 1)
  const end = following.findIndex(
    (message) =>
      message.role === "user" &&
      !(input.parts[message.id] ?? []).some((part) => part.type === "text" && part.synthetic),
  )
  const turn = (end < 0 ? following : following.slice(0, end)).filter(
    (message) => !message.turn || message.turn === input.messageID,
  )
  // Queue admission can precede writes by the previous task. Only use a
  // reply-only file declaration within this turn's actual execution window.
  const first = turn.find((message) => message.role === "assistant")
  const after =
    first?.seq !== undefined ? Math.max(messages[start].time.created, first.time.created) : messages[start].time.created
  const last = turn.findLast((message) => message.role === "assistant")
  const final = !input.working && last?.time.completed ? last.id : undefined
  // A completed provider message is not the end while a later assistant is still streaming.
  const before = last?.time.completed
  for (const message of turn) {
    if (message.role === "user") {
      if (!(input.parts[message.id] ?? []).some((part) => part.type === "text" && part.synthetic)) break
      continue
    }
    if (message.role !== "assistant" || (!input.working && !message.time.completed)) continue
    for (const part of input.parts[message.id] ?? []) {
      if (message.id === final && part.type === "text" && !part.synthetic && !part.ignored) {
        const markup = /\[[^\]\n]*\]\((?:<([^>\n]+)>|([^\s)]+))\)|`([^`\n]+)`/g
        const named = [...part.text.matchAll(markup)].map((match) => ({
          target: match[1] ?? match[2] ?? match[3],
          encoded: match[3] === undefined,
        }))
        const bare = part.text
          .replace(markup, " ")
          .matchAll(
            /(?<![\p{L}\p{N}_/:.@])((?:[a-z]:[\\/])?[\p{L}\p{N}_./\\-]+\.(?:html?|md|markdown|pdf|png|jpe?g|gif|webp|svg|csv|json|docx?|xlsx?|pptx?|txt))(?![\p{L}\p{N}_])/giu,
          )
        for (const { target, encoded } of [
          ...named,
          ...[...bare].map((match) => ({ target: match[1], encoded: false })),
        ]) {
          if (/^https?:\/\//i.test(target)) {
            if (!URL.canParse(target)) continue
            const url = new URL(target)
            if (url.username || url.password) continue
            outputs.set(url.href, { target: url.href, kind: "link", source: "reply" })
            continue
          }
          const path = normalize(target, encoded)
          if (path) declared.add(path)
        }
      }
      if (part.type !== "tool" || part.state.status !== "completed") continue
      const state = part.state
      const publish = part.tool === "publish_artifact"
      const written = part.tool === "write" || part.tool === "edit" || publish
      const target = written ? (state.input.filePath ?? state.input.path) : undefined
      if (typeof target === "string") {
        const path = normalize(target)
        if (path) {
          record(path, part.tool === "write")
          if (publish) published.add(path)
          // A plain edit to source code is not a delivery. Publish and renderable writes are explicit carriers.
          if (
            publish ||
            (!input.working &&
              part.tool === "write" &&
              /\.(?:html?|pdf|png|jpe?g|gif|webp|svg|ico|docx?|xlsx?|pptx?|odt|ods|odp)$/i.test(path))
          )
            outputs.set(path, { target: path, kind: "file", source: "tool" })
        }
      }
      const files: unknown = state.metadata.files
      if (part.tool === "apply_patch" && Array.isArray(files)) {
        for (const file of files as unknown[]) {
          if (!file || typeof file !== "object" || ("status" in file && file.status === "deleted")) continue
          const path = "file" in file && typeof file.file === "string" ? normalize(file.file) : undefined
          if (path) record(path, "status" in file && file.status === "added")
        }
      }
      // These paths carry command output logs, not the files a script created.
      const paths: unknown = state.metadata.zaovraOutputPaths
      if (Array.isArray(paths))
        for (const target of paths as unknown[]) {
          const path = typeof target === "string" ? normalize(target) : undefined
          if (path) logs.add(path)
        }
      for (const attachment of state.attachments ?? []) {
        const path = normalize(attachment.url)
        if (path) {
          attached.add(path)
          if (!input.working) outputs.set(path, { target: path, kind: "file", source: "tool" })
        }
      }
    }
  }
  for (const target of declared) {
    if (outputs.has(target)) continue
    if (produced.has(target)) {
      outputs.set(target, { target, kind: "file", source: "reply" })
      continue
    }
    if (logs.has(target)) continue
    if (Number.isFinite(after) && after > 0)
      outputs.set(target, { target, kind: "file", source: "reply", after, ...(before ? { before } : {}) })
  }
  const previews = new Set<string>()
  if (!last?.error && (!last?.finish || last.finish === "stop" || last.finish === "tool-calls")) {
    for (const path of [...published, ...requested, ...declared, ...attached]) {
      if (edited.has(path) && !published.has(path) && !attached.has(path)) continue
      if (!logs.has(path) && outputs.has(path) && resultPreviewable(path)) previews.add(path)
    }
  }
  return { items: [...outputs.values()], previews: [...previews] }
}

export async function inspectTurnDeliverables(
  items: readonly TurnDeliverable[],
  inspect: (target: string) => Promise<{ created?: number; modified?: number } | undefined>,
) {
  return Object.fromEntries(
    await Promise.all(
      items
        .filter((item) => item.kind === "file")
        .map(async (item) => [
          item.target,
          await inspect(item.target).then(
            (info) => {
              if (item.after === undefined) return true
              const changed = Math.max(
                ...[info?.created, info?.modified].filter(
                  (time): time is number => typeof time === "number" && Number.isFinite(time),
                ),
              )
              return changed >= item.after && (item.before === undefined || changed <= item.before)
            },
            () => false,
          ),
        ]),
    ),
  ) as Record<string, boolean>
}
