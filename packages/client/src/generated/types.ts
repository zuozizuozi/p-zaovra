import type { ZaovraEventEncoded } from "@zaovra-ai/protocol/groups/event"

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<JsonValue>
  | { readonly [key: string]: JsonValue }

export type UnauthorizedError = { readonly _tag: "UnauthorizedError"; readonly message: string }
export const isUnauthorizedError = (value: unknown): value is UnauthorizedError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnauthorizedError"

export type InvalidRequestError = {
  readonly _tag: "InvalidRequestError"
  readonly message: string
  readonly kind?: string | undefined
  readonly field?: string | undefined
}
export const isInvalidRequestError = (value: unknown): value is InvalidRequestError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "InvalidRequestError"

export type InvalidCursorError = { readonly _tag: "InvalidCursorError"; readonly message: string }
export const isInvalidCursorError = (value: unknown): value is InvalidCursorError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "InvalidCursorError"

export type SessionNotFoundError = {
  readonly _tag: "SessionNotFoundError"
  readonly sessionID: string
  readonly message: string
}
export const isSessionNotFoundError = (value: unknown): value is SessionNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "SessionNotFoundError"

export type ConflictError = {
  readonly _tag: "ConflictError"
  readonly message: string
  readonly resource?: string | undefined
}
export const isConflictError = (value: unknown): value is ConflictError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ConflictError"

export type MessageNotFoundError = {
  readonly _tag: "MessageNotFoundError"
  readonly sessionID: string
  readonly messageID: string
  readonly message: string
}
export const isMessageNotFoundError = (value: unknown): value is MessageNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "MessageNotFoundError"

export type ServiceUnavailableError = {
  readonly _tag: "ServiceUnavailableError"
  readonly message: string
  readonly service?: string | undefined
}
export const isServiceUnavailableError = (value: unknown): value is ServiceUnavailableError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ServiceUnavailableError"

export type UnknownError = {
  readonly _tag: "UnknownError"
  readonly message: string
  readonly ref?: string | undefined
}
export const isUnknownError = (value: unknown): value is UnknownError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnknownError"

export type WorkNotFoundError = {
  readonly _tag: "WorkNotFoundError"
  readonly goalID: string
  readonly message: string
}
export const isWorkNotFoundError = (value: unknown): value is WorkNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "WorkNotFoundError"

export type ProviderNotFoundError = {
  readonly _tag: "ProviderNotFoundError"
  readonly providerID: string
  readonly message: string
}
export const isProviderNotFoundError = (value: unknown): value is ProviderNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ProviderNotFoundError"

export type PermissionNotFoundError = {
  readonly _tag: "PermissionNotFoundError"
  readonly requestID: string
  readonly message: string
}
export const isPermissionNotFoundError = (value: unknown): value is PermissionNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PermissionNotFoundError"

export type MemoryPageError = {
  readonly _tag: "MemoryPageError"
  readonly reason: "invalid" | "source" | "deleted" | "conflict" | "limit" | "missing" | "protected"
  readonly message: string
}
export const isMemoryPageError = (value: unknown): value is MemoryPageError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "MemoryPageError"

export type MemoryTidyError = {
  readonly _tag: "MemoryTidyError"
  readonly reason: "invalid" | "conflict" | "unauthorized" | "limit" | "duplicate" | "missing" | "busy" | "count"
  readonly message: string
}
export const isMemoryTidyError = (value: unknown): value is MemoryTidyError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "MemoryTidyError"

export type MemoryNoteConflict = { readonly _tag: "MemoryNoteConflict"; readonly message: string }
export const isMemoryNoteConflict = (value: unknown): value is MemoryNoteConflict =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "MemoryNoteConflict"

export type PtyNotFoundError = { readonly _tag: "PtyNotFoundError"; readonly ptyID: string; readonly message: string }
export const isPtyNotFoundError = (value: unknown): value is PtyNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PtyNotFoundError"

export type QuestionNotFoundError = {
  readonly _tag: "QuestionNotFoundError"
  readonly requestID: string
  readonly message: string
}
export const isQuestionNotFoundError = (value: unknown): value is QuestionNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "QuestionNotFoundError"

export type ProjectCopyError = {
  readonly name: "ProjectCopyError"
  readonly data: { readonly message: string; readonly forceRequired?: boolean | undefined }
}
export const isProjectCopyError = (value: unknown): value is ProjectCopyError =>
  typeof value === "object" && value !== null && "name" in value && value["name"] === "ProjectCopyError"

export type HealthGetOutput = { readonly healthy: true }

export type LocationGetInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type LocationGetOutput = {
  readonly directory: string
  readonly workspaceID?: string
  readonly project: { readonly id: string; readonly directory: string }
}

export type AgentsListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type AgentsListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly request: {
      readonly headers: { readonly [x: string]: string }
      readonly body: { readonly [x: string]: JsonValue }
    }
    readonly system?: string
    readonly description?: string
    readonly mode: "subagent" | "primary" | "all"
    readonly hidden: boolean
    readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
    readonly steps?: number
    readonly permissions: ReadonlyArray<{
      readonly action: string
      readonly resource: string
      readonly effect: "allow" | "deny" | "ask"
    }>
  }>
}

export type SessionsListInput = {
  readonly workspace?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["workspace"]
  readonly limit?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["limit"]
  readonly order?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["order"]
  readonly search?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["search"]
  readonly roots?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["roots"]
  readonly directory?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["directory"]
  readonly project?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["project"]
  readonly subpath?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["subpath"]
  readonly cursor?: {
    readonly workspace?: string | undefined
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly search?: string | undefined
    readonly roots?: boolean | undefined
    readonly directory?: string | undefined
    readonly project?: string | undefined
    readonly subpath?: string | undefined
    readonly cursor?: string | undefined
  }["cursor"]
}

export type SessionsListOutput = {
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly parentID?: string
    readonly inheritedDeadline?: number
    readonly projectID: string
    readonly agent?: string
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly cost: number
    readonly tokens: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cache: { readonly read: number; readonly write: number }
    }
    readonly time: { readonly created: number; readonly updated: number; readonly archived?: number }
    readonly title: string
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly subpath?: string
    readonly revert?: {
      readonly messageID: string
      readonly partID?: string
      readonly snapshot?: string
      readonly diff?: string
      readonly files?: ReadonlyArray<{
        readonly path: string
        readonly status: "added" | "modified" | "deleted"
        readonly additions: number
        readonly deletions: number
        readonly patch: string
      }>
    }
  }>
  readonly cursor: { readonly previous?: string | null; readonly next?: string | null }
}

export type SessionsCreateInput = {
  readonly id?: {
    readonly id?: string | null
    readonly agent?: string | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
    readonly budgetMode?: "interactive" | "autonomous" | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["id"]
  readonly agent?: {
    readonly id?: string | null
    readonly agent?: string | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
    readonly budgetMode?: "interactive" | "autonomous" | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["agent"]
  readonly model?: {
    readonly id?: string | null
    readonly agent?: string | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
    readonly budgetMode?: "interactive" | "autonomous" | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["model"]
  readonly location?: {
    readonly id?: string | null
    readonly agent?: string | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
    readonly budgetMode?: "interactive" | "autonomous" | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["location"]
  readonly budgetMode?: {
    readonly id?: string | null
    readonly agent?: string | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
    readonly budgetMode?: "interactive" | "autonomous" | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["budgetMode"]
  readonly budget?: {
    readonly id?: string | null
    readonly agent?: string | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
    readonly budgetMode?: "interactive" | "autonomous" | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["budget"]
}

export type SessionsCreateOutput = {
  readonly data: {
    readonly id: string
    readonly parentID?: string
    readonly inheritedDeadline?: number
    readonly projectID: string
    readonly agent?: string
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly cost: number
    readonly tokens: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cache: { readonly read: number; readonly write: number }
    }
    readonly time: { readonly created: number; readonly updated: number; readonly archived?: number }
    readonly title: string
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly subpath?: string
    readonly revert?: {
      readonly messageID: string
      readonly partID?: string
      readonly snapshot?: string
      readonly diff?: string
      readonly files?: ReadonlyArray<{
        readonly path: string
        readonly status: "added" | "modified" | "deleted"
        readonly additions: number
        readonly deletions: number
        readonly patch: string
      }>
    }
  }
}["data"]

export type SessionsUsageInput = {
  readonly sessionID?: {
    readonly sessionID?: string | undefined
    readonly memoryTidy?: "separate" | undefined
  }["sessionID"]
  readonly memoryTidy?: {
    readonly sessionID?: string | undefined
    readonly memoryTidy?: "separate" | undefined
  }["memoryTidy"]
}

export type SessionsUsageOutput = {
  readonly data: {
    readonly cache?: {
      readonly versions?: ReadonlyArray<{
        readonly responseModel: string | null
        readonly systemFingerprint: string | null
        readonly calls: number
        readonly input: number
        readonly output: number
        readonly total: number
        readonly unreported: number
      }>
      readonly points: ReadonlyArray<{
        readonly responseModel?: string | null
        readonly systemFingerprint?: string | null
        readonly purpose?: "execution" | "summary"
        readonly attempts?: ReadonlyArray<{
          readonly id: string
          readonly phase: "start" | "headers" | "failed"
          readonly status?: number | "Infinity" | "-Infinity" | "NaN"
        }>
        readonly requestID: string
        readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
        readonly reason: string
        readonly firstChanged: string | null
        readonly input: number | null
        readonly output: number | null
        readonly hit: number | null
        readonly miss: number | null
        readonly hitRate: number | null
        readonly reasoning: number | null
        readonly visible: number | null
        readonly total: number | null
      }>
      readonly breaks: ReadonlyArray<{
        readonly reason: string
        readonly count: number | "Infinity" | "-Infinity" | "NaN"
      }>
    }
    readonly memoryTidy?: {
      readonly known: number
      readonly reserved: number
      readonly unknown: number
      readonly countBilling: "unavailable"
    }
    readonly memoryTidySession?: true
    readonly models: ReadonlyArray<{
      readonly providerID: string | null
      readonly modelID: string | null
      readonly tokens: {
        readonly input: number
        readonly output: number
        readonly reasoning: number
        readonly cacheRead: number
        readonly cacheWrite: number
        readonly total: number
        readonly calls: number
        readonly unreported: number
      }
      readonly priceConfigured: boolean
      readonly pricedAmount: number
      readonly unpriced: {
        readonly input: number
        readonly output: number
        readonly cacheRead: number
        readonly cacheWrite: number
      }
      readonly modelUnavailable: boolean
      readonly estimate: number | null
    }>
    readonly total: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cacheRead: number
      readonly cacheWrite: number
      readonly total: number
      readonly calls: number
      readonly unreported: number
    }
    readonly own: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cacheRead: number
      readonly cacheWrite: number
      readonly total: number
      readonly calls: number
      readonly unreported: number
    }
    readonly official: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cacheRead: number
      readonly cacheWrite: number
      readonly total: number
      readonly calls: number
      readonly unreported: number
    }
    readonly unknown: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cacheRead: number
      readonly cacheWrite: number
      readonly total: number
      readonly calls: number
      readonly unreported: number
    }
    readonly lastTurn: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cacheRead: number
      readonly cacheWrite: number
      readonly total: number
      readonly calls: number
      readonly unreported: number
    } | null
    readonly updatedAt: number
    readonly billing: "unavailable"
  }
}["data"]

export type SessionsActiveOutput = { readonly data: { readonly [x: string]: { readonly type: "running" } } }["data"]

export type SessionsExecutionOutput = {
  readonly data: { readonly epoch: number; readonly revision: number; readonly active: ReadonlyArray<string> }
}["data"]

export type SessionsScreenshotInput = {
  readonly sessionID: { readonly sessionID: string; readonly reference: string }["sessionID"]
  readonly reference: { readonly sessionID: string; readonly reference: string }["reference"]
}

export type SessionsScreenshotOutput = { readonly data: string; readonly mime: "image/png" }

export type SessionsGetInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsGetOutput = {
  readonly data: {
    readonly id: string
    readonly parentID?: string
    readonly inheritedDeadline?: number
    readonly projectID: string
    readonly agent?: string
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly cost: number
    readonly tokens: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cache: { readonly read: number; readonly write: number }
    }
    readonly time: { readonly created: number; readonly updated: number; readonly archived?: number }
    readonly title: string
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly subpath?: string
    readonly revert?: {
      readonly messageID: string
      readonly partID?: string
      readonly snapshot?: string
      readonly diff?: string
      readonly files?: ReadonlyArray<{
        readonly path: string
        readonly status: "added" | "modified" | "deleted"
        readonly additions: number
        readonly deletions: number
        readonly patch: string
      }>
    }
  }
}["data"]

export type SessionsSwitchAgentInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly agent: { readonly agent: string }["agent"]
}

export type SessionsSwitchAgentOutput = void

export type SessionsSwitchModelInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly model: {
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
  }["model"]
}

export type SessionsSwitchModelOutput = void

