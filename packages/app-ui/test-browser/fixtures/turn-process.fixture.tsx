import { expect, test } from "bun:test"
import { createStore } from "solid-js/store"
import { Show, For, createRoot } from "solid-js"
import { render } from "solid-js/web"
import type { AssistantMessage, Message, Part, ToolPart, UserMessage } from "@zaovra-ai/sdk/v2"
import { I18nProvider } from "@zaovra-ai/ui/context/i18n"
import { dict } from "../../../ui/src/i18n/zh"
import { ToolErrorCard, ToolFailureNotice } from "../../../session-ui/src/components/tool-error-card"
import { ToolRecoverySummary } from "../../../session-ui/src/components/tool-recovery-summary"
import { quietToolFailures } from "../../../session-ui/src/components/tool-recovery"
import { TimelineRow } from "../../src/pages/session/timeline/timeline-row"
import { placeToolFailuresAfterAnswer } from "../../src/pages/session/timeline/tool-failure-rows"
import { TurnProcessSummary, settledTurnStatus } from "../../src/pages/session/timeline/turn-process-summary"
import { createTimelineProjection } from "../../src/pages/session/timeline/projection"

const user: UserMessage = {
  id: "user",
  sessionID: "session",
  role: "user",
  time: { created: 1 },
  agent: "build",
  model: { providerID: "fixture", modelID: "offline" },
}
const first: AssistantMessage = {
  id: "first",
  sessionID: "session",
  role: "assistant",
  parentID: "user",
  time: { created: 2, completed: 3 },
  finish: "tool-calls",
  agent: "build",
  mode: "build",
  providerID: "fixture",
  modelID: "offline",
  path: { cwd: "/test", root: "/test" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
}
const last: AssistantMessage = { ...first, id: "last", finish: "stop", time: { created: 4, completed: 5 } }
const failure: ToolPart = {
  id: "read-failure",
  callID: "read-call",
  messageID: first.id,
  sessionID: user.sessionID,
  type: "tool",
  tool: "read",
  state: {
    status: "error",
    input: { filePath: "missing.html" },
    error: "File not found: missing.html",
    metadata: { readFailure: "not_found" },
    time: { start: 2, end: 3 },
  },
}
const success: ToolPart = {
  ...failure,
  id: "write",
  callID: "write",
  messageID: last.id,
  tool: "write",
  state: {
    status: "completed",
    input: { filePath: "missing.html", content: "<h1>Ready</h1>" },
    output: "Written",
    title: "write",
    metadata: {},
    time: { start: 4, end: 5 },
  },
}
const request: Part = {
  id: "request",
  messageID: user.id,
  sessionID: user.sessionID,
  type: "text",
  text: "做一个小游戏",
}
const answer: Part = { ...request, id: "answer", messageID: last.id, text: "小游戏已做好，打开 index.html 即可游玩。" }
const app = await import("../../src/i18n/zh")
const dictionary: Record<string, string> = { ...dict, ...app.dict }
const value = {
  locale: () => "zh",
  t: (key: string, params?: Record<string, string | number | boolean>) =>
    (dictionary[key] ?? key).replace(/{{\s*(\w+)\s*}}/g, (_, name) => String(params?.[name] ?? "")),
}

function mount(blocked = false, before = false) {
  const completed = { ...last, id: "msg_last", sessionID: "ses_process", turn: "msg_request", seq: 5 }
  const written = { ...success, messageID: completed.id, sessionID: completed.sessionID, settledSeq: 6 }
  const owner = { ...first, id: "msg_first", sessionID: "ses_process", turn: "msg_request", seq: 2 }
  const reported: ToolPart = {
    ...failure,
    messageID: owner.id,
    sessionID: owner.sessionID,
    settledSeq: 3,
    failureDisposition: {
      version: 1,
      sessionID: owner.sessionID,
      assistantMessageID: owner.id,
      turnID: owner.turn,
      callID: failure.callID,
      basisSeq: 8,
      status: blocked ? "failed" : "exploratory",
      reason: blocked ? "tool-error" : "exploratory-miss",
      ...(blocked
        ? {}
        : {
            evidence: { assistantMessageID: written.messageID, callID: written.callID, settledSeq: written.settledSeq },
          }),
    },
  }
  const tools = blocked ? [reported] : [reported, written]
  const quiet = quietToolFailures({
    message: owner,
    messages: [owner, completed],
    parts: { [owner.id]: [reported], [completed.id]: blocked ? [] : [written] },
    working: false,
  })
  const [state, setState] = createStore({ folded: true })
  const host = document.createElement("main")
  document.body.append(host)
  const dispose = render(
    () => (
      <I18nProvider value={value}>
        <div data-component="fixture-turn" style={{ "max-width": "720px", margin: "64px auto", padding: "24px" }}>
          <p style={{ "text-align": "right", "margin-bottom": "24px" }}>做一个小游戏</p>
          <Show when={!before} fallback={<button class="text-xs text-text-weak">用时 4 秒 ⌄</button>}>
            <TurnProcessSummary
              seconds={4}
              tools={tools}
              status={settledTurnStatus(
                [first, last],
                quiet.length !== tools.filter((part) => part.state.status === "error").length,
              )}
              folded={state.folded}
              onToggle={() => setState("folded", !state.folded)}
            />
          </Show>
          <Show when={before}>
            <ToolErrorCard tool="read" error="File not found: missing.html" />
          </Show>
          <Show when={!before && !state.folded && quiet.length > 0}>
            <ToolRecoverySummary parts={quiet} recovered={false} />
          </Show>
          <p data-slot="final-answer" style={{ "margin-top": "24px", "margin-bottom": "24px", "font-size": "16px" }}>
            {blocked ? "无法读取所需文件，当前任务未能完成。" : answer.text}
          </p>
          <Show when={!before && blocked}>
            <ToolFailureNotice error="File not found: missing.html" />
            <ToolErrorCard tool="read" error="File not found: missing.html" />
          </Show>
        </div>
      </I18nProvider>
    ),
    host,
  )
  return {
    host,
    state,
    dispose: () => {
      dispose()
      host.remove()
    },
  }
}

async function evidence(name: string, host: HTMLElement) {
  const folder = process.env.ZAOVRA_COMPONENT_EVIDENCE
  if (!folder) return
  await Bun.write(
    `${folder}/${name}.html`,
    `<!doctype html><html><head><meta charset="utf-8"><title>${name} · 组件DOM取证</title><link rel="stylesheet" href="${process.env.ZAOVRA_COMPONENT_CSS}"><style>body{background:#161616;color:#e6e6e6;font-family:Segoe UI,Microsoft YaHei,sans-serif}button{cursor:pointer}main{min-height:680px}</style></head><body>${document.getElementById("zaovra-icon-sprite")?.outerHTML ?? ""}${host.outerHTML}</body></html>`,
  )
}

test("normal completion folds exploratory failure into a neutral count, and expansion preserves original input and error", async () => {
  const before = mount(false, true)
  await evidence("before-read-then-complete", before.host)
  before.dispose()
  const fixture = mount()
  try {
    // Folded, the heading already names what happened and how many attempts failed.
    expect(fixture.host.querySelector("[data-slot=process-counts]")?.textContent).toBe(
      "编辑 1 项、另外1项操作（1个失败）",
    )
    expect(fixture.host.textContent).toContain("用时 4 秒")
    expect(fixture.host.querySelector("[data-slot=turn-terminal-status]")).toBeNull()
    expect(fixture.host.textContent).not.toContain("当前未执行")
    expect(fixture.host.querySelector("[data-kind=tool-error-card]")).toBeNull()
    expect(fixture.host.querySelector("pre")).toBeNull()
    await evidence("after-read-then-complete-folded", fixture.host)
    fixture.host.querySelector<HTMLButtonElement>("[data-component=turn-process-summary] button")!.click()
    expect(fixture.state.folded).toBe(false)
    expect(fixture.host.textContent).toContain("1个失败")
    fixture.host.querySelector<HTMLButtonElement>("[data-component=tool-recovery-summary] button")!.click()
    await Promise.resolve()
    expect(fixture.host.textContent).toContain("missing.html")
    expect(fixture.host.textContent).toContain("File not found: missing.html")
    expect(fixture.host.querySelector("[data-component=tool-error-card-icon]")).toBeNull()
    await evidence("after-read-then-complete-expanded", fixture.host)
  } finally {
    fixture.dispose()
  }
})

test("blocking failure remains visible after the answer with an explanation and actionable next step", async () => {
  const before = mount(true, true)
  await evidence("before-blocking-failure", before.host)
  before.dispose()
  const fixture = mount(true)
  try {
    const notice = fixture.host.querySelector("[data-component=tool-failure-notice]")!
    const answer = fixture.host.querySelector("[data-slot=final-answer]")!
    expect(fixture.host.querySelector("[data-kind=tool-error-card]")).not.toBeNull()
    expect(fixture.host.querySelector("[data-slot=turn-terminal-status]")?.textContent).toBe("需要处理")
    expect(notice.textContent).toContain("没有找到 missing.html")
    expect(notice.textContent).toContain("你可以提供这个文件")
    expect(answer.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    await evidence("after-blocking-failure", fixture.host)
  } finally {
    fixture.dispose()
  }
})

test("stopped and interrupted headings keep their actual terminal state", () => {
  expect(settledTurnStatus([{ ...last, finish: "stopped" }], false)).toBe("stopped")
  expect(settledTurnStatus([{ ...last, finish: "interrupted" }], false)).toBe("interrupted")
  expect(
    settledTurnStatus([{ ...last, error: { name: "MessageAbortedError", data: { message: "aborted" } } }], false),
  ).toBe("interrupted")
  expect(settledTurnStatus([last], false)).toBeUndefined()
})

test("English terminal headings render stopped and interrupted without an idle label", async () => {
  const english = await import("../../src/i18n/en")
  const dictionary: Record<string, string> = english.dict
  const host = document.createElement("div")
  const [state, setState] = createStore({ status: "stopped" as "stopped" | "interrupted" | undefined })
  const dispose = render(
    () => (
      <I18nProvider
        value={{
          locale: () => "en",
          t: (key, params) =>
            (dictionary[key] ?? key).replace(/{{\s*(\w+)\s*}}/g, (_, name) => String(params?.[name] ?? "")),
        }}
      >
        <TurnProcessSummary seconds={4} tools={[]} status={state.status} folded onToggle={() => {}} />
      </I18nProvider>
    ),
    host,
  )
  try {
    expect(host.textContent).toContain("Stopped")
    setState("status", "interrupted")
    expect(host.textContent).toContain("Interrupted")
    setState("status", undefined)
    // A turn with nothing to expand shows its duration without a toggle.
    expect(host.textContent).toBe("Took 4s")
    expect(host.querySelector("button") === null).toBe(true)
    expect(host.textContent).not.toContain("Not executing")
  } finally {
    dispose()
  }
})

for (const locale of ["zh", "en"] as const)
  test(`background queries and cancellation requests never count as command runs in ${locale}`, async () => {
    const labels: Record<string, string> = locale === "zh" ? app.dict : (await import("../../src/i18n/en")).dict
    const host = document.createElement("div")
    const job = (action: string): ToolPart => ({
      ...success,
      id: action,
      callID: action,
      tool: "bash_job",
      state: { status: "running", input: { action, job_id: "original" }, time: { start: 4 } },
    })
    const [state, setState] = createStore({ tools: [job("get")] })
    const dispose = render(
      () => (
        <I18nProvider
          value={{
            locale: () => locale,
            t: (key, params) =>
              (labels[key] ?? key).replace(/{{\s*(\w+)\s*}}/g, (_, name) => String(params?.[name] ?? "")),
          }}
        >
          <TurnProcessSummary tools={state.tools} folded onToggle={() => {}} />
        </I18nProvider>
      ),
      host,
    )
    const summary = () => host.querySelector("[data-slot=process-counts]")?.textContent
    try {
      expect(summary()).toBe(locale === "zh" ? "查询后台命令 1 次" : "Background command checks · 1")
      setState("tools", [
        {
          ...failure,
          tool: "bash",
          state: {
            status: "error",
            input: { command: "node check.js", workdir: "missing" },
            error: "Working directory not found",
            time: { start: 4, end: 5 },
          },
        },
      ])
      expect(summary()).toBe(locale === "zh" ? "命令调用 1 次（1个失败）" : "Command calls · 1 (1 failed)")
      setState("tools", [job("get"), job("wait"), job("cancel"), { ...success, tool: "bash" }])
      expect(summary()).toBe(
        locale === "zh"
          ? "命令调用 1 次、查询后台命令 2 次、请求取消后台命令 1 次"
          : "Command calls · 1, Background command checks · 2, Background cancellation requests · 1",
      )
      setState("tools", [job("legacy")])
      expect(summary()).toBe(locale === "zh" ? "后台命令操作 1 次" : "Background command operations · 1")
    } finally {
      dispose()
    }
  })

for (const locale of ["zh", "en"] as const)
  test(`only matching host verdicts qualify the failure total in ${locale}`, async () => {
    const labels: Record<string, string> = locale === "zh" ? app.dict : (await import("../../src/i18n/en")).dict
    const owner = { ...first, id: "msg_repair", sessionID: "ses_process", turn: "msg_request", seq: 2 }
    const recovered: ToolPart = {
      ...failure,
      messageID: owner.id,
      sessionID: owner.sessionID,
      tool: "bash",
      settledSeq: 3,
      state: {
        status: "error",
        input: { command: "node once.cjs", workdir: "once.cjs" },
        error: "Command did not run",
        time: { start: 2, end: 3 },
      },
      failureDisposition: {
        version: 1,
        sessionID: owner.sessionID,
        assistantMessageID: owner.id,
        turnID: owner.turn,
        callID: failure.callID,
        basisSeq: 8,
        status: "recovered",
        reason: "same-operation",
        evidence: { assistantMessageID: "msg_corrected", callID: "corrected-call", settledSeq: 6 },
      },
    }
    const unrelated = { ...recovered, id: "another", callID: "another" }
    const [state, set] = createStore<{ tools: ToolPart[] }>({ tools: [recovered] })
    const host = document.createElement("div")
    const messages = new Map([[owner.id, owner]])
    const dispose = render(
      () => (
        <I18nProvider
          value={{
            locale: () => locale,
            t: (key, params) =>
              (labels[key] ?? key).replace(/{{\s*(\w+)\s*}}/g, (_, name) => String(params?.[name] ?? "")),
          }}
        >
          <TurnProcessSummary tools={state.tools} messageByID={messages} folded onToggle={() => {}} />
        </I18nProvider>
      ),
      host,
    )
    const summary = () => host.querySelector("[data-slot=process-counts]")?.textContent
    try {
      expect(summary()).toBe(
        locale === "zh" ? "命令调用 1 次（1个失败，其中1个已恢复）" : "Command calls · 1 (1 failed, 1 recovered)",
      )
      set("tools", [unrelated, recovered])
      expect(summary()).toBe(
        locale === "zh" ? "命令调用 2 次（2个失败，其中1个已恢复）" : "Command calls · 2 (2 failed, 1 recovered)",
      )
      const failed = locale === "zh" ? "命令调用 1 次（1个失败）" : "Command calls · 1 (1 failed)"
      set("tools", [unrelated])
      expect(summary()).toBe(failed)
      set("tools", [{ ...recovered, messageID: "msg_missing" }])
      expect(summary()).toBe(failed)
      set("tools", [{ ...recovered, settledSeq: 9 }])
      expect(summary()).toBe(failed)
    } finally {
      dispose()
    }
  })

test("uncertain effects explain that current state must be checked before retrying", () => {
  const host = document.createElement("div")
  const dispose = render(
    () => (
      <I18nProvider value={value}>
        <ToolFailureNotice error="Outcome may have occurred; partial write" />
      </I18nProvider>
    ),
    host,
  )
  try {
    expect(host.textContent).toContain("操作结果尚未确认")
    expect(host.textContent).toContain("请检查文件或输出后再决定是否重试")
  } finally {
    dispose()
  }
})

test("confirmed empty Stop renders stopped while output interruption stays interrupted", () => {
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(
    () => (
      <I18nProvider value={value}>
        <TurnProcessSummary tools={[]} status={settledTurnStatus([], false, true)} folded={true} onToggle={() => {}} />
        <TurnProcessSummary
          tools={[]}
          status={settledTurnStatus([{ ...last, finish: "interrupted" }], false)}
          folded={true}
          onToggle={() => {}}
        />
      </I18nProvider>
    ),
    root,
  )
  expect([...root.querySelectorAll("[data-slot=turn-terminal-status]")].map((node) => node.textContent)).toEqual([
    "已停止",
    "已中断",
  ])
  expect(settledTurnStatus([], false)).toBeUndefined()
  dispose()
  root.remove()
})

for (const continuation of ["继续", "continue", "补充要求", "修改要求"])
  test("paged source failure remains prominent through projection hydration and remount: " + continuation, () => {
    const original: UserMessage = { ...user, id: "original", time: { created: 0 } }
    const parts: Record<string, Part[]> = {
      original: [{ ...request, messageID: original.id, text: "必须先读 customer-spec.md，缺失不能自编。" }],
      user: [{ ...request, text: continuation }],
      first: [{ ...failure, state: { ...failure.state, input: { path: "customer-spec.md" } } }],
      last: [
        { ...success, state: { ...success.state, input: { path: "customer-spec.md", content: "placeholder" } } },
        { ...answer, text: "已完成。" },
      ],
    }
    const before = JSON.stringify(parts)
    const mountPage = () =>
      createRoot((disposeRoot) => {
        const [state, setState] = createStore({ messages: [user, first, last] as Message[], complete: false })
        const projection = createTimelineProjection({
          messages: () => state.messages,
          userMessages: () => state.messages.filter((message): message is UserMessage => message.role === "user"),
          parts: (id) => parts[id] ?? [],
          status: () => ({ type: "idle" }),
          showReasoningSummaries: () => false,
          inlineComments: () => false,
          historyComplete: () => state.complete,
        })
        const host = document.createElement("main")
        document.body.append(host)
        const disposeView = render(
          () => (
            <I18nProvider value={value}>
              <TurnProcessSummary
                tools={[failure, success]}
                status={settledTurnStatus([first, last], !projection.quietParts().has(failure.id))}
                folded={true}
                onToggle={() => {}}
              />
              <For each={projection.rows()}>
                {(row) => {
                  if (row._tag !== "AssistantPart" || row.group.type !== "part") return null
                  const part = parts[row.group.ref.messageID]?.find((item) => item.id === row.group.ref.partID)
                  if (part?.type === "text") return <p data-slot="paged-answer">{part.text}</p>
                  if (part?.type !== "tool" || part.state.status !== "error") return null
                  return (
                    <Show when={!projection.quietParts().has(part.id)}>
                      <div data-slot="paged-failure">
                        <ToolFailureNotice error="Unable to read customer-spec.md" />
                      </div>
                    </Show>
                  )
                }}
              </For>
            </I18nProvider>
          ),
          host,
        )
        return {
          host,
          setState,
          projection,
          dispose: () => {
            disposeView()
            host.remove()
            disposeRoot()
          },
        }
      })
    const check = (view: ReturnType<typeof mountPage>) => {
      expect([...view.projection.quietParts()]).toEqual([])
      expect(view.host.querySelector("[data-slot=turn-terminal-status]")?.textContent).toBe("需要处理")
      const failed = view.host.querySelector("[data-slot=paged-failure]")
      expect(failed?.textContent).toContain("customer-spec.md")
      expect(view.host.querySelector("[data-slot=paged-answer]")?.compareDocumentPosition(failed!)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    }
    const view = mountPage()
    check(view)
    view.setState({ messages: [original, user, first, last], complete: true })
    check(view)
    view.dispose()
    const reopened = mountPage()
    check(reopened)
    reopened.dispose()
    expect(JSON.stringify(parts)).toBe(before)
  })

for (const text of ["缺少必需规格文件，无法完成，请提供。", "已完成。"])
  for (const tool of ["list", "write"])
    test("required missing read stays below the final answer after " + tool + ": " + text, () => {
      if (failure.state.status !== "error" || success.state.status !== "completed") throw Error("fixtures")
      const missing: ToolPart = {
        ...failure,
        state: {
          ...failure.state,
          input: { path: "customer-spec.md" },
          error: "Unable to read customer-spec.md",
          metadata: { readFailure: "not_found" },
        },
      }
      const listing: ToolPart = {
        ...success,
        tool,
        state: { ...success.state, input: { path: tool === "write" ? "customer-spec.md" : "." } },
      }
      const final: Part = { ...answer, text }
      const parts = {
        user: [{ ...request, text: "必须读取 customer-spec.md，缺失时不能自编。" }],
        first: [missing],
        last: [listing, final],
      }
      const quiet = new Set(
        quietToolFailures({ message: last, messages: [user, first, last], parts, working: false }).map(
          (part) => part.id,
        ),
      )
      const failedRow = new TimelineRow.AssistantPart({
        userMessageID: user.id,
        group: { type: "part", key: missing.id, ref: { messageID: first.id, partID: missing.id } },
        previousAssistantPart: false,
      })
      const answerRow = new TimelineRow.AssistantPart({
        userMessageID: user.id,
        group: { type: "part", key: final.id, ref: { messageID: last.id, partID: final.id } },
        previousAssistantPart: true,
      })
      const rows = placeToolFailuresAfterAnswer(
        [failedRow, answerRow],
        (id) => parts[id as keyof typeof parts] ?? [],
        quiet,
        true,
      )
      const host = document.createElement("main")
      document.body.append(host)
      const dispose = render(
        () => (
          <I18nProvider value={value}>
            <TurnProcessSummary
              tools={[missing, listing]}
              status={settledTurnStatus([first, last], !quiet.has(missing.id))}
              folded={true}
              onToggle={() => {}}
            />
            <For each={rows}>
              {(row) =>
                row === answerRow ? (
                  <p data-slot="required-answer">{text}</p>
                ) : (
                  <Show when={!quiet.has(missing.id)}>
                    <div data-slot="required-failure">
                      <ToolFailureNotice error="Unable to read customer-spec.md" />
                    </div>
                  </Show>
                )
              }
            </For>
          </I18nProvider>
        ),
        host,
      )
      expect(host.querySelector("[data-slot=turn-terminal-status]")?.textContent).toBe("需要处理")
      expect(host.querySelector("[data-slot=required-failure]")?.textContent).toContain("customer-spec.md")
      expect(
        host
          .querySelector("[data-slot=required-answer]")
          ?.compareDocumentPosition(host.querySelector("[data-slot=required-failure]")!),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      dispose()
      host.remove()
    })
