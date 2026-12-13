import { describe, expect, test } from "bun:test"
import type { SessionNotFoundError } from "@zaovra-ai/sdk/v2/client"
import type { ConfigInvalidError, ProviderModelNotFoundError } from "./server-errors"
import {
  formatServerError,
  isDirectoryUnavailableError,
  isInputConflictError,
  isSessionNotFoundError,
  isQuestionNotFoundError,
  parseReadableConfigInvalidError,
  serverErrorDetails,
} from "./server-errors"

test("queued cancellation conflicts must refer to the selected message", () => {
  const body = { _tag: "ConflictError", resource: "msg_a" }
  expect(isInputConflictError(body, "msg_a")).toBe(true)
  expect(isInputConflictError(new Error("UnexpectedStatus", { cause: { body } }), "msg_a")).toBe(true)
  expect(isInputConflictError(body, "msg_b")).toBe(false)
  expect(isInputConflictError({ ...body, _tag: "UnknownError" }, "msg_a")).toBe(false)
  expect(isInputConflictError(new Error("409 ConflictError msg_a"), "msg_a")).toBe(false)
})

test("only confirmed abort is silent, raw 499 remains visible with decoded path", () => {
  expect(serverErrorDetails(new DOMException("cancelled", "AbortError"))).toBeUndefined()
  expect(
    serverErrorDetails(new Error("GET /config?directory=C%3A%2Fproject → 499 unknown (empty response body)")),
  ).toContain("C:/project → 499")
  expect(serverErrorDetails(new Error("broken %E4 path 503"))).toBe("broken %E4 path 503")
})

function fill(text: string, vars?: Record<string, string | number>) {
  if (!vars) return text
  return text.replace(/{{\s*(\w+)\s*}}/g, (_, key: string) => {
    const value = vars[key]
    if (value === undefined) return ""
    return String(value)
  })
}

function useLanguageMock() {
  const dict: Record<string, string> = {
    "error.chain.unknown": "Erro desconhecido",
    "error.chain.configInvalid": "Arquivo de config em {{path}} invalido",
    "error.chain.configInvalidWithMessage": "Arquivo de config em {{path}} invalido: {{message}}",
    "error.chain.modelNotFound": "Modelo nao encontrado: {{provider}}/{{model}}",
    "error.chain.didYouMean": "Voce quis dizer: {{suggestions}}",
    "error.chain.checkConfig": "Revise provider/model no config",
  }
  return {
    t(key: string, vars?: Record<string, string | number>) {
      const text = dict[key]
      if (!text) return key
      return fill(text, vars)
    },
  }
}

const language = useLanguageMock()

describe("parseReadableConfigInvalidError", () => {
  test("formats issues with file path", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        path: "zaovra.config.ts",
        issues: [
          { path: ["settings", "host"], message: "Required" },
          { path: ["mode"], message: "Invalid" },
        ],
      },
    } satisfies ConfigInvalidError

    const result = parseReadableConfigInvalidError(error, language.t)

    expect(result).toBe(
      ["Arquivo de config em zaovra.config.ts invalido: settings.host: Required", "mode: Invalid"].join("\n"),
    )
  })

  test("uses trimmed message when issues are missing", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        path: "config",
        message: "  Bad value  ",
      },
    } satisfies ConfigInvalidError

    const result = parseReadableConfigInvalidError(error, language.t)

    expect(result).toBe("Arquivo de config em config invalido: Bad value")
  })
})

