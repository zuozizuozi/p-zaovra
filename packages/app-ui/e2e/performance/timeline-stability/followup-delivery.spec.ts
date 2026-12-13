import { expect, test } from "@playwright/test"
import { assistantMessage, model, session, setupTimeline, userMessage } from "./fixture"

for (const newLayoutDesigns of [true, false]) {
  test(
    "recovers an unconfirmed queued input without sending a newer draft in layout " + newLayoutDesigns,
    async ({ page }) => {
      const providerID = "fixture"
      await setupTimeline(page, {
        messages: [userMessage(), assistantMessage([], { completed: false })],
        providerID,
        sessions: [session({ agent: "build", model: { id: model.modelID, providerID } })],
        settings: { newLayoutDesigns },
      })
      const calls: { id: string; delivery: string; prompt: { text: string } }[] = []
      await page.route(/\/api\/session\/[^/]+\/prompt(?:\?|$)/, async (route) => {
        const data = route.request().postDataJSON()
        calls.push(data)
        if (calls.length === 1) return route.abort("connectionreset")
        return route.fulfill({ json: { data: { ...data, admittedSeq: 9, timeCreated: Date.now() } } })
      })

      const chip = page.locator('[data-component="followup-chip"]')
      await expect(page.locator('[data-slot="prompt-model-control"]')).toContainText("Opus")
      await expect(chip).toBeVisible()
      if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click()
      await expect(chip).toHaveAttribute("aria-pressed", "true")
      const input = page.locator('[data-component="prompt-input"][contenteditable="true"]')
      const dock = page.locator('[data-component="session-followup-dock"]')
      const first = "Queue this after the current task"
      const unsent = "Keep this draft in the editor"
      await input.fill(first)
      await input.press("Enter")
      await expect.poll(() => calls.length).toBe(1)
      await expect(dock).toContainText(first)
      await expect(dock).toContainText("Delivery unconfirmed")
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({ delivery: "queue", prompt: { text: first } })
      await input.fill(unsent)
      await expect(dock.getByRole("button", { name: "Edit", exact: true })).toBeDisabled()
      await dock.getByRole("button", { name: "Retry queue", exact: true }).click()
      await expect(dock).toHaveCount(0)
      await expect(input).toHaveText(unsent)
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual(calls[0])
    },
  )
}
