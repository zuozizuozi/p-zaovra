import { expect, test } from "@playwright/test"
import { fixture } from "./session-timeline-stress.fixture"
import {
  installStressSessionTabs,
  installTimelineSettings,
  mockStressTimeline,
  stressDraftHref,
  stressSessionHref,
} from "./timeline-test-helpers"

test("an early Enter leaves the draft unsent while project agents are loading", async ({ page }) => {
  await mockStressTimeline(page)
  await installTimelineSettings(page)
  const draftID = "waiting_on_agents"
  await installStressSessionTabs(page, { desktop: true, draftID })
  const agents = Promise.withResolvers<void>()
  const writes: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === "POST" && path.startsWith("/api/session")) writes.push(path)
  })
  await page.route("**/api/agent*", async (route) => {
    await agents.promise
    await route.fallback()
  })
  const editor = page.locator('[data-component="prompt-input"][contenteditable=true]')
  const status = page.locator('[data-component="prompt-agent-unavailable"]')
  const text = "Keep this draft until I send it"
  try {
    await page.goto(stressDraftHref(draftID), { waitUntil: "domcontentloaded" })
    await editor.fill(text)
    await editor.press("Enter")
    await expect(status).toContainText("unsent")
    await expect(editor).toHaveText(text)
    expect(writes).toEqual([])
  } finally {
    agents.resolve()
  }
  await expect(status).toBeHidden()
  await expect(editor).toHaveText(text)
  expect(writes).toEqual([])
})

for (const boundary of ["lineage", "location"] as const) {
  test(`a real session route stays visible while ${boundary} loads`, async ({ page }) => {
    await mockStressTimeline(page)
    await installTimelineSettings(page)
    await installStressSessionTabs(page)
    const response = Promise.withResolvers<void>()
    const url = boundary === "lineage" ? `**/api/session/${fixture.sourceID}` : "**/api/location*"
    await page.route(url, async (route) => {
      await response.promise
      await route.fallback()
    })
    try {
      await page.goto(stressSessionHref(fixture.sourceID))
      await expect(page.locator('[data-component="draft-loading"]')).toBeVisible()
    } finally {
      response.resolve()
    }
    await expect(page.locator('[data-component="prompt-input"]').first()).toBeVisible()
    await expect(page.locator('[data-component="draft-loading"]')).toHaveCount(0)
  })
}

test("a slow directory check renders a draft loading state instead of a blank pane", async ({ page }) => {
  await mockStressTimeline(page)
  await installTimelineSettings(page)
  await installStressSessionTabs(page, { draftID: "slow_directory_draft" })
  const waiting = Promise.withResolvers<void>()
  await page.route("**/api/location*", async (route) => {
    await waiting.promise
    await route.fallback()
  })
  await page.goto(stressDraftHref("slow_directory_draft"))
  await expect(page.locator('[data-component="draft-loading"]')).toBeVisible()
  waiting.resolve()
  await expect(page.locator('[contenteditable="true"]').first()).toBeVisible()
  await expect(page.locator('[data-component="draft-loading"]')).toHaveCount(0)
})

test("new conversation reuses an empty draft without creating a session and preserves typed drafts", async ({
  page,
}) => {
  await mockStressTimeline(page)
  await installTimelineSettings(page)
  await installStressSessionTabs(page, { draftID: "retained_draft" })
  const creates: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/session") creates.push(request.url())
  })
  const drafts = () =>
    page.evaluate(
      () =>
        (JSON.parse(localStorage.getItem("zaovra.window.browser.dat:tabs")!) as { type: string }[]).filter(
          (tab) => tab.type === "draft",
        ).length,
    )
  await page.goto(stressDraftHref("retained_draft"))
  const composer = page.locator('[contenteditable="true"]').first()
  await expect(composer).toBeVisible()
  for (let i = 0; i < 5; i++) await page.keyboard.press("Control+n")
  await expect.poll(drafts).toBe(1)
  await composer.fill("Keep this unsent task")
  await page.keyboard.press("Control+n")
  await expect.poll(drafts).toBe(2)
  await expect(composer).toBeEmpty()
  await page.goto(stressDraftHref("retained_draft"))
  await expect(composer).toHaveText("Keep this unsent task")
  expect(creates).toEqual([])
})

