import { randomUUID } from "node:crypto"
import { mkdirSync, rmSync } from "node:fs"
import * as http from "node:http"
import { homedir, tmpdir } from "node:os"
import { isAbsolute, join, relative } from "node:path"
import { getCACertificates, setDefaultCACertificates } from "node:tls"
import type { Event } from "electron"
import { app, dialog, session } from "electron"

import { Deferred, Effect, Fiber } from "effect"
import { installTextContextMenus } from "./text-context-menu"

import type { ServerReadyData } from "../preload/types"
import { checkAppExists, resolveAppPath } from "./apps"
import { CHANNEL, DEEP_LINK_PROTOCOL } from "./constants"
import { hasDeepLinkProtocol } from "@zaovra-ai/app/deep-link-protocol"
import { registerIpcHandlers, sendDeepLinks, sendMenuCommand, sendLocalServerExit } from "./ipc"
import { forwardInitializationFailure } from "./initialization"
import { requestedSidecarPort } from "./sidecar-start"
import { exportDebugLogs, initCrashReporter, initLogging, write as writeLog } from "./logging"
import { parseMarkdown } from "./markdown"
import { createMenu } from "./menu"
import {
  finishFirstLaunchOnboarding,
  initializeOldLayoutEligibility,
  isFirstLaunchOnboardingPending,
  isOldLayoutEligible,
} from "./onboarding"
import {
  getDefaultServerUrl,
  preferAppEnv,
  setDefaultServerUrl,
  spawnLocalServer,
  type SidecarListener,
} from "./server"
import { setupAutoUpdater, showUpdaterDialog } from "./updater"
import { createQuitHandler } from "./quit-handler"
import { createRelaunchHandler } from "./relaunch"
import { safeWebContentsURL } from "./window-state"
import {
  getLastFocusedWindow,
  registerRendererProtocol,
  setRelaunchHandler,
  setAppQuitting,
  setBackgroundColor,
  setDockIcon,
  restoreMainWindows,
} from "./windows"
import { createWslServersController } from "./wsl/servers"
import { registerWslIpcHandlers } from "./wsl/ipc"
import { spawnWslSidecar } from "./wsl/sidecar"
import { migrate } from "./migrate"
import { cleanupStoreFiles } from "./store-cleanup"
import { getStore } from "./store"
import { DISPLAY_BACKEND_KEY } from "./store-keys"
import { legacyBackend, prepareBackendUpgrade } from "./backend-upgrade"
import { assertBetaClosed, BetaStillOpen, importBetaHistory } from "./beta-history"
import { registerSystemProtocol } from "./system-protocol"

const APP_NAMES: Record<string, string> = {
  dev: "Zaovra Dev",
  beta: "Zaovra Beta",
  prod: "Zaovra",
}
const APP_IDS: Record<string, string> = {
  dev: "ai.zaovra.desktop.dev",
  beta: "ai.zaovra.desktop.beta",
  prod: "ai.zaovra.desktop",
}
const TEST_ONBOARDING = process.env.ZAOVRA_TEST_ONBOARDING === "1"
const jsCallStackFeature = "DocumentPolicyIncludeJSCallStacksInCrashReports"

let logger: ReturnType<typeof initLogging>
let server: SidecarListener | null = null
let stoppingServer: Promise<void> | undefined

const pendingDeepLinks: string[] = []

function useEnvProxy() {
  try {
    // Electron 41.2 runs Node 24.14.1; latest @types/node@24 is 24.12.2.
    ;(http as any).setGlobalProxyFromEnv()
  } catch (error) {
    logger.warn("failed to load proxy environment", error)
  }
}

function emitDeepLinks(urls: string[]) {
  if (urls.length === 0) return
  pendingDeepLinks.push(...urls)
  const win = getLastFocusedWindow()
  if (win) sendDeepLinks(win, urls)
}

async function killSidecar() {
  if (stoppingServer) return stoppingServer
  if (!server) return
  const current = server
  server = null
  stoppingServer = current.stop().finally(() => {
    stoppingServer = undefined
  })
  return stoppingServer
}

function ensureLoopbackNoProxy() {
  const loopback = ["127.0.0.1", "localhost", "::1"]
  const upsert = (key: string) => {
    const items = (process.env[key] ?? "")
      .split(",")
      .map((value: string) => value.trim())
      .filter((value: string) => Boolean(value))

    for (const host of loopback) {
      if (items.some((value: string) => value.toLowerCase() === host)) continue
      items.push(host)
    }

    process.env[key] = items.join(",")
  }

  upsert("NO_PROXY")
  upsert("no_proxy")
}

