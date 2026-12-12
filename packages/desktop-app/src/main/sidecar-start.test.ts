import { describe, expect, test } from "bun:test"
import { acceptsSidecarPort, requestedSidecarPort, sidecarFailure } from "./sidecar-start"

describe("sidecar startup", () => {
  test("allocates in the listener unless the user supplied a valid port", () => {
    expect(requestedSidecarPort()).toBe(0)
    expect(requestedSidecarPort("0")).toBe(0)
    expect(requestedSidecarPort(" 12345 ")).toBe(12345)
    for (const value of ["12x", "65536", "34.9", "-1"]) {
      expect(() => requestedSidecarPort(value)).toThrow("ZAOVRA_PORT")
    }
  })

  test("only accepts an actual bound port matching any explicit override", () => {
    expect(acceptsSidecarPort(0, 40819)).toBe(true)
    expect(acceptsSidecarPort(40819, 40819)).toBe(true)
    expect(acceptsSidecarPort(40819, 40820)).toBe(false)
    for (const port of [0, -1, 0.5, 65536, NaN, undefined, "40819"]) {
      expect(acceptsSidecarPort(0, port)).toBe(false)
    }
  })

  test("reports the initialization phase and nested OS error without dumping secrets", () => {
    const cause = Object.assign(new Error("secret"), { code: "EADDRINUSE" })
    const message = sidecarFailure("listen", new Error("private path", { cause }))
    expect(message).toContain("EADDRINUSE")
    expect(message).toContain("listen")
    expect(message).not.toMatch(/private|secret/)
    expect(sidecarFailure("load", { code: "password" })).toBe("Local server startup failed (load)")
    const loop: { cause?: unknown } = {}
    loop.cause = loop
    expect(sidecarFailure("prepare", loop)).toContain("prepare")
  })
})
