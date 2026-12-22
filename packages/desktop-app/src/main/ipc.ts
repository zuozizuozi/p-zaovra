import { measurementHost, measurementStore } from "./measurement-host"
import { createArtifactPreview } from "./artifact-preview"
import { artifactFileAction } from "./artifact-server"
import { inspectArtifactFile, saveArtifactFile } from "./artifact-save"
import type { ArtifactPreviewAPI } from "@zaovra-ai/app/artifact-preview"
import { execFile } from "node:child_process"
import {
  discoverProviderModels,
  detectProviderProtocol,
  type ProviderDiscoveryInput,
} from "@zaovra-ai/app/provider-discovery"
import { readFile, stat, writeFile } from "node:fs/promises"
import { feedbackArchive, submitFeedback } from "./feedback"
import { feedbackDiagnostics } from "./logging"
import { captureFeedbackScreenshot } from "./feedback-capture"
import { Feedback } from "@zaovra-ai/schema/feedback"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"
import { convertAttachment } from "./attachment-convert"
import { storeAttachment } from "./attachment-store"
import { app, BrowserWindow, Notification, clipboard, dialog, ipcMain, net, shell } from "electron"
import type { IpcMainEvent, IpcMainInvokeEvent } from "electron"
import type { DesktopMenuAction } from "@zaovra-ai/app/desktop-menu"

import type { FatalRendererError, LinuxDisplayBackend, ServerReadyData, TitlebarTheme } from "../preload/types"
import { runDesktopMenuAction } from "./desktop-menu-actions"
import { setForceFocus } from "./debug"
import { assertAttachmentBudget, createPickedFileAuthorizations } from "./attachment-picker"
import { getStore, removeStoreFileIfEmpty } from "./store"
import { writeStore } from "./store-write"
import { queueStoreWrite } from "./store-write-queue"
import { writeStoreAtomically } from "./store-atomic"
import {
  getPinchZoomEnabled,
  getWindowID,
  isAllowedExternalUrl,
  isTrustedRendererUrl,
  setPinchZoomEnabled,
  setTitlebar,
  updateTitlebar,
} from "./windows"
import type { UpdaterController } from "./updater-controller"
import { createUpdaterSubscriptions } from "./updater-subscriptions"

const pickerFilters = (ext?: string[]) => {
  if (!ext || ext.length === 0) return undefined
  return [{ name: "Files", extensions: ext }]
}

const pickedFiles = createPickedFileAuthorizations()
const allowedOpenApps = new Set([
  "Visual Studio Code",
  "Cursor",
  "Zed",
  "TextMate",
  "Antigravity",
  "Terminal",
  "iTerm",
  "Ghostty",
  "Warp",
  "Xcode",
  "Android Studio",
  "Sublime Text",
  "code",
  "cursor",
  "zed",
  "powershell",
])

export function isAllowedOpenApp(value: string) {
  return allowedOpenApps.has(value)
}

export function isTrustedIpcSender(event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame">) {
  return event.senderFrame === event.sender.mainFrame && isTrustedRendererUrl(event.senderFrame?.url)
}

type Deps = {
  localServerExit: () => number | null
  killSidecar: () => Promise<void> | void
  relaunch: () => void
  awaitInitialization: () => Promise<ServerReadyData>
  consumeInitialDeepLinks: () => Promise<string[]> | string[]
  getDefaultServerUrl: () => Promise<string | null> | string | null
  setDefaultServerUrl: (url: string | null) => Promise<void> | void
  isFirstLaunchOnboardingPending: () => Promise<boolean> | boolean
  finishFirstLaunchOnboarding: (
    createDefaultProject: boolean,
  ) => Promise<null | { directory: string; fallback: boolean } | { needsDirectory: true }> | null
  isOldLayoutEligible: () => Promise<boolean> | boolean
  getDisplayBackend: () => Promise<LinuxDisplayBackend | null>
  setDisplayBackend: (backend: LinuxDisplayBackend | null) => Promise<void> | void
  parseMarkdown: (markdown: string) => Promise<string> | string
  checkAppExists: (appName: string) => Promise<boolean> | boolean
  resolveAppPath: (appName: string) => Promise<string | null>
  updater: UpdaterController
  showUpdater: () => Promise<void> | void
  setBackgroundColor: (color: string) => void
  exportDebugLogs: () => Promise<string>
  recordFatalRendererError: (error: FatalRendererError) => Promise<void> | void
}

