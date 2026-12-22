import { expect, test, type Page } from "@playwright/test"
import {
  assistantID,
  assistantMessage,
  completedAssistantInfo,
  messageUpdated,
  partUpdated,
  session,
  sessionID,
  setupTimeline,
  status,
  textPart,
  toolPart,
  userMessage,
  userText,
} from "./fixture"

const report = "检查结果.md"
const documentText = [
  "# 本轮检查结果",
  "",
  "## Windows 升级和恢复",
  "",
  "在隔离环境里从 Beta 0.3.0 升级到 0.3.1，再用升级前的备份恢复到空配置。以下是两次打开应用后的对照结果。",
  "",
  "| 场景 | 实际表现 | 验证依据 |",
  "| --- | --- | --- |",
  "| 升级后重开 | 会话、笔记、手动修改的知识页都在 | 逐项比对内容和版本 |",
  "| 清空笔记 | 笔记归零，手动修改的知识页仍能打开 | 再次读取并比对正文 |",
  "| 从备份恢复 | 恢复出清空前的笔记和原会话 | 数据库完整性检查通过，会话内容一致 |",
  "| 强退后离线重开 | 保留已经完成的操作，没有自动重发请求 | 两个文件各写入一次 |",
  "",
  "## 验证和建议",
  "",
  "1. **已验证**　在当前 Windows 机器上，升级后的数据可以从备份恢复。",
  "2. **待验证**　尚未在第二台机器上验证迁移。换机前请保留原备份。",
  "",
  "[检查明细](明细.md)",
  "",
  "![](https://asset.invalid/track.png)",
  '<img src="https://asset.invalid/tag.png" onerror="throw Error()">',
  '<script>throw Error("unexpected script")</script>',
].join("\n")

const result = (page: Page) => page.locator('[data-component="turn-deliverables"]')
const reader = (page: Page) => page.locator('[data-component="markdown-document"]')
const write = (path = report, id = "prt_preview_write") => toolPart(id, "write", "completed", { filePath: path })