const main = Effect.gen(function* () {
  // Windows LCD antialiasing gives narrow CJK strokes colored fringes.
  if (process.platform === "win32") app.commandLine.appendSwitch("disable-lcd-text")
  installTextContextMenus()

  // on macOS apps run in `/` which can cause issues with ripgrep
  try {
    process.chdir(homedir())
  } catch {}

  process.env.ZAOVRA_DISABLE_EMBEDDED_WEB_UI = "true"

  const appId = app.isPackaged ? APP_IDS[CHANNEL] : "ai.zaovra.desktop.dev"
  const onboardingTestRoot = ((): string | undefined => {
    if (!TEST_ONBOARDING) return

    const requested = app.commandLine.getSwitchValue("user-data-dir")
    const child = requested && isAbsolute(requested) ? relative(tmpdir(), requested) : undefined
    // Reuse only an explicitly isolated test profile below TEMP, never a normal profile.
    const root =
      child && !child.startsWith("..") && !isAbsolute(child)
        ? requested
        : join(tmpdir(), `zaovra-onboarding-${randomUUID()}`)
    ;["data", "config", "cache", "state", "desktop", "session", "documents", "home"].forEach((dir) =>
      mkdirSync(join(root, dir), { recursive: true }),
    )
    process.env.ZAOVRA_DB = ":memory:"
    process.env.XDG_DATA_HOME = join(root, "data")
    process.env.XDG_CONFIG_HOME = join(root, "config")
    process.env.XDG_CACHE_HOME = join(root, "cache")
    process.env.XDG_STATE_HOME = join(root, "state")
    return root
  })()
  app.setName(app.isPackaged ? APP_NAMES[CHANNEL] : "Zaovra Dev")
  app.setAppUserModelId(appId)
  const userDataOverride = app.commandLine.getSwitchValue("user-data-dir")
  if (userDataOverride && !isAbsolute(userDataOverride)) throw new Error("user-data-dir must be an absolute path")
  app.setPath(
    "userData",
    onboardingTestRoot ? join(onboardingTestRoot, "desktop") : userDataOverride || join(app.getPath("appData"), appId),
  )
  if (onboardingTestRoot) {
    // First-launch project creation must never fall back to the real user's directories in test mode.
    app.setPath("documents", join(onboardingTestRoot, "documents"))
    app.setPath("home", join(onboardingTestRoot, "home"))
  }
  const sessionData = onboardingTestRoot
    ? join(onboardingTestRoot, "session")
    : join(app.getPath("userData"), "session")
  mkdirSync(sessionData, { recursive: true })
  app.setPath("sessionData", sessionData)
  const settings = getStore()
  const displayBackend = process.platform === "linux" ? settings.get(DISPLAY_BACKEND_KEY) : undefined
  initializeOldLayoutEligibility(app.getPath("userData"))
  logger = initLogging()
  initCrashReporter()

  const wslServers = createWslServersController(
    app.getVersion(),
    async (distro) => {
      logger.log("spawning wsl sidecar", { distro })
      return spawnWslSidecar(distro, {
        allowSharedLegacy: !TEST_ONBOARDING && !userDataOverride,
        onLine: (line) => logger.log("wsl sidecar", { distro, stream: line.stream, text: line.text }),
      })
    },
    {
      logger: {
        log: (message, meta) => logger.log(message, meta),
        error: (message, meta) => logger.error(message, meta),
      },
    },
  )
  const stopSidecars = async () => {
    await killSidecar()
    await wslServers.stopAll()
  }
  const relaunch = createRelaunchHandler({
    stop: stopSidecars,
    quitting: setAppQuitting,
    relaunch: () => {
      app.relaunch()
      app.exit(0)
    },
    failed: (error) => logger.error("Failed to stop background services before relaunching", error),
  })

  try {
    setDefaultCACertificates([...new Set([...getCACertificates("default"), ...getCACertificates("system")])])
  } catch (error) {
    logger.warn("failed to load system certificates", error)
  }

  logger.log("app starting", {
    version: app.getVersion(),
    packaged: app.isPackaged,
    onboardingTest: Boolean(onboardingTestRoot),
  })

  ensureLoopbackNoProxy()
  useEnvProxy()
  // Preserve Chromium's implicit local bypass and any caller-supplied proxy rules.
  // The subtractive "<-loopback>" rule would proxy the renderer's own sidecar.
  const features = app.commandLine.getSwitchValue("enable-features")
  const requiredFeatures = [
    jsCallStackFeature,
    ...(displayBackend === "wayland" ? ["WaylandWindowDecorations"] : []),
    ...(features ? [features] : []),
  ]
  app.commandLine.appendSwitch("enable-features", requiredFeatures.join(","))
  if (displayBackend === "wayland") {
    app.commandLine.appendSwitch("ozone-platform", "wayland")
    app.commandLine.appendSwitch("enable-wayland-ime", "true")
  }
  if (!app.isPackaged && !app.commandLine.hasSwitch("remote-debugging-port"))
    app.commandLine.appendSwitch("remote-debugging-port", "9222")

  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  preferAppEnv(app.getPath("userData"))

  emitDeepLinks(process.argv.filter((arg) => hasDeepLinkProtocol(arg, DEEP_LINK_PROTOCOL)))

  app.on("second-instance", (_event: Event, argv: string[]) => {
    const urls = argv.filter((arg: string) => hasDeepLinkProtocol(arg, DEEP_LINK_PROTOCOL))
    if (urls.length) {
      logger.log("deep link received via second-instance", { urls })
      emitDeepLinks(urls)
    }
    const win = getLastFocusedWindow()
    if (win) {
      win.show()
      win.focus()
    }
  })

  app.on("open-url", (event: Event, url: string) => {
    event.preventDefault()
    if (!hasDeepLinkProtocol(url, DEEP_LINK_PROTOCOL)) return
    logger.log("deep link received via open-url", { url })
    emitDeepLinks([url])
  })

  app.on(
    "before-quit",
    createQuitHandler({
      stop: async () => {
        setAppQuitting()
        await stopSidecars()
      },
      quit: () => app.quit(),
      failed: (error) => {
        setAppQuitting(false)
        logger.error("Failed to stop background services before quitting", error)
      },
    }),
  )

  app.on("will-quit", () => {
    setAppQuitting()
  })

  app.on("child-process-gone", (_event, details) => {
    writeLog("utility", "child process gone", { details }, "error")
  })

  app.on("render-process-gone", (_event, webContents, details) => {
    writeLog("window", "app render process gone", { url: safeWebContentsURL(webContents), details }, "error")
  })

  setRelaunchHandler(() => {
    relaunch()
  })

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      setAppQuitting()
      void stopSidecars().finally(() => app.exit(0))
    })
  }

  const serverReady = Deferred.makeUnsafe<ServerReadyData, unknown>()
  let serverExit: number | null = null

  yield* Effect.promise(() => app.whenReady())

  session.defaultSession.setSpellCheckerEnabled(false)
  session.defaultSession.setSpellCheckerLanguages([])
  session.defaultSession.setSpellCheckerDictionaryDownloadURL("http://127.0.0.1:9/dictionaries/")

  if (!TEST_ONBOARDING) migrate()
  const upgrade = yield* Effect.promise(() => prepareBackendProfile(!TEST_ONBOARDING, Boolean(userDataOverride)))
  if (upgrade === "cancel") {
    app.quit()
    return
  }
  yield* Effect.promise(() => cleanupStoreFiles(app.getPath("userData"))).pipe(
    Effect.tap((result) =>
      Effect.sync(() => {
        if (result.deleted.length === 0) return
        logger.log("cleaned scoped store files", { count: result.deleted.length, scanned: result.scanned })
      }),
    ),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn("failed to clean scoped store files", error)
      }),
    ),
  )
  registerSystemProtocol({
    protocol: DEEP_LINK_PROTOCOL,
    explicitProfile: app.commandLine.hasSwitch("user-data-dir"),
    onboardingTest: TEST_ONBOARDING,
    register: (protocol) => app.setAsDefaultProtocolClient(protocol),
  })
  registerRendererProtocol()
  setDockIcon()
  const updater = setupAutoUpdater()
  yield* Effect.promise(() => updater.start())
  app.once("before-quit", () => updater.stop())
  registerIpcHandlers({
    localServerExit: () => serverExit,
    killSidecar: () => killSidecar(),
    relaunch,
    awaitInitialization: Effect.fnUntraced(
      function* () {
        logger.log("awaiting server ready")
        const res = yield* Deferred.await(serverReady)
        if (serverExit !== null)
          return yield* Effect.fail(
            new Error(
              `Local server exited with code ${serverExit}. Restart Zaovra to reconnect; tasks will not be replayed automatically.`,
            ),
          )
        logger.log("server ready", { url: res.url })
        return res
      },
      (e) => Effect.runPromise(e),
    ),
    consumeInitialDeepLinks: () => pendingDeepLinks.splice(0),
    getDefaultServerUrl: () => getDefaultServerUrl(),
    setDefaultServerUrl: (url) => setDefaultServerUrl(url),
    isFirstLaunchOnboardingPending,
    finishFirstLaunchOnboarding,
    isOldLayoutEligible,
    getDisplayBackend: async () =>
      process.platform === "linux" && settings.get(DISPLAY_BACKEND_KEY) === "wayland" ? "wayland" : "auto",
    setDisplayBackend: async (backend) => {
      if (process.platform !== "linux") return
      settings.set(DISPLAY_BACKEND_KEY, backend === "wayland" ? "wayland" : "auto")
    },
    parseMarkdown: async (markdown) => parseMarkdown(markdown),
    checkAppExists: (appName) => checkAppExists(appName),
    resolveAppPath: async (appName) => resolveAppPath(appName),
    updater,
    showUpdater: () => showUpdaterDialog(updater, true),
    setBackgroundColor: (color) => setBackgroundColor(color),
    exportDebugLogs: () => exportDebugLogs(),
    recordFatalRendererError: (error) => writeLog("renderer", "fatal renderer error", { ...error }, "error"),
  })
  registerWslIpcHandlers(wslServers)
  const hostname = "127.0.0.1"
  const password = randomUUID()

  const loadingTask = yield* Effect.gen(function* () {
    // Only the backend binds the port. Closing a temporary listener here
    // would allow another process to reuse the address during startup.
    const port = requestedSidecarPort(process.env.ZAOVRA_PORT)

    ensureLoopbackNoProxy()
    useEnvProxy()

    logger.log("spawning sidecar", { hostname, port })
    const { listener, url } = yield* Effect.promise(() =>
      spawnLocalServer(hostname, port, password, {
        userDataPath: app.getPath("userData"),
        onStdout: (message) => writeLog("server", "stdout", { message }),
        onStderr: (message) => writeLog("server", "stderr", { message }, "warn"),
        onExit: (code) => {
          writeLog("utility", "sidecar exited", { code }, "warn")
          serverExit = code
          // Intentional shutdown clears server before stopping the child.
          if (server) sendLocalServerExit(code)
        },
      }),
    )
    server = listener
    yield* Deferred.succeed(serverReady, {
      url,
      username: "zaovra",
      password,
    })

    if (process.platform === "win32") {
      void wslServers.initialize().catch((error) => logger.error("wsl server initialization failed", error))
    }

    logger.log("loading task finished")
  }).pipe(forwardInitializationFailure(serverReady), Effect.forkChild)

  yield* Fiber.await(loadingTask)

  const windows = restoreMainWindows()
  if (windows.length) {
    createMenu({
      trigger: (id) => {
        const win = getLastFocusedWindow()
        if (win) sendMenuCommand(win, id)
      },
      checkForUpdates: () => {
        void showUpdaterDialog(updater, true)
      },
      relaunch: () => {
        relaunch()
      },
    })
  }
})

