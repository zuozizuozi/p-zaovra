import { expect, test, type Page } from "@playwright/test"
import { SessionRequest } from "@zaovra-ai/schema/session-request"
import {
  assistantMessage,
  assistantID,
  session,
  sessionID,
  setupTimeline,
  textPart,
  toolPart,
  userID,
  userMessage,
  userText,
} from "./fixture"

const errors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }) => {
  const items: string[] = []
  errors.set(page, items)
  page.on("pageerror", (error) => items.push(error.message))
})
test.afterEach(({ page }) => {
  expect(errors.get(page)).toEqual([])
})

async function stopped(
  page: Page,
  options: {
    failed?: boolean
    compaction?: boolean
    unconfirmed?: boolean
    delivery?: "interrupted" | "stopped"
    budgetFailure?: boolean
    locale?: string
    seedHistory?: boolean
    budget?: {
      limits: { tokens?: number; durationMs?: number }
      used: { tokens: number; durationMs: number }
      unreported: number
    }
  } = {},
) {
  const assistant = assistantMessage([textPart("prt_retained", "Retained partial work")])
  const { transport } = await setupTimeline(page, {
    locale: options.locale,
    seedHistory: options.seedHistory,
    messages: [
      userMessage(),
      { ...assistant, info: { ...assistant.info, finish: options.delivery ?? (options.failed ? "error" : "stopped") } },
    ],
    sessions: [session(), { ...session(), id: "ses_recovery_other", title: "Another session" }],
  })
  const calls: { method: string; body: unknown }[] = []
  await page.route(`**/api/session/${sessionID}/outcome*`, (route) =>
    route.fulfill({
      json: {
        data: {
          state: options.delivery ?? (options.failed ? "failed" : "stopped"),
          messageID: assistantID,
          termination: options.compaction
            ? { category: "request", phase: "compaction", message: "Private details" }
            : options.delivery
              ? { category: "budget", phase: "delivery", message: "Private repair details" }
              : options.unconfirmed
                ? { category: "provider_output", message: "Private operation details" }
                : { category: options.failed ? "network" : "budget", message: "Fixture stop" },
          outcomeUnknown: false,
          checks: [],
          missing: [],
        },
      },
    }),
  )
  await page.route(`**/api/session/${sessionID}/budget*`, (route) =>
    options.budgetFailure
      ? route.fulfill({ status: 503, json: { error: "Fixture budget unavailable" } })
      : route.fulfill({
          json: {
            data: options.budget ?? {
              limits: { tokens: 1000, durationMs: 60000 },
              used: { tokens: 1000, durationMs: 60000 },
              unreported: 0,
            },
          },
        }),
  )
  await page.route(`**/api/session/${sessionID}*`, (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    calls.push({ method: "PATCH", body: route.request().postDataJSON() })
    return route.fulfill({ json: { data: {} } })
  })
  await page.route(`**/api/session/${sessionID}/recover*`, (route) => {
    calls.push({ method: "recover", body: route.request().postDataJSON() })
    return route.fulfill({ json: { data: {} } })
  })
  await page.reload()
  return { transport, calls, card: page.locator('[data-component="session-budget-recovery"]') }
}