async function setup(
  page: Page,
  options: { legacy?: boolean; narrow?: boolean; named?: boolean; history?: boolean; zh?: boolean } = {},
) {
  const requests: string[] = []
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  const answer = textPart(
    "prt_preview_answer",
    "升级后，旧会话、笔记和你手动改过的知识页都在。我还用升级前的备份恢复了一次，清空前的笔记也能找回来。\n\n逐项对照放在[检查结果](检查结果.md)里。第二台机器还没验证，换机前请保留原备份。",
  )
  const assistant = assistantMessage(options.history ? [write(), answer] : [], { completed: !!options.history })
  if (options.zh) await page.addInitScript(() => localStorage.setItem("zaovra-color-scheme", "dark"))
  const timeline = await setupTimeline(page, {
    sessions: [session({ agent: "build", ...(options.zh ? { title: "Windows 版升级验收" } : {}) })],
    messages: [
      userMessage([
        userText(
          options.named
            ? "请整理升级和恢复的检查结果，写到 检查结果.md"
            : "这次升级后我的旧数据还在吗？请把实测结果整理成文档，没验证的部分也标出来。",
        ),
      ]),
      assistant,
    ],
    viewport: { width: options.narrow ? 720 : 1440, height: 900 },
    settings: { newLayoutDesigns: !options.legacy },
    locale: options.zh ? "zh" : "en",
    v2ToolUpdates: true,
    reducedMotion: true,
  })
  await page.route("https://asset.invalid/**", (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  await page.route(/\/file(?:\?|$)/, (route) =>
    route.fulfill({ json: [report, "明细.md", "补充.md"].map((path) => ({ path, name: path, type: "file" })) }),
  )
  await page.route(/\/file\/content(?:\?|$)/, (route) => {
    const path = new URL(route.request().url()).searchParams.get("path")!
    requests.push(path)
    return route.fulfill({ json: { type: "text", content: path === report ? documentText : "# " + path } })
  })
  return {
    ...timeline,
    requests,
    errors,
    async finish() {
      await timeline.send(partUpdated(answer))
      await timeline.send(messageUpdated(completedAssistantInfo(assistant.info)))
      await timeline.send(status("idle"))
      await expect(result(page)).toContainText(report)
    },
  }
}

for (const legacy of [false, true]) {
  test(
    "previews a requested Markdown result once without moving the editor, legacy=" + legacy,
    async ({ page }, info) => {
      const run = await setup(page, { legacy, named: true, zh: !legacy })
      const editor = page.locator('[data-component="prompt-input"][contenteditable="true"]')
      await editor.fill("顺便检查第二台机器的情况")
      await run.send(partUpdated(write()))
      await expect(reader(page).getByRole("heading", { name: "本轮检查结果" })).toBeVisible()
      await expect(reader(page).getByRole("table")).toContainText("保留已经完成的操作")
      await expect(editor).toBeFocused()
      await expect(editor).toHaveText("顺便检查第二台机器的情况")
      await run.settle()
      expect(run.requests.filter((path) => path.startsWith("https:"))).toEqual([])
      await expect(reader(page).locator("img,script")).toHaveCount(0)
      await page.screenshot({ path: info.outputPath("live-report.png") })
      await page.getByRole("button", { name: /^(Source file|源文件)$/ }).click()
      await expect(reader(page)).not.toBeVisible()
      await expect(page.getByRole("button", { name: /^(Source file|源文件)$/ })).toHaveAttribute("aria-pressed", "true")
      await page
        .locator('button[aria-pressed="false"]')
        .filter({ hasText: /^(Artifact preview|成果预览)$/ })
        .click()
      await expect(reader(page).getByRole("table")).toBeVisible()
      await reader(page).getByText("检查明细").click()
      await expect(reader(page).getByRole("heading", { name: "明细.md" })).toBeVisible()
      await run.finish()
      await run.settle()
      await expect(reader(page).getByRole("heading", { name: "明细.md" })).toBeVisible()
      expect(run.errors).toEqual([])
    },
  )
}

test("waits for the final declaration when a plain write is not a publication", async ({ page }, info) => {
  const run = await setup(page, { zh: true })
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "dark")
  await run.send(partUpdated(write()))
  await run.settle()
  await expect(reader(page)).not.toBeVisible()
  await run.finish()
  await expect(reader(page).getByRole("table")).toBeVisible()
  await expect(page.getByText(/第二台机器还没验证/)).toBeVisible()
  await run.settle()
  await page.screenshot({ path: info.outputPath("final-report.png") })
  expect(run.errors).toEqual([])
})

test("a late file check cannot override the user's command dialog", async ({ page }) => {
  const run = await setup(page, { named: true })
  const pending = Promise.withResolvers<void>()
  await page.route(/\/file(?:\?|$)/, async (route) => {
    await pending.promise
    await route.fallback()
  })
  await run.send(partUpdated(write()))
  await expect(result(page)).toContainText(report)
  await page.keyboard.press("Control+k")
  await expect(page.getByRole("dialog")).toBeVisible()
  pending.resolve()
  await expect(result(page).locator("button").filter({ hasText: "Artifact preview" })).toHaveJSProperty(
    "disabled",
    false,
  )
  await page.keyboard.press("Escape")
  await run.finish()
  await run.settle()
  await expect(reader(page)).not.toBeVisible()
  await result(page).getByRole("button", { name: "Artifact preview" }).click()
  await expect(reader(page).getByRole("table")).toBeVisible()
  expect(run.errors).toEqual([])
})

test("a missing output cannot launch the reader or fetch any file content", async ({ page }) => {
  const run = await setup(page, { named: true })
  await page.route(/\/file(?:\?|$)/, (route) => route.fulfill({ json: [] }))
  await run.send(partUpdated(write()))
  await run.finish()
  await expect(result(page).getByRole("button", { name: "Retry" })).toBeVisible()
  await expect(result(page).getByRole("button", { name: "Artifact preview" })).toBeDisabled()
  await expect(reader(page)).not.toBeVisible()
  expect(run.requests).not.toContain(report)
  expect(run.errors).toEqual([])
})

test("closing the pane suppresses later results from the same turn", async ({ page }) => {
  const run = await setup(page, { named: true })
  await run.send(partUpdated(write()))
  await expect(reader(page)).toBeVisible()
  await page.getByRole("button", { name: "Close tab", exact: true }).click()
  await expect(reader(page)).not.toBeVisible()
  await run.send(partUpdated(toolPart("prt_preview_second", "publish_artifact", "completed", { path: "补充.md" })))
  await run.finish()
  await expect(result(page)).toContainText("补充.md")
  await run.settle()
  await expect(reader(page)).not.toBeVisible()
  expect(run.requests).not.toContain("补充.md")
  expect(run.errors).toEqual([])
})

for (const scenario of ["history", "narrow"]) {
  test("keeps automatic previews out of " + scenario, async ({ page }) => {
    const run = await setup(page, { named: true, history: scenario === "history", narrow: scenario === "narrow" })
    if (scenario === "narrow") {
      await run.send(partUpdated(write()))
      await run.finish()
    }
    await expect(result(page)).toContainText(report)
    await run.settle()
    await expect(reader(page)).not.toBeVisible()
    expect(run.requests).not.toContain(report)
    expect(run.errors).toEqual([])
  })
}

test("a normal stop with no visible answer offers a single explicit continue action", async ({ page }) => {
  const assistant = assistantMessage([], { completed: false })
  const run = await setupTimeline(page, { messages: [userMessage(), assistant], v2ToolUpdates: true })
  const message = "模型结束了本轮请求，但没有返回可见回答。已保留之前的工作，未自动重试。"
  await page.route("**/api/session/" + sessionID + "/outcome*", (route) =>
    route.fulfill({
      json: {
        data: {
          state: "stopped",
          messageID: assistantID,
          termination: { category: "output-exhausted", message },
          outcomeUnknown: false,
          checks: [],
          missing: [],
        },
      },
    }),
  )
  await run.send(messageUpdated({ ...completedAssistantInfo(assistant.info), finish: "stop" }))
  await run.send(status("idle"))
  const recovery = page.locator('[data-component="session-recovery"]')
  await expect(recovery.getByRole("alert")).toHaveText(message)
  await expect(recovery.getByRole("button")).toHaveCount(1)
  await expect(result(page)).toHaveCount(0)
})
