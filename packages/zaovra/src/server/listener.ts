import type { CorsOptions } from "@zaovra-ai/server/cors"

// Shared by the Node entry and the Electron build's virtual server module.
// Keep this boundary independent of the backend's runtime and project aliases.
export type BindOptions = CorsOptions & {
  port: number
  /** Bind port 0 directly for private desktop instances, without preferring the shared CLI port. */
  ephemeralPort?: boolean
  hostname: string
}

export type Listener = {
  hostname: string
  port: number
  url: URL
  stop: (close?: boolean) => Promise<void>
}