export type SessionsPromptInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly id?: {
    readonly id?: string | null
    readonly prompt: {
      readonly text: string
      readonly executionContract?: {
        readonly version: 1
        readonly entry?: string
        readonly cwd?: string
        readonly runtime?: string
        readonly timeout?: string
        readonly samples?: ReadonlyArray<string>
        readonly environment?: {
          readonly OMP_NUM_THREADS?: string
          readonly MKL_NUM_THREADS?: string
          readonly OPENBLAS_NUM_THREADS?: string
          readonly NUMEXPR_NUM_THREADS?: string
          readonly VECLIB_MAXIMUM_THREADS?: string
          readonly BLIS_NUM_THREADS?: string
        }
      }
      readonly runPolicy?:
        | { readonly mode: "interactive" | "unattended"; readonly deadline: number; readonly closingReserveMs?: number }
        | { readonly mode: "interactive" | "unattended"; readonly deadline?: never; readonly closingReserveMs?: never }
      readonly invocation?: string
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly name?: string
        readonly description?: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly selection?: {
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
      readonly subtask?: {
        readonly command: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
    readonly delivery?: "steer" | "queue" | null
    readonly resume?: boolean | null
  }["id"]
  readonly prompt: {
    readonly id?: string | null
    readonly prompt: {
      readonly text: string
      readonly executionContract?: {
        readonly version: 1
        readonly entry?: string
        readonly cwd?: string
        readonly runtime?: string
        readonly timeout?: string
        readonly samples?: ReadonlyArray<string>
        readonly environment?: {
          readonly OMP_NUM_THREADS?: string
          readonly MKL_NUM_THREADS?: string
          readonly OPENBLAS_NUM_THREADS?: string
          readonly NUMEXPR_NUM_THREADS?: string
          readonly VECLIB_MAXIMUM_THREADS?: string
          readonly BLIS_NUM_THREADS?: string
        }
      }
      readonly runPolicy?:
        | { readonly mode: "interactive" | "unattended"; readonly deadline: number; readonly closingReserveMs?: number }
        | { readonly mode: "interactive" | "unattended"; readonly deadline?: never; readonly closingReserveMs?: never }
      readonly invocation?: string
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly name?: string
        readonly description?: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly selection?: {
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
      readonly subtask?: {
        readonly command: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
    readonly delivery?: "steer" | "queue" | null
    readonly resume?: boolean | null
  }["prompt"]
  readonly delivery?: {
    readonly id?: string | null
    readonly prompt: {
      readonly text: string
      readonly executionContract?: {
        readonly version: 1
        readonly entry?: string
        readonly cwd?: string
        readonly runtime?: string
        readonly timeout?: string
        readonly samples?: ReadonlyArray<string>
        readonly environment?: {
          readonly OMP_NUM_THREADS?: string
          readonly MKL_NUM_THREADS?: string
          readonly OPENBLAS_NUM_THREADS?: string
          readonly NUMEXPR_NUM_THREADS?: string
          readonly VECLIB_MAXIMUM_THREADS?: string
          readonly BLIS_NUM_THREADS?: string
        }
      }
      readonly runPolicy?:
        | { readonly mode: "interactive" | "unattended"; readonly deadline: number; readonly closingReserveMs?: number }
        | { readonly mode: "interactive" | "unattended"; readonly deadline?: never; readonly closingReserveMs?: never }
      readonly invocation?: string
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly name?: string
        readonly description?: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly selection?: {
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
      readonly subtask?: {
        readonly command: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
    readonly delivery?: "steer" | "queue" | null
    readonly resume?: boolean | null
  }["delivery"]
  readonly resume?: {
    readonly id?: string | null
    readonly prompt: {
      readonly text: string
      readonly executionContract?: {
        readonly version: 1
        readonly entry?: string
        readonly cwd?: string
        readonly runtime?: string
        readonly timeout?: string
        readonly samples?: ReadonlyArray<string>
        readonly environment?: {
          readonly OMP_NUM_THREADS?: string
          readonly MKL_NUM_THREADS?: string
          readonly OPENBLAS_NUM_THREADS?: string
          readonly NUMEXPR_NUM_THREADS?: string
          readonly VECLIB_MAXIMUM_THREADS?: string
          readonly BLIS_NUM_THREADS?: string
        }
      }
      readonly runPolicy?:
        | { readonly mode: "interactive" | "unattended"; readonly deadline: number; readonly closingReserveMs?: number }
        | { readonly mode: "interactive" | "unattended"; readonly deadline?: never; readonly closingReserveMs?: never }
      readonly invocation?: string
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly name?: string
        readonly description?: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly selection?: {
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
      readonly subtask?: {
        readonly command: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
    readonly delivery?: "steer" | "queue" | null
    readonly resume?: boolean | null
  }["resume"]
}

export type SessionsPromptOutput = {
  readonly data: {
    readonly admittedSeq: number
    readonly id: string
    readonly sessionID: string
    readonly prompt: {
      readonly text: string
      readonly executionContract?: {
        readonly version: 1
        readonly entry?: string
        readonly cwd?: string
        readonly runtime?: string
        readonly timeout?: string
        readonly samples?: ReadonlyArray<string>
        readonly environment?: {
          readonly OMP_NUM_THREADS?: string
          readonly MKL_NUM_THREADS?: string
          readonly OPENBLAS_NUM_THREADS?: string
          readonly NUMEXPR_NUM_THREADS?: string
          readonly VECLIB_MAXIMUM_THREADS?: string
          readonly BLIS_NUM_THREADS?: string
        }
      }
      readonly runPolicy?:
        | { readonly mode: "interactive" | "unattended"; readonly deadline: number; readonly closingReserveMs?: number }
        | { readonly mode: "interactive" | "unattended"; readonly deadline?: never; readonly closingReserveMs?: never }
      readonly invocation?: string
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly mime: string
        readonly name?: string
        readonly description?: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly selection?: {
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
      readonly subtask?: {
        readonly command: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
    readonly delivery: "steer" | "queue"
    readonly completion?: { readonly type: "bash-completion"; readonly sourceMessageID: string; readonly jobID: string }
    readonly timeCreated: number
    readonly promotedSeq?: number
    readonly cancelledSeq?: number
  }
}["data"]

export type SessionsPendingInputsInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsPendingInputsOutput = {
  readonly data: ReadonlyArray<{
    readonly admittedSeq: number
    readonly id: string
    readonly sessionID: string
    readonly prompt: {
      readonly text: string
      readonly executionContract?: {
        readonly version: 1
        readonly entry?: string
        readonly cwd?: string
        readonly runtime?: string
        readonly timeout?: string
        readonly samples?: ReadonlyArray<string>
        readonly environment?: {
          readonly OMP_NUM_THREADS?: string
          readonly MKL_NUM_THREADS?: string
          readonly OPENBLAS_NUM_THREADS?: string
          readonly NUMEXPR_NUM_THREADS?: string
          readonly VECLIB_MAXIMUM_THREADS?: string
          readonly BLIS_NUM_THREADS?: string
        }
      }
      readonly runPolicy?:
        | { readonly mode: "interactive" | "unattended"; readonly deadline: number; readonly closingReserveMs?: number }
        | { readonly mode: "interactive" | "unattended"; readonly deadline?: never; readonly closingReserveMs?: never }
      readonly invocation?: string
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly mime: string
        readonly name?: string
        readonly description?: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly selection?: {
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
      readonly subtask?: {
        readonly command: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
    readonly delivery: "steer" | "queue"
    readonly completion?: { readonly type: "bash-completion"; readonly sourceMessageID: string; readonly jobID: string }
    readonly timeCreated: number
    readonly promotedSeq?: number
    readonly cancelledSeq?: number
  }>
}["data"]

export type SessionsTurnDiffInput = {
  readonly sessionID: { readonly sessionID: string; readonly messageID: string }["sessionID"]
  readonly messageID: { readonly sessionID: string; readonly messageID: string }["messageID"]
}

export type SessionsTurnDiffOutput = {
  readonly data: ReadonlyArray<{
    readonly path: string
    readonly status: "added" | "modified" | "deleted"
    readonly additions: number
    readonly deletions: number
    readonly patch: string
  }>
}["data"]

export type SessionsCancelInputInput = {
  readonly sessionID: { readonly sessionID: string; readonly messageID: string }["sessionID"]
  readonly messageID: { readonly sessionID: string; readonly messageID: string }["messageID"]
  readonly ifMissing?: { readonly ifMissing?: "reserve" | undefined }["ifMissing"]
}

export type SessionsCancelInputOutput = {
  readonly data: {
    readonly admittedSeq: number
    readonly id: string
    readonly sessionID: string
    readonly prompt: {
      readonly text: string
      readonly executionContract?: {
        readonly version: 1
        readonly entry?: string
        readonly cwd?: string
        readonly runtime?: string
        readonly timeout?: string
        readonly samples?: ReadonlyArray<string>
        readonly environment?: {
          readonly OMP_NUM_THREADS?: string
          readonly MKL_NUM_THREADS?: string
          readonly OPENBLAS_NUM_THREADS?: string
          readonly NUMEXPR_NUM_THREADS?: string
          readonly VECLIB_MAXIMUM_THREADS?: string
          readonly BLIS_NUM_THREADS?: string
        }
      }
      readonly runPolicy?:
        | { readonly mode: "interactive" | "unattended"; readonly deadline: number; readonly closingReserveMs?: number }
        | { readonly mode: "interactive" | "unattended"; readonly deadline?: never; readonly closingReserveMs?: never }
      readonly invocation?: string
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly mime: string
        readonly name?: string
        readonly description?: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly selection?: {
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
      readonly subtask?: {
        readonly command: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
    readonly delivery: "steer" | "queue"
    readonly completion?: { readonly type: "bash-completion"; readonly sourceMessageID: string; readonly jobID: string }
    readonly timeCreated: number
    readonly promotedSeq?: number
    readonly cancelledSeq?: number
  }
}["data"]

export type SessionsShellInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly id?: {
    readonly id?: string | undefined
    readonly command: string
    readonly resume?: boolean | undefined
  }["id"]
  readonly command: {
    readonly id?: string | undefined
    readonly command: string
    readonly resume?: boolean | undefined
  }["command"]
  readonly resume?: {
    readonly id?: string | undefined
    readonly command: string
    readonly resume?: boolean | undefined
  }["resume"]
}

export type SessionsShellOutput = void

export type SessionsTodosInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsTodosOutput = {
  readonly data: ReadonlyArray<{ readonly content: string; readonly status: string; readonly priority: string }>
}["data"]

export type SessionsCompactInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsCompactOutput = { readonly data: { readonly compacted: boolean } }["data"]

export type SessionsWaitInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsWaitOutput = void

export type SessionsPlanInput = {
  readonly sessionID: { readonly sessionID: string; readonly messageID: string }["sessionID"]
  readonly messageID: { readonly sessionID: string; readonly messageID: string }["messageID"]
}

export type SessionsPlanOutput = {
  readonly data: {
    readonly messageID: string
    readonly files: ReadonlyArray<string>
    readonly coverage: "snapshot" | "file-tools"
    readonly token: string
  }
}["data"]

export type SessionsStageInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly messageID: {
    readonly messageID: string
    readonly files?: boolean | undefined
    readonly planToken?: string | undefined
  }["messageID"]
  readonly files?: {
    readonly messageID: string
    readonly files?: boolean | undefined
    readonly planToken?: string | undefined
  }["files"]
  readonly planToken?: {
    readonly messageID: string
    readonly files?: boolean | undefined
    readonly planToken?: string | undefined
  }["planToken"]
}

export type SessionsStageOutput = {
  readonly data: {
    readonly messageID: string
    readonly partID?: string
    readonly snapshot?: string
    readonly diff?: string
    readonly files?: ReadonlyArray<{
      readonly path: string
      readonly status: "added" | "modified" | "deleted"
      readonly additions: number
      readonly deletions: number
      readonly patch: string
    }>
  }
}["data"]

export type SessionsClearInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsClearOutput = void

export type SessionsCommitInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsCommitOutput = void

export type SessionsContextInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsContextOutput = {
  readonly data: ReadonlyArray<
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "agent-switched"
        readonly agent: string
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "model-switched"
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly promoted?: number }
        readonly seq?: number
        readonly turn?: string
        readonly text: string
        readonly executionContract?: {
          readonly version: 1
          readonly entry?: string
          readonly cwd?: string
          readonly runtime?: string
          readonly timeout?: string
          readonly samples?: ReadonlyArray<string>
          readonly environment?: {
            readonly OMP_NUM_THREADS?: string
            readonly MKL_NUM_THREADS?: string
            readonly OPENBLAS_NUM_THREADS?: string
            readonly NUMEXPR_NUM_THREADS?: string
            readonly VECLIB_MAXIMUM_THREADS?: string
            readonly BLIS_NUM_THREADS?: string
          }
        }
        readonly runPolicy?:
          | {
              readonly mode: "interactive" | "unattended"
              readonly deadline: number
              readonly closingReserveMs?: number
            }
          | {
              readonly mode: "interactive" | "unattended"
              readonly deadline?: never
              readonly closingReserveMs?: never
            }
        readonly invocation?: string
        readonly files?: ReadonlyArray<{
          readonly uri: string
          readonly mime: string
          readonly name?: string
          readonly description?: string
          readonly source?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly agents?: ReadonlyArray<{
          readonly name: string
          readonly source?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly selection?: {
          readonly agent: string
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        }
        readonly subtask?: {
          readonly command: string
          readonly agent: string
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        }
        readonly type: "user"
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly sessionID: string
        readonly text: string
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number | "Infinity" | "-Infinity" | "NaN"
                    readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly report?: boolean
                    readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                    readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                    readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                  }
                }
            )
        readonly completion?: {
          readonly type: "bash-completion"
          readonly sourceMessageID: string
          readonly jobID: string
        }
        readonly recovery?: {
          readonly id: string
          readonly started: number
          readonly ended: number
          readonly attempts: number
          readonly phase: "recovered" | "stopped" | "interrupted"
        }
        readonly type: "synthetic"
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "system"
        readonly text: string
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number | "Infinity" | "-Infinity" | "NaN"
                    readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly report?: boolean
                    readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                    readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                    readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                  }
                }
            )
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly completed?: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "shell"
        readonly origin?: "tool" | "manual"
        readonly executionRecord?: {
          readonly scope: {
            readonly cwd: string
            readonly command: string
            readonly targets: ReadonlyArray<string>
            readonly kind?: string
            readonly sample?: string
          }
          readonly id: string
          readonly originCallID: string
          readonly jobID?: string
          readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
          readonly started: number | "Infinity" | "-Infinity" | "NaN"
          readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
          readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
        }
        readonly checks?: ReadonlyArray<{
          readonly executionRecord?: {
            readonly scope: {
              readonly cwd: string
              readonly command: string
              readonly targets: ReadonlyArray<string>
              readonly kind?: string
              readonly sample?: string
            }
            readonly id: string
            readonly originCallID: string
            readonly jobID?: string
            readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
            readonly started: number | "Infinity" | "-Infinity" | "NaN"
            readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
            readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
          }
          readonly resultDigest?: string
          readonly sample?: { readonly id: string; readonly planDigest: string }
          readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
          readonly command: string
          readonly exit: number | "Infinity" | "-Infinity" | "NaN"
          readonly execution?: "not-run" | "invalid-report" | "timeout"
          readonly notRunReason?: "invalid-workdir"
          readonly requirements?: ReadonlyArray<string>
          readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
          readonly supersededBy?: string
          readonly snapshot?: string
          readonly callID: string
          readonly cwd?: string
          readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
          readonly logs?: ReadonlyArray<string>
          readonly executionContext?: {
            readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
            readonly entry: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly cwd: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly runtime: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly timeout: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly environment: {
              readonly OMP_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly MKL_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly OPENBLAS_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly NUMEXPR_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly VECLIB_MAXIMUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly BLIS_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
            }
          }
          readonly contractDigest?: string
        }>
        readonly callID: string
        readonly command: string
        readonly output: string
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly completed?: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "assistant"
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        readonly inputSequence?: number
        readonly contextEpoch?: number
        readonly content: ReadonlyArray<
          | { readonly type: "text"; readonly id: string; readonly text: string; readonly superseded?: boolean }
          | {
              readonly type: "reasoning"
              readonly id: string
              readonly text: string
              readonly superseded?: boolean
              readonly providerMetadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
              readonly time?: { readonly created: number; readonly completed?: number }
            }
          | {
              readonly type: "tool"
              readonly id: string
              readonly name: string
              readonly provider?: {
                readonly executed: boolean
                readonly metadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
                readonly resultMetadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
              }
              readonly state:
                | { readonly status: "pending"; readonly input: string }
                | {
                    readonly status: "running"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                  }
                | {
                    readonly status: "completed"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly attachments?: ReadonlyArray<{
                      readonly uri: string
                      readonly mime: string
                      readonly name?: string
                      readonly description?: string
                      readonly source?: { readonly start: number; readonly end: number; readonly text: string }
                    }>
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                    readonly outputPaths?: ReadonlyArray<string>
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly result?: JsonValue
                  }
                | {
                    readonly status: "error"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly error: {
                      readonly type: "unknown"
                      readonly message: string
                      readonly metadata?: { readonly [x: string]: string }
                    }
                    readonly result?: JsonValue
                  }
              readonly settledSeq?: number
              readonly settlement?: "interrupted"
              readonly failureDisposition?:
                | {
                    readonly version: 1
                    readonly sessionID: string
                    readonly turnID: string
                    readonly assistantMessageID: string
                    readonly callID: string
                    readonly basisSeq: number
                    readonly status: "recovered" | "exploratory" | "failed" | "interrupted" | "unknown"
                    readonly reason:
                      | "invalidated"
                      | "incomplete"
                      | "unverified"
                      | "same-operation"
                      | "exploratory-miss"
                      | "no-changes"
                      | "tool-error"
                      | "verification"
                      | "uncertain"
                      | "interrupted"
                    readonly evidence?: {
                      readonly assistantMessageID: string
                      readonly callID: string
                      readonly settledSeq: number
                    }
                  }
                | { readonly [x: string]: JsonValue }
              readonly time: {
                readonly created: number
                readonly ran?: number
                readonly completed?: number
                readonly pruned?: number
              }
            }
        >
        readonly snapshot?: { readonly start?: string; readonly end?: string; readonly files?: ReadonlyArray<string> }
        readonly finish?: string
        readonly termination?: {
          readonly category:
            | "provider-turn-limit"
            | "budget"
            | "output-exhausted"
            | "text-truncation"
            | "auth"
            | "quota"
            | "rate_limit"
            | "overload"
            | "network"
            | "request"
            | "provider_output"
            | "internal"
            | "content_filter"
            | "interrupted"
          readonly message: string
          readonly statusCode?: number | "Infinity" | "-Infinity" | "NaN"
          readonly provider?: string
          readonly phase?: "compaction" | "delivery"
          readonly source?: "user" | "permission" | "process-exit" | "placement-change"
        }
        readonly cost?: number
        readonly tokens?: {
          readonly input: number
          readonly output: number
          readonly reasoning: number
          readonly cache: { readonly read: number; readonly write: number }
        }
        readonly error?: {
          readonly type: "unknown"
          readonly message: string
          readonly metadata?: { readonly [x: string]: string }
        }
      }
    | {
        readonly type: "compaction"
        readonly reason: "auto" | "manual"
        readonly summary: string
        readonly recent: string
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
      }
  >
}["data"]

export type SessionsHistoryInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly limit?: { readonly limit?: number | undefined; readonly after?: number | undefined }["limit"]
  readonly after?: { readonly limit?: number | undefined; readonly after?: number | undefined }["after"]
}

export type SessionsHistoryOutput = {
  readonly data: ReadonlyArray<
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.quality.progress"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly category: "continuation" | "closing" | "stagnation" | "cache" | "operation" | "recovery"
          readonly details: JsonValue
          readonly host?:
            | JsonValue
            | (
                | {
                    readonly version: 1
                    readonly kind: "verification-decision"
                    readonly key: string
                    readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                    readonly gaps: ReadonlyArray<string>
                  }
                | {
                    readonly version: 1
                    readonly kind: "stagnation-observation"
                    readonly observation: {
                      readonly category: string
                      readonly error: string
                      readonly cwd: string
                      readonly environment?: string
                      readonly artifact?: string
                      readonly hypothesis?: string
                      readonly expectedEvidence?: string
                      readonly evidence?: string
                    }
                  }
                | {
                    readonly version: 1
                    readonly kind: "delivery"
                    readonly receipt: {
                      readonly request: string
                      readonly started: number | "Infinity" | "-Infinity" | "NaN"
                      readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                      readonly missing: ReadonlyArray<string>
                      readonly reason?: string
                      readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly report?: boolean
                      readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly model?: string
                      readonly costs?: ReadonlyArray<{
                        readonly configured?: {
                          readonly input: boolean
                          readonly output: boolean
                          readonly cacheRead: boolean
                          readonly cacheWrite: boolean
                        }
                        readonly tier?: { readonly type: "context"; readonly size: number }
                        readonly input: number
                        readonly output: number
                        readonly cache: { readonly read: number; readonly write: number }
                      }>
                      readonly limits?: {
                        readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                        readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                        readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                        readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                        readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                      }
                    }
                  }
                | {
                    readonly version: 1
                    readonly kind: "budget-closing"
                    readonly receipt: {
                      readonly requestID?: string
                      readonly sourceMessageID?: string
                      readonly deadline?: number
                      readonly closingReserveMs?: number
                      readonly providerDeadline?: number
                      readonly state: "stopped_unverified"
                      readonly cancelled: ReadonlyArray<string>
                      readonly preserved: ReadonlyArray<string>
                    }
                  }
                | { readonly version: 1; readonly kind: "budget-checkpoint" }
                | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
                | {
                    readonly version: 1
                    readonly kind: "verification"
                    readonly request?: string
                    readonly mode: "legacy" | "evidence"
                    readonly key?: string
                    readonly gaps: ReadonlyArray<string>
                  }
                | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
                | {
                    readonly version: 1
                    readonly kind: "facts"
                    readonly snapshot: {
                      readonly activeMs?: number
                      readonly remainingTokens?: number
                      readonly remainingTokenUpperBound?: number
                      readonly advisoryOnly?: boolean
                      readonly sourceRequest: string
                      readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                      readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                      readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                      readonly activeTimeUnknown?: boolean
                      readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
              )
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.created"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly projectID: string
          readonly parentID?: string
          readonly budgetMode?: "interactive" | "autonomous"
          readonly budgetPolicy?: 2
          readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null }
          readonly inheritedDeadline?: number
          readonly agent?: string
          readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly subpath?: string
          readonly title: string
          readonly slug: string
          readonly version: string
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.agent.switched"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly agent: string
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.model.switched"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.moved"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly subdirectory?: string
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.updated"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly title?: string
          readonly archived?: boolean
          readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null }
          readonly budgetUpdate?: "patch"
          readonly inheritedDeadline?: number | null
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.deleted"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: { readonly timestamp: number; readonly sessionID: string }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.prompted"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly prompt: {
            readonly text: string
            readonly executionContract?: {
              readonly version: 1
              readonly entry?: string
              readonly cwd?: string
              readonly runtime?: string
              readonly timeout?: string
              readonly samples?: ReadonlyArray<string>
              readonly environment?: {
                readonly OMP_NUM_THREADS?: string
                readonly MKL_NUM_THREADS?: string
                readonly OPENBLAS_NUM_THREADS?: string
                readonly NUMEXPR_NUM_THREADS?: string
                readonly VECLIB_MAXIMUM_THREADS?: string
                readonly BLIS_NUM_THREADS?: string
              }
            }
            readonly runPolicy?:
              | {
                  readonly mode: "interactive" | "unattended"
                  readonly deadline: number
                  readonly closingReserveMs?: number
                }
              | {
                  readonly mode: "interactive" | "unattended"
                  readonly deadline?: never
                  readonly closingReserveMs?: never
                }
            readonly invocation?: string
            readonly files?: ReadonlyArray<{
              readonly uri: string
              readonly mime: string
              readonly name?: string
              readonly description?: string
              readonly source?: { readonly start: number; readonly end: number; readonly text: string }
            }>
            readonly agents?: ReadonlyArray<{
              readonly name: string
              readonly source?: { readonly start: number; readonly end: number; readonly text: string }
            }>
            readonly selection?: {
              readonly agent: string
              readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
            }
            readonly subtask?: {
              readonly command: string
              readonly agent: string
              readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
            }
          }
          readonly delivery: "steer" | "queue"
          readonly completion?: {
            readonly type: "bash-completion"
            readonly sourceMessageID: string
            readonly jobID: string
          }
          readonly turn?: string
          readonly promotedAt?: number
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.prompt.admitted"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly prompt: {
            readonly text: string
            readonly executionContract?: {
              readonly version: 1
              readonly entry?: string
              readonly cwd?: string
              readonly runtime?: string
              readonly timeout?: string
              readonly samples?: ReadonlyArray<string>
              readonly environment?: {
                readonly OMP_NUM_THREADS?: string
                readonly MKL_NUM_THREADS?: string
                readonly OPENBLAS_NUM_THREADS?: string
                readonly NUMEXPR_NUM_THREADS?: string
                readonly VECLIB_MAXIMUM_THREADS?: string
                readonly BLIS_NUM_THREADS?: string
              }
            }
            readonly runPolicy?:
              | {
                  readonly mode: "interactive" | "unattended"
                  readonly deadline: number
                  readonly closingReserveMs?: number
                }
              | {
                  readonly mode: "interactive" | "unattended"
                  readonly deadline?: never
                  readonly closingReserveMs?: never
                }
            readonly invocation?: string
            readonly files?: ReadonlyArray<{
              readonly uri: string
              readonly mime: string
              readonly name?: string
              readonly description?: string
              readonly source?: { readonly start: number; readonly end: number; readonly text: string }
            }>
            readonly agents?: ReadonlyArray<{
              readonly name: string
              readonly source?: { readonly start: number; readonly end: number; readonly text: string }
            }>
            readonly selection?: {
              readonly agent: string
              readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
            }
            readonly subtask?: {
              readonly command: string
              readonly agent: string
              readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
            }
          }
          readonly delivery: "steer" | "queue"
          readonly completion?: {
            readonly type: "bash-completion"
            readonly sourceMessageID: string
            readonly jobID: string
          }
          readonly turn?: string
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.prompt.cancelled"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly ifMissing?: "reserve"
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.context.updated"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly text: string
          readonly host?:
            | JsonValue
            | (
                | {
                    readonly version: 1
                    readonly kind: "verification-decision"
                    readonly key: string
                    readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                    readonly gaps: ReadonlyArray<string>
                  }
                | {
                    readonly version: 1
                    readonly kind: "stagnation-observation"
                    readonly observation: {
                      readonly category: string
                      readonly error: string
                      readonly cwd: string
                      readonly environment?: string
                      readonly artifact?: string
                      readonly hypothesis?: string
                      readonly expectedEvidence?: string
                      readonly evidence?: string
                    }
                  }
                | {
                    readonly version: 1
                    readonly kind: "delivery"
                    readonly receipt: {
                      readonly request: string
                      readonly started: number | "Infinity" | "-Infinity" | "NaN"
                      readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                      readonly missing: ReadonlyArray<string>
                      readonly reason?: string
                      readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly report?: boolean
                      readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly model?: string
                      readonly costs?: ReadonlyArray<{
                        readonly configured?: {
                          readonly input: boolean
                          readonly output: boolean
                          readonly cacheRead: boolean
                          readonly cacheWrite: boolean
                        }
                        readonly tier?: { readonly type: "context"; readonly size: number }
                        readonly input: number
                        readonly output: number
                        readonly cache: { readonly read: number; readonly write: number }
                      }>
                      readonly limits?: {
                        readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                        readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                        readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                        readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                        readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                      }
                    }
                  }
                | {
                    readonly version: 1
                    readonly kind: "budget-closing"
                    readonly receipt: {
                      readonly requestID?: string
                      readonly sourceMessageID?: string
                      readonly deadline?: number
                      readonly closingReserveMs?: number
                      readonly providerDeadline?: number
                      readonly state: "stopped_unverified"
                      readonly cancelled: ReadonlyArray<string>
                      readonly preserved: ReadonlyArray<string>
                    }
                  }
                | { readonly version: 1; readonly kind: "budget-checkpoint" }
                | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
                | {
                    readonly version: 1
                    readonly kind: "verification"
                    readonly request?: string
                    readonly mode: "legacy" | "evidence"
                    readonly key?: string
                    readonly gaps: ReadonlyArray<string>
                  }
                | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
                | {
                    readonly version: 1
                    readonly kind: "facts"
                    readonly snapshot: {
                      readonly activeMs?: number
                      readonly remainingTokens?: number
                      readonly remainingTokenUpperBound?: number
                      readonly advisoryOnly?: boolean
                      readonly sourceRequest: string
                      readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                      readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                      readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                      readonly activeTimeUnknown?: boolean
                      readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
              )
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.synthetic"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly text: string
          readonly host?:
            | JsonValue
            | (
                | {
                    readonly version: 1
                    readonly kind: "verification-decision"
                    readonly key: string
                    readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                    readonly gaps: ReadonlyArray<string>
                  }
                | {
                    readonly version: 1
                    readonly kind: "stagnation-observation"
                    readonly observation: {
                      readonly category: string
                      readonly error: string
                      readonly cwd: string
                      readonly environment?: string
                      readonly artifact?: string
                      readonly hypothesis?: string
                      readonly expectedEvidence?: string
                      readonly evidence?: string
                    }
                  }
                | {
                    readonly version: 1
                    readonly kind: "delivery"
                    readonly receipt: {
                      readonly request: string
                      readonly started: number | "Infinity" | "-Infinity" | "NaN"
                      readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                      readonly missing: ReadonlyArray<string>
                      readonly reason?: string
                      readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly report?: boolean
                      readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly model?: string
                      readonly costs?: ReadonlyArray<{
                        readonly configured?: {
                          readonly input: boolean
                          readonly output: boolean
                          readonly cacheRead: boolean
                          readonly cacheWrite: boolean
                        }
                        readonly tier?: { readonly type: "context"; readonly size: number }
                        readonly input: number
                        readonly output: number
                        readonly cache: { readonly read: number; readonly write: number }
                      }>
                      readonly limits?: {
                        readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                        readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                        readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                        readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                        readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                      }
                    }
                  }
                | {
                    readonly version: 1
                    readonly kind: "budget-closing"
                    readonly receipt: {
                      readonly requestID?: string
                      readonly sourceMessageID?: string
                      readonly deadline?: number
                      readonly closingReserveMs?: number
                      readonly providerDeadline?: number
                      readonly state: "stopped_unverified"
                      readonly cancelled: ReadonlyArray<string>
                      readonly preserved: ReadonlyArray<string>
                    }
                  }
                | { readonly version: 1; readonly kind: "budget-checkpoint" }
                | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
                | {
                    readonly version: 1
                    readonly kind: "verification"
                    readonly request?: string
                    readonly mode: "legacy" | "evidence"
                    readonly key?: string
                    readonly gaps: ReadonlyArray<string>
                  }
                | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
                | {
                    readonly version: 1
                    readonly kind: "facts"
                    readonly snapshot: {
                      readonly activeMs?: number
                      readonly remainingTokens?: number
                      readonly remainingTokenUpperBound?: number
                      readonly advisoryOnly?: boolean
                      readonly sourceRequest: string
                      readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                      readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                      readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                      readonly activeTimeUnknown?: boolean
                      readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                      readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
              )
          readonly recovery?: {
            readonly id: string
            readonly started: number
            readonly ended: number
            readonly attempts: number
            readonly phase: "recovered" | "stopped" | "interrupted"
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.shell.started"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly callID: string
          readonly command: string
          readonly origin?: "tool" | "manual"
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.shell.ended"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly callID: string
          readonly output: string
          readonly executionRecord?: {
            readonly scope: {
              readonly cwd: string
              readonly command: string
              readonly targets: ReadonlyArray<string>
              readonly kind?: string
              readonly sample?: string
            }
            readonly id: string
            readonly originCallID: string
            readonly jobID?: string
            readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
            readonly started: number | "Infinity" | "-Infinity" | "NaN"
            readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
            readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
          }
          readonly checks?: ReadonlyArray<{
            readonly executionRecord?: {
              readonly scope: {
                readonly cwd: string
                readonly command: string
                readonly targets: ReadonlyArray<string>
                readonly kind?: string
                readonly sample?: string
              }
              readonly id: string
              readonly originCallID: string
              readonly jobID?: string
              readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
              readonly started: number | "Infinity" | "-Infinity" | "NaN"
              readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
              readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
            }
            readonly resultDigest?: string
            readonly sample?: { readonly id: string; readonly planDigest: string }
            readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
            readonly command: string
            readonly exit: number | "Infinity" | "-Infinity" | "NaN"
            readonly execution?: "not-run" | "invalid-report" | "timeout"
            readonly notRunReason?: "invalid-workdir"
            readonly requirements?: ReadonlyArray<string>
            readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
            readonly supersededBy?: string
            readonly snapshot?: string
            readonly callID: string
            readonly cwd?: string
            readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
            readonly logs?: ReadonlyArray<string>
            readonly executionContext?: {
              readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
              readonly entry: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly cwd: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly runtime: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly timeout: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly environment: {
                readonly OMP_NUM_THREADS?: {
                  readonly requested?: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                  readonly observed: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                }
                readonly MKL_NUM_THREADS?: {
                  readonly requested?: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                  readonly observed: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                }
                readonly OPENBLAS_NUM_THREADS?: {
                  readonly requested?: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                  readonly observed: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                }
                readonly NUMEXPR_NUM_THREADS?: {
                  readonly requested?: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                  readonly observed: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                }
                readonly VECLIB_MAXIMUM_THREADS?: {
                  readonly requested?: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                  readonly observed: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                }
                readonly BLIS_NUM_THREADS?: {
                  readonly requested?: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                  readonly observed: {
                    readonly value: string | null
                    readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                  }
                }
              }
            }
            readonly contractDigest?: string
          }>
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.step.started"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly agent: string
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
          readonly catalogModel?: { readonly id: string; readonly providerID: string; readonly variant?: string }
          readonly inputSequence?: number
          readonly contextEpoch?: number
          readonly verificationEnabled?: boolean
          readonly snapshot?: string
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.step.ended"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly finish: string
          readonly responseModel?: string
          readonly termination?: {
            readonly category:
              | "provider-turn-limit"
              | "budget"
              | "output-exhausted"
              | "text-truncation"
              | "auth"
              | "quota"
              | "rate_limit"
              | "overload"
              | "network"
              | "request"
              | "provider_output"
              | "internal"
              | "content_filter"
              | "interrupted"
            readonly message: string
            readonly statusCode?: number | "Infinity" | "-Infinity" | "NaN"
            readonly provider?: string
            readonly phase?: "compaction" | "delivery"
            readonly source?: "user" | "permission" | "process-exit" | "placement-change"
          }
          readonly error?: {
            readonly type: "unknown"
            readonly message: string
            readonly metadata?: { readonly [x: string]: string }
          }
          readonly cost: number
          readonly usageReported?: boolean
          readonly requestPerformed?: boolean
          readonly tokens: {
            readonly input: number
            readonly output: number
            readonly reasoning: number
            readonly cache: { readonly read: number; readonly write: number }
          }
          readonly snapshot?: string
          readonly files?: ReadonlyArray<string>
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.step.failed"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly error: {
            readonly type: "unknown"
            readonly message: string
            readonly metadata?: { readonly [x: string]: string }
          }
          readonly termination?: {
            readonly category:
              | "provider-turn-limit"
              | "budget"
              | "output-exhausted"
              | "text-truncation"
              | "auth"
              | "quota"
              | "rate_limit"
              | "overload"
              | "network"
              | "request"
              | "provider_output"
              | "internal"
              | "content_filter"
              | "interrupted"
            readonly message: string
            readonly statusCode?: number | "Infinity" | "-Infinity" | "NaN"
            readonly provider?: string
            readonly phase?: "compaction" | "delivery"
            readonly source?: "user" | "permission" | "process-exit" | "placement-change"
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.text.started"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly textID: string
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.text.ended"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly textID: string
          readonly text: string
          readonly superseded?: boolean
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.tool.input.started"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly callID: string
          readonly name: string
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.tool.input.ended"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly callID: string
          readonly text: string
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.tool.called"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly callID: string
          readonly tool: string
          readonly input: { readonly [x: string]: JsonValue }
          readonly provider: {
            readonly executed: boolean
            readonly metadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.tool.progress"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly callID: string
          readonly structured: { readonly [x: string]: JsonValue }
          readonly content: ReadonlyArray<
            | { readonly type: "text"; readonly text: string }
            | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
          >
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.tool.success"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly callID: string
          readonly structured: { readonly [x: string]: JsonValue }
          readonly content: ReadonlyArray<
            | { readonly type: "text"; readonly text: string }
            | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
          >
          readonly outputPaths?: ReadonlyArray<string>
          readonly result?: JsonValue
          readonly provider: {
            readonly executed: boolean
            readonly metadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.tool.failed"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly callID: string
          readonly settlement?: "interrupted"
          readonly error: {
            readonly type: "unknown"
            readonly message: string
            readonly metadata?: { readonly [x: string]: string }
          }
          readonly result?: JsonValue
          readonly provider: {
            readonly executed: boolean
            readonly metadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.tool.disposition"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly reports: ReadonlyArray<{
            readonly version: 1
            readonly sessionID: string
            readonly turnID: string
            readonly assistantMessageID: string
            readonly callID: string
            readonly basisSeq: number
            readonly status: "recovered" | "exploratory" | "failed" | "interrupted" | "unknown"
            readonly reason:
              | "invalidated"
              | "incomplete"
              | "unverified"
              | "same-operation"
              | "exploratory-miss"
              | "no-changes"
              | "tool-error"
              | "verification"
              | "uncertain"
              | "interrupted"
            readonly evidence?: {
              readonly assistantMessageID: string
              readonly callID: string
              readonly settledSeq: number
            }
          }>
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.reasoning.started"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly reasoningID: string
          readonly providerMetadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.reasoning.ended"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly assistantMessageID: string
          readonly reasoningID: string
          readonly text: string
          readonly superseded?: boolean
          readonly providerMetadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.retried"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly attempt: number
          readonly error: {
            readonly message: string
            readonly statusCode?: number
            readonly isRetryable: boolean
            readonly responseHeaders?: { readonly [x: string]: string }
            readonly responseBody?: string
            readonly metadata?: { readonly [x: string]: string }
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.compaction.started"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly reason: "auto" | "manual"
          readonly sourceSequence?: number
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.compaction.ended"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly reason: "auto" | "manual"
          readonly sourceSequence?: number
          readonly text: string
          readonly recent: string
          readonly usage?: {
            readonly providerID: string
            readonly catalogModel?: { readonly id: string; readonly providerID: string; readonly variant?: string }
            readonly tokens: {
              readonly input: number
              readonly output: number
              readonly reasoning: number
              readonly cache: { readonly read: number; readonly write: number }
            }
            readonly reported: boolean
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.compaction.failed"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly messageID: string
          readonly reason: "auto" | "manual"
          readonly sourceSequence: number
          readonly error: {
            readonly type: "unknown"
            readonly message: string
            readonly metadata?: { readonly [x: string]: string }
          }
          readonly requestPerformed?: boolean
          readonly usage?: {
            readonly providerID: string
            readonly catalogModel?: { readonly id: string; readonly providerID: string; readonly variant?: string }
            readonly tokens: {
              readonly input: number
              readonly output: number
              readonly reasoning: number
              readonly cache: { readonly read: number; readonly write: number }
            }
            readonly reported: boolean
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.revert.staged"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: {
          readonly timestamp: number
          readonly sessionID: string
          readonly revert: {
            readonly messageID: string
            readonly partID?: string
            readonly snapshot?: string
            readonly diff?: string
            readonly files?: ReadonlyArray<{
              readonly path: string
              readonly status: "added" | "modified" | "deleted"
              readonly additions: number
              readonly deletions: number
              readonly patch: string
            }>
          }
        }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.revert.cleared"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: { readonly timestamp: number; readonly sessionID: string }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly type: "session.next.revert.committed"
        readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
        readonly location?: { readonly directory: string; readonly workspaceID?: string }
        readonly data: { readonly timestamp: number; readonly sessionID: string; readonly messageID: string }
      }
  >
  readonly hasMore: boolean
}

export type SessionsEventsInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly after?: { readonly after?: number | undefined }["after"]
}

export type SessionsEventsOutput =
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.quality.progress"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly category: "continuation" | "closing" | "stagnation" | "cache" | "operation" | "recovery"
        readonly details: JsonValue
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number
                    readonly tokens: number
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number
                    readonly toolCalls?: number
                    readonly report?: boolean
                    readonly allowance?: number
                    readonly spent?: number
                    readonly cacheRead?: number
                    readonly estimatedCost?: number
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number
                      readonly totalTokens: number
                      readonly outputTokens: number
                      readonly durationMs: number
                      readonly toolChecks: number
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number
                    readonly requestElapsedMs: number
                    readonly providerTurns: number
                    readonly allowanceTurn: number
                    readonly allowanceLimit?: number
                    readonly knownTokens: number
                    readonly unreported: number
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number
                    readonly hardDeadline?: number
                    readonly executionDeadline?: number
                    readonly advisoryDeadline?: number
                    readonly remainingMs?: number
                    readonly executableRemainingMs?: number
                    readonly advisoryRemainingMs?: number
                  }
                }
            )
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.created"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly projectID: string
        readonly parentID?: string
        readonly budgetMode?: "interactive" | "autonomous"
        readonly budgetPolicy?: 2
        readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null }
        readonly inheritedDeadline?: number
        readonly agent?: string
        readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly subpath?: string
        readonly title: string
        readonly slug: string
        readonly version: string
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.agent.switched"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly agent: string
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.model.switched"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.moved"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly subdirectory?: string
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.updated"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly title?: string
        readonly archived?: boolean
        readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null }
        readonly budgetUpdate?: "patch"
        readonly inheritedDeadline?: number | null
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.deleted"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: { readonly timestamp: number; readonly sessionID: string }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.prompted"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly prompt: {
          readonly text: string
          readonly executionContract?: {
            readonly version: 1
            readonly entry?: string
            readonly cwd?: string
            readonly runtime?: string
            readonly timeout?: string
            readonly samples?: ReadonlyArray<string>
            readonly environment?: {
              readonly OMP_NUM_THREADS?: string
              readonly MKL_NUM_THREADS?: string
              readonly OPENBLAS_NUM_THREADS?: string
              readonly NUMEXPR_NUM_THREADS?: string
              readonly VECLIB_MAXIMUM_THREADS?: string
              readonly BLIS_NUM_THREADS?: string
            }
          }
          readonly runPolicy?:
            | {
                readonly mode: "interactive" | "unattended"
                readonly deadline: number
                readonly closingReserveMs?: number
              }
            | {
                readonly mode: "interactive" | "unattended"
                readonly deadline?: never
                readonly closingReserveMs?: never
              }
          readonly invocation?: string
          readonly files?: ReadonlyArray<{
            readonly uri: string
            readonly mime: string
            readonly name?: string
            readonly description?: string
            readonly source?: { readonly start: number; readonly end: number; readonly text: string }
          }>
          readonly agents?: ReadonlyArray<{
            readonly name: string
            readonly source?: { readonly start: number; readonly end: number; readonly text: string }
          }>
          readonly selection?: {
            readonly agent: string
            readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
          }
          readonly subtask?: {
            readonly command: string
            readonly agent: string
            readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
          }
        }
        readonly delivery: "steer" | "queue"
        readonly completion?: {
          readonly type: "bash-completion"
          readonly sourceMessageID: string
          readonly jobID: string
        }
        readonly turn?: string
        readonly promotedAt?: number
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.prompt.admitted"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly prompt: {
          readonly text: string
          readonly executionContract?: {
            readonly version: 1
            readonly entry?: string
            readonly cwd?: string
            readonly runtime?: string
            readonly timeout?: string
            readonly samples?: ReadonlyArray<string>
            readonly environment?: {
              readonly OMP_NUM_THREADS?: string
              readonly MKL_NUM_THREADS?: string
              readonly OPENBLAS_NUM_THREADS?: string
              readonly NUMEXPR_NUM_THREADS?: string
              readonly VECLIB_MAXIMUM_THREADS?: string
              readonly BLIS_NUM_THREADS?: string
            }
          }
          readonly runPolicy?:
            | {
                readonly mode: "interactive" | "unattended"
                readonly deadline: number
                readonly closingReserveMs?: number
              }
            | {
                readonly mode: "interactive" | "unattended"
                readonly deadline?: never
                readonly closingReserveMs?: never
              }
          readonly invocation?: string
          readonly files?: ReadonlyArray<{
            readonly uri: string
            readonly mime: string
            readonly name?: string
            readonly description?: string
            readonly source?: { readonly start: number; readonly end: number; readonly text: string }
          }>
          readonly agents?: ReadonlyArray<{
            readonly name: string
            readonly source?: { readonly start: number; readonly end: number; readonly text: string }
          }>
          readonly selection?: {
            readonly agent: string
            readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
          }
          readonly subtask?: {
            readonly command: string
            readonly agent: string
            readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
          }
        }
        readonly delivery: "steer" | "queue"
        readonly completion?: {
          readonly type: "bash-completion"
          readonly sourceMessageID: string
          readonly jobID: string
        }
        readonly turn?: string
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.prompt.cancelled"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly ifMissing?: "reserve"
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.context.updated"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly text: string
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number
                    readonly tokens: number
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number
                    readonly toolCalls?: number
                    readonly report?: boolean
                    readonly allowance?: number
                    readonly spent?: number
                    readonly cacheRead?: number
                    readonly estimatedCost?: number
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number
                      readonly totalTokens: number
                      readonly outputTokens: number
                      readonly durationMs: number
                      readonly toolChecks: number
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number
                    readonly requestElapsedMs: number
                    readonly providerTurns: number
                    readonly allowanceTurn: number
                    readonly allowanceLimit?: number
                    readonly knownTokens: number
                    readonly unreported: number
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number
                    readonly hardDeadline?: number
                    readonly executionDeadline?: number
                    readonly advisoryDeadline?: number
                    readonly remainingMs?: number
                    readonly executableRemainingMs?: number
                    readonly advisoryRemainingMs?: number
                  }
                }
            )
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.synthetic"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly text: string
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number
                    readonly tokens: number
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number
                    readonly toolCalls?: number
                    readonly report?: boolean
                    readonly allowance?: number
                    readonly spent?: number
                    readonly cacheRead?: number
                    readonly estimatedCost?: number
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number
                      readonly totalTokens: number
                      readonly outputTokens: number
                      readonly durationMs: number
                      readonly toolChecks: number
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number
                    readonly requestElapsedMs: number
                    readonly providerTurns: number
                    readonly allowanceTurn: number
                    readonly allowanceLimit?: number
                    readonly knownTokens: number
                    readonly unreported: number
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number
                    readonly hardDeadline?: number
                    readonly executionDeadline?: number
                    readonly advisoryDeadline?: number
                    readonly remainingMs?: number
                    readonly executableRemainingMs?: number
                    readonly advisoryRemainingMs?: number
                  }
                }
            )
        readonly recovery?: {
          readonly id: string
          readonly started: number
          readonly ended: number
          readonly attempts: number
          readonly phase: "recovered" | "stopped" | "interrupted"
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.shell.started"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly callID: string
        readonly command: string
        readonly origin?: "tool" | "manual"
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.shell.ended"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly callID: string
        readonly output: string
        readonly executionRecord?: {
          readonly scope: {
            readonly cwd: string
            readonly command: string
            readonly targets: ReadonlyArray<string>
            readonly kind?: string
            readonly sample?: string
          }
          readonly id: string
          readonly originCallID: string
          readonly jobID?: string
          readonly sequence: number
          readonly started: number
          readonly completed?: number
          readonly exit?: number
        }
        readonly checks?: ReadonlyArray<{
          readonly executionRecord?: {
            readonly scope: {
              readonly cwd: string
              readonly command: string
              readonly targets: ReadonlyArray<string>
              readonly kind?: string
              readonly sample?: string
            }
            readonly id: string
            readonly originCallID: string
            readonly jobID?: string
            readonly sequence: number
            readonly started: number
            readonly completed?: number
            readonly exit?: number
          }
          readonly resultDigest?: string
          readonly sample?: { readonly id: string; readonly planDigest: string }
          readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
          readonly command: string
          readonly exit: number
          readonly execution?: "not-run" | "invalid-report" | "timeout"
          readonly notRunReason?: "invalid-workdir"
          readonly requirements?: ReadonlyArray<string>
          readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
          readonly supersededBy?: string
          readonly snapshot?: string
          readonly callID: string
          readonly cwd?: string
          readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
          readonly logs?: ReadonlyArray<string>
          readonly executionContext?: {
            readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
            readonly entry: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly cwd: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly runtime: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly timeout: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly environment: {
              readonly OMP_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly MKL_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly OPENBLAS_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly NUMEXPR_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly VECLIB_MAXIMUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly BLIS_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
            }
          }
          readonly contractDigest?: string
        }>
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.step.started"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        readonly catalogModel?: { readonly id: string; readonly providerID: string; readonly variant?: string }
        readonly inputSequence?: number
        readonly contextEpoch?: number
        readonly verificationEnabled?: boolean
        readonly snapshot?: string
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.step.ended"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly finish: string
        readonly responseModel?: string
        readonly termination?: {
          readonly category:
            | "provider-turn-limit"
            | "budget"
            | "output-exhausted"
            | "text-truncation"
            | "auth"
            | "quota"
            | "rate_limit"
            | "overload"
            | "network"
            | "request"
            | "provider_output"
            | "internal"
            | "content_filter"
            | "interrupted"
          readonly message: string
          readonly statusCode?: number
          readonly provider?: string
          readonly phase?: "compaction" | "delivery"
          readonly source?: "user" | "permission" | "process-exit" | "placement-change"
        }
        readonly error?: {
          readonly type: "unknown"
          readonly message: string
          readonly metadata?: { readonly [x: string]: string }
        }
        readonly cost: number
        readonly usageReported?: boolean
        readonly requestPerformed?: boolean
        readonly tokens: {
          readonly input: number
          readonly output: number
          readonly reasoning: number
          readonly cache: { readonly read: number; readonly write: number }
        }
        readonly snapshot?: string
        readonly files?: ReadonlyArray<string>
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.step.failed"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly error: {
          readonly type: "unknown"
          readonly message: string
          readonly metadata?: { readonly [x: string]: string }
        }
        readonly termination?: {
          readonly category:
            | "provider-turn-limit"
            | "budget"
            | "output-exhausted"
            | "text-truncation"
            | "auth"
            | "quota"
            | "rate_limit"
            | "overload"
            | "network"
            | "request"
            | "provider_output"
            | "internal"
            | "content_filter"
            | "interrupted"
          readonly message: string
          readonly statusCode?: number
          readonly provider?: string
          readonly phase?: "compaction" | "delivery"
          readonly source?: "user" | "permission" | "process-exit" | "placement-change"
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.text.started"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly textID: string
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.text.ended"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly textID: string
        readonly text: string
        readonly superseded?: boolean
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.tool.input.started"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly callID: string
        readonly name: string
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.tool.input.ended"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly callID: string
        readonly text: string
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.tool.called"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly callID: string
        readonly tool: string
        readonly input: { readonly [x: string]: unknown }
        readonly provider: {
          readonly executed: boolean
          readonly metadata?: { readonly [x: string]: { readonly [x: string]: unknown } }
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.tool.progress"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly callID: string
        readonly structured: { readonly [x: string]: unknown }
        readonly content: ReadonlyArray<
          | { readonly type: "text"; readonly text: string }
          | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
        >
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.tool.success"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly callID: string
        readonly structured: { readonly [x: string]: unknown }
        readonly content: ReadonlyArray<
          | { readonly type: "text"; readonly text: string }
          | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
        >
        readonly outputPaths?: ReadonlyArray<string>
        readonly result?: unknown
        readonly provider: {
          readonly executed: boolean
          readonly metadata?: { readonly [x: string]: { readonly [x: string]: unknown } }
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.tool.failed"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly callID: string
        readonly settlement?: "interrupted"
        readonly error: {
          readonly type: "unknown"
          readonly message: string
          readonly metadata?: { readonly [x: string]: string }
        }
        readonly result?: unknown
        readonly provider: {
          readonly executed: boolean
          readonly metadata?: { readonly [x: string]: { readonly [x: string]: unknown } }
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.tool.disposition"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly reports: ReadonlyArray<{
          readonly version: 1
          readonly sessionID: string
          readonly turnID: string
          readonly assistantMessageID: string
          readonly callID: string
          readonly basisSeq: number
          readonly status: "recovered" | "exploratory" | "failed" | "interrupted" | "unknown"
          readonly reason:
            | "invalidated"
            | "incomplete"
            | "unverified"
            | "same-operation"
            | "exploratory-miss"
            | "no-changes"
            | "tool-error"
            | "verification"
            | "uncertain"
            | "interrupted"
          readonly evidence?: {
            readonly assistantMessageID: string
            readonly callID: string
            readonly settledSeq: number
          }
        }>
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.reasoning.started"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly reasoningID: string
        readonly providerMetadata?: { readonly [x: string]: { readonly [x: string]: unknown } }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.reasoning.ended"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly assistantMessageID: string
        readonly reasoningID: string
        readonly text: string
        readonly superseded?: boolean
        readonly providerMetadata?: { readonly [x: string]: { readonly [x: string]: unknown } }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.retried"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly attempt: number
        readonly error: {
          readonly message: string
          readonly statusCode?: number
          readonly isRetryable: boolean
          readonly responseHeaders?: { readonly [x: string]: string }
          readonly responseBody?: string
          readonly metadata?: { readonly [x: string]: string }
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.compaction.started"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly reason: "auto" | "manual"
        readonly sourceSequence?: number
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.compaction.ended"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly reason: "auto" | "manual"
        readonly sourceSequence?: number
        readonly text: string
        readonly recent: string
        readonly usage?: {
          readonly providerID: string
          readonly catalogModel?: { readonly id: string; readonly providerID: string; readonly variant?: string }
          readonly tokens: {
            readonly input: number
            readonly output: number
            readonly reasoning: number
            readonly cache: { readonly read: number; readonly write: number }
          }
          readonly reported: boolean
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.compaction.failed"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly messageID: string
        readonly reason: "auto" | "manual"
        readonly sourceSequence: number
        readonly error: {
          readonly type: "unknown"
          readonly message: string
          readonly metadata?: { readonly [x: string]: string }
        }
        readonly requestPerformed?: boolean
        readonly usage?: {
          readonly providerID: string
          readonly catalogModel?: { readonly id: string; readonly providerID: string; readonly variant?: string }
          readonly tokens: {
            readonly input: number
            readonly output: number
            readonly reasoning: number
            readonly cache: { readonly read: number; readonly write: number }
          }
          readonly reported: boolean
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.revert.staged"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: {
        readonly timestamp: number
        readonly sessionID: string
        readonly revert: {
          readonly messageID: string
          readonly partID?: string
          readonly snapshot?: string
          readonly diff?: string
          readonly files?: ReadonlyArray<{
            readonly path: string
            readonly status: "added" | "modified" | "deleted"
            readonly additions: number
            readonly deletions: number
            readonly patch: string
          }>
        }
      }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.revert.cleared"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: { readonly timestamp: number; readonly sessionID: string }
    }
  | {
      readonly id: string
      readonly metadata?: { readonly [x: string]: unknown }
      readonly type: "session.next.revert.committed"
      readonly durable?: { readonly aggregateID: string; readonly seq: number; readonly version: number }
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly data: { readonly timestamp: number; readonly sessionID: string; readonly messageID: string }
    }

export type SessionsRecoverInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly messageID: { readonly messageID: string; readonly action: "continue" | "retry" | "abandon" }["messageID"]
  readonly action: { readonly messageID: string; readonly action: "continue" | "retry" | "abandon" }["action"]
}

export type SessionsRecoverOutput = {
  readonly data: {
    readonly state:
      | "idle"
      | "running"
      | "completed"
      | "completed_verified"
      | "completed_unverified"
      | "failed"
      | "interrupted"
      | "stopped"
    readonly termination?: {
      readonly category:
        | "provider-turn-limit"
        | "budget"
        | "output-exhausted"
        | "text-truncation"
        | "auth"
        | "quota"
        | "rate_limit"
        | "overload"
        | "network"
        | "request"
        | "provider_output"
        | "internal"
        | "content_filter"
        | "interrupted"
      readonly message: string
      readonly statusCode?: number | "Infinity" | "-Infinity" | "NaN"
      readonly provider?: string
      readonly phase?: "compaction" | "delivery"
      readonly source?: "user" | "permission" | "process-exit" | "placement-change"
    }
    readonly runtime?: "idle" | "running" | "completed" | "stopped" | "interrupted" | "failed"
    readonly verification?: "verified" | "unverified" | "failed"
    readonly outcomeUnknown: boolean
    readonly checks: ReadonlyArray<{
      readonly executionRecord?: {
        readonly scope: {
          readonly cwd: string
          readonly command: string
          readonly targets: ReadonlyArray<string>
          readonly kind?: string
          readonly sample?: string
        }
        readonly id: string
        readonly originCallID: string
        readonly jobID?: string
        readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
        readonly started: number | "Infinity" | "-Infinity" | "NaN"
        readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
        readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
      }
      readonly resultDigest?: string
      readonly sample?: { readonly id: string; readonly planDigest: string }
      readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
      readonly command: string
      readonly exit: number | "Infinity" | "-Infinity" | "NaN"
      readonly execution?: "not-run" | "invalid-report" | "timeout"
      readonly notRunReason?: "invalid-workdir"
      readonly requirements?: ReadonlyArray<string>
      readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
      readonly supersededBy?: string
      readonly snapshot?: string
      readonly callID: string
      readonly cwd?: string
      readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
      readonly logs?: ReadonlyArray<string>
      readonly executionContext?: {
        readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
        readonly entry: {
          readonly requested?: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
          readonly observed: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
        }
        readonly cwd: {
          readonly requested?: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
          readonly observed: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
        }
        readonly runtime: {
          readonly requested?: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
          readonly observed: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
        }
        readonly timeout: {
          readonly requested?: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
          readonly observed: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
        }
        readonly environment: {
          readonly OMP_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly MKL_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly OPENBLAS_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly NUMEXPR_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly VECLIB_MAXIMUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly BLIS_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
        }
      }
      readonly contractDigest?: string
    }>
    readonly recentChecks?: ReadonlyArray<{
      readonly check: {
        readonly executionRecord?: {
          readonly scope: {
            readonly cwd: string
            readonly command: string
            readonly targets: ReadonlyArray<string>
            readonly kind?: string
            readonly sample?: string
          }
          readonly id: string
          readonly originCallID: string
          readonly jobID?: string
          readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
          readonly started: number | "Infinity" | "-Infinity" | "NaN"
          readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
          readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
        }
        readonly resultDigest?: string
        readonly sample?: { readonly id: string; readonly planDigest: string }
        readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
        readonly command: string
        readonly exit: number | "Infinity" | "-Infinity" | "NaN"
        readonly execution?: "not-run" | "invalid-report" | "timeout"
        readonly notRunReason?: "invalid-workdir"
        readonly requirements?: ReadonlyArray<string>
        readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
        readonly supersededBy?: string
        readonly snapshot?: string
        readonly callID: string
        readonly cwd?: string
        readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
        readonly logs?: ReadonlyArray<string>
        readonly executionContext?: {
          readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
          readonly entry: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly cwd: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly runtime: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly timeout: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly environment: {
            readonly OMP_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly MKL_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly OPENBLAS_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly NUMEXPR_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly VECLIB_MAXIMUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly BLIS_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
          }
        }
        readonly contractDigest?: string
      }
      readonly userMessageID: string
      readonly turn: number
      readonly fresh: boolean
    }>
    readonly missing: ReadonlyArray<string>
    readonly review?: {
      readonly userMessageID: string
      readonly items: ReadonlyArray<{
        readonly requirement: number
        readonly evidence: ReadonlyArray<string>
        readonly coverage?: ReadonlyArray<{
          readonly callID: string
          readonly dimensions: ReadonlyArray<
            "content" | "structure" | "directories" | "types" | "metadata" | "behavior" | "performance" | "interface"
          >
          readonly inputScale: string
          readonly generalization: string
          readonly performance: string
          readonly dependencies: "real" | "mock" | "mixed" | "none" | "unknown"
          readonly artifacts: "fresh" | "not-applicable" | "stale" | "unknown"
          readonly result: "passed" | "failed" | "unknown"
        }>
        readonly acceptance?: "real" | "interface"
        readonly conditions?: ReadonlyArray<{ readonly text: string; readonly status: "met" | "unmet" | "unknown" }>
        readonly kind?: "result" | "process"
        readonly history?: ReadonlyArray<{
          readonly callID: string
          readonly exit: number | "Infinity" | "-Infinity" | "NaN"
          readonly before?: string
        }>
        readonly status: "verified" | "unverified"
        readonly note: string
      }>
      readonly unverified: ReadonlyArray<string>
      readonly notes?: ReadonlyArray<{ readonly text: string; readonly requirements: ReadonlyArray<number> }>
    }
    readonly messageID?: string
  }
}["data"]

export type SessionsBudgetInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsBudgetOutput = {
  readonly data: {
    readonly limits: { readonly tokens?: number; readonly durationMs?: number }
    readonly used: { readonly tokens: number; readonly durationMs: number }
    readonly unreported: number
  }
}["data"]

export type SessionsOutcomeInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsOutcomeOutput = {
  readonly data: {
    readonly state:
      | "idle"
      | "running"
      | "completed"
      | "completed_verified"
      | "completed_unverified"
      | "failed"
      | "interrupted"
      | "stopped"
    readonly termination?: {
      readonly category:
        | "provider-turn-limit"
        | "budget"
        | "output-exhausted"
        | "text-truncation"
        | "auth"
        | "quota"
        | "rate_limit"
        | "overload"
        | "network"
        | "request"
        | "provider_output"
        | "internal"
        | "content_filter"
        | "interrupted"
      readonly message: string
      readonly statusCode?: number | "Infinity" | "-Infinity" | "NaN"
      readonly provider?: string
      readonly phase?: "compaction" | "delivery"
      readonly source?: "user" | "permission" | "process-exit" | "placement-change"
    }
    readonly runtime?: "idle" | "running" | "completed" | "stopped" | "interrupted" | "failed"
    readonly verification?: "verified" | "unverified" | "failed"
    readonly outcomeUnknown: boolean
    readonly checks: ReadonlyArray<{
      readonly executionRecord?: {
        readonly scope: {
          readonly cwd: string
          readonly command: string
          readonly targets: ReadonlyArray<string>
          readonly kind?: string
          readonly sample?: string
        }
        readonly id: string
        readonly originCallID: string
        readonly jobID?: string
        readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
        readonly started: number | "Infinity" | "-Infinity" | "NaN"
        readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
        readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
      }
      readonly resultDigest?: string
      readonly sample?: { readonly id: string; readonly planDigest: string }
      readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
      readonly command: string
      readonly exit: number | "Infinity" | "-Infinity" | "NaN"
      readonly execution?: "not-run" | "invalid-report" | "timeout"
      readonly notRunReason?: "invalid-workdir"
      readonly requirements?: ReadonlyArray<string>
      readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
      readonly supersededBy?: string
      readonly snapshot?: string
      readonly callID: string
      readonly cwd?: string
      readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
      readonly logs?: ReadonlyArray<string>
      readonly executionContext?: {
        readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
        readonly entry: {
          readonly requested?: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
          readonly observed: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
        }
        readonly cwd: {
          readonly requested?: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
          readonly observed: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
        }
        readonly runtime: {
          readonly requested?: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
          readonly observed: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
        }
        readonly timeout: {
          readonly requested?: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
          readonly observed: {
            readonly value: string | null
            readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
          }
        }
        readonly environment: {
          readonly OMP_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly MKL_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly OPENBLAS_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly NUMEXPR_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly VECLIB_MAXIMUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly BLIS_NUM_THREADS?: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
        }
      }
      readonly contractDigest?: string
    }>
    readonly recentChecks?: ReadonlyArray<{
      readonly check: {
        readonly executionRecord?: {
          readonly scope: {
            readonly cwd: string
            readonly command: string
            readonly targets: ReadonlyArray<string>
            readonly kind?: string
            readonly sample?: string
          }
          readonly id: string
          readonly originCallID: string
          readonly jobID?: string
          readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
          readonly started: number | "Infinity" | "-Infinity" | "NaN"
          readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
          readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
        }
        readonly resultDigest?: string
        readonly sample?: { readonly id: string; readonly planDigest: string }
        readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
        readonly command: string
        readonly exit: number | "Infinity" | "-Infinity" | "NaN"
        readonly execution?: "not-run" | "invalid-report" | "timeout"
        readonly notRunReason?: "invalid-workdir"
        readonly requirements?: ReadonlyArray<string>
        readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
        readonly supersededBy?: string
        readonly snapshot?: string
        readonly callID: string
        readonly cwd?: string
        readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
        readonly logs?: ReadonlyArray<string>
        readonly executionContext?: {
          readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
          readonly entry: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly cwd: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly runtime: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly timeout: {
            readonly requested?: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
            readonly observed: {
              readonly value: string | null
              readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
            }
          }
          readonly environment: {
            readonly OMP_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly MKL_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly OPENBLAS_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly NUMEXPR_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly VECLIB_MAXIMUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly BLIS_NUM_THREADS?: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
          }
        }
        readonly contractDigest?: string
      }
      readonly userMessageID: string
      readonly turn: number
      readonly fresh: boolean
    }>
    readonly missing: ReadonlyArray<string>
    readonly review?: {
      readonly userMessageID: string
      readonly items: ReadonlyArray<{
        readonly requirement: number
        readonly evidence: ReadonlyArray<string>
        readonly coverage?: ReadonlyArray<{
          readonly callID: string
          readonly dimensions: ReadonlyArray<
            "content" | "structure" | "directories" | "types" | "metadata" | "behavior" | "performance" | "interface"
          >
          readonly inputScale: string
          readonly generalization: string
          readonly performance: string
          readonly dependencies: "real" | "mock" | "mixed" | "none" | "unknown"
          readonly artifacts: "fresh" | "not-applicable" | "stale" | "unknown"
          readonly result: "passed" | "failed" | "unknown"
        }>
        readonly acceptance?: "real" | "interface"
        readonly conditions?: ReadonlyArray<{ readonly text: string; readonly status: "met" | "unmet" | "unknown" }>
        readonly kind?: "result" | "process"
        readonly history?: ReadonlyArray<{
          readonly callID: string
          readonly exit: number | "Infinity" | "-Infinity" | "NaN"
          readonly before?: string
        }>
        readonly status: "verified" | "unverified"
        readonly note: string
      }>
      readonly unverified: ReadonlyArray<string>
      readonly notes?: ReadonlyArray<{ readonly text: string; readonly requirements: ReadonlyArray<number> }>
    }
    readonly messageID?: string
  }
}["data"]

export type SessionsInterruptInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsInterruptOutput = void

export type SessionsMessageInput = {
  readonly sessionID: { readonly sessionID: string; readonly messageID: string }["sessionID"]
  readonly messageID: { readonly sessionID: string; readonly messageID: string }["messageID"]
}

export type SessionsMessageOutput = {
  readonly data:
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "agent-switched"
        readonly agent: string
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "model-switched"
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly promoted?: number }
        readonly seq?: number
        readonly turn?: string
        readonly text: string
        readonly executionContract?: {
          readonly version: 1
          readonly entry?: string
          readonly cwd?: string
          readonly runtime?: string
          readonly timeout?: string
          readonly samples?: ReadonlyArray<string>
          readonly environment?: {
            readonly OMP_NUM_THREADS?: string
            readonly MKL_NUM_THREADS?: string
            readonly OPENBLAS_NUM_THREADS?: string
            readonly NUMEXPR_NUM_THREADS?: string
            readonly VECLIB_MAXIMUM_THREADS?: string
            readonly BLIS_NUM_THREADS?: string
          }
        }
        readonly runPolicy?:
          | {
              readonly mode: "interactive" | "unattended"
              readonly deadline: number
              readonly closingReserveMs?: number
            }
          | {
              readonly mode: "interactive" | "unattended"
              readonly deadline?: never
              readonly closingReserveMs?: never
            }
        readonly invocation?: string
        readonly files?: ReadonlyArray<{
          readonly uri: string
          readonly mime: string
          readonly name?: string
          readonly description?: string
          readonly source?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly agents?: ReadonlyArray<{
          readonly name: string
          readonly source?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly selection?: {
          readonly agent: string
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        }
        readonly subtask?: {
          readonly command: string
          readonly agent: string
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        }
        readonly type: "user"
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly sessionID: string
        readonly text: string
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number | "Infinity" | "-Infinity" | "NaN"
                    readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly report?: boolean
                    readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                    readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                    readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                  }
                }
            )
        readonly completion?: {
          readonly type: "bash-completion"
          readonly sourceMessageID: string
          readonly jobID: string
        }
        readonly recovery?: {
          readonly id: string
          readonly started: number
          readonly ended: number
          readonly attempts: number
          readonly phase: "recovered" | "stopped" | "interrupted"
        }
        readonly type: "synthetic"
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "system"
        readonly text: string
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number | "Infinity" | "-Infinity" | "NaN"
                    readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly report?: boolean
                    readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                    readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                    readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                  }
                }
            )
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly completed?: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "shell"
        readonly origin?: "tool" | "manual"
        readonly executionRecord?: {
          readonly scope: {
            readonly cwd: string
            readonly command: string
            readonly targets: ReadonlyArray<string>
            readonly kind?: string
            readonly sample?: string
          }
          readonly id: string
          readonly originCallID: string
          readonly jobID?: string
          readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
          readonly started: number | "Infinity" | "-Infinity" | "NaN"
          readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
          readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
        }
        readonly checks?: ReadonlyArray<{
          readonly executionRecord?: {
            readonly scope: {
              readonly cwd: string
              readonly command: string
              readonly targets: ReadonlyArray<string>
              readonly kind?: string
              readonly sample?: string
            }
            readonly id: string
            readonly originCallID: string
            readonly jobID?: string
            readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
            readonly started: number | "Infinity" | "-Infinity" | "NaN"
            readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
            readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
          }
          readonly resultDigest?: string
          readonly sample?: { readonly id: string; readonly planDigest: string }
          readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
          readonly command: string
          readonly exit: number | "Infinity" | "-Infinity" | "NaN"
          readonly execution?: "not-run" | "invalid-report" | "timeout"
          readonly notRunReason?: "invalid-workdir"
          readonly requirements?: ReadonlyArray<string>
          readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
          readonly supersededBy?: string
          readonly snapshot?: string
          readonly callID: string
          readonly cwd?: string
          readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
          readonly logs?: ReadonlyArray<string>
          readonly executionContext?: {
            readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
            readonly entry: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly cwd: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly runtime: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly timeout: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly environment: {
              readonly OMP_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly MKL_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly OPENBLAS_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly NUMEXPR_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly VECLIB_MAXIMUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly BLIS_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
            }
          }
          readonly contractDigest?: string
        }>
        readonly callID: string
        readonly command: string
        readonly output: string
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly completed?: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "assistant"
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        readonly inputSequence?: number
        readonly contextEpoch?: number
        readonly content: ReadonlyArray<
          | { readonly type: "text"; readonly id: string; readonly text: string; readonly superseded?: boolean }
          | {
              readonly type: "reasoning"
              readonly id: string
              readonly text: string
              readonly superseded?: boolean
              readonly providerMetadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
              readonly time?: { readonly created: number; readonly completed?: number }
            }
          | {
              readonly type: "tool"
              readonly id: string
              readonly name: string
              readonly provider?: {
                readonly executed: boolean
                readonly metadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
                readonly resultMetadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
              }
              readonly state:
                | { readonly status: "pending"; readonly input: string }
                | {
                    readonly status: "running"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                  }
                | {
                    readonly status: "completed"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly attachments?: ReadonlyArray<{
                      readonly uri: string
                      readonly mime: string
                      readonly name?: string
                      readonly description?: string
                      readonly source?: { readonly start: number; readonly end: number; readonly text: string }
                    }>
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                    readonly outputPaths?: ReadonlyArray<string>
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly result?: JsonValue
                  }
                | {
                    readonly status: "error"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly error: {
                      readonly type: "unknown"
                      readonly message: string
                      readonly metadata?: { readonly [x: string]: string }
                    }
                    readonly result?: JsonValue
                  }
              readonly settledSeq?: number
              readonly settlement?: "interrupted"
              readonly failureDisposition?:
                | {
                    readonly version: 1
                    readonly sessionID: string
                    readonly turnID: string
                    readonly assistantMessageID: string
                    readonly callID: string
                    readonly basisSeq: number
                    readonly status: "recovered" | "exploratory" | "failed" | "interrupted" | "unknown"
                    readonly reason:
                      | "invalidated"
                      | "incomplete"
                      | "unverified"
                      | "same-operation"
                      | "exploratory-miss"
                      | "no-changes"
                      | "tool-error"
                      | "verification"
                      | "uncertain"
                      | "interrupted"
                    readonly evidence?: {
                      readonly assistantMessageID: string
                      readonly callID: string
                      readonly settledSeq: number
                    }
                  }
                | { readonly [x: string]: JsonValue }
              readonly time: {
                readonly created: number
                readonly ran?: number
                readonly completed?: number
                readonly pruned?: number
              }
            }
        >
        readonly snapshot?: { readonly start?: string; readonly end?: string; readonly files?: ReadonlyArray<string> }
        readonly finish?: string
        readonly termination?: {
          readonly category:
            | "provider-turn-limit"
            | "budget"
            | "output-exhausted"
            | "text-truncation"
            | "auth"
            | "quota"
            | "rate_limit"
            | "overload"
            | "network"
            | "request"
            | "provider_output"
            | "internal"
            | "content_filter"
            | "interrupted"
          readonly message: string
          readonly statusCode?: number | "Infinity" | "-Infinity" | "NaN"
          readonly provider?: string
          readonly phase?: "compaction" | "delivery"
          readonly source?: "user" | "permission" | "process-exit" | "placement-change"
        }
        readonly cost?: number
        readonly tokens?: {
          readonly input: number
          readonly output: number
          readonly reasoning: number
          readonly cache: { readonly read: number; readonly write: number }
        }
        readonly error?: {
          readonly type: "unknown"
          readonly message: string
          readonly metadata?: { readonly [x: string]: string }
        }
      }
    | {
        readonly type: "compaction"
        readonly reason: "auto" | "manual"
        readonly summary: string
        readonly recent: string
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
      }
}["data"]

export type SessionsUpdateInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly title?: {
    readonly title?: string | null
    readonly archived?: boolean | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["title"]
  readonly archived?: {
    readonly title?: string | null
    readonly archived?: boolean | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["archived"]
  readonly budget?: {
    readonly title?: string | null
    readonly archived?: boolean | null
    readonly budget?: { readonly tokens?: number | null; readonly durationMs?: number | null } | null
  }["budget"]
}

export type SessionsUpdateOutput = {
  readonly data: {
    readonly id: string
    readonly parentID?: string
    readonly inheritedDeadline?: number
    readonly projectID: string
    readonly agent?: string
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly cost: number
    readonly tokens: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cache: { readonly read: number; readonly write: number }
    }
    readonly time: { readonly created: number; readonly updated: number; readonly archived?: number }
    readonly title: string
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly subpath?: string
    readonly revert?: {
      readonly messageID: string
      readonly partID?: string
      readonly snapshot?: string
      readonly diff?: string
      readonly files?: ReadonlyArray<{
        readonly path: string
        readonly status: "added" | "modified" | "deleted"
        readonly additions: number
        readonly deletions: number
        readonly patch: string
      }>
    }
  }
}["data"]

export type SessionsRemoveInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type SessionsRemoveOutput = void

export type WorkMergeReviewInput = {
  readonly goalID: { readonly goalID: string; readonly taskID: string }["goalID"]
  readonly taskID: { readonly goalID: string; readonly taskID: string }["taskID"]
}

export type WorkMergeReviewOutput = {
  readonly taskID: string
  readonly token: string
  readonly baseline: string
  readonly digest: string
  readonly diff: string
  readonly approved: boolean
  readonly reason?: string | undefined
}

export type WorkMergeDecideInput = {
  readonly goalID: { readonly goalID: string; readonly taskID: string }["goalID"]
  readonly taskID: { readonly goalID: string; readonly taskID: string }["taskID"]
  readonly token: { readonly token: string; readonly approved: boolean }["token"]
  readonly approved: { readonly token: string; readonly approved: boolean }["approved"]
}

export type WorkMergeDecideOutput = void

export type WorkListOutput = {
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly objective: string
    readonly acceptanceCriteria: ReadonlyArray<{
      readonly id: string
      readonly description: string
      readonly required: boolean
      readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly verifier?:
        | {
            readonly type: "command"
            readonly command: string
            readonly timeoutMs?: number
            readonly successExitCodes?: ReadonlyArray<number>
          }
        | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
    }>
    readonly roleContracts?: ReadonlyArray<{
      readonly id: string
      readonly agentID: string
      readonly title: string
      readonly purpose: string
      readonly capabilities: ReadonlyArray<
        "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
      >
      readonly workspaceAccess: "read_only" | "write"
      readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
      readonly accepts: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
      readonly publishes: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
    }>
    readonly workerID?: string
    readonly status:
      | "draft"
      | "active"
      | "pausing"
      | "paused"
      | "cancelling"
      | "completed"
      | "blocked"
      | "cancelled"
      | "budget_exhausted"
    readonly budget?: {
      readonly maxAttemptsPerTask?: number
      readonly maxRepairAttempts?: number
      readonly maxParallelTasks?: number
      readonly maxReplans?: number
      readonly maxTurns?: number
      readonly maxDurationMs?: number | null
      readonly maxCost?: number
    }
    readonly usage: {
      readonly attempts: number
      readonly repairs: number
      readonly turns: number
      readonly cost: number
    }
    readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
    readonly revision: number
  }>
}["data"]

export type WorkCreateInput = {
  readonly id?: {
    readonly id?: string | null
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly objective: string
    readonly acceptanceCriteria: ReadonlyArray<{
      readonly id?: string | null
      readonly description: string
      readonly required: boolean
      readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly verifier?:
        | (
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
          )
        | null
    }>
    readonly budget?: {
      readonly maxAttemptsPerTask?: number
      readonly maxRepairAttempts?: number
      readonly maxParallelTasks?: number
      readonly maxReplans?: number
      readonly maxTurns?: number
      readonly maxDurationMs?: number | null
      readonly maxCost?: number
    } | null
    readonly planning?: boolean | null
    readonly tasks?: ReadonlyArray<{
      readonly id?: string | null
      readonly title: string
      readonly instructions: string
      readonly dependsOn?: ReadonlyArray<string> | null
      readonly role?: string | null
      readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
      readonly criteria?: ReadonlyArray<string> | null
    }> | null
  }["id"]
  readonly location: {
    readonly id?: string | null
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly objective: string
    readonly acceptanceCriteria: ReadonlyArray<{
      readonly id?: string | null
      readonly description: string
      readonly required: boolean
      readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly verifier?:
        | (
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
          )
        | null
    }>
    readonly budget?: {
      readonly maxAttemptsPerTask?: number
      readonly maxRepairAttempts?: number
      readonly maxParallelTasks?: number
      readonly maxReplans?: number
      readonly maxTurns?: number
      readonly maxDurationMs?: number | null
      readonly maxCost?: number
    } | null
    readonly planning?: boolean | null
    readonly tasks?: ReadonlyArray<{
      readonly id?: string | null
      readonly title: string
      readonly instructions: string
      readonly dependsOn?: ReadonlyArray<string> | null
      readonly role?: string | null
      readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
      readonly criteria?: ReadonlyArray<string> | null
    }> | null
  }["location"]
  readonly objective: {
    readonly id?: string | null
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly objective: string
    readonly acceptanceCriteria: ReadonlyArray<{
      readonly id?: string | null
      readonly description: string
      readonly required: boolean
      readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly verifier?:
        | (
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
          )
        | null
    }>
    readonly budget?: {
      readonly maxAttemptsPerTask?: number
      readonly maxRepairAttempts?: number
      readonly maxParallelTasks?: number
      readonly maxReplans?: number
      readonly maxTurns?: number
      readonly maxDurationMs?: number | null
      readonly maxCost?: number
    } | null
    readonly planning?: boolean | null
    readonly tasks?: ReadonlyArray<{
      readonly id?: string | null
      readonly title: string
      readonly instructions: string
      readonly dependsOn?: ReadonlyArray<string> | null
      readonly role?: string | null
      readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
      readonly criteria?: ReadonlyArray<string> | null
    }> | null
  }["objective"]
  readonly acceptanceCriteria: {
    readonly id?: string | null
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly objective: string
    readonly acceptanceCriteria: ReadonlyArray<{
      readonly id?: string | null
      readonly description: string
      readonly required: boolean
      readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly verifier?:
        | (
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
          )
        | null
    }>
    readonly budget?: {
      readonly maxAttemptsPerTask?: number
      readonly maxRepairAttempts?: number
      readonly maxParallelTasks?: number
      readonly maxReplans?: number
      readonly maxTurns?: number
      readonly maxDurationMs?: number | null
      readonly maxCost?: number
    } | null
    readonly planning?: boolean | null
    readonly tasks?: ReadonlyArray<{
      readonly id?: string | null
      readonly title: string
      readonly instructions: string
      readonly dependsOn?: ReadonlyArray<string> | null
      readonly role?: string | null
      readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
      readonly criteria?: ReadonlyArray<string> | null
    }> | null
  }["acceptanceCriteria"]
  readonly budget?: {
    readonly id?: string | null
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly objective: string
    readonly acceptanceCriteria: ReadonlyArray<{
      readonly id?: string | null
      readonly description: string
      readonly required: boolean
      readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly verifier?:
        | (
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
          )
        | null
    }>
    readonly budget?: {
      readonly maxAttemptsPerTask?: number
      readonly maxRepairAttempts?: number
      readonly maxParallelTasks?: number
      readonly maxReplans?: number
      readonly maxTurns?: number
      readonly maxDurationMs?: number | null
      readonly maxCost?: number
    } | null
    readonly planning?: boolean | null
    readonly tasks?: ReadonlyArray<{
      readonly id?: string | null
      readonly title: string
      readonly instructions: string
      readonly dependsOn?: ReadonlyArray<string> | null
      readonly role?: string | null
      readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
      readonly criteria?: ReadonlyArray<string> | null
    }> | null
  }["budget"]
  readonly planning?: {
    readonly id?: string | null
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly objective: string
    readonly acceptanceCriteria: ReadonlyArray<{
      readonly id?: string | null
      readonly description: string
      readonly required: boolean
      readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly verifier?:
        | (
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
          )
        | null
    }>
    readonly budget?: {
      readonly maxAttemptsPerTask?: number
      readonly maxRepairAttempts?: number
      readonly maxParallelTasks?: number
      readonly maxReplans?: number
      readonly maxTurns?: number
      readonly maxDurationMs?: number | null
      readonly maxCost?: number
    } | null
    readonly planning?: boolean | null
    readonly tasks?: ReadonlyArray<{
      readonly id?: string | null
      readonly title: string
      readonly instructions: string
      readonly dependsOn?: ReadonlyArray<string> | null
      readonly role?: string | null
      readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
      readonly criteria?: ReadonlyArray<string> | null
    }> | null
  }["planning"]
  readonly tasks?: {
    readonly id?: string | null
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly objective: string
    readonly acceptanceCriteria: ReadonlyArray<{
      readonly id?: string | null
      readonly description: string
      readonly required: boolean
      readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly verifier?:
        | (
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
          )
        | null
    }>
    readonly budget?: {
      readonly maxAttemptsPerTask?: number
      readonly maxRepairAttempts?: number
      readonly maxParallelTasks?: number
      readonly maxReplans?: number
      readonly maxTurns?: number
      readonly maxDurationMs?: number | null
      readonly maxCost?: number
    } | null
    readonly planning?: boolean | null
    readonly tasks?: ReadonlyArray<{
      readonly id?: string | null
      readonly title: string
      readonly instructions: string
      readonly dependsOn?: ReadonlyArray<string> | null
      readonly role?: string | null
      readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
      readonly criteria?: ReadonlyArray<string> | null
    }> | null
  }["tasks"]
}

export type WorkCreateOutput = {
  readonly data: {
    readonly goal: {
      readonly id: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly objective: string
      readonly acceptanceCriteria: ReadonlyArray<{
        readonly id: string
        readonly description: string
        readonly required: boolean
        readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
        readonly verifier?:
          | {
              readonly type: "command"
              readonly command: string
              readonly timeoutMs?: number
              readonly successExitCodes?: ReadonlyArray<number>
            }
          | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
      }>
      readonly roleContracts?: ReadonlyArray<{
        readonly id: string
        readonly agentID: string
        readonly title: string
        readonly purpose: string
        readonly capabilities: ReadonlyArray<
          "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
        >
        readonly workspaceAccess: "read_only" | "write"
        readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
        readonly accepts: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
        readonly publishes: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
      }>
      readonly workerID?: string
      readonly status:
        | "draft"
        | "active"
        | "pausing"
        | "paused"
        | "cancelling"
        | "completed"
        | "blocked"
        | "cancelled"
        | "budget_exhausted"
      readonly budget?: {
        readonly maxAttemptsPerTask?: number
        readonly maxRepairAttempts?: number
        readonly maxParallelTasks?: number
        readonly maxReplans?: number
        readonly maxTurns?: number
        readonly maxDurationMs?: number | null
        readonly maxCost?: number
      }
      readonly usage: {
        readonly attempts: number
        readonly repairs: number
        readonly turns: number
        readonly cost: number
      }
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }
    readonly tasks: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly title: string
      readonly instructions: string
      readonly dependsOn: ReadonlyArray<string>
      readonly role: string
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly status:
        | "pending"
        | "ready"
        | "running"
        | "verifying"
        | "reviewing"
        | "merging"
        | "rework"
        | "completed"
        | "superseded"
        | "blocked"
        | "cancelled"
      readonly criteria: ReadonlyArray<string>
      readonly acceptance?: {
        readonly scope: "local" | "final"
        readonly criteria: ReadonlyArray<{
          readonly id: string
          readonly description: string
          readonly required: boolean
          readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
          readonly verifier?:
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
        }>
      }
      readonly isolationState?: { readonly status: "isolated" | "shared" | "blocked"; readonly reason?: string }
      readonly attemptCount: number
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }>
    readonly attempts: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly kind: "plan" | "replan" | "execute" | "repair" | "verify" | "review"
      readonly number: number
      readonly sessionID?: string
      readonly status: "admitted" | "running" | "succeeded" | "failed" | "interrupted" | "unknown" | "cancelled"
      readonly ownerID?: string
      readonly fence?: number
      readonly inputRevision: number
      readonly failure?: {
        readonly kind: "error" | "interrupted" | "unknown" | "cancelled" | "permission" | "budget"
        readonly message: string
        readonly retryable: boolean
        readonly details?: JsonValue
      }
      readonly time: { readonly created: number; readonly started?: number; readonly ended?: number }
    }>
    readonly evidence: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionIDs: ReadonlyArray<string>
      readonly kind: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly producer: string
      readonly payload: JsonValue
      readonly digest?: string
      readonly reference?: string
      readonly createdAt: number
    }>
    readonly evaluations: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionID: string
      readonly evidenceIDs: ReadonlyArray<string>
      readonly verdict: "pass" | "fail" | "blocked"
      readonly evaluator: string
      readonly evaluatorVersion: string
      readonly findings: ReadonlyArray<{
        readonly taskID?: string
        readonly code?: string
        readonly message: string
        readonly severity: "info" | "warning" | "error"
        readonly location?: string
      }>
      readonly allowsRepair: boolean
      readonly createdAt: number
    }>
    readonly handoffs: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly producer: string
      readonly summary: string
      readonly items: ReadonlyArray<{
        readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        readonly text: string
        readonly reference?: string
        readonly memory?: "task" | "project"
        readonly key?: string
        readonly expiresAt?: number
      }>
      readonly evidenceIDs: ReadonlyArray<string>
      readonly recipients: ReadonlyArray<string>
      readonly digest: string
      readonly createdAt: number
    }>
    readonly roles: ReadonlyArray<{
      readonly id: string
      readonly agentID: string
      readonly title: string
      readonly purpose: string
      readonly capabilities: ReadonlyArray<
        "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
      >
      readonly workspaceAccess: "read_only" | "write"
      readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
      readonly accepts: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
      readonly publishes: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
    }>
    readonly memory: {
      readonly entries: ReadonlyArray<{
        readonly key: string
        readonly status: "current" | "conflicted" | "resolved"
        readonly candidates: ReadonlyArray<{
          readonly handoffID: string
          readonly goalID: string
          readonly taskID: string
          readonly producer: string
          readonly item: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly itemDigest: string
          readonly evidenceIDs: ReadonlyArray<string>
          readonly digest: string
          readonly createdAt: number
        }>
        readonly resolution?: {
          readonly id: string
          readonly goalID: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly key: string
          readonly handoffID: string
          readonly handoffDigest: string
          readonly itemDigest: string
          readonly action: "select" | "replace" | "delete"
          readonly value?: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly resolver: string
          readonly reason?: string
          readonly createdAt: number
        }
      }>
      readonly resolutions: ReadonlyArray<{
        readonly id: string
        readonly goalID: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly key: string
        readonly handoffID: string
        readonly handoffDigest: string
        readonly itemDigest: string
        readonly action: "select" | "replace" | "delete"
        readonly value?: {
          readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
          readonly text: string
          readonly reference?: string
          readonly memory?: "task" | "project"
          readonly key?: string
          readonly expiresAt?: number
        }
        readonly resolver: string
        readonly reason?: string
        readonly createdAt: number
      }>
    }
  }
}["data"]

