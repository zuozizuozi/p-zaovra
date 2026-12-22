import type { MeasurementAPI } from "@zaovra-ai/app/measurement"
import type { ArtifactPreviewAPI } from "@zaovra-ai/app/artifact-preview"
import type { Feedback } from "@zaovra-ai/schema/feedback"
import type { DesktopMenuAction } from "@zaovra-ai/app/desktop-menu"
import type { WslServersPlatform } from "@zaovra-ai/app/wsl/types"
import type { UpdaterState } from "@zaovra-ai/app/updater"
export type {
  WslDistroProbe,
  WslInstalledDistro,
  WslJob,
  WslOnlineDistro,
  WslZaovraCheck,
  WslRuntimeCheck,
  WslServerConfig,
  WslServerItem,
  WslServerRuntime,
  WslServersEvent,
  WslServersState,
} from "@zaovra-ai/app/wsl/types"

export type ServerReadyData = {
  url: string
  username: string | null
  password: string | null
}

export type WslServersAPI = WslServersPlatform
export type UpdaterAPI = {
  autoCheck: () => Promise<boolean>
  setAutoCheck: (enabled: boolean) => Promise<boolean>
  subscribe: (cb: (state: UpdaterState) => void) => Promise<() => void>
  check: () => Promise<UpdaterState>
  download: () => Promise<UpdaterState>
  install: () => Promise<void>
}

export type LinuxDisplayBackend = "wayland" | "auto"
export type TitlebarTheme = {
  mode: "light" | "dark"
  scheme?: "system" | "light" | "dark"
}
export type FatalRendererError = {
  error: string
  url: string
  version?: string
  platform: string
  os?: string
}

export type ElectronAPI = {
  legalDocument: (document: "license" | "notices") => Promise<string>
  killSidecar: () => Promise<void>
  awaitInitialization: () => Promise<ServerReadyData>
  localServerExit: () => Promise<number | null>
  onLocalServerExit: (callback: (code: number) => void) => () => void
  wslServers: WslServersAPI
  updater: UpdaterAPI
  consumeInitialDeepLinks: () => Promise<string[]>
  getDefaultServerUrl: () => Promise<string | null>
  setDefaultServerUrl: (url: string | null) => Promise<void>
  isFirstLaunchOnboardingPending: () => Promise<boolean>
  finishFirstLaunchOnboarding: (
    createDefaultProject: boolean,
  ) => Promise<null | { directory: string; fallback: boolean } | { needsDirectory: true }>
  isOldLayoutEligible: () => Promise<boolean>
  getDisplayBackend: () => Promise<LinuxDisplayBackend | null>
  setDisplayBackend: (backend: LinuxDisplayBackend | null) => Promise<void>
  parseMarkdownCommand: (markdown: string) => Promise<string>
  discoverProviderModels: typeof import("@zaovra-ai/app/provider-discovery").discoverProviderModels
  detectProviderProtocol: typeof import("@zaovra-ai/app/provider-discovery").detectProviderProtocol
  checkAppExists: (appName: string) => Promise<boolean>
  resolveAppPath: (appName: string) => Promise<string | null>
  storeGet: (name: string, key: string) => Promise<string | null>
  storeSet: (name: string, key: string, value: string) => Promise<void>
  onStoreWrite: (callback: (event: { name: string; key: string; value: string }) => void) => () => void
  storeDelete: (name: string, key: string) => Promise<void>
  storeClear: (name: string) => Promise<void>
  storeKeys: (name: string) => Promise<string[]>
  storeLength: (name: string) => Promise<number>

  getWindowCount: () => Promise<number>
  getWindowID: () => Promise<string>
  onMenuCommand: (cb: (id: string) => void) => () => void
  onDeepLink: (cb: (urls: string[]) => void) => () => void

  openDirectoryPicker: (opts?: {
    multiple?: boolean
    title?: string
    defaultPath?: string
  }) => Promise<string | string[] | null>
  openFilePicker: (opts?: {
    multiple?: boolean
    title?: string
    defaultPath?: string
    extensions?: string[]
  }) => Promise<{ token: string; files: { path: string; name: string; size: number }[] } | null>
  readPickedFile: (token: string, path: string) => Promise<ArrayBuffer>
  readClipboardFiles: () => Promise<{ token: string; files: { path: string; name: string; size: number }[] } | null>
  storeAttachment: (input: {
    directory: string
    name: string
    bytes: ArrayBuffer
  }) => Promise<{ path: string; name: string; size: number }>
  cancelAttachment: (id: string) => Promise<void>
  artifactPreview: ArtifactPreviewAPI
  convertAttachment: (input: {
    id: string
    name: string
    bytes: ArrayBuffer
  }) => Promise<{ text: string; warnings: string[]; images: { name: string; mime: string; data: string }[] }>
  releasePickedFiles: (token: string) => Promise<void>
  getPathForFile: (file: File) => string
  saveFilePicker: (opts?: { title?: string; defaultPath?: string }) => Promise<string | null>
  openLink: (url: string) => void
  openPath: (path: string, app?: string) => Promise<void>
  revealPath: (path: string) => Promise<boolean>
  readClipboardImage: () => Promise<{ buffer: ArrayBuffer; width: number; height: number } | null>
  showNotification: (title: string, body?: string) => void
  getWindowFocused: () => Promise<boolean>
  setWindowFocus: () => Promise<void>
  showWindow: () => Promise<void>
  relaunch: () => void
  getZoomFactor: () => Promise<number>
  setZoomFactor: (factor: number) => Promise<void>
  getPinchZoomEnabled: () => Promise<boolean>
  setPinchZoomEnabled: (enabled: boolean) => Promise<void>
  onPinchZoomEnabledChanged: (cb: (enabled: boolean) => void) => () => void
  onZoomFactorChanged: (cb: (factor: number) => void) => () => void
  setTitlebar: (theme: TitlebarTheme) => Promise<void>
  runDesktopMenuAction: (action: DesktopMenuAction) => Promise<void>
  setBackgroundColor: (color: string) => Promise<void>
  exportDebugLogs: () => Promise<string>
  measurement: MeasurementAPI
  feedbackDiagnostics: () => Promise<Feedback.Context>
  submitFeedback: (snapshot: Feedback.Snapshot) => Promise<{ receipt: string; submitted: true }>
  captureFeedbackScreenshot: () => Promise<string>
  saveFeedback: (snapshot: Feedback.Snapshot) => Promise<boolean>
  setForceFocus: (enabled: boolean) => Promise<void>
  recordFatalRendererError: (error: FatalRendererError) => Promise<void>
}