test("budget recovery lives in the conversation, validates limits and updates before continuing once", async ({
  page,
}, info) => {
  const { calls, card } = await stopped(page)
  await expect(card).toBeVisible()
  await expect(page.locator('[data-component="session-prompt-dock"] [data-component="session-recovery"]')).toHaveCount(
    0,
  )
  await expect(
    page.locator(
      '[data-component="session-outcome-dock"], [data-component="session-end-bar"], [data-component="verification-panel"]',
    ),
  ).toHaveCount(0)
  await expect(page.getByText("Retained partial work", { exact: true }).first()).toBeVisible()
  await card.getByLabel("Total tokens", { exact: true }).fill("1000")
  await card.getByRole("button", { name: "Increase budget and continue", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("Raise at least one limit")
  expect(calls).toEqual([])
  await card.getByLabel("Total tokens", { exact: true }).fill("2000")
  await card.getByLabel("Total minutes", { exact: true }).fill("5")
  await card.screenshot({ path: info.outputPath("budget-card-en.png") })
  await card.getByRole("button", { name: "Increase budget and continue", exact: true }).dblclick()
  await expect.poll(() => calls.length).toBe(2)
  expect(calls).toEqual([
    { method: "PATCH", body: { budget: { tokens: 2000, durationMs: 300000 } } },
    { method: "recover", body: { messageID: assistantID, action: "continue" } },
  ])
  await expect(card.getByRole("button", { name: "Continue requested", exact: true })).toBeDisabled()
})

test("budget PATCH failure remains actionable and never continues", async ({ page }) => {
  const { card } = await stopped(page)
  let recoveries = 0
  await page.route(`**/api/session/${sessionID}/recover*`, async (route) => {
    recoveries++
    await route.fulfill({ json: { data: {} } })
  })
  await page.route(`**/api/session/${sessionID}*`, (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 503, json: { error: "Fixture update failed" } })
      : route.fallback(),
  )
  await card.getByRole("button", { name: "Increase budget and continue", exact: true }).click()
  await expect(page.locator('[data-component="session-recovery"] [role="alert"]')).toBeVisible()
  await expect(card.getByRole("button", { name: "Increase budget and continue", exact: true })).toBeEnabled()
  expect(recoveries).toBe(0)
})

test("budget edits survive reconnecting to the same stop and submit only the displayed values", async ({ page }) => {
  const { transport, card, calls } = await stopped(page)
  const tokens = card.getByLabel("Total tokens", { exact: true })
  const minutes = card.getByLabel("Total minutes", { exact: true })
  await tokens.fill("2000")
  await minutes.fill("5")
  await minutes.blur()
  const transcript = [
    { type: "user", id: userID, text: "Build the timeline stability matrix.", time: { created: 1700000000000 } },
    {
      type: "assistant",
      id: assistantID,
      agent: "build",
      model: { id: "claude-opus-4-6", providerID: "zaovra" },
      finish: "stopped",
      time: { created: 1700000001000, completed: 1700000003000 },
      content: [{ id: "prt_retained", type: "text", text: "Restored the same budget stop" }],
    },
  ]
  await page.route("**/api/session/*/message?*", (route) => route.fulfill({ json: { data: transcript, cursor: {} } }))
  const first = (await transport.connections()).at(-1)!
  await transport.disconnect()
  await transport.waitForConnection({ after: first.id })
  await transport.writeRaw(
    "data: " + JSON.stringify({ directory: "global", payload: { type: "server.connected", properties: {} } }) + "\n\n",
  )
  await expect(page.getByText("Restored the same budget stop", { exact: true })).toBeVisible()
  await expect(tokens).toHaveValue("2000")
  await expect(minutes).toHaveValue("5")
  expect(calls).toEqual([])
  await card.getByRole("button", { name: "Increase budget and continue", exact: true }).click()
  await expect
    .poll(() => calls)
    .toEqual([
      { method: "PATCH", body: { budget: { tokens: 2000, durationMs: 300000 } } },
      { method: "recover", body: { messageID: assistantID, action: "continue" } },
    ])
})

test("switching session during budget PATCH never continues either session", async ({ page }) => {
  const { card, calls } = await stopped(page)
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(`**/api/session/${sessionID}*`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    started.resolve()
    await release.promise
    await route.fulfill({ json: { data: {} } })
  })
  await card.getByRole("button", { name: "Increase budget and continue", exact: true }).click()
  await started.promise
  await page.evaluate(() => {
    const link = document.createElement("a")
    link.href = location.pathname.replace("ses_timeline_stability", "ses_recovery_other")
    document.body.append(link)
    link.click()
    link.remove()
  })
  await expect(page).toHaveURL(/ses_recovery_other/)
  release.resolve()
  await expect(page.getByText("Budget updated; session was not continued.", { exact: true })).toBeVisible()
  expect(calls).toEqual([])
})

test("failed run offers explicit continue without changing any budget", async ({ page }) => {
  const { calls, card } = await stopped(page, { failed: true })
  await expect(card).toHaveCount(0)
  await page
    .locator('[data-component="session-recovery"]')
    .getByRole("button", { name: "Continue", exact: true })
    .click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0]).toEqual({ method: "recover", body: { messageID: assistantID, action: "continue" } })
})