test("a restored draft in a missing directory recovers to an available project", async ({ page }) => {
  await mockStressTimeline(page)
  await installTimelineSettings(page)
  await installStressSessionTabs(page, { draftID: "missing_directory_draft" })
  await page.addInitScript(() => {
    const key = "zaovra.window.browser.dat:tabs"
    const tabs = JSON.parse(localStorage.getItem(key)!) as { type: string; directory?: string }[]
    for (const tab of tabs) if (tab.type === "draft") tab.directory = "/deleted-project"
    localStorage.setItem(key, JSON.stringify(tabs))
  })
  await page.route("**/api/location*", async (route) => {
    if (
      ![...new URL(route.request().url()).searchParams.values()].some((value) => value.includes("/deleted-project"))
    ) {
      await route.fallback()
      return
    }
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        name: "DirectoryUnavailableError",
        data: { directory: "/deleted-project" },
      }),
    })
  })
  await page.goto(stressDraftHref("missing_directory_draft"))
  await expect(page.locator('[contenteditable="true"]').first()).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const tabs = JSON.parse(localStorage.getItem("zaovra.window.browser.dat:tabs")!) as {
          type: string
          directory?: string
        }[]
        return tabs.find((tab) => tab.type === "draft")?.directory
      }),
    )
    .toBe(fixture.directory)
  await page.keyboard.press("Control+n")
  await expect(page.getByText("Directory unavailable", { exact: true })).toHaveCount(0)
})

for (const change of ["finish", "switch"] as const) {
  test(`a pending new chat cannot submit the previous draft, then ${change}`, async ({ page }) => {
    await mockStressTimeline(page)
    await installTimelineSettings(page)
    await installStressSessionTabs(page)
    const source = stressSessionHref(fixture.sourceID)
    await page.goto(source)
    const editor = page.locator('[data-component="prompt-input"]').first()
    await expect(editor).toHaveJSProperty("isContentEditable", true)
    await editor.fill("UNSENT_SOURCE_ONLY")
    const sent: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/session"))
        sent.push(request.url())
    })
    const waiting = Promise.withResolvers<void>()
    const requested = page.waitForRequest("**/api/location*")
    await page.route(
      "**/api/location*",
      async (route) => {
        await waiting.promise
        await route.fallback()
      },
      { times: 1 },
    )
    try {
      await page.keyboard.press("Control+n")
      await requested
      await expect(editor).toHaveAttribute("aria-busy", "true")
      await expect(editor).toHaveAttribute("aria-readonly", "true")
      await expect(editor).toHaveJSProperty("isContentEditable", false)
      await expect(editor).not.toBeEditable()
      await editor.evaluate((element) => {
        const clipboardData = new DataTransfer()
        clipboardData.setData("text/plain", "NOT_FOR_SOURCE")
        element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }))
        element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
        element.closest("form")?.requestSubmit()
      })
      await expect(editor).toHaveText("UNSENT_SOURCE_ONLY")
      if (change === "switch") {
        await page.evaluate((path) => {
          const link = document.createElement("a")
          link.href = path
          document.body.append(link)
          link.click()
          link.remove()
        }, stressSessionHref(fixture.targetID))
        await expect(page).toHaveURL(new URL(stressSessionHref(fixture.targetID), page.url()).href)
      }
    } finally {
      waiting.resolve()
    }
    const request = await requested
    await (await request.response())?.finished()
    await expect(editor).toHaveJSProperty("isContentEditable", true)
    await expect(editor).toBeEditable()
    if (change === "switch") await expect(page).toHaveURL(new URL(stressSessionHref(fixture.targetID), page.url()).href)
    else await expect(page).toHaveURL(/\/new-session\?draftId=/)
    await expect(editor).toBeEmpty()
    await editor.fill("DESTINATION_ONLY")
    await page.goBack()
    await expect(page).toHaveURL(new URL(source, page.url()).href)
    await expect(editor).toHaveText("UNSENT_SOURCE_ONLY")
    expect(sent).toEqual([])
  })
}
