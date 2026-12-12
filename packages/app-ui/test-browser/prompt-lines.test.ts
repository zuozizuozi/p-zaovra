import { expect, test } from "bun:test"
import {
  editorCursor,
  parsePromptInputV2Editor,
  setEditorCursor,
} from "@zaovra-ai/session-ui/v2/prompt-input/editor-content"

test("V2 submits Chromium pasted paragraphs with their blank lines and spaces intact", () => {
  const editor = document.createElement("div")
  for (const [html, text] of [
    ["第一行<div>第二行</div>", "第一行\n第二行"],
    [
      "标题<div>  subdir/test.cjs</div><div><br></div><div>  node --test</div><div>结束</div>",
      "标题\n  subdir/test.cjs\n\n  node --test\n结束",
    ],
    ["😀<div>two</div><div><br></div><div><br></div><div>end</div>", "😀\ntwo\n\n\nend"],
    ["first<br>second<br><br>last", "first\nsecond\n\nlast"],
    ["abc<div><br></div>", "abc\n"],
    ["<div><br></div><div><br></div>", ""],
    ["<div>one</div><div>two</div>three", "one\ntwo\nthree"],
    ["<p>one</p><p><br></p><p>last</p>", "one\n\nlast"],
  ] as const) {
    editor.innerHTML = html
    expect(parsePromptInputV2Editor(editor)).toEqual([{ type: "text", content: text, start: 0, end: text.length }])
  }
})

test("V2 mention boundaries and cursor offsets use the submitted text including line breaks", () => {
  const editor = document.createElement("div")
  document.body.appendChild(editor)
  try {
    editor.innerHTML =
      'ab<div><span data-mention="file" data-path="x.ts">@x</span></div><div><br></div><div><span data-mention="agent" data-name="bot">@bot</span> 👍</div>'
    expect(parsePromptInputV2Editor(editor)).toEqual([
      { type: "text", content: "ab\n", start: 0, end: 3 },
      { type: "file", path: "x.ts", content: "@x", start: 3, end: 5 },
      { type: "text", content: "\n\n", start: 5, end: 7 },
      { type: "agent", name: "bot", content: "@bot", start: 7, end: 11 },
      { type: "text", content: " 👍", start: 11, end: 14 },
    ])
    window.getSelection()?.removeAllRanges()
    expect(editorCursor(editor)).toBe(14)
    for (const [node, offset, position] of [
      [editor.firstChild!, 1, 1],
      [editor.childNodes[1]!, 0, 3],
      [editor.childNodes[1]!, 1, 5],
      [editor.childNodes[2]!, 0, 6],
      [editor.childNodes[3]!, 0, 7],
      [editor.lastChild!.lastChild!, 1, 12],
      [editor.lastChild!.lastChild!, 3, 14],
    ] as const) {
      const range = document.createRange()
      range.setStart(node, offset)
      range.collapse(true)
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
      expect(editorCursor(editor)).toBe(position)
      setEditorCursor(editor, position)
      expect(editorCursor(editor)).toBe(position)
    }
  } finally {
    editor.remove()
  }
})

test("refocusing preserves the caret in each pasted line and blank paragraph", () => {
  const editor = document.createElement("div")
  document.body.appendChild(editor)
  try {
    for (const html of [
      "输入第一行<div>第二行A</div><div>第三行</div>",
      "<div><br></div><div>a</div><div><br></div><div>b</div>",
      "<div>one</div><div>two</div>three",
      "one<br><br>two<br>",
      "one\ntwo",
    ]) {
      editor.innerHTML = html
      const length = parsePromptInputV2Editor(editor).at(-1)!.end
      for (let offset = 0; offset <= length; offset++) {
        setEditorCursor(editor, offset)
        expect(editorCursor(editor), html + "@" + offset).toBe(offset)
      }
    }
  } finally {
    editor.remove()
  }
})
