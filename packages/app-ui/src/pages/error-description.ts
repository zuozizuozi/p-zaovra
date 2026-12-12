export function errorDescriptionKey(error: unknown) {
  if (
    typeof error === "object" &&
    error !== null &&
    "localServerStartup" in error &&
    error.localServerStartup === true
  ) {
    if ("message" in error && typeof error.message === "string") {
      if (error.message.includes("EADDRINUSE")) return "error.page.description.localPortBusy" as const
      if (error.message.startsWith("ZAOVRA_PORT ")) return "error.page.description.localPortInvalid" as const
    }
    return "error.page.description.localServerStartup" as const
  }
  return "error.page.description" as const
}
