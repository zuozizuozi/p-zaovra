import type { Part as PartType, ToolPart } from "@zaovra-ai/sdk/v2"

export const contextGroupTools = new Set(["read", "glob", "grep", "list"])

export function shellOperation(part: ToolPart) {
  if (part.tool === "bash") return "command"
  if (part.tool !== "bash_job") return
  const action = part.state.input?.action
  if (action === "get" || action === "wait") return "jobQuery"
  if (action === "cancel") return "jobCancel"
  return "job"
}

type ProcessKind = "edit" | "browser" | NonNullable<ReturnType<typeof shellOperation>>

export type PartRef = {
  messageID: string
  partID: string
}

export type PartGroup =
  | {
      key: string
      type: "part"
      ref: PartRef
    }
  | {
      key: string
      type: "context"
      kind?: ProcessKind
      refs: PartRef[]
    }

function sameRef(a: PartRef, b: PartRef) {
  return a.messageID === b.messageID && a.partID === b.partID
}

function sameGroup(a: PartGroup, b: PartGroup) {
  if (a === b) return true
  if (a.key !== b.key) return false
  if (a.type !== b.type) return false
  if (a.type === "part") {
    if (b.type !== "part") return false
    return sameRef(a.ref, b.ref)
  }
  if (b.type !== "context") return false
  if (a.kind !== b.kind) return false
  if (a.refs.length !== b.refs.length) return false
  return a.refs.every((ref, i) => sameRef(ref, b.refs[i]!))
}

export function sameGroups(a: readonly PartGroup[] | undefined, b: readonly PartGroup[] | undefined) {
  if (a === b) return true
  if (!a || !b) return false
  if (a.length !== b.length) return false
  return a.every((item, i) => sameGroup(item, b[i]!))
}

export function groupParts(parts: { messageID: string; part: PartType }[], process = false) {
  const kind = (part: PartType) => {
    if (part.type === "tool" && part.state.status !== "error" && contextGroupTools.has(part.tool)) return "context"
    if (!process || part.type !== "tool" || part.state.status !== "completed") return
    if (["write", "edit", "apply_patch"].includes(part.tool)) return "edit"
    if (part.tool.startsWith("browser")) return "browser"
    return shellOperation(part)
  }
  const result: PartGroup[] = []
  let start = -1

  const flush = (end: number) => {
    if (start < 0) return
    const first = parts[start]
    const last = parts[end]
    if (!first || !last) {
      start = -1
      return
    }
    const operation = kind(first.part)
    result.push({
      key: `context:${first.part.id}`,
      type: "context",
      ...(operation !== "context" ? { kind: operation } : {}),
      refs: parts.slice(start, end + 1).map((item) => ({
        messageID: item.messageID,
        partID: item.part.id,
      })),
    })
    start = -1
  }

  parts.forEach((item, index) => {
    if (kind(item.part)) {
      if (start >= 0 && kind(parts[start].part) !== kind(item.part)) flush(index - 1)
      if (start < 0) start = index
      return
    }

    flush(index - 1)
    result.push({
      key: `part:${item.messageID}:${item.part.id}`,
      type: "part",
      ref: {
        messageID: item.messageID,
        partID: item.part.id,
      },
    })
  })

  flush(parts.length - 1)
  return result
}