export function registerIpcHandlers(deps: Deps) {
  const conversions = new Map<number, { id: string; controller: AbortController }>()
  const updaterSubscriptions = createUpdaterSubscriptions()
  const resolvedApps = new Map<number, Set<string>>()
  const handle = <Args extends unknown[], Result>(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: Args) => Result,
  ) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedIpcSender(event)) throw new Error("Untrusted IPC sender")
      if (
        channel.startsWith("store-") &&
        typeof args[0] === "string" &&
        args[0].toLowerCase().includes(measurementStore)
      )
        throw new Error("Reserved store")
      return listener(event, ...(args as Args))
    })
  const on = <Args extends unknown[]>(channel: string, listener: (event: IpcMainEvent, ...args: Args) => void) =>
    ipcMain.on(channel, (event, ...args) => {
      if (!isTrustedIpcSender(event)) return
      listener(event, ...(args as Args))
    })
  const meter = measurementHost()
  handle("measurement-status", () => meter?.status())
  handle("measurement-choose", (_event, allow: boolean) => meter?.choose(allow))
  handle("measurement-accepted", (_event, revision: number) => meter?.accepted(revision))
  const previews = new Map<number, ArtifactPreviewAPI>()
  const preview = (event: IpcMainInvokeEvent) => {
    const existing = previews.get(event.sender.id)
    if (existing) return existing
    const value = createArtifactPreview(event.sender)
    previews.set(event.sender.id, value)
    event.sender.once("destroyed", () => previews.delete(event.sender.id))
    return value
  }
  handle("artifact-read-pdf", (event, input: Parameters<ArtifactPreviewAPI["readPDF"]>[0]) =>
    preview(event).readPDF(input),
  )
  handle("artifact-open", (event, input: Parameters<ArtifactPreviewAPI["open"]>[0]) => preview(event).open(input))
  handle("artifact-bounds", (event, input: Parameters<ArtifactPreviewAPI["bounds"]>[0]) => preview(event).bounds(input))
  handle("artifact-action", (event, input: Parameters<ArtifactPreviewAPI["action"]>[0]) => preview(event).action(input))
  handle("artifact-state", (event, id: string) => preview(event).state(id))
  handle("artifact-file-action", (_event, input: Parameters<typeof artifactFileAction>[0]) =>
    artifactFileAction(input, async (file, action) => {
      if (action === "reveal") return shell.showItemInFolder(file)
      const error = await shell.openPath(file)
      if (error) throw new Error("无法使用本机应用打开文件")
    }),
  )
  handle("artifact-inspect-file", (_event, input: Parameters<typeof inspectArtifactFile>[0]) =>
    inspectArtifactFile(input),
  )
  handle("artifact-save-file", (event, input: Parameters<typeof saveArtifactFile>[0]) =>
    saveArtifactFile(input, async (name) => {
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) throw new Error("另存窗口不可用")
      const result = await dialog.showSaveDialog(window, { defaultPath: name })
      return result.canceled ? undefined : result.filePath
    }),
  )
  const rememberResolvedApp = (event: IpcMainInvokeEvent, value: string) => {
    const current = resolvedApps.get(event.sender.id)
    if (current) {
      current.add(value.toLowerCase())
      return
    }
    resolvedApps.set(event.sender.id, new Set([value.toLowerCase()]))
    event.sender.once("destroyed", () => resolvedApps.delete(event.sender.id))
  }
  handle("cancel-attachment", (event, id: string) => {
    const task = conversions.get(event.sender.id)
    if (task?.id !== id) return
    task.controller.abort()
    conversions.delete(event.sender.id)
  })
  handle("convert-attachment", async (event, input: { id: string; name: string; bytes: ArrayBuffer }) => {
    if (conversions.has(event.sender.id)) throw new Error("正在解析附件，请等待当前文件完成后重试")
    const controller = new AbortController()
    conversions.set(event.sender.id, { id: input.id, controller })
    const destroyed = () => controller.abort()
    event.sender.once("destroyed", destroyed)
    try {
      return await convertAttachment(input, controller.signal)
    } finally {
      event.sender.removeListener("destroyed", destroyed)
      if (conversions.get(event.sender.id)?.id === input.id) conversions.delete(event.sender.id)
    }
  })
  handle("store-attachment", (_event, input: Parameters<typeof storeAttachment>[0]) => storeAttachment(input))
  handle("read-clipboard-files", async (event) => {
    const formats = clipboard.availableFormats()
    if (!formats.some((format) => /FileName|FileDrop|CF_HDROP|uri-list|NSFilenamesPboardType/i.test(format)))
      return null
    const paths =
      process.platform === "win32"
        ? await new Promise<string[]>((resolve, reject) => {
            execFile(
              "powershell.exe",
              [
                "-NoProfile",
                "-NonInteractive",
                "-STA",
                "-Command",
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; $files=@(Get-Clipboard -Format FileDropList); ConvertTo-Json -Compress -InputObject @($files | ForEach-Object { $_.FullName })",
              ],
              { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 },
              (error, stdout) => {
                if (error) return reject(new Error("无法读取剪贴板文件，请重新复制或拖入文件"))
                void Promise.resolve()
                  .then((): unknown => JSON.parse(stdout.replace(/^\uFEFF/, "").trim() || "[]"))
                  .then(
                    (value) =>
                      resolve(
                        Array.isArray(value)
                          ? value.filter((item): item is string => typeof item === "string" && !!item)
                          : [],
                      ),
                    () => reject(new Error("无法读取剪贴板文件，请重新复制或拖入文件")),
                  )
              },
            )
          })
        : clipboard
            .readBuffer("text/uri-list")
            .toString("utf8")
            .split(/\r?\n/)
            .filter((line) => line.startsWith("file://"))
            .map((line) => fileURLToPath(line))
    if (!paths.length) {
      if (formats.some((format) => /FileName|FileDrop|CF_HDROP|uri-list/i.test(format)))
        throw new Error("无法读取剪贴板文件，请重新复制或拖入文件")
      return null
    }
    const files = await Promise.all(
      paths.map(async (path) => ({ path, name: basename(path), size: (await stat(path)).size })),
    )
    assertAttachmentBudget(files)
    return { token: pickedFiles.add(event.sender.id, paths), files }
  })
  app.once("will-quit", updaterSubscriptions.clear)

  handle("kill-sidecar", () => deps.killSidecar())
  handle("await-initialization", () => deps.awaitInitialization())
  handle("local-server-exit", () => deps.localServerExit())
  handle("consume-initial-deep-links", () => deps.consumeInitialDeepLinks())
  handle("get-default-server-url", () => deps.getDefaultServerUrl())
  handle("set-default-server-url", (_event: IpcMainInvokeEvent, url: string | null) => deps.setDefaultServerUrl(url))
  handle("is-first-launch-onboarding-pending", () => deps.isFirstLaunchOnboardingPending())
  handle("finish-first-launch-onboarding", (_event: IpcMainInvokeEvent, createDefaultProject: boolean) =>
    deps.finishFirstLaunchOnboarding(createDefaultProject),
  )
  handle("is-old-layout-eligible", () => deps.isOldLayoutEligible())
  handle("get-display-backend", () => deps.getDisplayBackend())
  handle("set-display-backend", (_event: IpcMainInvokeEvent, backend: string | null) => {
    if (backend !== null && backend !== "auto" && backend !== "wayland") throw new Error("Invalid display backend")
    return deps.setDisplayBackend(backend)
  })
  handle("parse-markdown", (_event: IpcMainInvokeEvent, markdown: string) => deps.parseMarkdown(markdown))
  handle("provider-discover-models", (_event: IpcMainInvokeEvent, input: ProviderDiscoveryInput) =>
    discoverProviderModels(input),
  )
  handle("provider-detect-protocol", (_event, input: ProviderDiscoveryInput & { modelID: string }) =>
    detectProviderProtocol(input),
  )
  handle("check-app-exists", (_event: IpcMainInvokeEvent, appName: string) =>
    isAllowedOpenApp(appName) ? deps.checkAppExists(appName) : false,
  )
  handle("resolve-app-path", async (event: IpcMainInvokeEvent, appName: string) => {
    if (!isAllowedOpenApp(appName)) return null
    const resolved = await deps.resolveAppPath(appName)
    if (resolved) rememberResolvedApp(event, resolved)
    return resolved
  })
  handle("updater-subscribe", (event) => {
    const id = event.sender.id
    updaterSubscriptions.set(
      id,
      deps.updater.subscribe((state) => {
        if (event.sender.isDestroyed()) return updaterSubscriptions.delete(id)
        event.sender.send("updater-state", state)
      }),
    )
    event.sender.once("destroyed", () => updaterSubscriptions.delete(id))
  })
  handle("updater-unsubscribe", (event) => updaterSubscriptions.delete(event.sender.id))
  handle("updater-check", () => deps.updater.check())
  handle("updater-auto-get", () => deps.updater.autoCheck())
  handle("updater-auto-set", (_event, enabled: unknown) => {
    if (typeof enabled !== "boolean") throw new Error("Expected boolean update preference")
    return deps.updater.setAutoCheck(enabled)
  })
  handle("legal-document", (_event, document: unknown) => {
    if (document !== "license" && document !== "notices") throw new Error("Unknown legal document")
    return readFile(
      join(
        app.getAppPath(),
        "resources",
        document === "license" ? "licenses/Zaovra-MIT.txt" : "THIRD_PARTY_NOTICES.txt",
      ),
      "utf8",
    )
  })
  handle("updater-download", () => deps.updater.download())
  handle("updater-install", () => deps.updater.install())
  handle("set-background-color", (_event: IpcMainInvokeEvent, color: string) => deps.setBackgroundColor(color))
  handle("export-debug-logs", () => deps.exportDebugLogs())
  handle("feedback-diagnostics", () => feedbackDiagnostics())
  handle("feedback-submit", (_event, input: unknown) => submitFeedback(input, net.fetch))
  handle("feedback-capture", (event) => captureFeedbackScreenshot(() => event.sender.capturePage()))
  handle("feedback-save", async (_event, input: unknown) => {
    if (!Feedback.validSnapshot(input)) throw new Error("Invalid feedback preview")
    const result = await dialog.showSaveDialog({
      defaultPath: "zaovra-feedback.zip",
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    })
    if (result.canceled || !result.filePath) return false
    const archive = await feedbackArchive(input)
    await writeFile(result.filePath, new Uint8Array(await archive.arrayBuffer()))
    return true
  })
  handle("set-force-focus", (event: IpcMainInvokeEvent, enabled: boolean) => setForceFocus(event.sender, enabled))
  handle("record-fatal-renderer-error", (_event: IpcMainInvokeEvent, error: FatalRendererError) =>
    deps.recordFatalRendererError(error),
  )
  handle("store-get", (_event: IpcMainInvokeEvent, name: string, key: string) => {
    try {
      const store = getStore(name)
      const value = store.get(key)
      if (value === undefined || value === null) return null
      return typeof value === "string" ? value : JSON.stringify(value)
    } catch {
      return null
    }
  })
  handle("store-set", (event: IpcMainInvokeEvent, name: string, key: string, value: string) => {
    return writeStore(
      name,
      key,
      value,
      event.sender.id,
      BrowserWindow.getAllWindows()
        .map((win) => win.webContents)
        .filter((contents) => !contents.isDestroyed() && isTrustedRendererUrl(contents.getURL())),
    )
  })
  handle("store-delete", (_event: IpcMainInvokeEvent, name: string, key: string) => {
    return queueStoreWrite(name, async () => {
      const store = getStore(name)
      const value = { ...store.store }
      delete value[key]
      await writeStoreAtomically(store.path, value)
      await removeStoreFileIfEmpty(name)
    })
  })
  handle("store-clear", (_event: IpcMainInvokeEvent, name: string) => {
    return queueStoreWrite(name, async () => {
      await writeStoreAtomically(getStore(name).path, {})
      await removeStoreFileIfEmpty(name)
    })
  })
  handle("store-keys", (_event: IpcMainInvokeEvent, name: string) => {
    const store = getStore(name)
    return Object.keys(store.store)
  })
  handle("store-length", (_event: IpcMainInvokeEvent, name: string) => {
    const store = getStore(name)
    return Object.keys(store.store).length
  })

  handle(
    "open-directory-picker",
    async (_event: IpcMainInvokeEvent, opts?: { multiple?: boolean; title?: string; defaultPath?: string }) => {
      const result = await dialog.showOpenDialog({
        properties: ["openDirectory", ...(opts?.multiple ? ["multiSelections" as const] : []), "createDirectory"],
        title: opts?.title ?? "Choose a folder",
        defaultPath: opts?.defaultPath,
      })
      if (result.canceled) return null
      return opts?.multiple ? result.filePaths : result.filePaths[0]
    },
  )

  handle(
    "open-file-picker",
    async (
      event: IpcMainInvokeEvent,
      opts?: { multiple?: boolean; title?: string; defaultPath?: string; extensions?: string[] },
    ) => {
      const result = await dialog.showOpenDialog({
        properties: ["openFile", ...(opts?.multiple ? ["multiSelections" as const] : [])],
        title: opts?.title ?? "Choose a file",
        defaultPath: opts?.defaultPath,
        filters: pickerFilters(opts?.extensions),
      })
      if (result.canceled) return null
      const files = await Promise.all(
        result.filePaths.map(async (filePath) => ({
          path: filePath,
          name: basename(filePath),
          size: (await stat(filePath)).size,
        })),
      )
      assertAttachmentBudget(files)
      const token = pickedFiles.add(event.sender.id, result.filePaths)
      return { token, files }
    },
  )

  handle("read-picked-file", async (event: IpcMainInvokeEvent, token: string, filePath: string) => {
    return pickedFiles.read(event.sender.id, token, filePath)
  })

  handle("release-picked-files", (event: IpcMainInvokeEvent, token: string) => {
    pickedFiles.release(event.sender.id, token)
  })

  handle("save-file-picker", async (_event: IpcMainInvokeEvent, opts?: { title?: string; defaultPath?: string }) => {
    const result = await dialog.showSaveDialog({
      title: opts?.title ?? "Save file",
      defaultPath: opts?.defaultPath,
    })
    if (result.canceled) return null
    return result.filePath ?? null
  })

  on("open-link", (_event: IpcMainEvent, url: string) => {
    if (isAllowedExternalUrl(url)) void shell.openExternal(url)
  })

  handle("open-path", async (event: IpcMainInvokeEvent, path: string, app?: string) => {
    if (!(await stat(path)).isDirectory()) throw new Error("Only directories can be opened")
    if (!app) return shell.openPath(path)
    const approved =
      process.platform === "win32"
        ? resolvedApps.get(event.sender.id)?.has(app.toLowerCase()) === true
        : isAllowedOpenApp(app)
    if (!approved) throw new Error("Application is not approved")
    await new Promise<void>((resolve, reject) => {
      const [cmd, args] =
        process.platform === "darwin" ? (["open", ["-a", app, path]] as const) : ([app, [path]] as const)
      execFile(cmd, args, (err) => (err ? reject(err) : resolve()))
    })
  })

  handle("reveal-path", async (_event: IpcMainInvokeEvent, path: string) => {
    const exists = await stat(path).then(
      () => true,
      () => false,
    )
    if (!exists) return false
    shell.showItemInFolder(path)
    return true
  })

  handle("read-clipboard-image", () => {
    const image = clipboard.readImage()
    if (image.isEmpty()) return null
    const buffer = image.toPNG().buffer
    const size = image.getSize()
    return { buffer, width: size.width, height: size.height }
  })

  on("show-notification", (_event: IpcMainEvent, title: string, body?: string) => {
    new Notification({ title, body }).show()
  })

  handle("get-window-count", () => BrowserWindow.getAllWindows().length)

  handle("get-window-id", (event: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) throw new Error("Window not found")
    const id = getWindowID(win)
    if (!id) throw new Error("Window ID not found")
    return id
  })

  handle("get-window-focused", (event: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return win?.isFocused() ?? false
  })

  handle("set-window-focus", (event: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win?.focus()
  })

  handle("show-window", (event: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win?.show()
  })

  on("relaunch", () => {
    deps.relaunch()
  })

  handle("get-zoom-factor", (event: IpcMainInvokeEvent) => event.sender.getZoomFactor())
  handle("set-zoom-factor", (event: IpcMainInvokeEvent, factor: number) => {
    event.sender.setZoomFactor(factor)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    updateTitlebar(win)
  })
  handle("get-pinch-zoom-enabled", () => getPinchZoomEnabled())
  handle("set-pinch-zoom-enabled", (_event: IpcMainInvokeEvent, enabled: boolean) => {
    setPinchZoomEnabled(enabled)
  })
  handle("set-titlebar", (event: IpcMainInvokeEvent, theme: TitlebarTheme) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    setTitlebar(win, theme)
  })
  handle("run-desktop-menu-action", (event: IpcMainInvokeEvent, action: DesktopMenuAction) => {
    runDesktopMenuAction(BrowserWindow.fromWebContents(event.sender), action, {
      checkForUpdates: () => void deps.showUpdater(),
      relaunch: deps.relaunch,
    })
  })
}

export function sendMenuCommand(win: BrowserWindow, id: string) {
  win.webContents.send("menu-command", id)
}

export function sendDeepLinks(win: BrowserWindow, urls: string[]) {
  win.webContents.send("deep-link", urls)
}

export function sendLocalServerExit(code: number) {
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.webContents.isDestroyed()) win.webContents.send("local-server-exit", code)
  })
}