for (const [locale, reason, action] of [
  ["en", "could not confirm", "new task"],
  ["zh", "无法确认上次工具操作的结果", "新任务"],
] as const)
  test(`unconfirmed tool effects require a new task without blind retry (${locale})`, async ({ page }) => {
    const { calls, card } = await stopped(page, { unconfirmed: true, locale })
    const recovery = page.locator('[data-component="session-recovery"]')
    await expect(recovery.getByRole("alert")).toContainText(reason)
    await expect(recovery.getByRole("alert")).toContainText(action)
    await expect(recovery.getByRole("button")).toHaveCount(0)
    await expect(card).toHaveCount(0)
    await expect(page.getByText("Private operation details")).toHaveCount(0)
    expect(calls).toEqual([])
  })

test("a failed automatic summary explains the pause and requires explicit continuation", async ({ page }) => {
  const { calls, card } = await stopped(page, { compaction: true })
  await expect(card).toHaveCount(0)
  const recovery = page.locator('[data-component="session-recovery"]')
  await expect(recovery.getByRole("alert")).toContainText("No follow-up request was sent")
  await expect(page.getByText("Private details")).toHaveCount(0)
  expect(calls).toEqual([])
  await recovery.getByRole("button", { name: "Continue", exact: true }).click()
  await expect.poll(() => calls).toEqual([{ method: "recover", body: { messageID: assistantID, action: "continue" } }])
})

for (const delivery of ["interrupted", "stopped"] as const)
  test(`delivery timeout (${delivery}) keeps the session budget intact and continues only once`, async ({ page }) => {
    const { calls, card } = await stopped(page, { delivery, budgetFailure: true })
    const recovery = page.locator('[data-component="session-recovery"]')
    await expect(recovery.getByRole("alert")).toContainText("Automatic repair timed out")
    await expect(page.getByText("Private repair details")).toHaveCount(0)
    await expect(card).toHaveCount(0)
    expect(calls).toEqual([])
    await recovery.getByRole("button", { name: "Continue", exact: true }).dblclick()
    await expect
      .poll(() => calls)
      .toEqual([{ method: "recover", body: { messageID: assistantID, action: "continue" } }])
  })

test("a passing claim cannot hide a failed check, and continuing the repair is explicit", async ({ page }) => {
  const check = { kind: "test", callID: "call_prt_test", command: "node --test package.test.cjs", exit: 1 }
  const assistant = assistantMessage([
    toolPart(
      "prt_test",
      "bash",
      "completed",
      { command: check.command },
      {
        output: "not ok",
        metadata: { exit: 1, verification: check },
      },
    ),
    textPart("prt_claim", "All tests passed."),
  ])
  await setupTimeline(page, {
    messages: [userMessage(), { ...assistant, info: { ...assistant.info, finish: "stop" } }],
  })
  const calls: unknown[] = []
  await page.route(`**/api/session/${sessionID}/outcome*`, (route) =>
    route.fulfill({
      json: {
        data: {
          state: "completed",
          runtime: "completed",
          verification: "failed",
          messageID: assistantID,
          outcomeUnknown: false,
          missing: [],
          checks: [
            check,
            { ...check, callID: "c2", command: "stale", supersededBy: "c3" },
            { ...check, callID: "c3", command: "passed", exit: 0 },
            { ...check, callID: "c4", command: "not run", execution: "not-run" },
          ],
        },
      },
    }),
  )
  await page.route(`**/api/session/${sessionID}/recover*`, async (route) => {
    calls.push(route.request().postDataJSON())
    await route.fulfill({ json: { data: {} } })
  })
  await page.reload()
  const card = page.locator('[data-component="session-recovery"]')
  await expect(card.getByRole("alert")).toContainText("Verification failed")
  await expect(card.locator("code")).toHaveText(check.command)
  await expect(card).toContainText("Exit code 1")
  expect(calls).toEqual([])
  const button = card.getByRole("button", { name: "Continue repair", exact: true })
  await button.evaluate((element) => {
    if (!(element instanceof HTMLButtonElement)) throw new Error("Expected a button")
    element.click()
    element.click()
  })
  await expect(card.getByRole("button", { name: "Continue requested", exact: true })).toBeDisabled()
  expect(calls).toEqual([{ messageID: assistantID, action: "continue" }])
})

