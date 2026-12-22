import { afterEach, expect, mock, test } from "bun:test"
import { EventEmitter } from "node:events"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { WebContents } from "electron"
import type { ArtifactPreviewAPI } from "@zaovra-ai/app/artifact-preview"

const priming = { run: async () => {} }

class PreviewContents extends EventEmitter {
  destroyed = false
  url = ""
  loads: string[] = []
  executeJavaScript = mock(async (_script: string) => priming.run())
  isDestroyed() {
    return this.destroyed
  }
  close() {
    this.destroyed = true
  }
  getURL() {
    return this.url
  }
  setWindowOpenHandler() {}
  setZoomFactor() {}
  async loadURL(url: string) {
    this.loads.push(url)
    this.url = url
    this.emit("did-stop-loading")
  }
}

class PreviewView {
  webContents = new PreviewContents()
  constructor(readonly options: { webPreferences: { partition: string } }) {
    views.push(this)
  }
  setVisible() {}
  setBounds() {}
}

class PreviewSession extends EventEmitter {
  webRequest = {
    onBeforeRequest: mock(
      (_listener: (request: { url: string }, respond: (result: { cancel: boolean }) => void) => void) => {},
    ),
  }
  handlers = new Map<string, (request: Request & { initiatorOrigin?: string }) => Promise<Response>>()
  protocol = {
    isProtocolHandled: (scheme: string) => this.handlers.has(scheme),
    handle: (scheme: string, handler: (request: Request) => Promise<Response>) => {
      if (this.handlers.has(scheme)) throw new Error("Duplicate protocol handler")
      this.handlers.set(scheme, handler)
    },
  }
  setSpellCheckerEnabled() {}
  setSpellCheckerLanguages() {}
  setSpellCheckerDictionaryDownloadURL() {}
  setPermissionRequestHandler() {}
  setPermissionCheckHandler() {}
}

const views: PreviewView[] = []
const sessions = new Map<string, PreviewSession>()
const owners: EventEmitter[] = []
const directories: string[] = []
mock.module("electron", () => ({
  BrowserWindow: {
    fromWebContents(owner: WebContents) {
      if (owner.isDestroyed()) throw new Error("Object has been destroyed")
      return { contentView: { addChildView() {}, removeChildView() {} } }
    },
  },
  WebContentsView: PreviewView,
  session: {
    fromPartition(partition: string) {
      if (!sessions.has(partition)) sessions.set(partition, new PreviewSession())
      return sessions.get(partition)!
    },
  },
}))
const { createArtifactPreview } = await import("./artifact-preview")

function preview() {
  const owner = Object.assign(new PreviewContents(), {
    id: owners.length + 1,
    getZoomFactor: () => 1,
  })
  owner.once("destroyed", () => owner.close())
  owners.push(owner)
  return createArtifactPreview(owner as unknown as WebContents)
}