export type WorkActiveOutput = { readonly data: { readonly [x: string]: { readonly type: "running" } } }["data"]

export type WorkArtifactsOutput = {
  readonly data: ReadonlyArray<{
    readonly artifact: {
      readonly digest: string
      readonly reference: string
      readonly size: number
      readonly mediaType: "text/x-diff"
    }
    readonly referenceCount: number
    readonly state: "active" | "collected"
    readonly createdAt: number
    readonly accessedAt: number
    readonly collectedAt?: number
  }>
}["data"]

export type WorkArtifactCollectInput = {
  readonly minimumAgeMs: {
    readonly minimumAgeMs: number
    readonly dryRun: boolean
    readonly limit?: number | undefined
  }["minimumAgeMs"]
  readonly dryRun: {
    readonly minimumAgeMs: number
    readonly dryRun: boolean
    readonly limit?: number | undefined
  }["dryRun"]
  readonly limit?: {
    readonly minimumAgeMs: number
    readonly dryRun: boolean
    readonly limit?: number | undefined
  }["limit"]
}

export type WorkArtifactCollectOutput = {
  readonly data: {
    readonly dryRun: boolean
    readonly scanned: number
    readonly collected: number
    readonly reclaimedBytes: number
    readonly artifacts: ReadonlyArray<{
      readonly digest: string
      readonly reference: string
      readonly size: number
      readonly mediaType: "text/x-diff"
    }>
  }
}["data"]

