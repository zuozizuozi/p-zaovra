import type { PromptInputV2Attachment, PromptInputV2Prompt } from "./types"

// Chromium can paste a bare first line followed by DIVs. A lone BR inside
// an empty line is its placeholder. Use identical boundaries for caret
// offsets and the prompt sent to the server, including around file pills.
export function visitEditorContent(node: Node, visit: (item: Node | "\n") => void) {
  if (node.nodeType === Node.TEXT_NODE) return visit(node)
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as HTMLElement
    if (el.tagName === "BR") return visit("\n")
    if (el.dataset.mention || el.dataset.type === "file" || el.dataset.type === "agent") return visit(el)
  }
  let seen = false
  let previousBlock = false
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== Node.ELEMENT_NODE && child.nodeType !== Node.TEXT_NODE) continue
    if (child.nodeType === Node.TEXT_NODE && !child.textContent) continue
    const block = child.nodeName === "DIV" || child.nodeName === "P"
    if (seen && (previousBlock || block)) visit("\n")
    seen = true
    previousBlock = block
    if (block && child.childNodes.length === 1 && child.firstChild?.nodeName === "BR") continue
    visitEditorContent(child, visit)
  }
}

export function parsePromptInputV2Editor(editor: HTMLDivElement) {
  const parts: Exclude<PromptInputV2Prompt[number], PromptInputV2Attachment>[] = []
  let buffer = ""
  let position = 0

  const flush = () => {
    if (!buffer) return
    parts.push({ type: "text", content: buffer, start: position, end: position + buffer.length })
    position += buffer.length
    buffer = ""
  }
  const mention = (element: HTMLElement) => {
    flush()
    const content = element.textContent ?? ""
    if (element.dataset.mention === "agent") {
      parts.push({
        type: "agent",
        name: element.dataset.name ?? content.slice(1),
        content,
        start: position,
        end: position + content.length,
      })
      position += content.length
      return
    }
    parts.push({
      type: "file",
      path: element.dataset.path ?? content.slice(1),
      content,
      start: position,
      end: position + content.length,
      ...(element.dataset.mime ? { mime: element.dataset.mime } : {}),
      ...(element.dataset.filename ? { filename: element.dataset.filename } : {}),
    })
    position += content.length
  }
  visitEditorContent(editor, (item) => {
    if (item === "\n") buffer += item
    else if (item instanceof HTMLElement && item.dataset.mention) mention(item)
    else buffer += item.textContent ?? ""
  })
  flush()
  if (
    parts.every((part) => part.type === "text") &&
    parts.every((part) => part.content.replace(/[\n\u200B]/g, "") === "")
  ) {
    return [{ type: "text" as const, content: "", start: 0, end: 0 }]
  }
  if (parts.length > 0) return parts
  return [{ type: "text" as const, content: "", start: 0, end: 0 }]
}

export function editorCursor(editor: HTMLElement) {
  const selection = window.getSelection()
  let contents: Node = editor
  if (selection?.rangeCount && editor.contains(selection.anchorNode)) {
    if (selection.anchorNode === editor.firstChild && editor.firstChild?.nodeType === Node.TEXT_NODE)
      return selection.anchorOffset
    const range = selection.getRangeAt(0).cloneRange()
    range.selectNodeContents(editor)
    range.setEnd(selection.anchorNode!, selection.anchorOffset)
    contents = range.cloneContents()
  }
  let length = 0
  visitEditorContent(contents, (item) => {
    length += item === "\n" ? 1 : (item.textContent?.length ?? 0)
  })
  return length
}