afterEach(async () => {
  priming.run = async () => {}
  for (const owner of owners.splice(0)) owner.emit("destroyed")
  for (const browsing of sessions.values()) expect(browsing.listenerCount("will-download")).toBe(0)
  sessions.clear()
  views.splice(0)
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

async function loaded(api: ArtifactPreviewAPI, id: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const state = await api.state(id)
    if (state?.error) throw new Error(state.error)
    if (state && !state.loading) return
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  throw new Error("preview did not finish loading")
}

function download(view: PreviewView, gesture = true) {
  const event = {
    prevented: false,
    preventDefault() {
      this.prevented = true
    },
  }
  const item = Object.assign(new EventEmitter(), {
    hasUserGesture: () => gesture,
    setSaveDialogOptions: mock((_options: object) => {}),
    setSavePath: mock((_path: string) => {}),
  })
  sessions.get(view.options.webPreferences.partition)!.emit("will-download", event, item, view.webContents)
  return { event, item }
}

test("automatic results cannot execute scripts, use network or visit an interactive project's storage", async () => {
  const api = preview()
  const directory = await mkdtemp(path.join(tmpdir(), "passive-preview-"))
  directories.push(directory)
  const target = "report.html"
  await writeFile(path.join(directory, target), "<script>throw new Error()</script>")
  await api.open({ id: "auto", directory, target, passive: true })
  await loaded(api, "auto")
  const [view] = views
  expect(view.options.webPreferences).toMatchObject({ javascript: false, sandbox: true, nodeIntegration: false })
  expect(view.webContents.executeJavaScript).not.toHaveBeenCalled()
  expect(view.webContents.loads).toHaveLength(1)
  const isolated = sessions.get(view.options.webPreferences.partition)!
  const check = isolated.webRequest.onBeforeRequest.mock.calls[0][0]
  const respond = mock((_result: { cancel: boolean }) => {})
  check({ url: "https://example.com/tracking.png" }, respond)
  check({ url: view.webContents.url }, respond)
  expect(respond.mock.calls).toEqual([[{ cancel: true }], [{ cancel: false }]])
  const local = await isolated.handlers.get("oc")!(new Request(view.webContents.url))
  expect(local.headers.get("Content-Security-Policy")).toContain("default-src 'none'")
  for (const event of ["will-navigate", "will-redirect"]) {
    const preventDefault = mock(() => {})
    view.webContents.emit(event, { preventDefault }, "https://example.com/")
    expect(preventDefault).toHaveBeenCalledTimes(1)
  }
  await api.open({ id: "manual", directory, target })
  await loaded(api, "manual")
  expect(views[1].options.webPreferences.partition).not.toBe(view.options.webPreferences.partition)
  expect(views[1].webContents.executeJavaScript).toHaveBeenCalledTimes(1)
  await expect(api.open({ id: "remote", directory, target: "https://example.com", passive: true })).rejects.toThrow()
})

test("819 user downloads use the native save dialog without fixed paths; cancellation is not a failure", async () => {
  const api = preview()
  await api.open({ id: "export", target: "https://example.com/export", directory: "" })
  const result = download(views[0])
  expect(result.event.prevented).toBe(false)
  expect(result.item.setSaveDialogOptions).toHaveBeenCalledWith({
    title: "另存为",
    properties: ["createDirectory", "showOverwriteConfirmation"],
  })
  expect(result.item.setSavePath).not.toHaveBeenCalled()
  result.item.emit("done", {}, "cancelled")
  expect((await api.state("export"))?.error).toBeUndefined()
  const completed = download(views[0])
  completed.item.emit("done", {}, "completed")
  expect((await api.state("export"))?.error).toBeUndefined()
  expect(completed.item.setSavePath).not.toHaveBeenCalled()
  const interrupted = download(views[0])
  interrupted.item.emit("done", {}, "interrupted")
  expect((await api.state("export"))?.error).toBe("下载未完成，请重试")
})

test("819 background and closed preview downloads stay blocked; stale results do not affect a replacement", async () => {
  const api = preview()
  await api.open({ id: "first", target: "https://example.com/", directory: "" })
  const background = download(views[0], false)
  expect(background.event.prevented).toBe(true)
  expect(background.item.setSaveDialogOptions).not.toHaveBeenCalled()
  expect(background.item.setSavePath).not.toHaveBeenCalled()
  const pending = download(views[0])
  await api.open({ id: "next", target: "https://example.com/next", directory: "" })
  const stale = download(views[0])
  expect(stale.event.prevented).toBe(true)
  expect(stale.item.setSaveDialogOptions).not.toHaveBeenCalled()
  pending.item.emit("done", {}, "interrupted")
  expect((await api.state("next"))?.error).toBeUndefined()
  await api.action({ id: "next", action: "close" })
  expect(download(views[1]).event.prevented).toBe(true)
})

test("819 shared project sessions route downloads only to their owning preview, not the main attachment renderer", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "zaovra-preview-download-"))
  directories.push(directory)
  await writeFile(path.join(directory, "index.html"), "export")
  const first = preview()
  const second = preview()
  await first.open({ id: "first", target: "index.html", directory })
  await second.open({ id: "second", target: "index.html", directory })
  expect(views[0].options.webPreferences.partition).toBe(views[1].options.webPreferences.partition)
  const result = download(views[1])
  expect(result.event.prevented).toBe(false)
  expect(result.item.setSaveDialogOptions).toHaveBeenCalledTimes(1)
  const blocked = download(views[0], false)
  expect(blocked.event.prevented).toBe(true)
  expect((await second.state("second"))?.error).toBeUndefined()
  const foreign = { preventDefault: mock(() => {}) }
  sessions.get(views[0].options.webPreferences.partition)!.emit("will-download", foreign, {}, owners[0])
  expect(foreign.preventDefault).not.toHaveBeenCalled()
  owners[0].emit("destroyed")
  expect(download(views[1]).event.prevented).toBe(false)
})