export type WorkGetInput = { readonly goalID: { readonly goalID: string }["goalID"] }

export type WorkGetOutput = {
  readonly data: {
    readonly goal: {
      readonly id: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly objective: string
      readonly acceptanceCriteria: ReadonlyArray<{
        readonly id: string
        readonly description: string
        readonly required: boolean
        readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
        readonly verifier?:
          | {
              readonly type: "command"
              readonly command: string
              readonly timeoutMs?: number
              readonly successExitCodes?: ReadonlyArray<number>
            }
          | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
      }>
      readonly roleContracts?: ReadonlyArray<{
        readonly id: string
        readonly agentID: string
        readonly title: string
        readonly purpose: string
        readonly capabilities: ReadonlyArray<
          "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
        >
        readonly workspaceAccess: "read_only" | "write"
        readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
        readonly accepts: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
        readonly publishes: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
      }>
      readonly workerID?: string
      readonly status:
        | "draft"
        | "active"
        | "pausing"
        | "paused"
        | "cancelling"
        | "completed"
        | "blocked"
        | "cancelled"
        | "budget_exhausted"
      readonly budget?: {
        readonly maxAttemptsPerTask?: number
        readonly maxRepairAttempts?: number
        readonly maxParallelTasks?: number
        readonly maxReplans?: number
        readonly maxTurns?: number
        readonly maxDurationMs?: number | null
        readonly maxCost?: number
      }
      readonly usage: {
        readonly attempts: number
        readonly repairs: number
        readonly turns: number
        readonly cost: number
      }
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }
    readonly tasks: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly title: string
      readonly instructions: string
      readonly dependsOn: ReadonlyArray<string>
      readonly role: string
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly status:
        | "pending"
        | "ready"
        | "running"
        | "verifying"
        | "reviewing"
        | "merging"
        | "rework"
        | "completed"
        | "superseded"
        | "blocked"
        | "cancelled"
      readonly criteria: ReadonlyArray<string>
      readonly acceptance?: {
        readonly scope: "local" | "final"
        readonly criteria: ReadonlyArray<{
          readonly id: string
          readonly description: string
          readonly required: boolean
          readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
          readonly verifier?:
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
        }>
      }
      readonly isolationState?: { readonly status: "isolated" | "shared" | "blocked"; readonly reason?: string }
      readonly attemptCount: number
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }>
    readonly attempts: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly kind: "plan" | "replan" | "execute" | "repair" | "verify" | "review"
      readonly number: number
      readonly sessionID?: string
      readonly status: "admitted" | "running" | "succeeded" | "failed" | "interrupted" | "unknown" | "cancelled"
      readonly ownerID?: string
      readonly fence?: number
      readonly inputRevision: number
      readonly failure?: {
        readonly kind: "error" | "interrupted" | "unknown" | "cancelled" | "permission" | "budget"
        readonly message: string
        readonly retryable: boolean
        readonly details?: JsonValue
      }
      readonly time: { readonly created: number; readonly started?: number; readonly ended?: number }
    }>
    readonly evidence: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionIDs: ReadonlyArray<string>
      readonly kind: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly producer: string
      readonly payload: JsonValue
      readonly digest?: string
      readonly reference?: string
      readonly createdAt: number
    }>
    readonly evaluations: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionID: string
      readonly evidenceIDs: ReadonlyArray<string>
      readonly verdict: "pass" | "fail" | "blocked"
      readonly evaluator: string
      readonly evaluatorVersion: string
      readonly findings: ReadonlyArray<{
        readonly taskID?: string
        readonly code?: string
        readonly message: string
        readonly severity: "info" | "warning" | "error"
        readonly location?: string
      }>
      readonly allowsRepair: boolean
      readonly createdAt: number
    }>
    readonly handoffs: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly producer: string
      readonly summary: string
      readonly items: ReadonlyArray<{
        readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        readonly text: string
        readonly reference?: string
        readonly memory?: "task" | "project"
        readonly key?: string
        readonly expiresAt?: number
      }>
      readonly evidenceIDs: ReadonlyArray<string>
      readonly recipients: ReadonlyArray<string>
      readonly digest: string
      readonly createdAt: number
    }>
    readonly roles: ReadonlyArray<{
      readonly id: string
      readonly agentID: string
      readonly title: string
      readonly purpose: string
      readonly capabilities: ReadonlyArray<
        "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
      >
      readonly workspaceAccess: "read_only" | "write"
      readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
      readonly accepts: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
      readonly publishes: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
    }>
    readonly memory: {
      readonly entries: ReadonlyArray<{
        readonly key: string
        readonly status: "current" | "conflicted" | "resolved"
        readonly candidates: ReadonlyArray<{
          readonly handoffID: string
          readonly goalID: string
          readonly taskID: string
          readonly producer: string
          readonly item: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly itemDigest: string
          readonly evidenceIDs: ReadonlyArray<string>
          readonly digest: string
          readonly createdAt: number
        }>
        readonly resolution?: {
          readonly id: string
          readonly goalID: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly key: string
          readonly handoffID: string
          readonly handoffDigest: string
          readonly itemDigest: string
          readonly action: "select" | "replace" | "delete"
          readonly value?: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly resolver: string
          readonly reason?: string
          readonly createdAt: number
        }
      }>
      readonly resolutions: ReadonlyArray<{
        readonly id: string
        readonly goalID: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly key: string
        readonly handoffID: string
        readonly handoffDigest: string
        readonly itemDigest: string
        readonly action: "select" | "replace" | "delete"
        readonly value?: {
          readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
          readonly text: string
          readonly reference?: string
          readonly memory?: "task" | "project"
          readonly key?: string
          readonly expiresAt?: number
        }
        readonly resolver: string
        readonly reason?: string
        readonly createdAt: number
      }>
    }
  }
}["data"]