for (const scenario of [
  "shown",
  "verified",
  "stale",
  "superseded",
  "other turn",
  "no check",
  "mixed",
  "invalid",
] as const) {
  test(`a successful command with unlinked requirements is advisory only: ${scenario}`, async ({ page }) => {
    const check = { kind: "test", callID: "test", command: "node --test package.test.cjs", exit: 0 }
    const assistant = assistantMessage([
      toolPart(
        "prt_test",
        "bash",
        "completed",
        { command: check.command },
        {
          output: "ok",
          metadata: { exit: 0, verification: check },
        },
      ),
      textPart("prt_claim", "All tests passed."),
    ])
    await setupTimeline(page, {
      messages: [userMessage(), { ...assistant, info: { ...assistant.info, finish: "stop" } }],
    })
    const calls: string[] = []
    page.on("request", (request) => {
      if (request.url().includes("/recover") || request.url().includes("/budget")) calls.push(request.method())
    })
    const clause = 'Keep <img src="bad"> literal.\n' + "x".repeat(400)
    const missing = ["requirement 1 unverified: first", "requirement 5 unverified: " + clause]
    if (scenario === "mixed") missing.push("declared unverified: check again")
    if (scenario === "invalid") missing.push("requirement 0 unverified: ")
    await page.route(`**/api/session/${sessionID}/outcome*`, (route) =>
      route.fulfill({
        json: {
          data: {
            state: "completed",
            runtime: "completed",
            verification: scenario === "verified" ? "verified" : "unverified",
            messageID: scenario === "other turn" ? "msg_before" : assistantID,
            outcomeUnknown: false,
            checks:
              scenario === "no check"
                ? []
                : [
                    { ...check, callID: "earlier", exit: 1, supersededBy: "test" },
                    scenario === "superseded" ? { ...check, supersededBy: "later" } : check,
                  ],
            missing: scenario === "stale" ? [...missing, "stale: test (test)"] : missing,
          },
        },
      }),
    )
    const response = page.waitForResponse((r) => r.url().includes("/outcome"))
    await page.reload()
    await (await response).finished()
    await expect(page.getByText("All tests passed.", { exact: true }).last()).toBeVisible()
    const status = page.locator('[data-component="verification-scope"]')
    const details = page.locator('[data-component="verification-requirements"]')
    if (scenario === "shown") {
      await expect(status).toHaveText(
        "All check commands exited with code 0. Evidence is missing for 2 of the requirements.",
      )
      const summary = details.locator("summary")
      await expect(summary).toHaveText("View unverified requirements")
      const rows = details.getByRole("listitem", { includeHidden: true })
      await expect(rows).toHaveCount(0)
      await summary.press("Enter")
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(0)).toHaveAttribute("value", "1")
      await expect(rows.nth(1)).toHaveAttribute("value", "5")
      expect(await rows.allTextContents()).toEqual(["first", clause])
      await expect(details.locator("img")).toHaveCount(0)
      expect(await details.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await summary.click()
      await expect(rows).toHaveCount(0)
      await expect(page.locator('[data-component="session-recovery"] button')).toHaveCount(0)
    } else if (scenario === "stale") {
      await expect(status).toHaveText("The recorded checks could not be matched to the current files.")
      await expect(page.locator('[data-component="session-recovery"] button')).toHaveCount(0)
    } else await expect(status).toHaveCount(0)
    if (scenario !== "shown") await expect(details).toHaveCount(0)
    expect(calls).toEqual([])
  })
}

for (const blocked of [true, false]) {
  test(
    blocked
      ? "workdir repair requires explicit intent and does not invent an exit code"
      : "a permission rejection offers no automatic directory repair",
    async ({ page }) => {
      const command = "node --test package.test.cjs"
      const assistant = assistantMessage([
        toolPart(
          "prt_blocked",
          "bash",
          "error",
          { command, workdir: "source.cjs" },
          {
            metadata: blocked ? { phase: "input", reason: "invalid-workdir" } : { phase: "permission" },
            error: "Command did not run.",
          },
        ),
        textPart("prt_claim", "All passed."),
      ])
      await setupTimeline(page, {
        messages: [userMessage(), { ...assistant, info: { ...assistant.info, finish: "stop" } }],
      })
      const calls: unknown[] = []
      await page.route(`**/api/session/${sessionID}/outcome*`, (route) =>
        route.fulfill({
          json: {
            data: {
              state: "completed",
              runtime: "completed",
              verification: "unverified",
              outcomeUnknown: false,
              messageID: assistantID,
              missing: ["not-run: test (blocked)"],
              checks: [
                {
                  kind: "test",
                  callID: "blocked",
                  command,
                  exit: -1,
                  execution: "not-run",
                  ...(blocked ? { notRunReason: "invalid-workdir" } : {}),
                },
              ],
            },
          },
        }),
      )
      await page.route(`**/api/session/${sessionID}/recover*`, async (route) => {
        calls.push(route.request().postDataJSON())
        await route.fulfill({ json: { data: {} } })
      })
      const response = page.waitForResponse((r) => r.url().includes("/outcome"))
      await page.reload()
      await response
      const card = page.locator('[data-component="session-recovery"]')
      if (!blocked) {
        await expect(page.getByText("All passed.", { exact: true }).last()).toBeVisible()
        await expect(card).toHaveCount(0)
        expect(calls).toEqual([])
        return
      }
      await expect(card.getByRole("alert")).toContainText("Check did not run")
      await expect(card).toContainText("new model request")
      await expect(card.locator("code")).toHaveText(command)
      await expect(card).not.toContainText("Exit code")
      expect(calls).toEqual([])
      await card.getByRole("button", { name: "Continue verification", exact: true }).click()
      await expect.poll(() => calls).toEqual([{ messageID: assistantID, action: "continue" }])
    },
  )
}

