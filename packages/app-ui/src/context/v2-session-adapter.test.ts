import { describe, expect, test } from "bun:test"
import type { SessionInputAdmitted, SessionMessage, SessionV2Info } from "@zaovra-ai/sdk/v2/client"
import { adaptSessionInput, adaptSessionMessages, hasUnfinishedShell } from "./v2-session-adapter"
import { toolFailureDisposition } from "@zaovra-ai/session-ui/tool-recovery"

const session: SessionV2Info = {
  id: "ses_test",
  projectID: "project",
  agent: "build",
  model: { id: "model", providerID: "provider" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  title: "test",
  location: { directory: "/repo" },
}

test("the timeline keeps host bookkeeping out of process details without dropping its place in the turn", () => {
  const item = {
    type: "synthetic",
    sessionID: session.id,
    time: { created: 2 },
    turn: "request",
    text: "Delivery contract review: private clause",
  } as const
  const messages = adaptSessionMessages(session, [
    { ...item, type: "user", id: "request", time: { created: 1 } },
    { ...item, id: "legacy" },
    { ...item, id: "checkpoint", host: { version: 1, kind: "budget-checkpoint" }, text: "internal marker" },
    { ...item, id: "future", host: { version: 2, kind: "delivery" }, text: "unknown host payload" },
    { ...item, id: "job", text: "ordinary background result" },
  ])
  const output = Object.fromEntries(
    messages.map((entry) => {
      const part = entry.parts[0]
      return [entry.message.id, part.type === "text" && part.text]
    }),
  )
  expect(output).toEqual({
    request: item.text,
    legacy: "",
    checkpoint: "",
    future: "",
    job: "ordinary background result",
  })
  expect(messages.slice(1).every((entry) => entry.message.turn === "request")).toBe(true)
})

test("only a terminal host check failure belongs to the historical answer", () => {
  const receipt = {
    request: "original",
    started: 1,
    tokens: 512,
    decision: "unverified",
    missing: ["failed: test (call)", "requirement 1 unverified: private clause"],
  }
  const host = { version: 1, kind: "delivery", receipt }
  const project = (value: unknown, turn?: string) => {
    const item = adaptSessionMessages(session, [
      {
        type: "synthetic",
        id: "verdict",
        sessionID: session.id,
        time: { created: 2 },
        turn,
        host: value,
        text: "Delivery contract review: " + JSON.stringify(receipt),
        metadata: { zaovraFailedCheck: true },
      },
    ])[0].parts[0]
    if (item.type !== "text") throw new Error("expected the projected notice")
    expect(item.text).toBe("")
    return item.metadata
  }
  expect(project(host, "continuation")).toEqual({ zaovraTurn: "continuation", zaovraFailedCheck: true })
  for (const value of [
    undefined,
    { ...host, version: 2 },
    { ...host, receipt: { ...receipt, missing: [null] } },
    { ...host, receipt: { ...receipt, missing: ["requirement 2 unverified: failed: test (a)"] } },
    { ...host, receipt: { ...receipt, missing: ["failed: no check"] } },
    ...["repair", "consumed", "finished", "review"].map((decision) => ({ ...host, receipt: { ...receipt, decision } })),
  ])
    expect(project(value, "continuation")).toEqual({ zaovraTurn: "continuation" })
  expect(project(host)).toEqual({})
})

test("147 reads an off-page persisted verdict only from typed top-level fields", () => {
  const report = {
    version: 1 as const,
    sessionID: session.id,
    turnID: "msg_request",
    assistantMessageID: "msg_error",
    callID: "call",
    basisSeq: 10,
    status: "recovered" as const,
    reason: "same-operation" as const,
    evidence: { assistantMessageID: "msg_success_off_page", callID: "call", settledSeq: 9 },
  }
  const native: Extract<SessionMessage, { type: "assistant" }> = {
    type: "assistant",
    id: "msg_error",
    turn: "msg_request",
    seq: 2,
    agent: "build",
    model: session.model!,
    time: { created: 1, completed: 2 },
    finish: "tool-calls",
    content: [
      {
        type: "tool",
        id: "call",
        name: "edit",
        settledSeq: 6,
        failureDisposition: report,
        time: { created: 1, ran: 1, completed: 2 },
        provider: { executed: false, resultMetadata: { failureDisposition: report } },
        state: {
          status: "error",
          input: { path: "a.ts" },
          content: [],
          error: { type: "unknown", message: "No match", metadata: { settledSeq: "999" } },
          structured: {
            failureDisposition: { ...report, status: "interrupted" },
            settledSeq: 999,
            settlement: "interrupted",
            keep: true,
          },
        },
      },
    ],
  }
  const before = JSON.stringify(native)
  const [row] = adaptSessionMessages(session, [native])
  expect(row.message).toMatchObject({ id: "msg_error", parentID: "msg_request", turn: "msg_request", seq: 2 })
  expect(row.parts[0]).toMatchObject({
    failureDisposition: report,
    settledSeq: 6,
    state: { status: "error", error: "No match", metadata: { keep: true } },
  })
  if (row.message.role !== "assistant" || row.parts[0].type !== "tool" || row.parts[0].state.status !== "error")
    throw Error("fixture")
  expect(row.parts[0].state.metadata).not.toHaveProperty("failureDisposition")
  expect(row.parts[0].state.metadata).not.toHaveProperty("settledSeq")
  expect(row.parts[0].metadata).not.toHaveProperty("failureDisposition")
  expect(toolFailureDisposition(row.message, row.parts[0])).toMatchObject(report)
  const tool = native.content[0]
  if (tool.type !== "tool") throw Error("fixture")
  for (const failureDisposition of [
    undefined,
    { ...report, version: 2 },
    { ...report, assistantMessageID: "msg_other" },
  ]) {
    const [untrusted] = adaptSessionMessages(session, [{ ...native, content: [{ ...tool, failureDisposition }] }])
    expect(
      toolFailureDisposition(
        untrusted.message.role === "assistant" ? untrusted.message : undefined,
        untrusted.parts[0],
      ),
    ).toBeUndefined()
  }
  expect(JSON.stringify(native)).toBe(before)
})

test("701 actual provider model reaches text footers without changing the selected model", () => {
  const rows = adaptSessionMessages(session, [
    { id: "user", type: "user", text: "test", time: { created: 0 } },
    {
      id: "answer",
      type: "assistant",
      agent: "build",
      model: session.model!,
      metadata: { responseModel: "actually-returned" },
      time: { created: 1, completed: 2 },
      content: [{ id: "text", type: "text", text: "answer" }],
    },
  ])
  expect(rows[1]?.message).toMatchObject({ modelID: "model", providerID: "provider" })
  expect(rows[1]?.parts[0]).toMatchObject({ metadata: { zaovraResponseModel: "actually-returned" } })
})

describe("V2 session timeline adapter", () => {
  test("352 replayed host context stays outside visible user turns", () => {
    const result = adaptSessionMessages(session, [
      { id: "user", type: "user", text: "original task", time: { created: 0 } },
      { id: "facts", type: "system", text: "Current task facts: observed state", time: { created: 1 } },
      { id: "evidence", type: "system", text: "Host verification evidence", time: { created: 2 } },
      {
        id: "assistant",
        type: "assistant",
        agent: "build",
        model: session.model!,
        time: { created: 3, completed: 4 },
        content: [{ id: "answer", type: "text", text: "Done" }],
      },
    ])
    expect(result.map((item) => item.message.id)).toEqual(["user", "assistant"])
    expect(result[1]?.message).toMatchObject({ role: "assistant", parentID: "user" })
  })

  test("retains recovery intervals and identifies superseded partial outputs after reload", () => {
    const result = adaptSessionMessages(session, [
      { id: "user", type: "user", text: "task", time: { created: 0 } },
      {
        id: "assistant",
        type: "assistant",
        agent: "build",
        model: session.model!,
        time: { created: 1 },
        content: [
          { id: "half", type: "text", text: "partial", superseded: true },
          { id: "reason", type: "reasoning", text: "partial reasoning", superseded: true },
        ],
      },
      {
        id: "recovery",
        type: "synthetic",
        sessionID: session.id,
        time: { created: 2 },
        text: "恢复记录：重试 3 次",
        recovery: { id: "retry", started: 1, ended: 2, attempts: 3, phase: "recovered" },
      },
    ])
    expect(result[1]?.parts.map((part) => ("text" in part ? part.text : ""))).toEqual([
      "[被替代的未完成输出]\npartial",
      "[被替代的未完成推理]\npartial reasoning",
    ])
    expect(result[2]?.parts[0]).toMatchObject({ text: "恢复记录：重试 3 次" })
  })
  test("warns about missing undo snapshots only for completed potentially mutating tools", () => {
    const assistant: Extract<SessionMessage, { type: "assistant" }> = {
      id: "msg_snapshot",
      type: "assistant",
      agent: "build",
      model: session.model!,
      time: { created: 1, completed: 2 },
      content: [
        {
          id: "call_write",
          type: "tool",
          name: "write",
          time: { created: 1, completed: 2 },
          state: { status: "completed", input: { path: "a.txt", content: "new" }, content: [], structured: {} },
        },
      ],
    }
    const warning = (value: typeof assistant) => {
      const part = adaptSessionMessages(session, [
        { id: "msg_user", type: "user", text: "edit", time: { created: 0 } },
        value,
      ])[1].parts[0]
      return (
        part.type === "tool" &&
        part.state.status === "completed" &&
        part.state.metadata.zaovraSnapshotUnavailable === true
      )
    }
    expect(warning(assistant)).toBe(true)
    expect(warning({ ...assistant, snapshot: { start: "before", end: "after", files: ["a.txt"] } })).toBe(false)
    expect(warning({ ...assistant, snapshot: { start: "before" } })).toBe(true)
    expect(warning({ ...assistant, content: assistant.content.map((part) => ({ ...part, name: "read" })) })).toBe(false)
    expect(warning({ ...assistant, snapshot: { start: "nongit:session:0", end: "nongit:session:1" } })).toBe(false)
    expect(
      warning({
        ...assistant,
        snapshot: { start: "nongit:session:0", end: "nongit:session:1" },
        content: assistant.content.map((part) =>
          part.type === "tool" && part.state.status === "completed"
            ? { ...part, state: { ...part.state, structured: { backup: { reversible: false, reason: "capacity" } } } }
            : part,
        ),
      }),
    ).toBe(true)
    expect(
      warning({
        ...assistant,
        snapshot: { start: "nongit:session:0", end: "nongit:session:1" },
        content: assistant.content.map((part) =>
          part.type === "tool" && part.state.status === "completed"
            ? {
                ...part,
                name: "publish_artifact",
                state: { ...part.state, structured: { undoBackup: { reversible: false, reason: "capacity" } } },
              }
            : part,
        ),
      }),
    ).toBe(true)
    expect(
      warning({
        ...assistant,
        snapshot: { start: "nongit:session:0", end: "nongit:session:1" },
        content: assistant.content.map((part) => ({ ...part, name: "bash" })),
      }),
    ).toBe(true)
  })
  test("preserves durable execution failure reasons and references on reload", () => {
    const message = "输入或媒体处理超过运行时限制（RangeError）。ref=err_test"
    const result = adaptSessionMessages(session, [
      { id: "user", type: "user", text: "continue", time: { created: 0 } },
      {
        id: "assistant_failed",
        type: "assistant",
        agent: "build",
        model: session.model!,
        time: { created: 1, completed: 2 },
        content: [],
        error: { type: "unknown", message },
      },
    ])
    expect(result[1]?.message).toMatchObject({
      error: { name: "UnknownError", data: { message } },
    })
  })
  test("only reports shell history without a completion record, including after reload", () => {
    const pending: SessionMessage = {
      id: "shell_pending",
      type: "shell",
      callID: "call_pending",
      command: "build",
      output: "building",
      time: { created: 1 },
    }
    const running = adaptSessionMessages(session, [pending])
    expect(
      hasUnfinishedShell(
        running.map((item) => item.message),
        Object.fromEntries(running.map((item) => [item.message.id, item.parts])),
      ),
    ).toBe(true)
    const completed = adaptSessionMessages(session, [{ ...pending, time: { created: 1, completed: 2 } }])
    expect(
      hasUnfinishedShell(
        completed.map((item) => item.message),
        Object.fromEntries(completed.map((item) => [item.message.id, item.parts])),
      ),
    ).toBe(false)
    expect(hasUnfinishedShell([], {})).toBe(false)
  })
  test("isolates reasoning and tool IDs across messages without changing tool call IDs", () => {
    const messages: SessionMessage[] = [
      { id: "msg_user", type: "user", text: "run", time: { created: 1 } },
      ...["msg_first", "msg_second"].map(
        (id, index): SessionMessage => ({
          id,
          type: "assistant",
          agent: "build",
          model: session.model!,
          time: { created: index + 2 },
          content: [
            { id: "reasoning-0", type: "reasoning", text: id },
            {
              id: "call-0",
              type: "tool",
              name: "read",
              time: { created: index + 2 },
              state: { status: "pending", input: "" },
            },
          ],
        }),
      ),
    ]
    const parts = adaptSessionMessages(session, messages)
      .slice(1)
      .flatMap((message) => message.parts)
    expect(new Set(parts.map((part) => part.id)).size).toBe(4)
    expect(parts.filter((part) => part.type === "tool").map((part) => part.callID)).toEqual(["call-0", "call-0"])
  })
  test("maps diagnostics through the actual target without confusing same-named files", () => {
    const issue = [
      {
        severity: 1,
        message: "Current file error",
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      },
    ]
    for (const name of ["write", "edit"]) {
      const result = adaptSessionMessages(session, [
        { id: "user", type: "user", text: "Edit file", time: { created: 1 } },
        {
          id: "assistant",
          type: "assistant",
          agent: "build",
          model: session.model!,
          time: { created: 2 },
          content: [
            {
              id: "tool",
              type: "tool",
              name,
              time: { created: 2 },
              state: {
                status: "completed",
                input: { path: "src/a.ts" },
                content: [],
                structured: {
                  target: "/repo/src/a.ts",
                  lsp: {
                    diagnostics: {
                      "/repo/src/a.ts": issue,
                      "/other/src/a.ts": [{ ...issue[0], message: "Other error" }],
                    },
                    failed: [],
                  },
                },
              },
            },
          ],
        },
      ])
      expect(result[1].parts[0]).toMatchObject({
        state: { input: { filePath: "src/a.ts" }, metadata: { diagnostics: { "src/a.ts": issue } } },
      })
    }
  })
  test("maps V2 patch files into added, modified and deleted cards", () => {
    const diagnostic = { severity: 1, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }
    const result = adaptSessionMessages(session, [
      { id: "user", type: "user", text: "patch", time: { created: 1 } },
      {
        id: "assistant",
        type: "assistant",
        agent: "build",
        model: session.model!,
        time: { created: 2 },
        content: [
          {
            id: "patch",
            type: "tool",
            name: "apply_patch",
            time: { created: 2 },
            state: {
              status: "completed",
              input: {},
              content: [],
              structured: {
                applied: [
                  {
                    resource: "new.ts",
                    target: "/repo/new.ts",
                    lsp: { diagnostics: { "/repo/new.ts": [{ ...diagnostic, message: "New error" }] }, failed: [] },
                  },
                  {
                    resource: "edit.ts",
                    target: "/repo/edit.ts",
                    lsp: {
                      diagnostics: {
                        "/repo/new.ts": [{ ...diagnostic, message: "Unrelated snapshot" }],
                        "/repo/edit.ts": [{ ...diagnostic, message: "Edit error" }],
                      },
                      failed: [],
                    },
                  },
                  {
                    resource: "old.ts",
                    target: "/repo/old.ts",
                    lsp: { diagnostics: { "/repo/old.ts": [] }, failed: [] },
                  },
                ],
                files: [
                  { file: "new.ts", status: "added", patch: "+new" },
                  { file: "edit.ts", status: "modified", patch: "-old\n+new" },
                  { file: "old.ts", status: "deleted", patch: "-old" },
                ],
              },
            },
          },
        ],
      },
    ])
    expect(result[1].parts[0]).toMatchObject({
      state: {
        metadata: {
          diagnostics: {
            "new.ts": [{ ...diagnostic, message: "New error" }],
            "edit.ts": [{ ...diagnostic, message: "Edit error" }],
            "old.ts": [],
          },
          files: [
            { filePath: "new.ts", relativePath: "new.ts", type: "add", patch: "+new" },
            { filePath: "edit.ts", type: "update", patch: "-old\n+new" },
            { filePath: "old.ts", type: "delete", patch: "-old" },
          ],
        },
      },
    })
  })

  test("maps file tool paths and final formatted write content to their cards", () => {
    const patch = { file: "sample.ts", patch: "@@ -1 +1 @@\n-before\n+after", additions: 1, deletions: 1 }
    const result = adaptSessionMessages(session, [
      { id: "user", type: "user", text: "update", time: { created: 1 } },
      {
        id: "assistant",
        type: "assistant",
        agent: "build",
        model: session.model!,
        time: { created: 2 },
        content: [
          {
            id: "write",
            type: "tool",
            name: "write",
            time: { created: 2 },
            state: {
              status: "completed",
              input: { path: "sample.ts", content: "unformatted" },
              content: [],
              structured: { content: "formatted", formatting: { ran: ["prettier"], failed: [] } },
            },
          },
          {
            id: "edit",
            type: "tool",
            name: "edit",
            time: { created: 2 },
            state: {
              status: "completed",
              input: { path: "sample.ts", oldString: "before", newString: "after" },
              content: [],
              structured: { files: [patch] },
            },
          },
          {
            id: "read",
            type: "tool",
            name: "read",
            time: { created: 2 },
            state: {
              status: "running",
              input: { path: "sample.ts" },
              content: [],
              structured: {},
            },
          },
        ],
      },
    ])
    expect(result[1].parts[0]).toMatchObject({ state: { input: { filePath: "sample.ts", content: "formatted" } } })
    expect(result[1].parts[1]).toMatchObject({
      state: { input: { filePath: "sample.ts" }, metadata: { filediff: patch } },
    })
    expect(result[1].parts[2]).toMatchObject({ state: { input: { filePath: "sample.ts" } } })
  })

  test("exposes the child session returned by the V2 task tool to its card", () => {
    const result = adaptSessionMessages(session, [
      { id: "msg_user", type: "user", text: "delegate", time: { created: 1 } },
      {
        id: "msg_assistant",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        time: { created: 2 },
        content: [
          {
            id: "call_task",
            type: "tool",
            name: "task",
            time: { created: 2, completed: 3 },
            state: {
              status: "completed",
              input: { subagent_type: "explore" },
              content: [{ type: "text", text: "Done" }],
              structured: { task_id: "ses_actual_child", content: "Done" },
            },
          },
        ],
      },
    ])
    expect(result[1].parts[0]).toMatchObject({
      state: { metadata: { sessionId: "ses_actual_child", task_id: "ses_actual_child" } },
    })
  })

  test("maps a durable pending input into a visible user message", () => {
    const input: SessionInputAdmitted = {
      admittedSeq: 3,
      id: "msg_pending",
      sessionID: session.id,
      prompt: { text: "also update the tests" },
      delivery: "steer",
      timeCreated: 4,
    }

    expect(adaptSessionInput(session, input)).toMatchObject({
      message: { id: "msg_pending", role: "user", time: { created: 4 } },
      parts: [{ id: "msg_pending:text", type: "text", text: "also update the tests" }],
    })
  })

  test("preserves original request text when invocation display replaces it", () => {
    const text = "必须读取 customer-spec.md，不能自编。"
    const input: SessionInputAdmitted = {
      admittedSeq: 3,
      id: "msg_pending",
      sessionID: session.id,
      prompt: { text, invocation: "/build" },
      delivery: "steer",
      timeCreated: 4,
    }
    for (const result of [
      adaptSessionInput(session, input),
      adaptSessionMessages(session, [
        { id: input.id, type: "user", text, invocation: "/build", time: { created: 4 } },
      ])[0],
    ])
      expect(result.parts[0]).toMatchObject({
        type: "text",
        text: "/build",
        metadata: { zaovraRequestText: text, zaovraRequestInvocation: "/build" },
      })
  })

  test("keeps user attachments and assigns assistants to the consumed user turn", () => {
    const messages: SessionMessage[] = [
      {
        id: "msg_user",
        type: "user",
        text: "inspect this",
        files: [{ uri: "file:///repo/a.ts", mime: "text/typescript", name: "a.ts" }],
        agents: [{ name: "reviewer", source: { text: "@reviewer", start: 0, end: 9 } }],
        time: { created: 1 },
      },
      {
        id: "msg_assistant",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ id: "text_1", type: "text", text: "done" }],
        time: { created: 2, completed: 3 },
      },
    ]

    const result = adaptSessionMessages(session, messages)

    expect(result.map((item) => item.message.id)).toEqual(["msg_user", "msg_assistant"])
    expect(result[1].message).toMatchObject({ role: "assistant", parentID: "msg_user" })
    expect(result[0].parts.map((part) => part.type)).toEqual(["text", "file", "agent"])
    expect(result[1].parts).toEqual([
      { id: "msg_assistant:text_1", sessionID: "ses_test", messageID: "msg_assistant", type: "text", text: "done" },
    ])
  })

  test("does not attach an assistant to a newer unrelated user when a page lacks its parent", () => {
    const messages: SessionMessage[] = [
      {
        id: "msg_assistant",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ id: "text_1", type: "text", text: "older answer" }],
        time: { created: 1 },
      },
      { id: "msg_new_user", type: "user", text: "new request", time: { created: 2 } },
    ]

    expect(adaptSessionMessages(session, messages).map((item) => item.message.id)).toEqual(["msg_new_user"])
  })

  test("maps tool completion into the existing desktop tool part contract", () => {
    const messages: SessionMessage[] = [
      { id: "msg_user", type: "user", text: "run", time: { created: 1 } },
      {
        id: "msg_assistant",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [
          {
            id: "call_1",
            type: "tool",
            name: "shell",
            time: { created: 2, ran: 2, completed: 3 },
            state: {
              status: "completed",
              input: { command: "pwd" },
              structured: {},
              content: [{ type: "text", text: "/repo" }],
            },
          },
        ],
        time: { created: 2, completed: 3 },
      },
    ]

    expect(adaptSessionMessages(session, messages)[1].parts[0]).toMatchObject({
      type: "tool",
      tool: "shell",
      state: { status: "completed", output: "/repo" },
    })
  })
})
