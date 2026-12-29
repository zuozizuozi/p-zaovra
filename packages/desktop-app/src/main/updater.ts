import { formatVersion } from "@zaovra-ai/app/updater"
import electron, { app, dialog } from "electron"
import pkg from "electron-updater"
import { CHANNEL, UPDATER_ENABLED } from "./constants"
import { createUpdaterController, type UpdaterReadyRecord } from "./updater-controller"
import { getLogger } from "./logging"
import { getStore } from "./store"
import { setAppQuitting } from "./windows"
import { installUpdate } from "./updater-install"
import { backupUpdateDatabase, updateDatabasePath } from "./update-backup"
import { createSidecarEnv } from "./sidecar-env"
import { homedir } from "node:os"
import { join } from "node:path"

const { autoUpdater } = pkg
const key = "ready"

export function setupAutoUpdater() {
  const logger = getLogger()
  autoUpdater.logger = logger
  autoUpdater.channel = CHANNEL === "beta" ? "beta" : "latest"
  autoUpdater.allowPrerelease = CHANNEL === "beta"
  autoUpdater.allowDowngrade = false
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  logger.log("auto updater configured", {
    channel: autoUpdater.channel,
    allowPrerelease: autoUpdater.allowPrerelease,
    allowDowngrade: autoUpdater.allowDowngrade,
    currentVersion: app.getVersion(),
  })

  const store = getStore("zaovra.updater")
  return createUpdaterController({
    enabled: UPDATER_ENABLED,
    channel: CHANNEL,
    currentVersion: app.getVersion(),
    automatic: {
      get: () => store.get("autoCheck") !== false,
      set: (enabled) => store.set("autoCheck", enabled),
      lastCheck: () => (typeof store.get("lastCheck") === "number" ? (store.get("lastCheck") as number) : 0),
      recordCheck: (time) => store.set("lastCheck", time),
    },

    backend: {
      checkForUpdates: () => autoUpdater.checkForUpdates(),
      downloadUpdate: () => autoUpdater.downloadUpdate(),
      quitAndInstall: () =>
        installUpdate({
          updater: autoUpdater,
          lifecycle: electron.autoUpdater,
          quitting: setAppQuitting,
          beforeInstall: () =>
            backupUpdateDatabase({
              source: updateDatabasePath(
                createSidecarEnv({
                  env: process.env,
                  platform: process.platform,
                  packaged: app.isPackaged,
                  channel: CHANNEL,
                  userDataPath: app.getPath("userData"),
                  resourcesPath: process.resourcesPath,
                }),
                homedir(),
              ),
              directory: join(app.getPath("userData"), "update-backups"),
              version: app.getVersion(),
            }),
        }),
    },
    persistence: {
      get() {
        const value = store.get(key)
        if (!value || typeof value !== "object" || !("version" in value) || typeof value.version !== "string") return
        return { version: value.version } satisfies UpdaterReadyRecord
      },
      set: (value) => store.set(key, value),
      clear: () => store.delete(key),
    },
    log: (message, data) => logger.log(message, data),
  })
}

export async function showUpdaterDialog(controller: ReturnType<typeof setupAutoUpdater>, alertOnFail: boolean) {
  const state = await controller.check()
  if (state.status === "error") {
    if (!alertOnFail) return
    await dialog.showMessageBox({ type: "error", message: "Update check failed.", title: "Update Error" })
    return
  }
  if (state.status === "up-to-date") {
    if (!alertOnFail) return
    await dialog.showMessageBox({ type: "info", message: "You're up to date.", title: "No Updates" })
    return
  }
  if (state.status === "available") {
    const response = await dialog.showMessageBox({
      type: "info",
      message: `发现新版本 ${formatVersion(state.version)}，是否下载？`,
      title: "更新可用",
      buttons: ["下载", "稍后"],
      defaultId: 0,
      cancelId: 1,
    })
    if (response.response !== 0) return
    const downloaded = await controller.download()
    if (downloaded.status === "ready") return showUpdaterDialog(controller, alertOnFail)
    if (downloaded.status === "error")
      await dialog.showMessageBox({ type: "error", message: downloaded.message, title: "下载失败" })
    return
  }
  if (state.status !== "ready") return

  const response = await dialog.showMessageBox({
    type: "info",
    message: `新版本 ${formatVersion(state.version)} 已准备好，重启以完成更新。`,
    title: "更新已就绪",
    buttons: ["重启以完成更新", "稍后"],
    defaultId: 0,
    cancelId: 1,
  })
  if (response.response === 0) await controller.install()
}