test("a repair without a new test still shows the preceding failed check at the current answer", async ({ page }) => {
  const check = { kind: "test", callID: "previous", command: "node --test ledger.test.cjs", exit: 1 }
  const assistant = assistantMessage([
    toolPart(
      "prt_repeat",
      "bash",
      "error",
      { command: check.command },
      {
        metadata: { phase: "input", reason: "reported-operation" },
        error: "Tool not executed: this operation already returned a result.",
      },
    ),
    textPart("prt_claim", "All tests passed."),
  ])
  await setupTimeline(page, {
    messages: [
      userMessage([userText(SessionRequest.REPAIR_PROMPT)]),
      { ...assistant, info: { ...assistant.info, finish: "stop" } },
    ],
  })
  const calls: unknown[] = []
  await page.route(`**/api/session/${sessionID}/outcome*`, (route) =>
    route.fulfill({
      json: {
        data: {
          state: "completed",
          runtime: "completed",
          verification: "failed",
          outcomeUnknown: false,
          messageID: assistantID,
          missing: [],
          checks: [check],
        },
      },
    }),
  )
  await page.route(`**/api/session/${sessionID}/recover*`, async (route) => {
    calls.push(route.request().postDataJSON())
    await route.fulfill({ json: { data: {} } })
  })
  await page.reload()
  const card = page.locator('[data-component="session-recovery"]')
  await expect(card.getByRole("alert")).toContainText("Verification failed")
  await expect(card.locator("code")).toHaveText(check.command)
  await expect(page.getByText(/It was not repeated/)).toBeVisible()
  expect(calls).toEqual([])
  await card.getByRole("button", { name: "Continue repair", exact: true }).click()
  await expect.poll(() => calls).toEqual([{ messageID: assistantID, action: "continue" }])
})

test("an earlier failed check stays with its answer after a queued task completes", async ({ page }) => {
  const first = assistantMessage([textPart("prt_claim", "All checks passed.")])
  const next = assistantMessage([textPart("prt_answer", "Second result")], {
    id: "msg_1004_next",
    parentID: "msg_1003_next",
    created: 1700000005000,
  })
  await setupTimeline(page, {
    messages: [
      userMessage(),
      { ...first, info: { ...first.info, finish: "stop" } },
      userMessage([userText("Next request", { id: "prt_next" })], { id: "msg_1003_next", created: 1700000004000 }),
      { ...next, info: { ...next.info, finish: "stop" } },
    ],
    notices: [
      {
        id: "msg_1002_notice",
        type: "synthetic",
        time: { created: 1700000003000 },
        sessionID,
        turn: userID,
        text: "Private delivery receipt",
        host: {
          version: 1,
          kind: "delivery",
          receipt: {
            request: userID,
            started: 1700000000000,
            tokens: 512,
            decision: "unverified",
            missing: ["failed: test (call)"],
          },
        },
      },
    ],
  })
  const failure = page.locator('[data-component="recorded-check-failure"]')
  await expect(failure).toHaveCount(1)
  await expect(failure).toBeVisible()
  await expect(failure).toContainText("still failing")
  await expect(page.locator('[data-component="session-recovery"] button')).toHaveCount(0)
  await expect(page.getByText("Private delivery receipt")).toHaveCount(0)
  const text = await page.locator("body").innerText()
  expect(text.indexOf("All checks passed.")).toBeGreaterThanOrEqual(0)
  expect(text.indexOf("still failing")).toBeGreaterThan(text.indexOf("All checks passed."))
  expect(text.lastIndexOf("Second result")).toBeGreaterThan(text.indexOf("still failing"))
})