export type WorkExpandInput = {
  readonly goalID: { readonly goalID: string }["goalID"]
  readonly tasks: {
    readonly tasks: ReadonlyArray<{
      readonly id: string
      readonly title: string
      readonly instructions: string
      readonly dependsOn?: ReadonlyArray<string> | null
      readonly role?: string | null
      readonly location?: { readonly directory: string; readonly workspaceID?: string } | null
      readonly criteria?: ReadonlyArray<string> | null
    }>
  }["tasks"]
}

export type WorkExpandOutput = {
  readonly data: {
    readonly goal: {
      readonly id: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly objective: string
      readonly acceptanceCriteria: ReadonlyArray<{
        readonly id: string
        readonly description: string
        readonly required: boolean
        readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
        readonly verifier?:
          | {
              readonly type: "command"
              readonly command: string
              readonly timeoutMs?: number
              readonly successExitCodes?: ReadonlyArray<number>
            }
          | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
      }>
      readonly roleContracts?: ReadonlyArray<{
        readonly id: string
        readonly agentID: string
        readonly title: string
        readonly purpose: string
        readonly capabilities: ReadonlyArray<
          "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
        >
        readonly workspaceAccess: "read_only" | "write"
        readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
        readonly accepts: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
        readonly publishes: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
      }>
      readonly workerID?: string
      readonly status:
        | "draft"
        | "active"
        | "pausing"
        | "paused"
        | "cancelling"
        | "completed"
        | "blocked"
        | "cancelled"
        | "budget_exhausted"
      readonly budget?: {
        readonly maxAttemptsPerTask?: number
        readonly maxRepairAttempts?: number
        readonly maxParallelTasks?: number
        readonly maxReplans?: number
        readonly maxTurns?: number
        readonly maxDurationMs?: number | null
        readonly maxCost?: number
      }
      readonly usage: {
        readonly attempts: number
        readonly repairs: number
        readonly turns: number
        readonly cost: number
      }
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }
    readonly tasks: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly title: string
      readonly instructions: string
      readonly dependsOn: ReadonlyArray<string>
      readonly role: string
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly status:
        | "pending"
        | "ready"
        | "running"
        | "verifying"
        | "reviewing"
        | "merging"
        | "rework"
        | "completed"
        | "superseded"
        | "blocked"
        | "cancelled"
      readonly criteria: ReadonlyArray<string>
      readonly acceptance?: {
        readonly scope: "local" | "final"
        readonly criteria: ReadonlyArray<{
          readonly id: string
          readonly description: string
          readonly required: boolean
          readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
          readonly verifier?:
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
        }>
      }
      readonly isolationState?: { readonly status: "isolated" | "shared" | "blocked"; readonly reason?: string }
      readonly attemptCount: number
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }>
    readonly attempts: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly kind: "plan" | "replan" | "execute" | "repair" | "verify" | "review"
      readonly number: number
      readonly sessionID?: string
      readonly status: "admitted" | "running" | "succeeded" | "failed" | "interrupted" | "unknown" | "cancelled"
      readonly ownerID?: string
      readonly fence?: number
      readonly inputRevision: number
      readonly failure?: {
        readonly kind: "error" | "interrupted" | "unknown" | "cancelled" | "permission" | "budget"
        readonly message: string
        readonly retryable: boolean
        readonly details?: JsonValue
      }
      readonly time: { readonly created: number; readonly started?: number; readonly ended?: number }
    }>
    readonly evidence: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionIDs: ReadonlyArray<string>
      readonly kind: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly producer: string
      readonly payload: JsonValue
      readonly digest?: string
      readonly reference?: string
      readonly createdAt: number
    }>
    readonly evaluations: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionID: string
      readonly evidenceIDs: ReadonlyArray<string>
      readonly verdict: "pass" | "fail" | "blocked"
      readonly evaluator: string
      readonly evaluatorVersion: string
      readonly findings: ReadonlyArray<{
        readonly taskID?: string
        readonly code?: string
        readonly message: string
        readonly severity: "info" | "warning" | "error"
        readonly location?: string
      }>
      readonly allowsRepair: boolean
      readonly createdAt: number
    }>
    readonly handoffs: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly producer: string
      readonly summary: string
      readonly items: ReadonlyArray<{
        readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        readonly text: string
        readonly reference?: string
        readonly memory?: "task" | "project"
        readonly key?: string
        readonly expiresAt?: number
      }>
      readonly evidenceIDs: ReadonlyArray<string>
      readonly recipients: ReadonlyArray<string>
      readonly digest: string
      readonly createdAt: number
    }>
    readonly roles: ReadonlyArray<{
      readonly id: string
      readonly agentID: string
      readonly title: string
      readonly purpose: string
      readonly capabilities: ReadonlyArray<
        "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
      >
      readonly workspaceAccess: "read_only" | "write"
      readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
      readonly accepts: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
      readonly publishes: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
    }>
    readonly memory: {
      readonly entries: ReadonlyArray<{
        readonly key: string
        readonly status: "current" | "conflicted" | "resolved"
        readonly candidates: ReadonlyArray<{
          readonly handoffID: string
          readonly goalID: string
          readonly taskID: string
          readonly producer: string
          readonly item: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly itemDigest: string
          readonly evidenceIDs: ReadonlyArray<string>
          readonly digest: string
          readonly createdAt: number
        }>
        readonly resolution?: {
          readonly id: string
          readonly goalID: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly key: string
          readonly handoffID: string
          readonly handoffDigest: string
          readonly itemDigest: string
          readonly action: "select" | "replace" | "delete"
          readonly value?: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly resolver: string
          readonly reason?: string
          readonly createdAt: number
        }
      }>
      readonly resolutions: ReadonlyArray<{
        readonly id: string
        readonly goalID: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly key: string
        readonly handoffID: string
        readonly handoffDigest: string
        readonly itemDigest: string
        readonly action: "select" | "replace" | "delete"
        readonly value?: {
          readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
          readonly text: string
          readonly reference?: string
          readonly memory?: "task" | "project"
          readonly key?: string
          readonly expiresAt?: number
        }
        readonly resolver: string
        readonly reason?: string
        readonly createdAt: number
      }>
    }
  }
}["data"]

export type WorkReplanInput = {
  readonly goalID: { readonly goalID: string }["goalID"]
  readonly taskID: { readonly taskID: string; readonly reason: string }["taskID"]
  readonly reason: { readonly taskID: string; readonly reason: string }["reason"]
}

export type WorkReplanOutput = {
  readonly data: {
    readonly goal: {
      readonly id: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly objective: string
      readonly acceptanceCriteria: ReadonlyArray<{
        readonly id: string
        readonly description: string
        readonly required: boolean
        readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
        readonly verifier?:
          | {
              readonly type: "command"
              readonly command: string
              readonly timeoutMs?: number
              readonly successExitCodes?: ReadonlyArray<number>
            }
          | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
      }>
      readonly roleContracts?: ReadonlyArray<{
        readonly id: string
        readonly agentID: string
        readonly title: string
        readonly purpose: string
        readonly capabilities: ReadonlyArray<
          "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
        >
        readonly workspaceAccess: "read_only" | "write"
        readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
        readonly accepts: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
        readonly publishes: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
      }>
      readonly workerID?: string
      readonly status:
        | "draft"
        | "active"
        | "pausing"
        | "paused"
        | "cancelling"
        | "completed"
        | "blocked"
        | "cancelled"
        | "budget_exhausted"
      readonly budget?: {
        readonly maxAttemptsPerTask?: number
        readonly maxRepairAttempts?: number
        readonly maxParallelTasks?: number
        readonly maxReplans?: number
        readonly maxTurns?: number
        readonly maxDurationMs?: number | null
        readonly maxCost?: number
      }
      readonly usage: {
        readonly attempts: number
        readonly repairs: number
        readonly turns: number
        readonly cost: number
      }
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }
    readonly tasks: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly title: string
      readonly instructions: string
      readonly dependsOn: ReadonlyArray<string>
      readonly role: string
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly status:
        | "pending"
        | "ready"
        | "running"
        | "verifying"
        | "reviewing"
        | "merging"
        | "rework"
        | "completed"
        | "superseded"
        | "blocked"
        | "cancelled"
      readonly criteria: ReadonlyArray<string>
      readonly acceptance?: {
        readonly scope: "local" | "final"
        readonly criteria: ReadonlyArray<{
          readonly id: string
          readonly description: string
          readonly required: boolean
          readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
          readonly verifier?:
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
        }>
      }
      readonly isolationState?: { readonly status: "isolated" | "shared" | "blocked"; readonly reason?: string }
      readonly attemptCount: number
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }>
    readonly attempts: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly kind: "plan" | "replan" | "execute" | "repair" | "verify" | "review"
      readonly number: number
      readonly sessionID?: string
      readonly status: "admitted" | "running" | "succeeded" | "failed" | "interrupted" | "unknown" | "cancelled"
      readonly ownerID?: string
      readonly fence?: number
      readonly inputRevision: number
      readonly failure?: {
        readonly kind: "error" | "interrupted" | "unknown" | "cancelled" | "permission" | "budget"
        readonly message: string
        readonly retryable: boolean
        readonly details?: JsonValue
      }
      readonly time: { readonly created: number; readonly started?: number; readonly ended?: number }
    }>
    readonly evidence: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionIDs: ReadonlyArray<string>
      readonly kind: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly producer: string
      readonly payload: JsonValue
      readonly digest?: string
      readonly reference?: string
      readonly createdAt: number
    }>
    readonly evaluations: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionID: string
      readonly evidenceIDs: ReadonlyArray<string>
      readonly verdict: "pass" | "fail" | "blocked"
      readonly evaluator: string
      readonly evaluatorVersion: string
      readonly findings: ReadonlyArray<{
        readonly taskID?: string
        readonly code?: string
        readonly message: string
        readonly severity: "info" | "warning" | "error"
        readonly location?: string
      }>
      readonly allowsRepair: boolean
      readonly createdAt: number
    }>
    readonly handoffs: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly producer: string
      readonly summary: string
      readonly items: ReadonlyArray<{
        readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        readonly text: string
        readonly reference?: string
        readonly memory?: "task" | "project"
        readonly key?: string
        readonly expiresAt?: number
      }>
      readonly evidenceIDs: ReadonlyArray<string>
      readonly recipients: ReadonlyArray<string>
      readonly digest: string
      readonly createdAt: number
    }>
    readonly roles: ReadonlyArray<{
      readonly id: string
      readonly agentID: string
      readonly title: string
      readonly purpose: string
      readonly capabilities: ReadonlyArray<
        "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
      >
      readonly workspaceAccess: "read_only" | "write"
      readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
      readonly accepts: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
      readonly publishes: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
    }>
    readonly memory: {
      readonly entries: ReadonlyArray<{
        readonly key: string
        readonly status: "current" | "conflicted" | "resolved"
        readonly candidates: ReadonlyArray<{
          readonly handoffID: string
          readonly goalID: string
          readonly taskID: string
          readonly producer: string
          readonly item: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly itemDigest: string
          readonly evidenceIDs: ReadonlyArray<string>
          readonly digest: string
          readonly createdAt: number
        }>
        readonly resolution?: {
          readonly id: string
          readonly goalID: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly key: string
          readonly handoffID: string
          readonly handoffDigest: string
          readonly itemDigest: string
          readonly action: "select" | "replace" | "delete"
          readonly value?: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly resolver: string
          readonly reason?: string
          readonly createdAt: number
        }
      }>
      readonly resolutions: ReadonlyArray<{
        readonly id: string
        readonly goalID: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly key: string
        readonly handoffID: string
        readonly handoffDigest: string
        readonly itemDigest: string
        readonly action: "select" | "replace" | "delete"
        readonly value?: {
          readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
          readonly text: string
          readonly reference?: string
          readonly memory?: "task" | "project"
          readonly key?: string
          readonly expiresAt?: number
        }
        readonly resolver: string
        readonly reason?: string
        readonly createdAt: number
      }>
    }
  }
}["data"]

