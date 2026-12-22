import { expect, test } from "@playwright/test"
import { installStressSessionTabs, installTimelineSettings, mockStressTimeline } from "./timeline-test-helpers"
import type { MeasurementAPI, MeasurementStatus } from "../../../src/measurement"

for (const lang of ["zh", "en"] as const) {
  test("desktop measurement consent is voluntary and reversible in " + lang, async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 840 })
    await mockStressTimeline(page)
    await installTimelineSettings(page)
    await installStressSessionTabs(page, { desktop: true })
    await page.route("**/global/models-network*", (route) =>
      route.fulfill({ json: { autoRefresh: false, source: "https://models.dev" } }),
    )
    await page.addInitScript((locale) => {
      localStorage.setItem("zaovra.global.dat:language", JSON.stringify({ locale }))
      localStorage.setItem("zaovra-theme-id", "oc-2")
      localStorage.setItem("zaovra-color-scheme", locale === "zh" ? "light" : "dark")
      const listeners = new Set<() => void>()
      let state: MeasurementStatus = JSON.parse(localStorage.getItem("consent-test") || "null") ?? {
        choice: "undecided",
        deleting: false,
        revision: 0,
      }
      const host = window as Window & { testMeasurement?: MeasurementAPI }
      host.testMeasurement = {
        status: async () => ({ ...state }),
        choose: async (allow) => {
          state = { choice: allow ? "allowed" : "declined", revision: state.revision + 1, deleting: false }
          localStorage.setItem("consent-test", JSON.stringify(state))
          listeners.forEach((fn) => fn())
          return { ...state }
        },
        accepted: async () => {
          throw new Error("Passive UI must not count as activity")
        },
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
    }, lang)
    await page.goto("/")
    await expect(page.locator('[data-component="prompt-input-v2"]').first()).toBeVisible()
    const banner = page.locator('[data-action="measurement-invite"]')
    await expect(banner).toBeVisible()
    await expect(banner).toContainText("Neon")
    await expect(banner).toContainText("60")
    await expect(page.getByText("Sign in before you start coding.")).toHaveCount(0)
    await page.screenshot({ path: info.outputPath("invite-" + lang + ".png") })
    await page.setViewportSize({ width: 764, height: 800 })
    const details = banner.getByRole("button", { name: /查看统计选项|Review options/ })
    const accept = banner.getByRole("button", { name: /同意统计|Allow measurement/ })
    await expect(details).toBeVisible()
    await expect(accept).toHaveCount(0)
    await expect(banner).toContainText(/默认关闭|off by default/)
    const bounds = await banner.boundingBox()
    const prompt = await page.locator('[data-component="prompt-input-v2"]').first().boundingBox()
    expect(bounds!.y + bounds!.height).toBeLessThan(prompt!.y)
    await page.screenshot({ path: info.outputPath("compact-" + lang + ".png") })
    await details.click()
    await expect(accept).toBeVisible()
    await expect(banner).toContainText("Neon")
    await expect(banner).toContainText("60")
    await expect.poll(() => page.evaluate(() => localStorage.getItem("consent-test"))).toBeNull()
    await banner.getByRole("button", { name: /收起|Collapse/ }).click()
    await expect(accept).toHaveCount(0)
    await banner.getByRole("button", { name: /暂不参与|No thanks/ }).click()
    await page.setViewportSize({ width: 1280, height: 840 })
    await expect(banner).toHaveCount(0)
    await page.reload()
    await expect(page.locator('[data-component="prompt-input-v2"]').first()).toBeVisible()
    await page.keyboard.press("Control+Comma")
    const settings = page.locator('[data-action="measurement-settings"]:visible')
    await expect(settings).toHaveCount(1)
    await settings.scrollIntoViewIfNeeded()
    await expect(settings).toContainText(/已关闭|Measurement is off/)
    await settings.getByRole("button", { name: /同意统计|Allow measurement/ }).click()
    await expect(settings).toContainText(/已开启|Measurement is on/)
    await page.screenshot({ path: info.outputPath("settings-" + lang + ".png") })
    await page
      .getByText(/^(隐私与网络|Privacy & Network|Privacy and Network|Privacy & network|Privacy and network)$/)
      .first()
      .click()
    await expect(settings).toContainText(/已开启|Measurement is on/)
    await settings.getByRole("button", { name: /关闭并删除|Turn off and delete/ }).click()
    await expect(settings).toContainText(/已关闭|Measurement is off/)
    await expect(banner).toHaveCount(0)
  })
}