test("unavailable budget never offers a blind continue", async ({ page }) => {
  const { calls, card } = await stopped(page, { budgetFailure: true })
  await expect(card.getByRole("alert")).toContainText("Could not load")
  await expect(card.getByRole("button", { name: "Increase budget and continue", exact: true })).toHaveCount(0)
  expect(calls).toEqual([])
})

test("Chinese budget card stays readable in the conversation", async ({ page }, info) => {
  const { card } = await stopped(page, { locale: "zh" })
  await expect(card.getByRole("button", { name: "提高预算并继续", exact: true })).toBeVisible()
  await expect(page.getByText("已达到会话预算，任务已停止。", { exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath("budget-card-zh.png"), fullPage: true })
})

test("raising a token-only budget preserves the unlimited duration axis", async ({ page }) => {
  const { calls, card } = await stopped(page, {
    budget: {
      limits: { tokens: 1000 },
      used: { tokens: 1000, durationMs: 5000 },
      unreported: 0,
    },
  })
  await expect(card.getByLabel("Total minutes", { exact: true })).toHaveValue("")
  await card.getByRole("button", { name: "Increase budget and continue", exact: true }).click()
  await expect.poll(() => calls.length).toBe(2)
  expect(calls[0]).toEqual({ method: "PATCH", body: { budget: { tokens: 1250 } } })
})

test("a failed continue can be retried explicitly", async ({ page }) => {
  const { calls } = await stopped(page, { failed: true })
  let rejected = true
  await page.route(`**/api/session/${sessionID}/recover*`, async (route) => {
    if (!rejected) return route.fallback()
    rejected = false
    await route.fulfill({ status: 409, json: { error: "Fixture recovery conflict" } })
  })
  const button = page
    .locator('[data-component="session-recovery"]')
    .getByRole("button", { name: "Continue", exact: true })
  await button.click()
  await expect(page.locator('[data-component="session-recovery"] [role="alert"]')).toBeVisible()
  await button.click()
  await expect.poll(() => calls.length).toBe(1)
})

test("pending recovery queries keep the virtual timeline and composer connected", async ({ page }) => {
  await stopped(page, { failed: true, seedHistory: true })
  await page.route(`**/api/session/${sessionID}/outcome*`, (route) =>
    route.fulfill({ status: 503, json: { error: "Fixture outcome unavailable" } }),
  )
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Jump to latest", exact: true }).click()
  const recovery = page.locator('[data-component="session-recovery"]')
  const retry = recovery.getByRole("button", { name: "Retry", exact: true })
  await expect(retry).toBeVisible()
  const editor = page.locator('[data-component="prompt-input"][contenteditable="true"]')
  await editor.fill("Keep this draft through the recovery request")
  const editorNode = await editor.elementHandle()
  const viewportNode = await page.locator('[data-component="session-panel"] .scroll-view__viewport').elementHandle()
  expect(editorNode).not.toBeNull()
  expect(viewportNode).not.toBeNull()
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(`**/api/session/${sessionID}/outcome*`, async (route) => {
    started.resolve()
    await release.promise
    await route.fulfill({
      json: {
        data: {
          state: "failed",
          messageID: assistantID,
          termination: { category: "network", message: "Fixture 429" },
          outcomeUnknown: false,
          checks: [],
          missing: [],
        },
      },
    })
  })
  try {
    await retry.click()
    await started.promise
    await expect(editor).toBeVisible()
    expect(await editorNode!.evaluate((node) => node.isConnected)).toBe(true)
    expect(await viewportNode!.evaluate((node) => node.isConnected)).toBe(true)
    await editor.fill("Typing remains available while recovery is pending")
    await expect(editor).toHaveText("Typing remains available while recovery is pending")
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled()
  } finally {
    release.resolve()
  }
  await expect(recovery.getByRole("button", { name: "Continue", exact: true })).toBeEnabled()
  await expect(editor).toHaveText("Typing remains available while recovery is pending")
  expect(await editorNode!.evaluate((node) => node.isConnected)).toBe(true)
  expect(await viewportNode!.evaluate((node) => node.isConnected)).toBe(true)
})
