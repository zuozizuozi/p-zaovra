import { describe, expect, test } from "bun:test"
import { errorDescriptionKey } from "./error-description"

describe("error description", () => {
  test("describes local server startup errors", () => {
    expect(errorDescriptionKey(Object.assign(new Error("migration failed"), { localServerStartup: true }))).toBe(
      "error.page.description.localServerStartup",
    )
  })

  test("uses the generic description for other errors", () => {
    expect(errorDescriptionKey(new Error("unknown"))).toBe("error.page.description")
    expect(errorDescriptionKey(Object.assign(new Error("unknown"), { localServerStartup: false }))).toBe(
      "error.page.description",
    )
  })

  test("only gives port guidance for identified local startup failures", () => {
    const startup = (message: string) => Object.assign(new Error(message), { localServerStartup: true })
    const conflict = "Local server startup failed (listen, EADDRINUSE)"
    expect(errorDescriptionKey(startup(conflict))).toBe("error.page.description.localPortBusy")
    expect(errorDescriptionKey(startup("ZAOVRA_PORT must be between 0 and 65535"))).toBe(
      "error.page.description.localPortInvalid",
    )
    expect(errorDescriptionKey(startup("Local server startup failed (load, EACCES)"))).toBe(
      "error.page.description.localServerStartup",
    )
    expect(errorDescriptionKey(new Error(conflict))).toBe("error.page.description")
  })
})
