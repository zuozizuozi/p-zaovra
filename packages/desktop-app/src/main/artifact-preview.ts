import { BrowserWindow, WebContentsView, session } from "electron"
import type { DownloadItem, Session, WebContents } from "electron"
import type { ArtifactPreviewAPI, ArtifactState } from "@zaovra-ai/app/artifact-preview"
import { previewURL, artifactSource, readArtifactPDF } from "./artifact-server"

export function createArtifactPreview(owner: WebContents) {
  let current: { id: string; view: WebContentsView; state: ArtifactState } | undefined
  let requested: string | undefined
  let opening: object | undefined
  const sessions = new Set<Session>()
  const owned = new WeakSet<WebContents>()
  const download = (event: Electron.Event, item: DownloadItem, contents: WebContents) => {
    // A project session can be shared by previews in different owner windows.
    if (!owned.has(contents)) return
    const task = current
    if (!task || task.view.webContents !== contents || contents.isDestroyed() || !item.hasUserGesture()) {
      event.preventDefault()
      if (task?.view.webContents === contents) task.state.error = "请点击页面中的下载按钮后选择保存位置"
      return
    }
    // Leaving savePath unset keeps Electron's native save dialog and cancellation.
    item.setSaveDialogOptions({ title: "另存为", properties: ["createDirectory", "showOverwriteConfirmation"] })
    item.once("done", (_event, state) => {
      if (state === "interrupted" && current === task) task.state.error = "下载未完成，请重试"
    })
  }
  const close = () => {
    const task = current
    current = undefined
    if (!task) return
    if (!owner.isDestroyed()) BrowserWindow.fromWebContents(owner)?.contentView.removeChildView(task.view)
    if (!task.view.webContents.isDestroyed()) task.view.webContents.close()
  }
  owner.once("destroyed", () => {
    requested = undefined
    opening = undefined
    for (const browsing of sessions) browsing.removeListener("will-download", download)
    sessions.clear()
    close()
  })
  const api: ArtifactPreviewAPI = {
    readPDF: (input) => readArtifactPDF(input.target, input.directory),
    async open(input) {
      const request = {}
      opening = request
      requested = input.id
      close()
      const local = /^https?:\/\//i.test(input.target)
        ? undefined
        : await artifactSource(input.target, input.directory, input.passive)
      if (input.passive && !local) throw new Error("自动预览仅支持本地成果")
      if (opening !== request || requested !== input.id || owner.isDestroyed()) {
        return
      }
      const url = local?.url ?? previewURL(input.target)
      const window = BrowserWindow.fromWebContents(owner)
      if (!window) {
        throw new Error("预览窗口不可用")
      }
      const partition = local?.partition ?? `artifact-${owner.id}`
      const browsing = session.fromPartition(partition)
      if (!sessions.has(browsing)) {
        if (input.passive && local) {
          // A generated document can be shown before review. Do not give it
          // scripts, network access, or the interactive project's storage.
          browsing.webRequest.onBeforeRequest(({ url }, respond) => {
            respond({ cancel: !local.accepts(url) && !url.startsWith("data:") })
          })
        }
        browsing.setSpellCheckerEnabled(false)
        browsing.setSpellCheckerLanguages([])
        browsing.setSpellCheckerDictionaryDownloadURL("http://127.0.0.1:9/dictionaries/")
        browsing.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
        browsing.setPermissionCheckHandler(() => false)
        browsing.on("will-download", download)
        sessions.add(browsing)
      }
      if (local && !browsing.protocol.isProtocolHandled("oc")) browsing.protocol.handle("oc", local.respond)
      const view = new WebContentsView({
        webPreferences: {
          spellcheck: false,
          sandbox: true,
          javascript: !input.passive,
          backgroundThrottling: false,
          contextIsolation: true,
          nodeIntegration: false,
          partition,
          webSecurity: true,
        },
      })
      const contents = view.webContents
      owned.add(contents)
      const state: ArtifactState = { url, title: input.target, loading: true, zoom: 1 }
      current = { id: input.id, view, state }
      let initializingStorage = Boolean(local) && !input.passive
      contents.setWindowOpenHandler(() => {
        state.error = "该链接需要新窗口，请在外部浏览器中打开"
        return { action: "deny" }
      })
      contents.on("will-navigate", (event, next) => {
        if (input.passive) return event.preventDefault()
        try {
          if (local?.accepts(next)) return
          previewURL(next)
        } catch {
          event.preventDefault()
          state.error = "已阻止不支持的页面跳转"
        }
      })
      contents.on("will-redirect", (event, next) => {
        if (input.passive) return event.preventDefault()
        try {
          if (local?.accepts(next)) return
          previewURL(next)
        } catch {
          event.preventDefault()
        }
      })
      contents.on("page-title-updated", (_event, title) => {
        if (initializingStorage) return
        state.title = title
      })
      contents.on("did-start-loading", () => {
        state.loading = true
        state.error = undefined
      })
      contents.on("did-stop-loading", () => {
        if (initializingStorage) return
        state.loading = false
        if (!contents.isDestroyed()) state.url = contents.getURL()
      })
      contents.on("did-fail-load", (_event, code, _description, _url, main) => {
        if (main && code !== -3) {
          state.loading = false
          state.error = "页面加载失败，请确认文件存在或网站服务已启动"
        }
      })
      contents.on("render-process-gone", () => {
        state.error = "预览页面已停止，请重新打开"
        state.loading = false
      })
      view.setVisible(false)
      window.contentView.addChildView(view)
      const load = async () => {
        if (local && !input.passive) {
          // Electron 42 can cache an empty localStorage area when a custom-scheme
          // page reads it during parsing. Prime the unchanged project origin in a
          // script-free document before any user code runs; never copy or reset data.
          await contents.loadURL(local.storageURL)
          if (opening !== request || contents.isDestroyed()) return
          await contents.executeJavaScript("void localStorage.length")
          if (opening !== request || contents.isDestroyed()) return
        }
        initializingStorage = false
        await contents.loadURL(url)
      }
      void load().catch(() => {
        state.loading = false
        state.error = "页面加载失败，请确认网站服务已启动"
      })
    },
    async bounds(input) {
      if (current?.id !== input.id) return
      const scale = owner.getZoomFactor()
      const bounds = Object.fromEntries(
        Object.entries(input.bounds).map(([key, value]) => [key, Math.max(0, Math.round(value * scale))]),
      ) as typeof input.bounds
      if (Object.values(bounds).some((value) => !Number.isFinite(value))) return
      current.view.setBounds(bounds)
      current.view.setVisible(input.visible && bounds.width > 0 && bounds.height > 0)
    },
    async action(input) {
      if (input.action === "close" && requested === input.id) {
        requested = undefined
        opening = undefined
      }
      if (current?.id !== input.id) return
      if (input.action === "close") {
        close()
        return
      }
      if (input.action === "reload") {
        current.view.webContents.reload()
        return
      }
      current.state.zoom =
        input.action === "reset"
          ? 1
          : Math.min(2, Math.max(0.5, current.state.zoom + (input.action === "zoom-in" ? 0.1 : -0.1)))
      current.view.webContents.setZoomFactor(current.state.zoom)
    },
    async state(id) {
      return current?.id === id ? { ...current.state } : undefined
    },
  }
  return api
}
