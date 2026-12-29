import { test } from "node:test"
import assert from "node:assert/strict"
import { AppUpdater } from "electron-updater/out/AppUpdater.js"
import { createUpdaterController } from "../src/main/updater-controller.ts"

for (const [channel, current, target, expected] of [
  ["prod", "0.3.4", "0.3.5-beta.1", "error"],
  ["prod", "0.3.4", "0.3.5-rc.1", "error"],
  ["prod", "0.3.4", "0.3.5", "available"],
  ["prod", "0.3.4", "0.3.4", "up-to-date"],
  ["prod", "0.3.4", "0.3.3", "up-to-date"],
  ["beta", "0.3.3-beta.1", "0.3.4", "error"],
  ["beta", "0.3.3-beta.1", "0.3.4-beta.1", "available"],
]) {
  test(`${channel} update from ${current} to ${target} → ${expected}`, async () => {
    const updater = new AppUpdater(undefined, { version: current })
    updater.channel = channel === "prod" ? "latest" : "beta"
    updater.allowPrerelease = channel === "beta"
    updater.allowDowngrade = false
    const calls = []
    let persisted = { version: target }
    const controller = createUpdaterController({
      enabled: true,
      channel,
      currentVersion: current,
      backend: {
        async checkForUpdates() {
          const updateInfo = { version: target }
          return { isUpdateAvailable: await updater.isUpdateAvailable(updateInfo), updateInfo }
        },
        async downloadUpdate() {
          calls.push("download")
        },
        quitAndInstall() {
          calls.push("install")
        },
      },
      persistence: {
        get: () => persisted,
        set: (value) => {
          persisted = value
        },
        clear: () => {
          persisted = undefined
        },
      },
    })
    await controller.start()
    assert.equal((await controller.check()).status, expected)
    assert.deepEqual(calls, [])
    await controller.download()
    if (expected !== "available") {
      assert.equal(persisted, undefined)
      await assert.rejects(controller.install(), /not ready/i)
      assert.deepEqual(calls, [])
      return
    }
    assert.equal(controller.getState().status, "ready")
    assert.deepEqual(calls, ["download"])
    await controller.install()
    assert.deepEqual(calls, ["download", "install"])
  })
}