export type WorkResumeInput = { readonly goalID: { readonly goalID: string }["goalID"] }

export type WorkResumeOutput = void

export type WorkPauseInput = { readonly goalID: { readonly goalID: string }["goalID"] }

export type WorkPauseOutput = void

export type WorkCancelInput = {
  readonly goalID: { readonly goalID: string }["goalID"]
  readonly reason?: { readonly reason?: string | undefined }["reason"]
}

export type WorkCancelOutput = void

export type WorkResolveUnknownInput = {
  readonly goalID: { readonly goalID: string; readonly attemptID: string }["goalID"]
  readonly attemptID: { readonly goalID: string; readonly attemptID: string }["attemptID"]
  readonly resolution: { readonly resolution: "retry"; readonly reason?: string | undefined }["resolution"]
  readonly reason?: { readonly resolution: "retry"; readonly reason?: string | undefined }["reason"]
}

export type WorkResolveUnknownOutput = void

export type WorkResolveMemoryInput = {
  readonly goalID: { readonly goalID: string }["goalID"]
  readonly key: {
    readonly key: string
    readonly handoffID: string
    readonly itemDigest: string
    readonly reason?: string | undefined
  }["key"]
  readonly handoffID: {
    readonly key: string
    readonly handoffID: string
    readonly itemDigest: string
    readonly reason?: string | undefined
  }["handoffID"]
  readonly itemDigest: {
    readonly key: string
    readonly handoffID: string
    readonly itemDigest: string
    readonly reason?: string | undefined
  }["itemDigest"]
  readonly reason?: {
    readonly key: string
    readonly handoffID: string
    readonly itemDigest: string
    readonly reason?: string | undefined
  }["reason"]
}

export type WorkResolveMemoryOutput = {
  readonly data: {
    readonly goal: {
      readonly id: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly objective: string
      readonly acceptanceCriteria: ReadonlyArray<{
        readonly id: string
        readonly description: string
        readonly required: boolean
        readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
        readonly verifier?:
          | {
              readonly type: "command"
              readonly command: string
              readonly timeoutMs?: number
              readonly successExitCodes?: ReadonlyArray<number>
            }
          | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
      }>
      readonly roleContracts?: ReadonlyArray<{
        readonly id: string
        readonly agentID: string
        readonly title: string
        readonly purpose: string
        readonly capabilities: ReadonlyArray<
          "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
        >
        readonly workspaceAccess: "read_only" | "write"
        readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
        readonly accepts: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
        readonly publishes: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
      }>
      readonly workerID?: string
      readonly status:
        | "draft"
        | "active"
        | "pausing"
        | "paused"
        | "cancelling"
        | "completed"
        | "blocked"
        | "cancelled"
        | "budget_exhausted"
      readonly budget?: {
        readonly maxAttemptsPerTask?: number
        readonly maxRepairAttempts?: number
        readonly maxParallelTasks?: number
        readonly maxReplans?: number
        readonly maxTurns?: number
        readonly maxDurationMs?: number | null
        readonly maxCost?: number
      }
      readonly usage: {
        readonly attempts: number
        readonly repairs: number
        readonly turns: number
        readonly cost: number
      }
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }
    readonly tasks: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly title: string
      readonly instructions: string
      readonly dependsOn: ReadonlyArray<string>
      readonly role: string
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly status:
        | "pending"
        | "ready"
        | "running"
        | "verifying"
        | "reviewing"
        | "merging"
        | "rework"
        | "completed"
        | "superseded"
        | "blocked"
        | "cancelled"
      readonly criteria: ReadonlyArray<string>
      readonly acceptance?: {
        readonly scope: "local" | "final"
        readonly criteria: ReadonlyArray<{
          readonly id: string
          readonly description: string
          readonly required: boolean
          readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
          readonly verifier?:
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
        }>
      }
      readonly isolationState?: { readonly status: "isolated" | "shared" | "blocked"; readonly reason?: string }
      readonly attemptCount: number
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }>
    readonly attempts: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly kind: "plan" | "replan" | "execute" | "repair" | "verify" | "review"
      readonly number: number
      readonly sessionID?: string
      readonly status: "admitted" | "running" | "succeeded" | "failed" | "interrupted" | "unknown" | "cancelled"
      readonly ownerID?: string
      readonly fence?: number
      readonly inputRevision: number
      readonly failure?: {
        readonly kind: "error" | "interrupted" | "unknown" | "cancelled" | "permission" | "budget"
        readonly message: string
        readonly retryable: boolean
        readonly details?: JsonValue
      }
      readonly time: { readonly created: number; readonly started?: number; readonly ended?: number }
    }>
    readonly evidence: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionIDs: ReadonlyArray<string>
      readonly kind: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly producer: string
      readonly payload: JsonValue
      readonly digest?: string
      readonly reference?: string
      readonly createdAt: number
    }>
    readonly evaluations: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionID: string
      readonly evidenceIDs: ReadonlyArray<string>
      readonly verdict: "pass" | "fail" | "blocked"
      readonly evaluator: string
      readonly evaluatorVersion: string
      readonly findings: ReadonlyArray<{
        readonly taskID?: string
        readonly code?: string
        readonly message: string
        readonly severity: "info" | "warning" | "error"
        readonly location?: string
      }>
      readonly allowsRepair: boolean
      readonly createdAt: number
    }>
    readonly handoffs: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly producer: string
      readonly summary: string
      readonly items: ReadonlyArray<{
        readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        readonly text: string
        readonly reference?: string
        readonly memory?: "task" | "project"
        readonly key?: string
        readonly expiresAt?: number
      }>
      readonly evidenceIDs: ReadonlyArray<string>
      readonly recipients: ReadonlyArray<string>
      readonly digest: string
      readonly createdAt: number
    }>
    readonly roles: ReadonlyArray<{
      readonly id: string
      readonly agentID: string
      readonly title: string
      readonly purpose: string
      readonly capabilities: ReadonlyArray<
        "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
      >
      readonly workspaceAccess: "read_only" | "write"
      readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
      readonly accepts: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
      readonly publishes: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
    }>
    readonly memory: {
      readonly entries: ReadonlyArray<{
        readonly key: string
        readonly status: "current" | "conflicted" | "resolved"
        readonly candidates: ReadonlyArray<{
          readonly handoffID: string
          readonly goalID: string
          readonly taskID: string
          readonly producer: string
          readonly item: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly itemDigest: string
          readonly evidenceIDs: ReadonlyArray<string>
          readonly digest: string
          readonly createdAt: number
        }>
        readonly resolution?: {
          readonly id: string
          readonly goalID: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly key: string
          readonly handoffID: string
          readonly handoffDigest: string
          readonly itemDigest: string
          readonly action: "select" | "replace" | "delete"
          readonly value?: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly resolver: string
          readonly reason?: string
          readonly createdAt: number
        }
      }>
      readonly resolutions: ReadonlyArray<{
        readonly id: string
        readonly goalID: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly key: string
        readonly handoffID: string
        readonly handoffDigest: string
        readonly itemDigest: string
        readonly action: "select" | "replace" | "delete"
        readonly value?: {
          readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
          readonly text: string
          readonly reference?: string
          readonly memory?: "task" | "project"
          readonly key?: string
          readonly expiresAt?: number
        }
        readonly resolver: string
        readonly reason?: string
        readonly createdAt: number
      }>
    }
  }
}["data"]

export type WorkUpdateMemoryInput = {
  readonly goalID: { readonly goalID: string; readonly key: string }["goalID"]
  readonly key: { readonly goalID: string; readonly key: string }["key"]
  readonly kind: {
    readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
    readonly text: string
    readonly reference?: string | undefined
    readonly reason?: string | undefined
  }["kind"]
  readonly text: {
    readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
    readonly text: string
    readonly reference?: string | undefined
    readonly reason?: string | undefined
  }["text"]
  readonly reference?: {
    readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
    readonly text: string
    readonly reference?: string | undefined
    readonly reason?: string | undefined
  }["reference"]
  readonly reason?: {
    readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
    readonly text: string
    readonly reference?: string | undefined
    readonly reason?: string | undefined
  }["reason"]
}

export type WorkUpdateMemoryOutput = {
  readonly data: {
    readonly goal: {
      readonly id: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly objective: string
      readonly acceptanceCriteria: ReadonlyArray<{
        readonly id: string
        readonly description: string
        readonly required: boolean
        readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
        readonly verifier?:
          | {
              readonly type: "command"
              readonly command: string
              readonly timeoutMs?: number
              readonly successExitCodes?: ReadonlyArray<number>
            }
          | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
      }>
      readonly roleContracts?: ReadonlyArray<{
        readonly id: string
        readonly agentID: string
        readonly title: string
        readonly purpose: string
        readonly capabilities: ReadonlyArray<
          "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
        >
        readonly workspaceAccess: "read_only" | "write"
        readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
        readonly accepts: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
        readonly publishes: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
      }>
      readonly workerID?: string
      readonly status:
        | "draft"
        | "active"
        | "pausing"
        | "paused"
        | "cancelling"
        | "completed"
        | "blocked"
        | "cancelled"
        | "budget_exhausted"
      readonly budget?: {
        readonly maxAttemptsPerTask?: number
        readonly maxRepairAttempts?: number
        readonly maxParallelTasks?: number
        readonly maxReplans?: number
        readonly maxTurns?: number
        readonly maxDurationMs?: number | null
        readonly maxCost?: number
      }
      readonly usage: {
        readonly attempts: number
        readonly repairs: number
        readonly turns: number
        readonly cost: number
      }
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }
    readonly tasks: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly title: string
      readonly instructions: string
      readonly dependsOn: ReadonlyArray<string>
      readonly role: string
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly status:
        | "pending"
        | "ready"
        | "running"
        | "verifying"
        | "reviewing"
        | "merging"
        | "rework"
        | "completed"
        | "superseded"
        | "blocked"
        | "cancelled"
      readonly criteria: ReadonlyArray<string>
      readonly acceptance?: {
        readonly scope: "local" | "final"
        readonly criteria: ReadonlyArray<{
          readonly id: string
          readonly description: string
          readonly required: boolean
          readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
          readonly verifier?:
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
        }>
      }
      readonly isolationState?: { readonly status: "isolated" | "shared" | "blocked"; readonly reason?: string }
      readonly attemptCount: number
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }>
    readonly attempts: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly kind: "plan" | "replan" | "execute" | "repair" | "verify" | "review"
      readonly number: number
      readonly sessionID?: string
      readonly status: "admitted" | "running" | "succeeded" | "failed" | "interrupted" | "unknown" | "cancelled"
      readonly ownerID?: string
      readonly fence?: number
      readonly inputRevision: number
      readonly failure?: {
        readonly kind: "error" | "interrupted" | "unknown" | "cancelled" | "permission" | "budget"
        readonly message: string
        readonly retryable: boolean
        readonly details?: JsonValue
      }
      readonly time: { readonly created: number; readonly started?: number; readonly ended?: number }
    }>
    readonly evidence: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionIDs: ReadonlyArray<string>
      readonly kind: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly producer: string
      readonly payload: JsonValue
      readonly digest?: string
      readonly reference?: string
      readonly createdAt: number
    }>
    readonly evaluations: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionID: string
      readonly evidenceIDs: ReadonlyArray<string>
      readonly verdict: "pass" | "fail" | "blocked"
      readonly evaluator: string
      readonly evaluatorVersion: string
      readonly findings: ReadonlyArray<{
        readonly taskID?: string
        readonly code?: string
        readonly message: string
        readonly severity: "info" | "warning" | "error"
        readonly location?: string
      }>
      readonly allowsRepair: boolean
      readonly createdAt: number
    }>
    readonly handoffs: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly producer: string
      readonly summary: string
      readonly items: ReadonlyArray<{
        readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        readonly text: string
        readonly reference?: string
        readonly memory?: "task" | "project"
        readonly key?: string
        readonly expiresAt?: number
      }>
      readonly evidenceIDs: ReadonlyArray<string>
      readonly recipients: ReadonlyArray<string>
      readonly digest: string
      readonly createdAt: number
    }>
    readonly roles: ReadonlyArray<{
      readonly id: string
      readonly agentID: string
      readonly title: string
      readonly purpose: string
      readonly capabilities: ReadonlyArray<
        "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
      >
      readonly workspaceAccess: "read_only" | "write"
      readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
      readonly accepts: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
      readonly publishes: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
    }>
    readonly memory: {
      readonly entries: ReadonlyArray<{
        readonly key: string
        readonly status: "current" | "conflicted" | "resolved"
        readonly candidates: ReadonlyArray<{
          readonly handoffID: string
          readonly goalID: string
          readonly taskID: string
          readonly producer: string
          readonly item: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly itemDigest: string
          readonly evidenceIDs: ReadonlyArray<string>
          readonly digest: string
          readonly createdAt: number
        }>
        readonly resolution?: {
          readonly id: string
          readonly goalID: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly key: string
          readonly handoffID: string
          readonly handoffDigest: string
          readonly itemDigest: string
          readonly action: "select" | "replace" | "delete"
          readonly value?: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly resolver: string
          readonly reason?: string
          readonly createdAt: number
        }
      }>
      readonly resolutions: ReadonlyArray<{
        readonly id: string
        readonly goalID: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly key: string
        readonly handoffID: string
        readonly handoffDigest: string
        readonly itemDigest: string
        readonly action: "select" | "replace" | "delete"
        readonly value?: {
          readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
          readonly text: string
          readonly reference?: string
          readonly memory?: "task" | "project"
          readonly key?: string
          readonly expiresAt?: number
        }
        readonly resolver: string
        readonly reason?: string
        readonly createdAt: number
      }>
    }
  }
}["data"]

export type WorkDeleteMemoryInput = {
  readonly goalID: { readonly goalID: string; readonly key: string }["goalID"]
  readonly key: { readonly goalID: string; readonly key: string }["key"]
}

export type WorkDeleteMemoryOutput = {
  readonly data: {
    readonly goal: {
      readonly id: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly objective: string
      readonly acceptanceCriteria: ReadonlyArray<{
        readonly id: string
        readonly description: string
        readonly required: boolean
        readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
        readonly verifier?:
          | {
              readonly type: "command"
              readonly command: string
              readonly timeoutMs?: number
              readonly successExitCodes?: ReadonlyArray<number>
            }
          | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
      }>
      readonly roleContracts?: ReadonlyArray<{
        readonly id: string
        readonly agentID: string
        readonly title: string
        readonly purpose: string
        readonly capabilities: ReadonlyArray<
          "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
        >
        readonly workspaceAccess: "read_only" | "write"
        readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
        readonly accepts: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
        readonly publishes: ReadonlyArray<
          "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        >
      }>
      readonly workerID?: string
      readonly status:
        | "draft"
        | "active"
        | "pausing"
        | "paused"
        | "cancelling"
        | "completed"
        | "blocked"
        | "cancelled"
        | "budget_exhausted"
      readonly budget?: {
        readonly maxAttemptsPerTask?: number
        readonly maxRepairAttempts?: number
        readonly maxParallelTasks?: number
        readonly maxReplans?: number
        readonly maxTurns?: number
        readonly maxDurationMs?: number | null
        readonly maxCost?: number
      }
      readonly usage: {
        readonly attempts: number
        readonly repairs: number
        readonly turns: number
        readonly cost: number
      }
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }
    readonly tasks: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly title: string
      readonly instructions: string
      readonly dependsOn: ReadonlyArray<string>
      readonly role: string
      readonly location?: { readonly directory: string; readonly workspaceID?: string }
      readonly status:
        | "pending"
        | "ready"
        | "running"
        | "verifying"
        | "reviewing"
        | "merging"
        | "rework"
        | "completed"
        | "superseded"
        | "blocked"
        | "cancelled"
      readonly criteria: ReadonlyArray<string>
      readonly acceptance?: {
        readonly scope: "local" | "final"
        readonly criteria: ReadonlyArray<{
          readonly id: string
          readonly description: string
          readonly required: boolean
          readonly evidence: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
          readonly verifier?:
            | {
                readonly type: "command"
                readonly command: string
                readonly timeoutMs?: number
                readonly successExitCodes?: ReadonlyArray<number>
              }
            | { readonly type: "file"; readonly path: string; readonly expected: "exists" | "file" | "directory" }
        }>
      }
      readonly isolationState?: { readonly status: "isolated" | "shared" | "blocked"; readonly reason?: string }
      readonly attemptCount: number
      readonly time: { readonly created: number; readonly updated: number; readonly completed?: number }
      readonly revision: number
    }>
    readonly attempts: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly kind: "plan" | "replan" | "execute" | "repair" | "verify" | "review"
      readonly number: number
      readonly sessionID?: string
      readonly status: "admitted" | "running" | "succeeded" | "failed" | "interrupted" | "unknown" | "cancelled"
      readonly ownerID?: string
      readonly fence?: number
      readonly inputRevision: number
      readonly failure?: {
        readonly kind: "error" | "interrupted" | "unknown" | "cancelled" | "permission" | "budget"
        readonly message: string
        readonly retryable: boolean
        readonly details?: JsonValue
      }
      readonly time: { readonly created: number; readonly started?: number; readonly ended?: number }
    }>
    readonly evidence: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionIDs: ReadonlyArray<string>
      readonly kind: "command" | "test" | "diff" | "artifact" | "review" | "manual" | "external"
      readonly producer: string
      readonly payload: JsonValue
      readonly digest?: string
      readonly reference?: string
      readonly createdAt: number
    }>
    readonly evaluations: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly criterionID: string
      readonly evidenceIDs: ReadonlyArray<string>
      readonly verdict: "pass" | "fail" | "blocked"
      readonly evaluator: string
      readonly evaluatorVersion: string
      readonly findings: ReadonlyArray<{
        readonly taskID?: string
        readonly code?: string
        readonly message: string
        readonly severity: "info" | "warning" | "error"
        readonly location?: string
      }>
      readonly allowsRepair: boolean
      readonly createdAt: number
    }>
    readonly handoffs: ReadonlyArray<{
      readonly id: string
      readonly goalID: string
      readonly taskID: string
      readonly attemptID: string
      readonly producer: string
      readonly summary: string
      readonly items: ReadonlyArray<{
        readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
        readonly text: string
        readonly reference?: string
        readonly memory?: "task" | "project"
        readonly key?: string
        readonly expiresAt?: number
      }>
      readonly evidenceIDs: ReadonlyArray<string>
      readonly recipients: ReadonlyArray<string>
      readonly digest: string
      readonly createdAt: number
    }>
    readonly roles: ReadonlyArray<{
      readonly id: string
      readonly agentID: string
      readonly title: string
      readonly purpose: string
      readonly capabilities: ReadonlyArray<
        "coordinate" | "plan" | "research" | "design" | "implement" | "verify" | "audit"
      >
      readonly workspaceAccess: "read_only" | "write"
      readonly allowedIsolation: ReadonlyArray<"shared" | "worktree">
      readonly accepts: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
      readonly publishes: ReadonlyArray<
        "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
      >
    }>
    readonly memory: {
      readonly entries: ReadonlyArray<{
        readonly key: string
        readonly status: "current" | "conflicted" | "resolved"
        readonly candidates: ReadonlyArray<{
          readonly handoffID: string
          readonly goalID: string
          readonly taskID: string
          readonly producer: string
          readonly item: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly itemDigest: string
          readonly evidenceIDs: ReadonlyArray<string>
          readonly digest: string
          readonly createdAt: number
        }>
        readonly resolution?: {
          readonly id: string
          readonly goalID: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly key: string
          readonly handoffID: string
          readonly handoffDigest: string
          readonly itemDigest: string
          readonly action: "select" | "replace" | "delete"
          readonly value?: {
            readonly kind:
              | "result"
              | "fact"
              | "decision"
              | "constraint"
              | "risk"
              | "artifact"
              | "lesson"
              | "next_action"
            readonly text: string
            readonly reference?: string
            readonly memory?: "task" | "project"
            readonly key?: string
            readonly expiresAt?: number
          }
          readonly resolver: string
          readonly reason?: string
          readonly createdAt: number
        }
      }>
      readonly resolutions: ReadonlyArray<{
        readonly id: string
        readonly goalID: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly key: string
        readonly handoffID: string
        readonly handoffDigest: string
        readonly itemDigest: string
        readonly action: "select" | "replace" | "delete"
        readonly value?: {
          readonly kind: "result" | "fact" | "decision" | "constraint" | "risk" | "artifact" | "lesson" | "next_action"
          readonly text: string
          readonly reference?: string
          readonly memory?: "task" | "project"
          readonly key?: string
          readonly expiresAt?: number
        }
        readonly resolver: string
        readonly reason?: string
        readonly createdAt: number
      }>
    }
  }
}["data"]

export type MessagesListInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly limit?: {
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly boundary?: "turn" | undefined
    readonly cursor?: string | undefined
  }["limit"]
  readonly order?: {
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly boundary?: "turn" | undefined
    readonly cursor?: string | undefined
  }["order"]
  readonly boundary?: {
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly boundary?: "turn" | undefined
    readonly cursor?: string | undefined
  }["boundary"]
  readonly cursor?: {
    readonly limit?: number | undefined
    readonly order?: "asc" | "desc" | undefined
    readonly boundary?: "turn" | undefined
    readonly cursor?: string | undefined
  }["cursor"]
}

