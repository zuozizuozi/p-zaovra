export type SidecarMessage = { type: "ready"; port: number } | { type: "stopped" } | { type: "error"; message: string }

export function requestedSidecarPort(value?: string) {
  const text = value?.trim() || "0"
  if (!/^\d+$/.test(text) || Number(text) > 65535) {
    throw new Error("ZAOVRA_PORT must be between 0 and 65535")
  }
  return Number(text)
}

export function acceptsSidecarPort(requested: number, bound: unknown): bound is number {
  return (
    typeof bound === "number" &&
    Number.isInteger(bound) &&
    bound > 0 &&
    bound <= 65535 &&
    (!requested || bound === requested)
  )
}

export type SidecarStage = "prepare" | "load" | "listen"

// A platform ServeError can wrap the actual socket error. Only forward known
// codes to logs and renderer IPC, never paths, credentials or arbitrary stacks.
const known = new Set([
  "EADDRINUSE",
  "EADDRNOTAVAIL",
  "EACCES",
  "EPERM",
  "ENOSPC",
  "EMFILE",
  "ENFILE",
  "ENOMEM",
  "ENOENT",
  "ENOBUFS",
  "ERR_MODULE_NOT_FOUND",
  "MODULE_NOT_FOUND",
  "ERR_SQLITE_ERROR",
  "SQLITE_BUSY",
  "SQLITE_CANTOPEN",
  "SQLITE_LOCKED",
  "SQLITE_READONLY",
  "SQLITE_FULL",
])

export function sidecarFailure(stage: SidecarStage, error: unknown) {
  for (let i = 0; i < 6 && error && typeof error === "object"; i++) {
    const { code, cause } = error as { code?: unknown; cause?: unknown }
    if (typeof code === "string" && known.has(code)) return `Local server startup failed (${stage}, ${code})`
    error = cause
  }
  return `Local server startup failed (${stage})`
}