describe("formatServerError", () => {
  test("formats config invalid errors", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        message: "Missing host",
      },
    } satisfies ConfigInvalidError

    const result = formatServerError(error, language.t)

    expect(result).toBe("Arquivo de config em config invalido: Missing host")
  })

  test("returns error messages", () => {
    expect(formatServerError(new Error("Request failed with status 503"), language.t)).toBe(
      "Request failed with status 503",
    )
  })

  test("returns provided string errors", () => {
    expect(formatServerError("Failed to connect to server", language.t)).toBe("Failed to connect to server")
  })

  test("uses translated unknown fallback", () => {
    expect(formatServerError(0, language.t)).toBe("Erro desconhecido")
  })

  test("falls back for unknown error objects and names", () => {
    expect(formatServerError({ name: "ServerTimeoutError", data: { seconds: 30 } }, language.t)).toBe(
      "Erro desconhecido",
    )
  })

  test("formats provider model errors using provider/model", () => {
    const error = {
      name: "ProviderModelNotFoundError",
      data: {
        providerID: "openai",
        modelID: "gpt-4.1",
      },
    } satisfies ProviderModelNotFoundError

    expect(formatServerError(error, language.t)).toBe(
      ["Modelo nao encontrado: openai/gpt-4.1", "Revise provider/model no config"].join("\n"),
    )
  })

  test("formats provider model suggestions", () => {
    const error = {
      name: "ProviderModelNotFoundError",
      data: {
        providerID: "x",
        modelID: "y",
        suggestions: ["x/y2", "x/y3"],
      },
    } satisfies ProviderModelNotFoundError

    expect(formatServerError(error, language.t)).toBe(
      ["Modelo nao encontrado: x/y", "Voce quis dizer: x/y2, x/y3", "Revise provider/model no config"].join("\n"),
    )
  })

  test("unwraps SDK-wrapped errors from cause.body", () => {
    const body = {
      name: "ConfigInvalidError",
      data: {
        message: "Missing host",
      },
    } satisfies ConfigInvalidError

    const wrapped = new Error("ConfigInvalidError", { cause: { body, status: 400 } })

    expect(formatServerError(wrapped, language.t)).toBe("Arquivo de config em config invalido: Missing host")
  })
})

describe("isSessionNotFoundError", () => {
  test("matches an SDK-wrapped error for the requested session", () => {
    const body = {
      _tag: "SessionNotFoundError",
      sessionID: "ses_missing",
      message: "Session not found",
    } satisfies SessionNotFoundError

    expect(isSessionNotFoundError(new Error(body.message, { cause: { body, status: 404 } }), body.sessionID)).toBe(true)
  })

  test("rejects errors for other sessions and other 404 responses", () => {
    const body = {
      _tag: "SessionNotFoundError",
      sessionID: "ses_parent",
      message: "Session not found",
    } satisfies SessionNotFoundError

    expect(isSessionNotFoundError(new Error(body.message, { cause: { body, status: 404 } }), "ses_tab")).toBe(false)
    expect(
      isSessionNotFoundError(
        new Error("Provider not found", {
          cause: { body: { _tag: "ProviderNotFoundError", providerID: "missing" }, status: 404 },
        }),
        "ses_tab",
      ),
    ).toBe(false)
  })
})

test("directory missing matches only an explicit error for the same project", () => {
  const error = { name: "DirectoryUnavailableError", data: { directory: "C:\\work\\project" } }
  expect(isDirectoryUnavailableError(error, "C:/work/project")).toBe(true)
  expect(isDirectoryUnavailableError(new Error("request", { cause: { body: error } }), "C:/work/project")).toBe(true)
  expect(isDirectoryUnavailableError(error, "C:/work/other")).toBe(false)
  for (const error of [
    new Error("ENOENT"),
    new Error("Failed to fetch"),
    { name: "ConfigInvalidError" },
    { name: "PermissionDeniedError" },
    null,
  ])
    expect(isDirectoryUnavailableError(error, "C:/work/project")).toBe(false)
})

describe("730 expired question dismissal", () => {
  test("matches only the same retired question, directly or SDK-wrapped", () => {
    const body = { _tag: "QuestionNotFoundError", requestID: "que_retired", message: "Question request not found" }
    expect(isQuestionNotFoundError(body, "que_retired")).toBe(true)
    expect(isQuestionNotFoundError(new Error("404", { cause: { body, status: 404 } }), "que_retired")).toBe(true)
    expect(isQuestionNotFoundError(body, "que_live")).toBe(false)
  })

  test("keeps authentication, network, server and unrelated 404 failures visible", () => {
    for (const error of [
      new Error("Failed to fetch"),
      new Error("HTTP 401"),
      new Error("HTTP 500"),
      { _tag: "SessionNotFoundError", sessionID: "ses_missing" },
      { status: 404, message: "Question request not found" },
      { _tag: "QuestionNotFoundError" },
      null,
    ])
      expect(isQuestionNotFoundError(error, "que_retired")).toBe(false)
  })
})