export type MessagesListOutput = {
  readonly data: ReadonlyArray<
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "agent-switched"
        readonly agent: string
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "model-switched"
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly promoted?: number }
        readonly seq?: number
        readonly turn?: string
        readonly text: string
        readonly executionContract?: {
          readonly version: 1
          readonly entry?: string
          readonly cwd?: string
          readonly runtime?: string
          readonly timeout?: string
          readonly samples?: ReadonlyArray<string>
          readonly environment?: {
            readonly OMP_NUM_THREADS?: string
            readonly MKL_NUM_THREADS?: string
            readonly OPENBLAS_NUM_THREADS?: string
            readonly NUMEXPR_NUM_THREADS?: string
            readonly VECLIB_MAXIMUM_THREADS?: string
            readonly BLIS_NUM_THREADS?: string
          }
        }
        readonly runPolicy?:
          | {
              readonly mode: "interactive" | "unattended"
              readonly deadline: number
              readonly closingReserveMs?: number
            }
          | {
              readonly mode: "interactive" | "unattended"
              readonly deadline?: never
              readonly closingReserveMs?: never
            }
        readonly invocation?: string
        readonly files?: ReadonlyArray<{
          readonly uri: string
          readonly mime: string
          readonly name?: string
          readonly description?: string
          readonly source?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly agents?: ReadonlyArray<{
          readonly name: string
          readonly source?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly selection?: {
          readonly agent: string
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        }
        readonly subtask?: {
          readonly command: string
          readonly agent: string
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        }
        readonly type: "user"
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly sessionID: string
        readonly text: string
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number | "Infinity" | "-Infinity" | "NaN"
                    readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly report?: boolean
                    readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                    readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                    readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                  }
                }
            )
        readonly completion?: {
          readonly type: "bash-completion"
          readonly sourceMessageID: string
          readonly jobID: string
        }
        readonly recovery?: {
          readonly id: string
          readonly started: number
          readonly ended: number
          readonly attempts: number
          readonly phase: "recovered" | "stopped" | "interrupted"
        }
        readonly type: "synthetic"
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "system"
        readonly text: string
        readonly host?:
          | JsonValue
          | (
              | {
                  readonly version: 1
                  readonly kind: "verification-decision"
                  readonly key: string
                  readonly decision: "pending" | "sealed" | "unverified" | "review" | "finish"
                  readonly gaps: ReadonlyArray<string>
                }
              | {
                  readonly version: 1
                  readonly kind: "stagnation-observation"
                  readonly observation: {
                    readonly category: string
                    readonly error: string
                    readonly cwd: string
                    readonly environment?: string
                    readonly artifact?: string
                    readonly hypothesis?: string
                    readonly expectedEvidence?: string
                    readonly evidence?: string
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "delivery"
                  readonly receipt: {
                    readonly request: string
                    readonly started: number | "Infinity" | "-Infinity" | "NaN"
                    readonly tokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly decision: "review" | "repair" | "consumed" | "finished" | "unverified"
                    readonly missing: ReadonlyArray<string>
                    readonly reason?: string
                    readonly turns?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly toolCalls?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly report?: boolean
                    readonly allowance?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly spent?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly cacheRead?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly estimatedCost?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly model?: string
                    readonly costs?: ReadonlyArray<{
                      readonly configured?: {
                        readonly input: boolean
                        readonly output: boolean
                        readonly cacheRead: boolean
                        readonly cacheWrite: boolean
                      }
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly limits?: {
                      readonly turns: number | "Infinity" | "-Infinity" | "NaN"
                      readonly totalTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly outputTokens: number | "Infinity" | "-Infinity" | "NaN"
                      readonly durationMs: number | "Infinity" | "-Infinity" | "NaN"
                      readonly toolChecks: number | "Infinity" | "-Infinity" | "NaN"
                    }
                  }
                }
              | {
                  readonly version: 1
                  readonly kind: "budget-closing"
                  readonly receipt: {
                    readonly requestID?: string
                    readonly sourceMessageID?: string
                    readonly deadline?: number
                    readonly closingReserveMs?: number
                    readonly providerDeadline?: number
                    readonly state: "stopped_unverified"
                    readonly cancelled: ReadonlyArray<string>
                    readonly preserved: ReadonlyArray<string>
                  }
                }
              | { readonly version: 1; readonly kind: "budget-checkpoint" }
              | { readonly version: 1; readonly kind: "budget-notice"; readonly limit: number }
              | {
                  readonly version: 1
                  readonly kind: "verification"
                  readonly request?: string
                  readonly mode: "legacy" | "evidence"
                  readonly key?: string
                  readonly gaps: ReadonlyArray<string>
                }
              | { readonly version: 1; readonly kind: "stagnation"; readonly request?: string; readonly key: string }
              | {
                  readonly version: 1
                  readonly kind: "facts"
                  readonly snapshot: {
                    readonly activeMs?: number
                    readonly remainingTokens?: number
                    readonly remainingTokenUpperBound?: number
                    readonly advisoryOnly?: boolean
                    readonly sourceRequest: string
                    readonly contextEpoch: number | "Infinity" | "-Infinity" | "NaN"
                    readonly requestElapsedMs: number | "Infinity" | "-Infinity" | "NaN"
                    readonly providerTurns: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceTurn: number | "Infinity" | "-Infinity" | "NaN"
                    readonly allowanceLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly knownTokens: number | "Infinity" | "-Infinity" | "NaN"
                    readonly unreported: number | "Infinity" | "-Infinity" | "NaN"
                    readonly activeTimeUnknown?: boolean
                    readonly budgetLimit?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly hardDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executionDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryDeadline?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly remainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly executableRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                    readonly advisoryRemainingMs?: number | "Infinity" | "-Infinity" | "NaN"
                  }
                }
            )
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly completed?: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "shell"
        readonly origin?: "tool" | "manual"
        readonly executionRecord?: {
          readonly scope: {
            readonly cwd: string
            readonly command: string
            readonly targets: ReadonlyArray<string>
            readonly kind?: string
            readonly sample?: string
          }
          readonly id: string
          readonly originCallID: string
          readonly jobID?: string
          readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
          readonly started: number | "Infinity" | "-Infinity" | "NaN"
          readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
          readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
        }
        readonly checks?: ReadonlyArray<{
          readonly executionRecord?: {
            readonly scope: {
              readonly cwd: string
              readonly command: string
              readonly targets: ReadonlyArray<string>
              readonly kind?: string
              readonly sample?: string
            }
            readonly id: string
            readonly originCallID: string
            readonly jobID?: string
            readonly sequence: number | "Infinity" | "-Infinity" | "NaN"
            readonly started: number | "Infinity" | "-Infinity" | "NaN"
            readonly completed?: number | "Infinity" | "-Infinity" | "NaN"
            readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
          }
          readonly resultDigest?: string
          readonly sample?: { readonly id: string; readonly planDigest: string }
          readonly kind: "build" | "test" | "lint" | "typecheck" | "syntax" | "smoke" | "interaction"
          readonly command: string
          readonly exit: number | "Infinity" | "-Infinity" | "NaN"
          readonly execution?: "not-run" | "invalid-report" | "timeout"
          readonly notRunReason?: "invalid-workdir"
          readonly requirements?: ReadonlyArray<string>
          readonly assertions?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
          readonly supersededBy?: string
          readonly snapshot?: string
          readonly callID: string
          readonly cwd?: string
          readonly targets?: ReadonlyArray<{ readonly path: string; readonly digest: string }>
          readonly logs?: ReadonlyArray<string>
          readonly executionContext?: {
            readonly contract?: { readonly version: 1; readonly sourceMessageID: string; readonly digest: string }
            readonly entry: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly cwd: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly runtime: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly timeout: {
              readonly requested?: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
              readonly observed: {
                readonly value: string | null
                readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
              }
            }
            readonly environment: {
              readonly OMP_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly MKL_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly OPENBLAS_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly NUMEXPR_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly VECLIB_MAXIMUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
              readonly BLIS_NUM_THREADS?: {
                readonly requested?: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
                readonly observed: {
                  readonly value: string | null
                  readonly source: "user" | "observed" | "default" | "diagnostic-temporary" | "unknown"
                }
              }
            }
          }
          readonly contractDigest?: string
        }>
        readonly callID: string
        readonly command: string
        readonly output: string
      }
    | {
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly completed?: number }
        readonly seq?: number
        readonly turn?: string
        readonly type: "assistant"
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        readonly inputSequence?: number
        readonly contextEpoch?: number
        readonly content: ReadonlyArray<
          | { readonly type: "text"; readonly id: string; readonly text: string; readonly superseded?: boolean }
          | {
              readonly type: "reasoning"
              readonly id: string
              readonly text: string
              readonly superseded?: boolean
              readonly providerMetadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
              readonly time?: { readonly created: number; readonly completed?: number }
            }
          | {
              readonly type: "tool"
              readonly id: string
              readonly name: string
              readonly provider?: {
                readonly executed: boolean
                readonly metadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
                readonly resultMetadata?: { readonly [x: string]: { readonly [x: string]: JsonValue } }
              }
              readonly state:
                | { readonly status: "pending"; readonly input: string }
                | {
                    readonly status: "running"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                  }
                | {
                    readonly status: "completed"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly attachments?: ReadonlyArray<{
                      readonly uri: string
                      readonly mime: string
                      readonly name?: string
                      readonly description?: string
                      readonly source?: { readonly start: number; readonly end: number; readonly text: string }
                    }>
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                    readonly outputPaths?: ReadonlyArray<string>
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly result?: JsonValue
                  }
                | {
                    readonly status: "error"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly content: ReadonlyArray<
                      | { readonly type: "text"; readonly text: string }
                      | { readonly type: "file"; readonly uri: string; readonly mime: string; readonly name?: string }
                    >
                    readonly structured: { readonly [x: string]: JsonValue }
                    readonly error: {
                      readonly type: "unknown"
                      readonly message: string
                      readonly metadata?: { readonly [x: string]: string }
                    }
                    readonly result?: JsonValue
                  }
              readonly settledSeq?: number
              readonly settlement?: "interrupted"
              readonly failureDisposition?:
                | {
                    readonly version: 1
                    readonly sessionID: string
                    readonly turnID: string
                    readonly assistantMessageID: string
                    readonly callID: string
                    readonly basisSeq: number
                    readonly status: "recovered" | "exploratory" | "failed" | "interrupted" | "unknown"
                    readonly reason:
                      | "invalidated"
                      | "incomplete"
                      | "unverified"
                      | "same-operation"
                      | "exploratory-miss"
                      | "no-changes"
                      | "tool-error"
                      | "verification"
                      | "uncertain"
                      | "interrupted"
                    readonly evidence?: {
                      readonly assistantMessageID: string
                      readonly callID: string
                      readonly settledSeq: number
                    }
                  }
                | { readonly [x: string]: JsonValue }
              readonly time: {
                readonly created: number
                readonly ran?: number
                readonly completed?: number
                readonly pruned?: number
              }
            }
        >
        readonly snapshot?: { readonly start?: string; readonly end?: string; readonly files?: ReadonlyArray<string> }
        readonly finish?: string
        readonly termination?: {
          readonly category:
            | "provider-turn-limit"
            | "budget"
            | "output-exhausted"
            | "text-truncation"
            | "auth"
            | "quota"
            | "rate_limit"
            | "overload"
            | "network"
            | "request"
            | "provider_output"
            | "internal"
            | "content_filter"
            | "interrupted"
          readonly message: string
          readonly statusCode?: number | "Infinity" | "-Infinity" | "NaN"
          readonly provider?: string
          readonly phase?: "compaction" | "delivery"
          readonly source?: "user" | "permission" | "process-exit" | "placement-change"
        }
        readonly cost?: number
        readonly tokens?: {
          readonly input: number
          readonly output: number
          readonly reasoning: number
          readonly cache: { readonly read: number; readonly write: number }
        }
        readonly error?: {
          readonly type: "unknown"
          readonly message: string
          readonly metadata?: { readonly [x: string]: string }
        }
      }
    | {
        readonly type: "compaction"
        readonly reason: "auto" | "manual"
        readonly summary: string
        readonly recent: string
        readonly id: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly seq?: number
        readonly turn?: string
      }
  >
  readonly cursor: { readonly previous?: string | null; readonly next?: string | null }
  readonly watermark?: number | null
  readonly execution?: { readonly epoch: number; readonly revision: number; readonly active: boolean } | null
  readonly pending?: ReadonlyArray<{
    readonly admittedSeq: number
    readonly id: string
    readonly sessionID: string
    readonly prompt: {
      readonly text: string
      readonly executionContract?: {
        readonly version: 1
        readonly entry?: string
        readonly cwd?: string
        readonly runtime?: string
        readonly timeout?: string
        readonly samples?: ReadonlyArray<string>
        readonly environment?: {
          readonly OMP_NUM_THREADS?: string
          readonly MKL_NUM_THREADS?: string
          readonly OPENBLAS_NUM_THREADS?: string
          readonly NUMEXPR_NUM_THREADS?: string
          readonly VECLIB_MAXIMUM_THREADS?: string
          readonly BLIS_NUM_THREADS?: string
        }
      }
      readonly runPolicy?:
        | { readonly mode: "interactive" | "unattended"; readonly deadline: number; readonly closingReserveMs?: number }
        | { readonly mode: "interactive" | "unattended"; readonly deadline?: never; readonly closingReserveMs?: never }
      readonly invocation?: string
      readonly files?: ReadonlyArray<{
        readonly uri: string
        readonly mime: string
        readonly name?: string
        readonly description?: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly agents?: ReadonlyArray<{
        readonly name: string
        readonly source?: { readonly start: number; readonly end: number; readonly text: string }
      }>
      readonly selection?: {
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
      readonly subtask?: {
        readonly command: string
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
      }
    }
    readonly delivery: "steer" | "queue"
    readonly completion?: { readonly type: "bash-completion"; readonly sourceMessageID: string; readonly jobID: string }
    readonly timeCreated: number
    readonly promotedSeq?: number
    readonly cancelledSeq?: number
  }> | null
}

export type ModelsListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ModelsListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly providerID: string
    readonly family?: string
    readonly name: string
    readonly api:
      | {
          readonly id: string
          readonly type: "aisdk"
          readonly package: string
          readonly url?: string
          readonly settings?: { readonly [x: string]: JsonValue }
        }
      | {
          readonly id: string
          readonly type: "native"
          readonly url?: string
          readonly settings: { readonly [x: string]: JsonValue }
        }
    readonly capabilities: {
      readonly tools: boolean
      readonly memoryNote?: boolean
      readonly interleavedThinking?: boolean
      readonly input: ReadonlyArray<string>
      readonly output: ReadonlyArray<string>
    }
    readonly memoryNote?: "auto" | "off"
    readonly request: {
      readonly headers: { readonly [x: string]: string }
      readonly body: { readonly [x: string]: JsonValue }
      readonly variant?: string
    }
    readonly variants: ReadonlyArray<{
      readonly id: string
      readonly headers: { readonly [x: string]: string }
      readonly body: { readonly [x: string]: JsonValue }
    }>
    readonly time: { readonly released: number }
    readonly cost: ReadonlyArray<{
      readonly configured?: {
        readonly input: boolean
        readonly output: boolean
        readonly cacheRead: boolean
        readonly cacheWrite: boolean
      }
      readonly tier?: { readonly type: "context"; readonly size: number }
      readonly input: number
      readonly output: number
      readonly cache: { readonly read: number; readonly write: number }
    }>
    readonly status: "alpha" | "beta" | "deprecated" | "active"
    readonly enabled: boolean
    readonly limit: { readonly context: number; readonly input?: number; readonly output: number }
  }>
}

export type ProvidersListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ProvidersListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly integrationID?: string
    readonly name: string
    readonly disabled?: boolean
    readonly api:
      | {
          readonly type: "aisdk"
          readonly package: string
          readonly url?: string
          readonly settings?: { readonly [x: string]: JsonValue }
        }
      | { readonly type: "native"; readonly url?: string; readonly settings: { readonly [x: string]: JsonValue } }
    readonly request: {
      readonly headers: { readonly [x: string]: string }
      readonly body: { readonly [x: string]: JsonValue }
    }
  }>
}

export type ProvidersGetInput = {
  readonly providerID: { readonly providerID: string }["providerID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ProvidersGetOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly id: string
    readonly integrationID?: string
    readonly name: string
    readonly disabled?: boolean
    readonly api:
      | {
          readonly type: "aisdk"
          readonly package: string
          readonly url?: string
          readonly settings?: { readonly [x: string]: JsonValue }
        }
      | { readonly type: "native"; readonly url?: string; readonly settings: { readonly [x: string]: JsonValue } }
    readonly request: {
      readonly headers: { readonly [x: string]: string }
      readonly body: { readonly [x: string]: JsonValue }
    }
  }
}

export type ProvidersModelsInput = {
  readonly providerID: { readonly providerID: string }["providerID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ProvidersModelsOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{ readonly id: string; readonly name: string }>
}

export type IntegrationsListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type IntegrationsListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly methods: ReadonlyArray<
      | {
          readonly id: string
          readonly type: "oauth"
          readonly label: string
          readonly prompts?: ReadonlyArray<
            | {
                readonly type: "text"
                readonly key: string
                readonly message: string
                readonly placeholder?: string
                readonly when?: { readonly key: string; readonly op: "eq" | "neq"; readonly value: string }
              }
            | {
                readonly type: "select"
                readonly key: string
                readonly message: string
                readonly options: ReadonlyArray<{
                  readonly label: string
                  readonly value: string
                  readonly hint?: string
                }>
                readonly when?: { readonly key: string; readonly op: "eq" | "neq"; readonly value: string }
              }
          >
        }
      | {
          readonly type: "key"
          readonly label?: string
          readonly prompts?: ReadonlyArray<
            | {
                readonly type: "text"
                readonly key: string
                readonly message: string
                readonly placeholder?: string
                readonly when?: { readonly key: string; readonly op: "eq" | "neq"; readonly value: string }
              }
            | {
                readonly type: "select"
                readonly key: string
                readonly message: string
                readonly options: ReadonlyArray<{
                  readonly label: string
                  readonly value: string
                  readonly hint?: string
                }>
                readonly when?: { readonly key: string; readonly op: "eq" | "neq"; readonly value: string }
              }
          >
        }
      | { readonly type: "env"; readonly names: ReadonlyArray<string> }
    >
    readonly connections: ReadonlyArray<
      | { readonly type: "credential"; readonly id: string; readonly label: string }
      | { readonly type: "env"; readonly name: string }
    >
  }>
}

export type IntegrationsGetInput = {
  readonly integrationID: { readonly integrationID: string }["integrationID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type IntegrationsGetOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly id: string
    readonly name: string
    readonly methods: ReadonlyArray<
      | {
          readonly id: string
          readonly type: "oauth"
          readonly label: string
          readonly prompts?: ReadonlyArray<
            | {
                readonly type: "text"
                readonly key: string
                readonly message: string
                readonly placeholder?: string
                readonly when?: { readonly key: string; readonly op: "eq" | "neq"; readonly value: string }
              }
            | {
                readonly type: "select"
                readonly key: string
                readonly message: string
                readonly options: ReadonlyArray<{
                  readonly label: string
                  readonly value: string
                  readonly hint?: string
                }>
                readonly when?: { readonly key: string; readonly op: "eq" | "neq"; readonly value: string }
              }
          >
        }
      | {
          readonly type: "key"
          readonly label?: string
          readonly prompts?: ReadonlyArray<
            | {
                readonly type: "text"
                readonly key: string
                readonly message: string
                readonly placeholder?: string
                readonly when?: { readonly key: string; readonly op: "eq" | "neq"; readonly value: string }
              }
            | {
                readonly type: "select"
                readonly key: string
                readonly message: string
                readonly options: ReadonlyArray<{
                  readonly label: string
                  readonly value: string
                  readonly hint?: string
                }>
                readonly when?: { readonly key: string; readonly op: "eq" | "neq"; readonly value: string }
              }
          >
        }
      | { readonly type: "env"; readonly names: ReadonlyArray<string> }
    >
    readonly connections: ReadonlyArray<
      | { readonly type: "credential"; readonly id: string; readonly label: string }
      | { readonly type: "env"; readonly name: string }
    >
  } | null
}

export type IntegrationsConnectKeyInput = {
  readonly integrationID: { readonly integrationID: string }["integrationID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly key: {
    readonly key: string
    readonly inputs?: { readonly [x: string]: string } | undefined
    readonly label?: string | undefined
  }["key"]
  readonly inputs?: {
    readonly key: string
    readonly inputs?: { readonly [x: string]: string } | undefined
    readonly label?: string | undefined
  }["inputs"]
  readonly label?: {
    readonly key: string
    readonly inputs?: { readonly [x: string]: string } | undefined
    readonly label?: string | undefined
  }["label"]
}

export type IntegrationsConnectKeyOutput = void

export type IntegrationsConnectOauthInput = {
  readonly integrationID: { readonly integrationID: string }["integrationID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly methodID: {
    readonly methodID: string
    readonly inputs: { readonly [x: string]: string }
    readonly label?: string | undefined
  }["methodID"]
  readonly inputs: {
    readonly methodID: string
    readonly inputs: { readonly [x: string]: string }
    readonly label?: string | undefined
  }["inputs"]
  readonly label?: {
    readonly methodID: string
    readonly inputs: { readonly [x: string]: string }
    readonly label?: string | undefined
  }["label"]
}

export type IntegrationsConnectOauthOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly attemptID: string
    readonly url: string
    readonly instructions: string
    readonly mode: "auto" | "code"
    readonly time: {
      readonly created: number | "Infinity" | "-Infinity" | "NaN"
      readonly expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  }
}

export type IntegrationsAttemptStatusInput = {
  readonly attemptID: { readonly attemptID: string }["attemptID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type IntegrationsAttemptStatusOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data:
    | {
        readonly status: "pending"
        readonly time: {
          readonly created: number | "Infinity" | "-Infinity" | "NaN"
          readonly expires: number | "Infinity" | "-Infinity" | "NaN"
        }
      }
    | {
        readonly status: "complete"
        readonly time: {
          readonly created: number | "Infinity" | "-Infinity" | "NaN"
          readonly expires: number | "Infinity" | "-Infinity" | "NaN"
        }
      }
    | {
        readonly status: "failed"
        readonly message: string
        readonly time: {
          readonly created: number | "Infinity" | "-Infinity" | "NaN"
          readonly expires: number | "Infinity" | "-Infinity" | "NaN"
        }
      }
    | {
        readonly status: "expired"
        readonly time: {
          readonly created: number | "Infinity" | "-Infinity" | "NaN"
          readonly expires: number | "Infinity" | "-Infinity" | "NaN"
        }
      }
}

export type IntegrationsAttemptCompleteInput = {
  readonly attemptID: { readonly attemptID: string }["attemptID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly code?: { readonly code?: string | undefined }["code"]
}

export type IntegrationsAttemptCompleteOutput = void

export type IntegrationsAttemptCancelInput = {
  readonly attemptID: { readonly attemptID: string }["attemptID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type IntegrationsAttemptCancelOutput = void

export type CredentialsUpdateInput = {
  readonly credentialID: { readonly credentialID: string }["credentialID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly label: { readonly label: string }["label"]
}

export type CredentialsUpdateOutput = void

export type CredentialsRemoveInput = {
  readonly credentialID: { readonly credentialID: string }["credentialID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type CredentialsRemoveOutput = void

export type McpStatusInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type McpStatusOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly [x: string]:
      | { readonly status: "connected"; readonly tools: number | "Infinity" | "-Infinity" | "NaN" }
      | { readonly status: "disabled" }
      | {
          readonly status: "needs_auth"
          readonly error: string
          readonly integrationID: string
          readonly methodID: string
        }
      | { readonly status: "failed"; readonly error: string }
  }
}

export type McpResourcesInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type McpResourcesOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly [x: string]: {
      readonly name: string
      readonly uri: string
      readonly description?: string | null
      readonly mimeType?: string | null
      readonly client: string
    }
  }
}

export type McpConnectInput = {
  readonly name: { readonly name: string }["name"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type McpConnectOutput = void

export type McpDisconnectInput = {
  readonly name: { readonly name: string }["name"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type McpDisconnectOutput = void

export type ServerCustomizationListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ServerCustomizationListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly mcpEditable: boolean
    readonly skillsEditable: boolean
    readonly mcp: ReadonlyArray<{
      readonly name: string
      readonly type: "local" | "remote"
      readonly disabled: boolean
      readonly command?: ReadonlyArray<string>
      readonly url?: string
      readonly status: "connected" | "disabled" | "needs_auth" | "failed"
      readonly error?: string
      readonly tools?: number | "Infinity" | "-Infinity" | "NaN"
    }>
    readonly skills: ReadonlyArray<{
      readonly name: string
      readonly description?: string
      readonly location: string
      readonly disabled: boolean
    }>
  }
}

export type ServerCustomizationSaveMCPInput = {
  readonly name: { readonly name: string }["name"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly config: {
    readonly config:
      | {
          readonly type: "local"
          readonly command: ReadonlyArray<string>
          readonly cwd?: string | undefined
          readonly environment?: { readonly [x: string]: string } | undefined
          readonly disabled?: boolean | undefined
          readonly timeout?:
            | { readonly startup?: number | undefined; readonly request?: number | undefined }
            | undefined
        }
      | {
          readonly type: "remote"
          readonly url: string
          readonly headers?: { readonly [x: string]: string } | undefined
          readonly oauth?:
            | {
                readonly client_id?: string | undefined
                readonly client_secret?: string | undefined
                readonly scope?: string | undefined
                readonly callback_port?: number | undefined
                readonly redirect_uri?: string | undefined
              }
            | false
            | undefined
          readonly disabled?: boolean | undefined
          readonly timeout?:
            | { readonly startup?: number | undefined; readonly request?: number | undefined }
            | undefined
        }
  }["config"]
}

export type ServerCustomizationSaveMCPOutput = void

export type ServerCustomizationRemoveMCPInput = {
  readonly name: { readonly name: string }["name"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ServerCustomizationRemoveMCPOutput = void

export type ServerCustomizationToggleMCPInput = {
  readonly name: { readonly name: string }["name"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly enabled: { readonly enabled: boolean }["enabled"]
}

export type ServerCustomizationToggleMCPOutput = void

export type ServerCustomizationToggleSkillInput = {
  readonly name: { readonly name: string }["name"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly enabled: { readonly enabled: boolean }["enabled"]
}

export type ServerCustomizationToggleSkillOutput = void

export type PermissionsListRequestsInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type PermissionsListRequestsOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly sessionID: string
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly saveMode?: "literal" | "pattern"
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
  }>
}

export type PermissionsListSavedInput = {
  readonly projectID?: { readonly projectID?: string | undefined }["projectID"]
}

export type PermissionsListSavedOutput = {
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly projectID: string
    readonly action: string
    readonly resource: string
    readonly matchMode: "literal" | "pattern" | "legacy"
    readonly origin: "internal" | "api" | "legacy"
    readonly version: number
  }>
}["data"]

export type PermissionsRemoveSavedInput = { readonly id: { readonly id: string }["id"] }

export type PermissionsRemoveSavedOutput = void

export type PermissionsCreateInput = {
  readonly sessionID: { readonly sessionID: string }["sessionID"]
  readonly id?: {
    readonly id?: string | null
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
    readonly agent?: string | null
  }["id"]
  readonly action: {
    readonly id?: string | null
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
    readonly agent?: string | null
  }["action"]
  readonly resources: {
    readonly id?: string | null
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
    readonly agent?: string | null
  }["resources"]
  readonly save?: {
    readonly id?: string | null
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
    readonly agent?: string | null
  }["save"]
  readonly metadata?: {
    readonly id?: string | null
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
    readonly agent?: string | null
  }["metadata"]
  readonly source?: {
    readonly id?: string | null
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
    readonly agent?: string | null
  }["source"]
  readonly agent?: {
    readonly id?: string | null
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
    readonly agent?: string | null
  }["agent"]
}

export type PermissionsCreateOutput = {
  readonly data: { readonly id: string; readonly effect: "allow" | "deny" | "ask" }
}["data"]

export type PermissionsListInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type PermissionsListOutput = {
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly sessionID: string
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly saveMode?: "literal" | "pattern"
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
  }>
}["data"]

export type PermissionsGetInput = {
  readonly sessionID: { readonly sessionID: string; readonly requestID: string }["sessionID"]
  readonly requestID: { readonly sessionID: string; readonly requestID: string }["requestID"]
}

export type PermissionsGetOutput = {
  readonly data: {
    readonly id: string
    readonly sessionID: string
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly save?: ReadonlyArray<string>
    readonly saveMode?: "literal" | "pattern"
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly source?: { readonly type: "tool"; readonly messageID: string; readonly callID: string }
  }
}["data"]

export type PermissionsReplyInput = {
  readonly sessionID: { readonly sessionID: string; readonly requestID: string }["sessionID"]
  readonly requestID: { readonly sessionID: string; readonly requestID: string }["requestID"]
  readonly reply: { readonly reply: "once" | "always" | "reject"; readonly message?: string | undefined }["reply"]
  readonly message?: { readonly reply: "once" | "always" | "reject"; readonly message?: string | undefined }["message"]
}

export type PermissionsReplyOutput = void

export type FilesListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly path?: string | undefined
  }["location"]
  readonly path?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly path?: string | undefined
  }["path"]
}

export type FilesListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{ readonly path: string; readonly type: "file" | "directory" }>
}

export type FilesFindInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly query: string
    readonly type?: "file" | "directory" | undefined
    readonly limit?: number | undefined
  }["location"]
  readonly query: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly query: string
    readonly type?: "file" | "directory" | undefined
    readonly limit?: number | undefined
  }["query"]
  readonly type?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly query: string
    readonly type?: "file" | "directory" | undefined
    readonly limit?: number | undefined
  }["type"]
  readonly limit?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly query: string
    readonly type?: "file" | "directory" | undefined
    readonly limit?: number | undefined
  }["limit"]
}

