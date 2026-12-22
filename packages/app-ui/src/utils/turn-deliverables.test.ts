import { expect, test } from "bun:test"
import type { SessionMessage, SessionV2Info } from "@zaovra-ai/sdk/v2/client"
import { adaptSessionMessages } from "../context/v2-session-adapter"
import { createTurnPreview, turnDeliverables } from "./turn-deliverables"

const session: SessionV2Info = {
  id: "ses_delivery",
  projectID: "project",
  agent: "build",
  model: { id: "local", providerID: "fixture" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  title: "delivery",
  location: { directory: "/project" },
}
function results(
  content: Extract<SessionMessage, { type: "assistant" }>["content"],
  completed = true,
  working = false,
  text = "make report",
  finish?: Extract<SessionMessage, { type: "assistant" }>["finish"],
) {
  const rows = adaptSessionMessages(session, [
    { id: "user", type: "user", text, time: { created: 1 } },
    {
      id: "answer",
      type: "assistant",
      agent: "build",
      model: session.model!,
      time: { created: 2, ...(completed ? { completed: 3 } : {}) },
      finish,
      content,
    },
  ])
  return turnDeliverables({
    messages: rows.map((row) => row.message),
    parts: Object.fromEntries(rows.map((row) => [row.message.id, row.parts])),
    messageID: "user",
    directory: "/project",
    working,
  })
}
function derive(content: Extract<SessionMessage, { type: "assistant" }>["content"], completed = true) {
  return results(content, completed).items
}
function tool(
  name: string,
  target: string,
  outputPaths?: string[],
): Extract<Extract<SessionMessage, { type: "assistant" }>["content"][number], { type: "tool" }> {
  return {
    id: name + target,
    type: "tool",
    name,
    time: { created: 2, ran: 2, completed: 3 },
    state: { status: "completed", input: { path: target }, content: [], structured: {}, outputPaths },
  }
}

test("actual output carriers produce cards; source edits and implicit retained logs do not", () => {
  expect(
    derive([tool("write", "report.html"), tool("edit", "src/app.ts"), tool("bash", "ignored", ["/project/log.txt"])]),
  ).toEqual([{ target: "report.html", kind: "file", source: "tool" }])
  expect(derive([tool("write", "report.pdf")], false)).toEqual([])
  expect(derive([tool("read", "old.pdf")])).toEqual([])
})

test("final file declarations without a trusted carrier require this turn's file metadata", () => {
  expect(
    derive([
      tool("write", "report.csv"),
      {
        id: "final",
        type: "text",
        text: "[Report](report.csv), [old](existing.pdf), `src/app.ts`, [Site](https://example.com/demo).",
      },
    ]),
  ).toEqual([
    { target: "https://example.com/demo", kind: "link", source: "reply" },
    { target: "report.csv", kind: "file", source: "reply" },
    { target: "existing.pdf", kind: "file", source: "reply", after: 1, before: 3 },
    { target: "src/app.ts", kind: "file", source: "reply", after: 1, before: 3 },
  ])
})

test("publish and output attachments deduplicate; project escapes and credential URLs are excluded", () => {
  const published = tool("publish_artifact", "report.pdf")
  if (published.state.status === "completed")
    published.state.attachments = [{ uri: "file:///project/report.pdf", mime: "application/pdf", name: "report.pdf" }]
  expect(
    derive([
      published,
      tool("write", "report.pdf"),
      tool("write", "../outside.pdf"),
      { id: "final", type: "text", text: "[secret](https://user:pass@example.com/a) [malformed](https://[broken)" },
    ]),
  ).toEqual([{ target: "report.pdf", kind: "file", source: "tool" }])
})

test("queued work never adopts files from a later steer that executed first", () => {
  const rows = adaptSessionMessages(session, [
    { id: "1-queue", type: "user", text: "second", time: { created: 1 }, seq: 31 },
    { id: "2-steer", type: "user", text: "first", time: { created: 2 }, seq: 12 },
    {
      id: "3-first",
      type: "assistant",
      agent: "build",
      model: session.model!,
      time: { created: 3, completed: 13 },
      turn: "2-steer",
      seq: 19,
      content: [tool("write", "first.pdf")],
    },
    {
      id: "4-next",
      type: "assistant",
      agent: "build",
      model: session.model!,
      turn: "1-queue",
      time: { created: 20, completed: 27 },
      seq: 36,
      content: [tool("write", "second.pdf"), { id: "final", type: "text", text: "[reference](first.pdf)" }],
    },
  ])
  const messages = rows.map((item) => item.message).toSorted((a, b) => a.id.localeCompare(b.id))
  const parts = Object.fromEntries(rows.map((item) => [item.message.id, item.parts]))
  const collect = (messageID: string) => turnDeliverables({ messages, parts, messageID, directory: "/project" }).items
  expect(collect("2-steer")).toEqual([{ target: "first.pdf", kind: "file", source: "tool" }])
  expect(collect("1-queue")).toEqual([
    { target: "second.pdf", kind: "file", source: "tool" },
    { target: "first.pdf", kind: "file", source: "reply", after: 20, before: 27 },
  ])
  expect(messages[0].id).toBe("1-queue")
})

test("only the requested admitted turn is collected on reload or session change", () => {
  expect(turnDeliverables({ messages: [], parts: {}, messageID: "missing", directory: "/project" }).items).toEqual([])
  const rows = adaptSessionMessages(session, [
    { id: "old", type: "user", text: "old", time: { created: 1 } },
    {
      id: "old-answer",
      type: "assistant",
      agent: "build",
      model: session.model!,
      time: { created: 2, completed: 3 },
      content: [tool("write", "old.pdf")],
    },
    { id: "new", type: "user", text: "new", time: { created: 4 } },
  ])
  expect(
    turnDeliverables({
      messages: rows.map((row) => row.message),
      parts: Object.fromEntries(rows.map((row) => [row.message.id, row.parts])),
      messageID: "new",
      directory: "/project",
    }).items,
  ).toEqual([])
})

test("plain final file names are candidates but retained command logs are never promoted", () => {
  expect(
    derive([
      tool("bash", "ignored", ["/project/command.txt"]),
      { id: "final", type: "text", text: "Created report.pdf and images/chart.png; log: `command.txt`." },
    ]),
  ).toEqual([
    { target: "report.pdf", kind: "file", source: "reply", after: 1, before: 3 },
    { target: "images/chart.png", kind: "file", source: "reply", after: 1, before: 3 },
  ])
})

test("a completed publication or requested output is available while the assistant is still working", () => {
  const published = tool("publish_artifact", "results/report.md")
  expect(results([published], false, true).previews).toEqual(["results/report.md"])
  const write = tool("write", "结果 (2).md")
  expect(results([write], false, true, "写到 结果 (2).md").previews).toEqual(["结果 (2).md"])
  expect(results([write], false, true)).toEqual({ items: [], previews: [] })
  expect(results([tool("edit", "结果 (2).md")], false, true, "更新 结果 (2).md").previews).toEqual([])
  expect(results([tool("write", "a.md")], false, true, "Make data.md").previews).toEqual([])
})

test("streamed text and a truncated or stopped reply cannot launch an automatic preview", () => {
  const answer = { id: "reply", type: "text" as const, text: "[报告](报告.md)" }
  expect(results([answer], false, true)).toEqual({ items: [], previews: [] })
  for (const finish of ["length", "stopped", "interrupted"] as const) {
    const output = results([tool("write", "报告.md"), answer], true, false, "整理报告", finish)
    expect(output.previews).toEqual([])
    expect(output.items.map((item) => item.target)).toEqual(["报告.md"])
  }
})

test("a finished answer puts the report before auxiliary writes and only eligible local files can open", () => {
  const answer = {
    id: "final",
    type: "text" as const,
    text: "[Report](report.md) [Image](chart.png) [Site](https://example.org) [Source](src/a.ts) [Draft](tmp/draft.md) [Log](run.log.md)",
  }
  const result = results([tool("write", "chart.png"), tool("write", "report.md"), answer])
  expect(result.previews).toEqual(["report.md", "chart.png"])
  expect(result.items.find((item) => item.target === "report.md")?.after).toBeUndefined()
  expect(results([tool("publish_artifact", "final.pdf"), answer]).previews[0]).toBe("final.pdf")
  expect(results([answer], false, true).previews).toEqual([])
  expect(results([tool("write", "src/logo.png"), tool("edit", "src/a.ts")]).previews).toEqual([])
  for (const path of ["README.md", ".hidden.md", "logs/out.html", "report.candidate.pdf", "../out.md", "run.exe"]) {
    expect(results([tool("publish_artifact", path)]).previews).toEqual([])
  }
})

test("decodes reply links once while keeping literal file names and line anchors distinct", () => {
  const answer = {
    type: "text" as const,
    id: "answer",
    text: "[最终稿](docs/检查%20结果%23A.md#L4) [外部](%2e%2e/private.md) `100%20.md`",
  }
  const result = results([tool("write", "docs/检查 结果#A.md"), tool("write", "100%20.md"), answer])
  expect(result.previews).toEqual(["docs/检查 结果#A.md", "100%20.md"])
  expect(result.items.map((item) => item.target)).toEqual(result.previews)
})

test("a source edit, an internal draft and tool logs do not displace a declared result", () => {
  const answer = {
    type: "text" as const,
    id: "answer",
    text: "更新 [页面](src/page.html)，保留 [草稿](方案草稿.md) 和 [日志](details.md)，见 [结论](结论.md)。",
  }
  expect(
    results([
      tool("edit", "src/page.html"),
      tool("write", "方案草稿.md"),
      tool("bash", "ignored", ["/project/details.md"]),
      tool("write", "结论.md"),
      answer,
    ]).previews,
  ).toEqual(["结论.md"])
})

test("returning to a still running session cannot reopen a dismissed result", () => {
  const seen = new Set<string>()
  const input = { id: "live", working: true, available: true, previews: ["report.md"], files: { "report.md": true } }
  expect(createTurnPreview(seen)(input)).toBe("report.md")
  expect(createTurnPreview(seen)(input)).toBeUndefined()
  expect(createTurnPreview(seen)({ ...input, id: "next" })).toBe("report.md")
})

test("only the live turn opens once, with a readable fallback and no late takeover of a manual pane", () => {
  const choose = createTurnPreview()
  const input = {
    id: "first",
    working: false,
    available: true,
    previews: ["missing.pdf", "report.md"],
    files: { "missing.pdf": false, "report.md": true },
  }
  expect(choose(input)).toBeUndefined()
  expect(choose({ ...input, working: true, files: undefined })).toBeUndefined()
  expect(choose(input)).toBe("report.md")
  expect(choose(input)).toBeUndefined()
  expect(choose({ ...input, id: "next", working: true, available: false })).toBeUndefined()
  expect(choose({ ...input, id: "next" })).toBeUndefined()
  expect(choose({ ...input, id: "live", working: true })).toBe("report.md")
  expect(choose({ ...input, id: "live", working: true })).toBeUndefined()
  expect(choose({ ...input, id: "history" })).toBeUndefined()
})