Effect.runFork(main)

async function prepareBackendProfile(importLegacy: boolean, explicitProfile: boolean) {
  for (;;) {
    try {
      let projects: string | undefined
      const result = await prepareBackendUpgrade({
        channel: CHANNEL,
        userDataPath: app.getPath("userData"),
        importHistory:
          importLegacy && !explicitProfile && process.platform === "win32" && app.isPackaged && CHANNEL === "prod"
            ? async (stage) => {
                const imported = await importBetaHistory({
                  profile: join(app.getPath("appData"), APP_IDS.beta),
                  template: join(process.resourcesPath, "history.db"),
                  stage,
                  assertClosed: assertBetaClosed,
                })
                projects = imported?.projects
                return !!imported
              }
            : undefined,
        legacy: importLegacy
          ? legacyBackend({
              env: process.env,
              home: homedir(),
              channel: CHANNEL,
              packaged: app.isPackaged,
              userDataPath: app.getPath("userData"),
              explicitProfile,
            })
          : undefined,
        choose: async () => {
          const result = await dialog.showMessageBox({
            type: "question",
            title: "升级 Zaovra Dev",
            message: "发现原有会话和配置",
            detail: "导入会复制原有数据，保留原文件。选择空白开始后，此 Dev 配置将使用独立的数据目录。",
            buttons: ["导入原有数据（复制，原文件保留）", "从空白开始", "退出"],
            defaultId: 0,
            cancelId: 2,
            noLink: true,
          })
          return (["import", "empty", "cancel"] as const)[result.response] ?? "cancel"
        },
      })
      if (projects) {
        try {
          const store = getStore("zaovra.global.dat")
          if (!store.has("server")) store.set("server", projects)
        } catch (error) {
          logger.warn("could not restore local project list after history import", error)
        }
      }
      return result
    } catch (error) {
      logger.error("backend upgrade failed before server startup", error)
      const result = await dialog.showMessageBox({
        type: "error",
        title: "数据导入未完成",
        message: error instanceof BetaStillOpen ? "请先退出 Zaovra Beta" : "原文件保持不变，尚未启用新数据目录。",
        detail:
          error instanceof BetaStillOpen
            ? "为保留最新会话，请等正在进行的任务结束，退出 Beta 后点“重试”。原有记录会保留在 Beta 中。"
            : "可以重试导入，或退出后再试。应用不会在导入失败后自动切换为空白数据。",
        buttons: ["重试", "退出"],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      if (result.response !== 0) return "cancel"
    }
  }
}