test("817 actual preview controller reopens edited files and replacement owner windows with the same origin and partition", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "zaovra-preview-reopen-"))
  directories.push(directory)
  await writeFile(path.join(directory, "index.html"), "first version")
  const api = preview()
  await api.open({ id: "first", target: "index.html", directory })
  await loaded(api, "first")
  const first = views[0]
  const url = first.webContents.url
  const partition = first.options.webPreferences.partition
  expect(url.startsWith("oc://artifact-")).toBe(true)
  expect(partition.startsWith("persist:artifact-")).toBe(true)
  await api.action({ id: "first", action: "close" })
  expect(first.webContents.isDestroyed()).toBe(true)
  await writeFile(path.join(directory, "index.html"), "edited version")
  await api.open({ id: "edited", target: "index.html", directory })
  await loaded(api, "edited")
  expect(views[1].webContents.url).toBe(url)
  expect(views[1].options.webPreferences.partition).toBe(partition)
  expect(await (await sessions.get(partition)!.handlers.get("oc")!(new Request(url))).text()).toBe("edited version")
  owners[0].emit("destroyed")
  const replacement = preview()
  await replacement.open({ id: "replacement", target: "index.html", directory })
  await loaded(replacement, "replacement")
  expect(views[2].webContents.url).toBe(url)
  expect(views[2].options.webPreferences.partition).toBe(partition)
  expect(sessions.get(partition)!.handlers.size).toBe(1)
  expect(sessions.get(partition)!.listenerCount("will-download")).toBe(1)
})

test("817 preview project switches isolate persistent sessions, routes and navigation; remote previews retain their own session", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "zaovra-preview-projects-"))
  directories.push(directory)
  await mkdir(path.join(directory, "first"))
  await mkdir(path.join(directory, "second"))
  await writeFile(path.join(directory, "first", "index.html"), "first")
  await writeFile(path.join(directory, "second", "index.html"), "second")
  const api = preview()
  await api.open({ id: "first", target: "index.html", directory: path.join(directory, "first") })
  await loaded(api, "first")
  const first = views[0]
  await api.open({ id: "second", target: "index.html", directory: path.join(directory, "second") })
  await loaded(api, "second")
  const second = views[1]
  expect(first.webContents.isDestroyed()).toBe(true)
  expect(second.options.webPreferences.partition).not.toBe(first.options.webPreferences.partition)
  const handler = sessions.get(second.options.webPreferences.partition)!.handlers.get("oc")!
  expect((await handler(new Request(first.webContents.url))).status).toBe(403)
  expect(await (await handler(new Request(second.webContents.url))).text()).toBe("second")
  const blocked = {
    prevented: false,
    preventDefault() {
      this.prevented = true
    },
  }
  second.webContents.emit("will-navigate", blocked, first.webContents.url)
  expect(blocked.prevented).toBe(true)
  const allowed = {
    prevented: false,
    preventDefault() {
      this.prevented = true
    },
  }
  second.webContents.emit("will-navigate", allowed, new URL("/other.html", second.webContents.url).href)
  expect(allowed.prevented).toBe(false)
  await api.action({ id: "first", action: "close" })
  expect(second.webContents.isDestroyed()).toBe(false)
  await api.open({ id: "remote", target: "https://example.com/", directory })
  const remote = views[2]
  expect(remote.options.webPreferences.partition.startsWith("persist:")).toBe(false)
  expect(sessions.get(remote.options.webPreferences.partition)!.handlers.size).toBe(0)
  expect(remote.webContents.url).toBe("https://example.com/")
})

test("local preview primes storage before user scripts, keeps target state, and cancels late initialization", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "zaovra-preview-prime-"))
  directories.push(directory)
  await writeFile(path.join(directory, "index.html"), "<script>localStorage.getItem('saved')</script>")
  const waiting = Promise.withResolvers<void>()
  priming.run = () => waiting.promise
  const api = preview()
  await api.open({ id: "first", target: "index.html", directory })
  const first = views[0].webContents
  expect(first.loads).toHaveLength(1)
  expect(first.loads[0].endsWith("/.zaovra-preview-storage")).toBe(true)
  expect(first.executeJavaScript).toHaveBeenCalledWith("void localStorage.length")
  first.emit("page-title-updated", {}, "internal document")
  expect(await api.state("first")).toMatchObject({ loading: true, title: "index.html" })
  await api.action({ id: "first", action: "close" })
  waiting.resolve()
  priming.run = async () => {}
  await api.open({ id: "second", target: "index.html", directory })
  await loaded(api, "second")
  expect(first.loads).toHaveLength(1)
  expect(first.isDestroyed()).toBe(true)
  expect(views[1].webContents.loads).toEqual([first.loads[0], new URL("index.html", first.loads[0]).href])
  expect(await api.state("first")).toBeUndefined()
  expect(await api.state("second")).toMatchObject({ loading: false, title: "index.html" })
})