export type FilesFindOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{ readonly path: string; readonly type: "file" | "directory" }>
}

export type CommandsListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type CommandsListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly name: string
    readonly template: string
    readonly description?: string
    readonly agent?: string
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly subtask?: boolean
    readonly source?: "command" | "skill" | "mcp"
    readonly hints?: ReadonlyArray<string>
  }>
}

export type CommandsRenderInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly name: { readonly name: string; readonly arguments: string; readonly agent?: string | undefined }["name"]
  readonly arguments: {
    readonly name: string
    readonly arguments: string
    readonly agent?: string | undefined
  }["arguments"]
  readonly agent?: { readonly name: string; readonly arguments: string; readonly agent?: string | undefined }["agent"]
}

export type CommandsRenderOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: { readonly template: string }
}

export type SkillsListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type SkillsListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly name: string
    readonly description?: string
    readonly slash?: boolean
    readonly disabled?: boolean
    readonly location: string
    readonly content: string
  }>
}

export type MemoryListPagesInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["layer"]
}

export type MemoryListPagesOutput = {
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly scope: string
    readonly title: string
    readonly summary: string
    readonly body: string
    readonly sources: ReadonlyArray<{
      readonly id: string
      readonly digest: string
      readonly sessionID?: string
      readonly seq?: number
    }>
    readonly revision: string
    readonly origin: "consolidation" | "user"
    readonly status: "current" | "stale"
    readonly time: { readonly created: number; readonly updated: number }
  }>
}["data"]

export type MemoryGetPageInput = {
  readonly id: { readonly id: string }["id"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["layer"]
}

export type MemoryGetPageOutput = {
  readonly data: {
    readonly id: string
    readonly scope: string
    readonly title: string
    readonly summary: string
    readonly body: string
    readonly sources: ReadonlyArray<{
      readonly id: string
      readonly digest: string
      readonly sessionID?: string
      readonly seq?: number
    }>
    readonly revision: string
    readonly origin: "consolidation" | "user"
    readonly status: "current" | "stale"
    readonly time: { readonly created: number; readonly updated: number }
  } | null
}["data"]

export type MemoryUpdatePageInput = {
  readonly id: { readonly id: string }["id"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["layer"]
  readonly summary: { readonly summary: string; readonly body: string; readonly expected: string }["summary"]
  readonly body: { readonly summary: string; readonly body: string; readonly expected: string }["body"]
  readonly expected: { readonly summary: string; readonly body: string; readonly expected: string }["expected"]
}

export type MemoryUpdatePageOutput = {
  readonly data: {
    readonly id: string
    readonly scope: string
    readonly title: string
    readonly summary: string
    readonly body: string
    readonly sources: ReadonlyArray<{
      readonly id: string
      readonly digest: string
      readonly sessionID?: string
      readonly seq?: number
    }>
    readonly revision: string
    readonly origin: "consolidation" | "user"
    readonly status: "current" | "stale"
    readonly time: { readonly created: number; readonly updated: number }
  }
}["data"]

export type MemoryRemovePageInput = {
  readonly id: { readonly id: string }["id"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["layer"]
}

export type MemoryRemovePageOutput = void

export type MemoryPrepareTidyInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly requestID: {
    readonly requestID: string
    readonly layer?: "project" | "user"
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens?: number
    readonly dailyTokens?: number
  }["requestID"]
  readonly layer?: {
    readonly requestID: string
    readonly layer?: "project" | "user"
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens?: number
    readonly dailyTokens?: number
  }["layer"]
  readonly model: {
    readonly requestID: string
    readonly layer?: "project" | "user"
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens?: number
    readonly dailyTokens?: number
  }["model"]
  readonly tokens?: {
    readonly requestID: string
    readonly layer?: "project" | "user"
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens?: number
    readonly dailyTokens?: number
  }["tokens"]
  readonly dailyTokens?: {
    readonly requestID: string
    readonly layer?: "project" | "user"
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens?: number
    readonly dailyTokens?: number
  }["dailyTokens"]
}

export type MemoryPrepareTidyOutput = {
  readonly data: {
    readonly id: string
    readonly requestID: string
    readonly sessionID: string
    readonly layer: "project" | "user"
    readonly directory: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
    readonly state: "active" | "completed" | "cancelled" | "failed"
    readonly budgetPause?: {
      readonly id: string
      readonly budget: "run" | "day"
      readonly utcDay: string
      readonly minimumTokens?: number
    }
    readonly resumedTokenLimit?: number
    readonly executing: boolean
    readonly usage: {
      readonly known: number
      readonly reserved: number
      readonly charged: number
      readonly unknown: number
    }
    readonly time: { readonly created: number; readonly finished: number | null }
  }
}["data"]

export type MemoryListTidyInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["layer"]
}

export type MemoryListTidyOutput = {
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly requestID: string
    readonly sessionID: string
    readonly layer: "project" | "user"
    readonly directory: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
    readonly state: "active" | "completed" | "cancelled" | "failed"
    readonly budgetPause?: {
      readonly id: string
      readonly budget: "run" | "day"
      readonly utcDay: string
      readonly minimumTokens?: number
    }
    readonly resumedTokenLimit?: number
    readonly executing: boolean
    readonly usage: {
      readonly known: number
      readonly reserved: number
      readonly charged: number
      readonly unknown: number
    }
    readonly time: { readonly created: number; readonly finished: number | null }
  }>
}["data"]

export type MemoryGetTidyInput = {
  readonly id: { readonly id: string }["id"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["layer"]
}

export type MemoryGetTidyOutput = {
  readonly data: {
    readonly id: string
    readonly requestID: string
    readonly sessionID: string
    readonly layer: "project" | "user"
    readonly directory: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
    readonly state: "active" | "completed" | "cancelled" | "failed"
    readonly budgetPause?: {
      readonly id: string
      readonly budget: "run" | "day"
      readonly utcDay: string
      readonly minimumTokens?: number
    }
    readonly resumedTokenLimit?: number
    readonly executing: boolean
    readonly usage: {
      readonly known: number
      readonly reserved: number
      readonly charged: number
      readonly unknown: number
    }
    readonly time: { readonly created: number; readonly finished: number | null }
  }
}["data"]

export type MemoryStartTidyInput = {
  readonly id: { readonly id: string }["id"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly checkpoint?: string | undefined
    readonly resumeTokens?: number | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly checkpoint?: string | undefined
    readonly resumeTokens?: number | undefined
  }["layer"]
  readonly checkpoint?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly checkpoint?: string | undefined
    readonly resumeTokens?: number | undefined
  }["checkpoint"]
  readonly resumeTokens?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly checkpoint?: string | undefined
    readonly resumeTokens?: number | undefined
  }["resumeTokens"]
}

export type MemoryStartTidyOutput = {
  readonly data: {
    readonly id: string
    readonly requestID: string
    readonly sessionID: string
    readonly layer: "project" | "user"
    readonly directory: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
    readonly state: "active" | "completed" | "cancelled" | "failed"
    readonly budgetPause?: {
      readonly id: string
      readonly budget: "run" | "day"
      readonly utcDay: string
      readonly minimumTokens?: number
    }
    readonly resumedTokenLimit?: number
    readonly executing: boolean
    readonly usage: {
      readonly known: number
      readonly reserved: number
      readonly charged: number
      readonly unknown: number
    }
    readonly time: { readonly created: number; readonly finished: number | null }
  }
}["data"]

export type MemoryCancelTidyInput = {
  readonly id: { readonly id: string }["id"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["layer"]
}

export type MemoryCancelTidyOutput = {
  readonly data: {
    readonly id: string
    readonly requestID: string
    readonly sessionID: string
    readonly layer: "project" | "user"
    readonly directory: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
    readonly state: "active" | "completed" | "cancelled" | "failed"
    readonly budgetPause?: {
      readonly id: string
      readonly budget: "run" | "day"
      readonly utcDay: string
      readonly minimumTokens?: number
    }
    readonly resumedTokenLimit?: number
    readonly executing: boolean
    readonly usage: {
      readonly known: number
      readonly reserved: number
      readonly charged: number
      readonly unknown: number
    }
    readonly time: { readonly created: number; readonly finished: number | null }
  }
}["data"]

export type MemoryRecoveryInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type MemoryRecoveryOutput = {
  readonly data: {
    readonly scope: string
    readonly legacyScope?: string
    readonly directory: string
    readonly frozen: boolean
    readonly automaticFrozen: boolean
    readonly state: "none" | "pending" | "restored" | "blank"
    readonly deleted: number
    readonly notes: ReadonlyArray<{
      readonly note: {
        readonly id: string
        readonly scope: string
        readonly kind: "practice" | "convention" | "pitfall" | "preference" | "decision"
        readonly text: string
        readonly origin: "program" | "model" | "user" | "consolidation"
        readonly status: "verified" | "unverified" | "stale"
        readonly verification?: string
        readonly sessionID?: string
        readonly seq?: number
        readonly hits: number
        readonly fileRevision?: number
        readonly files?: JsonValue
        readonly time: { readonly created: number; readonly updated: number; readonly observed: number }
      }
      readonly sourceDirectory?: string
      readonly restorable: boolean
      readonly restored: boolean
      readonly reason: string
    }>
  }
}["data"]

export type MemoryResolveRecoveryInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly decision: { readonly decision: "restore" | "blank"; readonly ids: ReadonlyArray<string> }["decision"]
  readonly ids: { readonly decision: "restore" | "blank"; readonly ids: ReadonlyArray<string> }["ids"]
}

export type MemoryResolveRecoveryOutput = {
  readonly accepted: boolean
  readonly data: {
    readonly scope: string
    readonly legacyScope?: string
    readonly directory: string
    readonly frozen: boolean
    readonly automaticFrozen: boolean
    readonly state: "none" | "pending" | "restored" | "blank"
    readonly deleted: number
    readonly notes: ReadonlyArray<{
      readonly note: {
        readonly id: string
        readonly scope: string
        readonly kind: "practice" | "convention" | "pitfall" | "preference" | "decision"
        readonly text: string
        readonly origin: "program" | "model" | "user" | "consolidation"
        readonly status: "verified" | "unverified" | "stale"
        readonly verification?: string
        readonly sessionID?: string
        readonly seq?: number
        readonly hits: number
        readonly fileRevision?: number
        readonly files?: JsonValue
        readonly time: { readonly created: number; readonly updated: number; readonly observed: number }
      }
      readonly sourceDirectory?: string
      readonly restorable: boolean
      readonly restored: boolean
      readonly reason: string
    }>
  }
}

export type MemoryListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
  }["layer"]
}

export type MemoryListOutput = {
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly scope: string
    readonly kind: "practice" | "convention" | "pitfall" | "preference" | "decision"
    readonly text: string
    readonly origin: "program" | "model" | "user" | "consolidation"
    readonly status: "verified" | "unverified" | "stale"
    readonly verification?: string
    readonly sessionID?: string
    readonly seq?: number
    readonly hits: number
    readonly fileRevision?: number
    readonly files?: JsonValue
    readonly time: { readonly created: number; readonly updated: number; readonly observed: number }
  }>
  readonly version?: string | null
}

export type MemoryCreateInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly layer?: {
    readonly layer?: "project" | "user" | undefined
    readonly kind: "practice" | "convention" | "pitfall" | "preference" | "decision"
    readonly text: string
  }["layer"]
  readonly kind: {
    readonly layer?: "project" | "user" | undefined
    readonly kind: "practice" | "convention" | "pitfall" | "preference" | "decision"
    readonly text: string
  }["kind"]
  readonly text: {
    readonly layer?: "project" | "user" | undefined
    readonly kind: "practice" | "convention" | "pitfall" | "preference" | "decision"
    readonly text: string
  }["text"]
}

export type MemoryCreateOutput = {
  readonly data: {
    readonly id: string
    readonly scope: string
    readonly kind: "practice" | "convention" | "pitfall" | "preference" | "decision"
    readonly text: string
    readonly origin: "program" | "model" | "user" | "consolidation"
    readonly status: "verified" | "unverified" | "stale"
    readonly verification?: string
    readonly sessionID?: string
    readonly seq?: number
    readonly hits: number
    readonly fileRevision?: number
    readonly files?: JsonValue
    readonly time: { readonly created: number; readonly updated: number; readonly observed: number }
  } | null
}["data"]

export type MemoryUpdateInput = {
  readonly id: { readonly id: string }["id"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["layer"]
  readonly expected?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["expected"]
  readonly text?: {
    readonly text?: string | undefined
    readonly kind?: "practice" | "convention" | "pitfall" | "preference" | "decision" | undefined
    readonly status?: "verified" | "unverified" | "stale" | undefined
  }["text"]
  readonly kind?: {
    readonly text?: string | undefined
    readonly kind?: "practice" | "convention" | "pitfall" | "preference" | "decision" | undefined
    readonly status?: "verified" | "unverified" | "stale" | undefined
  }["kind"]
  readonly status?: {
    readonly text?: string | undefined
    readonly kind?: "practice" | "convention" | "pitfall" | "preference" | "decision" | undefined
    readonly status?: "verified" | "unverified" | "stale" | undefined
  }["status"]
}

export type MemoryUpdateOutput = {
  readonly data: {
    readonly id: string
    readonly scope: string
    readonly kind: "practice" | "convention" | "pitfall" | "preference" | "decision"
    readonly text: string
    readonly origin: "program" | "model" | "user" | "consolidation"
    readonly status: "verified" | "unverified" | "stale"
    readonly verification?: string
    readonly sessionID?: string
    readonly seq?: number
    readonly hits: number
    readonly fileRevision?: number
    readonly files?: JsonValue
    readonly time: { readonly created: number; readonly updated: number; readonly observed: number }
  } | null
}["data"]

export type MemoryRemoveInput = {
  readonly id: { readonly id: string }["id"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["layer"]
  readonly expected?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["expected"]
}

export type MemoryRemoveOutput = void

export type MemoryClearInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["location"]
  readonly layer?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["layer"]
  readonly expected?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
    readonly layer?: "project" | "user" | undefined
    readonly expected?: string | undefined
  }["expected"]
}

export type MemoryClearOutput = void

export type MemoryRefreshContextInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type MemoryRefreshContextOutput = { readonly accepted: boolean }

export type ServerMemoryAutomaticGetAutomaticInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ServerMemoryAutomaticGetAutomaticOutput = {
  readonly data: {
    readonly directory: string
    readonly generation: string
    readonly enabled: boolean
    readonly countVerified?: boolean
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
    readonly currentRun: string | null
    readonly confirmedAt: number
  } | null
}["data"]

export type ServerMemoryAutomaticConfirmAutomaticInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly requestID: {
    readonly requestID: string
    readonly expected?: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
  }["requestID"]
  readonly expected?: {
    readonly requestID: string
    readonly expected?: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
  }["expected"]
  readonly model: {
    readonly requestID: string
    readonly expected?: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
  }["model"]
  readonly tokens: {
    readonly requestID: string
    readonly expected?: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
  }["tokens"]
  readonly dailyTokens: {
    readonly requestID: string
    readonly expected?: string
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
  }["dailyTokens"]
}

export type ServerMemoryAutomaticConfirmAutomaticOutput = {
  readonly data: {
    readonly directory: string
    readonly generation: string
    readonly enabled: boolean
    readonly countVerified?: boolean
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
    readonly currentRun: string | null
    readonly confirmedAt: number
  }
}["data"]

export type ServerMemoryAutomaticDisableAutomaticInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly expected: { readonly expected: string }["expected"]
}

export type ServerMemoryAutomaticDisableAutomaticOutput = {
  readonly data: {
    readonly directory: string
    readonly generation: string
    readonly enabled: boolean
    readonly countVerified?: boolean
    readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly tokens: number
    readonly dailyTokens: number
    readonly currentRun: string | null
    readonly confirmedAt: number
  }
}["data"]

export type EventsSubscribeOutput = ZaovraEventEncoded

export type PtysListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type PtysListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly title: string
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly cwd: string
    readonly status: "running" | "exited"
    readonly pid: number
    readonly exitCode?: number
  }>
}

export type PtysCreateInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly command?: {
    readonly command?: string
    readonly args?: ReadonlyArray<string>
    readonly cwd?: string
    readonly title?: string
    readonly env?: { readonly [x: string]: string }
  }["command"]
  readonly args?: {
    readonly command?: string
    readonly args?: ReadonlyArray<string>
    readonly cwd?: string
    readonly title?: string
    readonly env?: { readonly [x: string]: string }
  }["args"]
  readonly cwd?: {
    readonly command?: string
    readonly args?: ReadonlyArray<string>
    readonly cwd?: string
    readonly title?: string
    readonly env?: { readonly [x: string]: string }
  }["cwd"]
  readonly title?: {
    readonly command?: string
    readonly args?: ReadonlyArray<string>
    readonly cwd?: string
    readonly title?: string
    readonly env?: { readonly [x: string]: string }
  }["title"]
  readonly env?: {
    readonly command?: string
    readonly args?: ReadonlyArray<string>
    readonly cwd?: string
    readonly title?: string
    readonly env?: { readonly [x: string]: string }
  }["env"]
}

export type PtysCreateOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly id: string
    readonly title: string
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly cwd: string
    readonly status: "running" | "exited"
    readonly pid: number
    readonly exitCode?: number
  }
}

export type PtysGetInput = {
  readonly ptyID: { readonly ptyID: string }["ptyID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type PtysGetOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly id: string
    readonly title: string
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly cwd: string
    readonly status: "running" | "exited"
    readonly pid: number
    readonly exitCode?: number
  }
}

export type PtysUpdateInput = {
  readonly ptyID: { readonly ptyID: string }["ptyID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly title?: {
    readonly title?: string
    readonly size?: { readonly rows: number; readonly cols: number }
  }["title"]
  readonly size?: { readonly title?: string; readonly size?: { readonly rows: number; readonly cols: number } }["size"]
}

export type PtysUpdateOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: {
    readonly id: string
    readonly title: string
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly cwd: string
    readonly status: "running" | "exited"
    readonly pid: number
    readonly exitCode?: number
  }
}

export type PtysRemoveInput = {
  readonly ptyID: { readonly ptyID: string }["ptyID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type PtysRemoveOutput = void

export type QuestionsListRequestsInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type QuestionsListRequestsOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly sessionID: string
    readonly questions: ReadonlyArray<{
      readonly question: string
      readonly header: string
      readonly options: ReadonlyArray<{ readonly label: string; readonly description: string }>
      readonly multiple?: boolean
      readonly custom?: boolean
    }>
    readonly tool?: { readonly messageID: string; readonly callID: string }
  }>
}

export type QuestionsListInput = { readonly sessionID: { readonly sessionID: string }["sessionID"] }

export type QuestionsListOutput = {
  readonly data: ReadonlyArray<{
    readonly id: string
    readonly sessionID: string
    readonly questions: ReadonlyArray<{
      readonly question: string
      readonly header: string
      readonly options: ReadonlyArray<{ readonly label: string; readonly description: string }>
      readonly multiple?: boolean
      readonly custom?: boolean
    }>
    readonly tool?: { readonly messageID: string; readonly callID: string }
  }>
}["data"]

export type QuestionsReplyInput = {
  readonly sessionID: { readonly sessionID: string; readonly requestID: string }["sessionID"]
  readonly requestID: { readonly sessionID: string; readonly requestID: string }["requestID"]
  readonly answers: { readonly answers: ReadonlyArray<ReadonlyArray<string>> }["answers"]
}

export type QuestionsReplyOutput = void

export type QuestionsRejectInput = {
  readonly sessionID: { readonly sessionID: string; readonly requestID: string }["sessionID"]
  readonly requestID: { readonly sessionID: string; readonly requestID: string }["requestID"]
  readonly reason?: { readonly reason?: "unavailable" | undefined }["reason"]
}

export type QuestionsRejectOutput = void

export type ReferencesListInput = {
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ReferencesListOutput = {
  readonly location: {
    readonly directory: string
    readonly workspaceID?: string
    readonly project: { readonly id: string; readonly directory: string }
  }
  readonly data: ReadonlyArray<{
    readonly name: string
    readonly path: string
    readonly description?: string
    readonly hidden?: boolean
    readonly source:
      | { readonly type: "local"; readonly path: string; readonly description?: string; readonly hidden?: boolean }
      | {
          readonly type: "git"
          readonly repository: string
          readonly branch?: string
          readonly description?: string
          readonly hidden?: boolean
        }
  }>
}

export type ProjectCopiesCreateInput = {
  readonly projectID: { readonly projectID: string }["projectID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly strategy: { readonly strategy: string; readonly directory: string; readonly name?: string }["strategy"]
  readonly directory: { readonly strategy: string; readonly directory: string; readonly name?: string }["directory"]
  readonly name?: { readonly strategy: string; readonly directory: string; readonly name?: string }["name"]
}

export type ProjectCopiesCreateOutput = { readonly directory: string }

export type ProjectCopiesRemoveInput = {
  readonly projectID: { readonly projectID: string }["projectID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
  readonly directory: { readonly directory: string; readonly force: boolean }["directory"]
  readonly force: { readonly directory: string; readonly force: boolean }["force"]
}

export type ProjectCopiesRemoveOutput = void

export type ProjectCopiesRefreshInput = {
  readonly projectID: { readonly projectID: string }["projectID"]
  readonly location?: {
    readonly location?: { readonly directory?: string | undefined; readonly workspace?: string | undefined } | undefined
  }["location"]
}

export type ProjectCopiesRefreshOutput = void
