import type {
  HealthGetOutput,
  LocationGetInput,
  LocationGetOutput,
  AgentsListInput,
  AgentsListOutput,
  SessionsListInput,
  SessionsListOutput,
  SessionsCreateInput,
  SessionsCreateOutput,
  SessionsUsageInput,
  SessionsUsageOutput,
  SessionsActiveOutput,
  SessionsExecutionOutput,
  SessionsScreenshotInput,
  SessionsScreenshotOutput,
  SessionsGetInput,
  SessionsGetOutput,
  SessionsSwitchAgentInput,
  SessionsSwitchAgentOutput,
  SessionsSwitchModelInput,
  SessionsSwitchModelOutput,
  SessionsPromptInput,
  SessionsPromptOutput,
  SessionsPendingInputsInput,
  SessionsPendingInputsOutput,
  SessionsTurnDiffInput,
  SessionsTurnDiffOutput,
  SessionsCancelInputInput,
  SessionsCancelInputOutput,
  SessionsShellInput,
  SessionsShellOutput,
  SessionsTodosInput,
  SessionsTodosOutput,
  SessionsCompactInput,
  SessionsCompactOutput,
  SessionsWaitInput,
  SessionsWaitOutput,
  SessionsPlanInput,
  SessionsPlanOutput,
  SessionsStageInput,
  SessionsStageOutput,
  SessionsClearInput,
  SessionsClearOutput,
  SessionsCommitInput,
  SessionsCommitOutput,
  SessionsContextInput,
  SessionsContextOutput,
  SessionsHistoryInput,
  SessionsHistoryOutput,
  SessionsEventsInput,
  SessionsEventsOutput,
  SessionsRecoverInput,
  SessionsRecoverOutput,
  SessionsBudgetInput,
  SessionsBudgetOutput,
  SessionsOutcomeInput,
  SessionsOutcomeOutput,
  SessionsInterruptInput,
  SessionsInterruptOutput,
  SessionsMessageInput,
  SessionsMessageOutput,
  SessionsUpdateInput,
  SessionsUpdateOutput,
  SessionsRemoveInput,
  SessionsRemoveOutput,
  WorkMergeReviewInput,
  WorkMergeReviewOutput,
  WorkMergeDecideInput,
  WorkMergeDecideOutput,
  WorkListOutput,
  WorkCreateInput,
  WorkCreateOutput,
  WorkActiveOutput,
  WorkArtifactsOutput,
  WorkArtifactCollectInput,
  WorkArtifactCollectOutput,
  WorkGetInput,
  WorkGetOutput,
  WorkExpandInput,
  WorkExpandOutput,
  WorkReplanInput,
  WorkReplanOutput,
  WorkResumeInput,
  WorkResumeOutput,
  WorkPauseInput,
  WorkPauseOutput,
  WorkCancelInput,
  WorkCancelOutput,
  WorkResolveUnknownInput,
  WorkResolveUnknownOutput,
  WorkResolveMemoryInput,
  WorkResolveMemoryOutput,
  WorkUpdateMemoryInput,
  WorkUpdateMemoryOutput,
  WorkDeleteMemoryInput,
  WorkDeleteMemoryOutput,
  MessagesListInput,
  MessagesListOutput,
  ModelsListInput,
  ModelsListOutput,
  ProvidersListInput,
  ProvidersListOutput,
  ProvidersGetInput,
  ProvidersGetOutput,
  ProvidersModelsInput,
  ProvidersModelsOutput,
  IntegrationsListInput,
  IntegrationsListOutput,
  IntegrationsGetInput,
  IntegrationsGetOutput,
  IntegrationsConnectKeyInput,
  IntegrationsConnectKeyOutput,
  IntegrationsConnectOauthInput,
  IntegrationsConnectOauthOutput,
  IntegrationsAttemptStatusInput,
  IntegrationsAttemptStatusOutput,
  IntegrationsAttemptCompleteInput,
  IntegrationsAttemptCompleteOutput,
  IntegrationsAttemptCancelInput,
  IntegrationsAttemptCancelOutput,
  CredentialsUpdateInput,
  CredentialsUpdateOutput,
  CredentialsRemoveInput,
  CredentialsRemoveOutput,
  McpStatusInput,
  McpStatusOutput,
  McpResourcesInput,
  McpResourcesOutput,
  McpConnectInput,
  McpConnectOutput,
  McpDisconnectInput,
  McpDisconnectOutput,
  ServerCustomizationListInput,
  ServerCustomizationListOutput,
  ServerCustomizationSaveMCPInput,
  ServerCustomizationSaveMCPOutput,
  ServerCustomizationRemoveMCPInput,
  ServerCustomizationRemoveMCPOutput,
  ServerCustomizationToggleMCPInput,
  ServerCustomizationToggleMCPOutput,
  ServerCustomizationToggleSkillInput,
  ServerCustomizationToggleSkillOutput,
  PermissionsListRequestsInput,
  PermissionsListRequestsOutput,
  PermissionsListSavedInput,
  PermissionsListSavedOutput,
  PermissionsRemoveSavedInput,
  PermissionsRemoveSavedOutput,
  PermissionsCreateInput,
  PermissionsCreateOutput,
  PermissionsListInput,
  PermissionsListOutput,
  PermissionsGetInput,
  PermissionsGetOutput,
  PermissionsReplyInput,
  PermissionsReplyOutput,
  FilesListInput,
  FilesListOutput,
  FilesFindInput,
  FilesFindOutput,
  CommandsListInput,
  CommandsListOutput,
  CommandsRenderInput,
  CommandsRenderOutput,
  SkillsListInput,
  SkillsListOutput,
  MemoryListPagesInput,
  MemoryListPagesOutput,
  MemoryGetPageInput,
  MemoryGetPageOutput,
  MemoryUpdatePageInput,
  MemoryUpdatePageOutput,
  MemoryRemovePageInput,
  MemoryRemovePageOutput,
  MemoryPrepareTidyInput,
  MemoryPrepareTidyOutput,
  MemoryListTidyInput,
  MemoryListTidyOutput,
  MemoryGetTidyInput,
  MemoryGetTidyOutput,
  MemoryStartTidyInput,
  MemoryStartTidyOutput,
  MemoryCancelTidyInput,
  MemoryCancelTidyOutput,
  MemoryRecoveryInput,
  MemoryRecoveryOutput,
  MemoryResolveRecoveryInput,
  MemoryResolveRecoveryOutput,
  MemoryListInput,
  MemoryListOutput,
  MemoryCreateInput,
  MemoryCreateOutput,
  MemoryUpdateInput,
  MemoryUpdateOutput,
  MemoryRemoveInput,
  MemoryRemoveOutput,
  MemoryClearInput,
  MemoryClearOutput,
  MemoryRefreshContextInput,
  MemoryRefreshContextOutput,
  ServerMemoryAutomaticGetAutomaticInput,
  ServerMemoryAutomaticGetAutomaticOutput,
  ServerMemoryAutomaticConfirmAutomaticInput,
  ServerMemoryAutomaticConfirmAutomaticOutput,
  ServerMemoryAutomaticDisableAutomaticInput,
  ServerMemoryAutomaticDisableAutomaticOutput,
  EventsSubscribeOutput,
  PtysListInput,
  PtysListOutput,
  PtysCreateInput,
  PtysCreateOutput,
  PtysGetInput,
  PtysGetOutput,
  PtysUpdateInput,
  PtysUpdateOutput,
  PtysRemoveInput,
  PtysRemoveOutput,
  QuestionsListRequestsInput,
  QuestionsListRequestsOutput,
  QuestionsListInput,
  QuestionsListOutput,
  QuestionsReplyInput,
  QuestionsReplyOutput,
  QuestionsRejectInput,
  QuestionsRejectOutput,
  ReferencesListInput,
  ReferencesListOutput,
  ProjectCopiesCreateInput,
  ProjectCopiesCreateOutput,
  ProjectCopiesRemoveInput,
  ProjectCopiesRemoveOutput,
  ProjectCopiesRefreshInput,
  ProjectCopiesRefreshOutput,
} from "./types"
import { ClientError } from "./client-error"

export interface ClientOptions {
  readonly baseUrl: string
  readonly fetch?: typeof globalThis.fetch
  readonly headers?: HeadersInit
}

export interface RequestOptions {
  readonly signal?: AbortSignal
  readonly headers?: HeadersInit
}

interface RequestDescriptor {
  readonly method: string
  readonly path: string
  readonly query?: Record<string, unknown>
  readonly headers?: Record<string, unknown>
  readonly body?: unknown
  readonly successStatus: number
  readonly declaredStatuses: ReadonlyArray<number>
  readonly empty: boolean
}

export function make(options: ClientOptions) {
  const fetch = options.fetch ?? globalThis.fetch

  const prepare = (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
    const url = new URL(descriptor.path, options.baseUrl)
    for (const [key, value] of Object.entries(descriptor.query ?? {})) appendQuery(url.searchParams, key, value)
    const headers = new Headers(options.headers)
    for (const [key, value] of Object.entries(descriptor.headers ?? {})) {
      if (value !== undefined && value !== null) headers.set(key, String(value))
    }
    for (const [key, value] of new Headers(requestOptions?.headers)) headers.set(key, value)
    if (descriptor.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json")
    return {
      url,
      init: {
        method: descriptor.method,
        signal: requestOptions?.signal,
        headers,
        body: descriptor.body === undefined ? undefined : JSON.stringify(descriptor.body),
      } satisfies RequestInit,
    }
  }

  const execute = async (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
    try {
      const prepared = prepare(descriptor, requestOptions)
      return await fetch(prepared.url, prepared.init)
    } catch (cause) {
      throw new ClientError("Transport", { cause })
    }
  }

  const responseError = async (response: Response, descriptor: RequestDescriptor): Promise<never> => {
    if (descriptor.declaredStatuses.includes(response.status)) throw await json(response)
    try {
      await response.body?.cancel()
    } catch {}
    throw new ClientError("UnexpectedStatus", { cause: { status: response.status } })
  }

  const request = async <A>(descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<A> => {
    const response = await execute(descriptor, requestOptions)
    if (response.status !== descriptor.successStatus) return responseError(response, descriptor)
    if (descriptor.empty) {
      try {
        await response.body?.cancel()
      } catch {}
      return undefined as A
    }
    return (await json(response)) as A
  }

  const sse = <A>(descriptor: RequestDescriptor, requestOptions?: RequestOptions): AsyncIterable<A> => ({
    async *[Symbol.asyncIterator]() {
      const response = await execute(descriptor, requestOptions)
      if (response.status !== descriptor.successStatus) await responseError(response, descriptor)
      if (!isContentType(response, "text/event-stream")) {
        try {
          await response.body?.cancel()
        } catch {}
        throw new ClientError("UnsupportedContentType")
      }
      if (response.body === null) throw new ClientError("MalformedResponse")
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      try {
        while (true) {
          let next
          try {
            next = await reader.read()
          } catch (cause) {
            throw new ClientError("Transport", { cause })
          }
          buffer += decoder.decode(next.value, { stream: !next.done })
          if (buffer.length > 1_048_576) throw new ClientError("MalformedResponse")
          const trailingCarriageReturn = !next.done && buffer.endsWith("\r")
          if (trailingCarriageReturn) buffer = buffer.slice(0, -1)
          buffer = buffer.replaceAll("\r\n", "\n").replaceAll("\r", "\n")
          if (trailingCarriageReturn) buffer += "\r"
          if (next.done && buffer !== "") buffer += "\n\n"
          let boundary = buffer.indexOf("\n\n")
          while (boundary >= 0) {
            const block = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            const data = block
              .split("\n")
              .flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trimStart()] : []))
              .join("\n")
            if (data !== "") {
              try {
                yield JSON.parse(data) as A
              } catch (cause) {
                throw new ClientError("MalformedResponse", { cause })
              }
            }
            boundary = buffer.indexOf("\n\n")
          }
          if (next.done) return
        }
      } finally {
        try {
          await reader.cancel()
        } catch {}
        reader.releaseLock()
      }
    },
  })

  return {
    health: {
      get: (requestOptions?: RequestOptions) =>
        request<HealthGetOutput>(
          { method: "GET", path: `/api/health`, successStatus: 200, declaredStatuses: [401, 400], empty: false },
          requestOptions,
        ),
    },
    location: {
      get: (input?: LocationGetInput, requestOptions?: RequestOptions) =>
        request<LocationGetOutput>(
          {
            method: "GET",
            path: `/api/location`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
    },
    agents: {
      list: (input?: AgentsListInput, requestOptions?: RequestOptions) =>
        request<AgentsListOutput>(
          {
            method: "GET",
            path: `/api/agent`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
    },
    sessions: {
      list: (input?: SessionsListInput, requestOptions?: RequestOptions) =>
        request<SessionsListOutput>(
          {
            method: "GET",
            path: `/api/session`,
            query: {
              workspace: input?.["workspace"],
              limit: input?.["limit"],
              order: input?.["order"],
              search: input?.["search"],
              roots: input?.["roots"],
              directory: input?.["directory"],
              project: input?.["project"],
              subpath: input?.["subpath"],
              cursor: input?.["cursor"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
      create: (input?: SessionsCreateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsCreateOutput }>(
          {
            method: "POST",
            path: `/api/session`,
            body: {
              id: input?.["id"],
              agent: input?.["agent"],
              model: input?.["model"],
              location: input?.["location"],
              budgetMode: input?.["budgetMode"],
              budget: input?.["budget"],
            },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      usage: (input?: SessionsUsageInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsUsageOutput }>(
          {
            method: "GET",
            path: `/api/usage`,
            query: { sessionID: input?.["sessionID"], memoryTidy: input?.["memoryTidy"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      active: (requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsActiveOutput }>(
          {
            method: "GET",
            path: `/api/session/active`,
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      execution: (requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsExecutionOutput }>(
          {
            method: "GET",
            path: `/api/session/execution`,
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      screenshot: (input: SessionsScreenshotInput, requestOptions?: RequestOptions) =>
        request<SessionsScreenshotOutput>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/screenshot/${encodeURIComponent(input.reference)}`,
            successStatus: 200,
            declaredStatuses: [400, 404, 401],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: SessionsGetInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsGetOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      switchAgent: (input: SessionsSwitchAgentInput, requestOptions?: RequestOptions) =>
        request<SessionsSwitchAgentOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/agent`,
            body: { agent: input["agent"] },
            successStatus: 204,
            declaredStatuses: [404, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
      switchModel: (input: SessionsSwitchModelInput, requestOptions?: RequestOptions) =>
        request<SessionsSwitchModelOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/model`,
            body: { model: input["model"] },
            successStatus: 204,
            declaredStatuses: [404, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
      prompt: (input: SessionsPromptInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsPromptOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/prompt`,
            body: { id: input["id"], prompt: input["prompt"], delivery: input["delivery"], resume: input["resume"] },
            successStatus: 200,
            declaredStatuses: [409, 404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      pendingInputs: (input: SessionsPendingInputsInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsPendingInputsOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/input/pending`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      turnDiff: (input: SessionsTurnDiffInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsTurnDiffOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/message/${encodeURIComponent(input.messageID)}/diff`,
            successStatus: 200,
            declaredStatuses: [404, 503, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      cancelInput: (input: SessionsCancelInputInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsCancelInputOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/input/${encodeURIComponent(input.messageID)}/cancel`,
            query: { ifMissing: input["ifMissing"] },
            successStatus: 200,
            declaredStatuses: [404, 409, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      shell: (input: SessionsShellInput, requestOptions?: RequestOptions) =>
        request<SessionsShellOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/shell`,
            body: { id: input["id"], command: input["command"], resume: input["resume"] },
            successStatus: 204,
            declaredStatuses: [404, 503, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
      todos: (input: SessionsTodosInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsTodosOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/todo`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      compact: (input: SessionsCompactInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsCompactOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/compact`,
            successStatus: 200,
            declaredStatuses: [404, 503, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      wait: (input: SessionsWaitInput, requestOptions?: RequestOptions) =>
        request<SessionsWaitOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/wait`,
            successStatus: 204,
            declaredStatuses: [404, 503, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
      plan: (input: SessionsPlanInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsPlanOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/revert/plan/${encodeURIComponent(input.messageID)}`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      stage: (input: SessionsStageInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsStageOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/revert/stage`,
            body: { messageID: input["messageID"], files: input["files"], planToken: input["planToken"] },
            successStatus: 200,
            declaredStatuses: [404, 409, 500, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      clear: (input: SessionsClearInput, requestOptions?: RequestOptions) =>
        request<SessionsClearOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/revert/clear`,
            successStatus: 204,
            declaredStatuses: [404, 500, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
      commit: (input: SessionsCommitInput, requestOptions?: RequestOptions) =>
        request<SessionsCommitOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/revert/commit`,
            successStatus: 204,
            declaredStatuses: [404, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
      context: (input: SessionsContextInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsContextOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/context`,
            successStatus: 200,
            declaredStatuses: [404, 500, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      history: (input: SessionsHistoryInput, requestOptions?: RequestOptions) =>
        request<SessionsHistoryOutput>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/history`,
            query: { limit: input["limit"], after: input["after"] },
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ),
      events: (input: SessionsEventsInput, requestOptions?: RequestOptions): AsyncIterable<SessionsEventsOutput> =>
        sse<SessionsEventsOutput>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/event`,
            query: { after: input["after"] },
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ),
      recover: (input: SessionsRecoverInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsRecoverOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/recover`,
            body: { messageID: input["messageID"], action: input["action"] },
            successStatus: 200,
            declaredStatuses: [404, 409, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      budget: (input: SessionsBudgetInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsBudgetOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/budget`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      outcome: (input: SessionsOutcomeInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsOutcomeOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/outcome`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      interrupt: (input: SessionsInterruptInput, requestOptions?: RequestOptions) =>
        request<SessionsInterruptOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/interrupt`,
            successStatus: 204,
            declaredStatuses: [404, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
      message: (input: SessionsMessageInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsMessageOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/message/${encodeURIComponent(input.messageID)}`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      update: (input: SessionsUpdateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionsUpdateOutput }>(
          {
            method: "PATCH",
            path: `/api/session/${encodeURIComponent(input.sessionID)}`,
            body: { title: input["title"], archived: input["archived"], budget: input["budget"] },
            successStatus: 200,
            declaredStatuses: [404, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      remove: (input: SessionsRemoveInput, requestOptions?: RequestOptions) =>
        request<SessionsRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/session/${encodeURIComponent(input.sessionID)}`,
            successStatus: 204,
            declaredStatuses: [404, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
    },
    work: {
      mergeReview: (input: WorkMergeReviewInput, requestOptions?: RequestOptions) =>
        request<WorkMergeReviewOutput>(
          {
            method: "GET",
            path: `/api/work/${encodeURIComponent(input.goalID)}/merge/${encodeURIComponent(input.taskID)}`,
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ),
      mergeDecide: (input: WorkMergeDecideInput, requestOptions?: RequestOptions) =>
        request<WorkMergeDecideOutput>(
          {
            method: "POST",
            path: `/api/work/${encodeURIComponent(input.goalID)}/merge/${encodeURIComponent(input.taskID)}`,
            body: { token: input["token"], approved: input["approved"] },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
      list: (requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkListOutput }>(
          { method: "GET", path: `/api/work`, successStatus: 200, declaredStatuses: [401, 400], empty: false },
          requestOptions,
        ).then((value) => value.data),
      create: (input: WorkCreateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkCreateOutput }>(
          {
            method: "POST",
            path: `/api/work`,
            body: {
              id: input["id"],
              location: input["location"],
              objective: input["objective"],
              acceptanceCriteria: input["acceptanceCriteria"],
              budget: input["budget"],
              planning: input["planning"],
              tasks: input["tasks"],
            },
            successStatus: 200,
            declaredStatuses: [409, 404, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      active: (requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkActiveOutput }>(
          { method: "GET", path: `/api/work/active`, successStatus: 200, declaredStatuses: [401, 400], empty: false },
          requestOptions,
        ).then((value) => value.data),
      artifacts: (requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkArtifactsOutput }>(
          {
            method: "GET",
            path: `/api/work/artifacts`,
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      artifactCollect: (input: WorkArtifactCollectInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkArtifactCollectOutput }>(
          {
            method: "POST",
            path: `/api/work/artifacts/collect`,
            body: { minimumAgeMs: input["minimumAgeMs"], dryRun: input["dryRun"], limit: input["limit"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      get: (input: WorkGetInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkGetOutput }>(
          {
            method: "GET",
            path: `/api/work/${encodeURIComponent(input.goalID)}`,
            successStatus: 200,
            declaredStatuses: [404, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      expand: (input: WorkExpandInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkExpandOutput }>(
          {
            method: "POST",
            path: `/api/work/${encodeURIComponent(input.goalID)}/tasks`,
            body: { tasks: input["tasks"] },
            successStatus: 200,
            declaredStatuses: [409, 404, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      replan: (input: WorkReplanInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkReplanOutput }>(
          {
            method: "POST",
            path: `/api/work/${encodeURIComponent(input.goalID)}/replan`,
            body: { taskID: input["taskID"], reason: input["reason"] },
            successStatus: 200,
            declaredStatuses: [409, 404, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      resume: (input: WorkResumeInput, requestOptions?: RequestOptions) =>
        request<WorkResumeOutput>(
          {
            method: "POST",
            path: `/api/work/${encodeURIComponent(input.goalID)}/resume`,
            successStatus: 204,
            declaredStatuses: [404, 409, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
      pause: (input: WorkPauseInput, requestOptions?: RequestOptions) =>
        request<WorkPauseOutput>(
          {
            method: "POST",
            path: `/api/work/${encodeURIComponent(input.goalID)}/pause`,
            successStatus: 204,
            declaredStatuses: [404, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
      cancel: (input: WorkCancelInput, requestOptions?: RequestOptions) =>
        request<WorkCancelOutput>(
          {
            method: "POST",
            path: `/api/work/${encodeURIComponent(input.goalID)}/cancel`,
            body: { reason: input["reason"] },
            successStatus: 204,
            declaredStatuses: [404, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
      resolveUnknown: (input: WorkResolveUnknownInput, requestOptions?: RequestOptions) =>
        request<WorkResolveUnknownOutput>(
          {
            method: "POST",
            path: `/api/work/${encodeURIComponent(input.goalID)}/attempt/${encodeURIComponent(input.attemptID)}/resolve`,
            body: { resolution: input["resolution"], reason: input["reason"] },
            successStatus: 204,
            declaredStatuses: [404, 409, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
      resolveMemory: (input: WorkResolveMemoryInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkResolveMemoryOutput }>(
          {
            method: "POST",
            path: `/api/work/${encodeURIComponent(input.goalID)}/memory/resolve`,
            body: {
              key: input["key"],
              handoffID: input["handoffID"],
              itemDigest: input["itemDigest"],
              reason: input["reason"],
            },
            successStatus: 200,
            declaredStatuses: [404, 409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      updateMemory: (input: WorkUpdateMemoryInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkUpdateMemoryOutput }>(
          {
            method: "PATCH",
            path: `/api/work/${encodeURIComponent(input.goalID)}/memory/${encodeURIComponent(input.key)}`,
            body: { kind: input["kind"], text: input["text"], reference: input["reference"], reason: input["reason"] },
            successStatus: 200,
            declaredStatuses: [404, 409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      deleteMemory: (input: WorkDeleteMemoryInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: WorkDeleteMemoryOutput }>(
          {
            method: "DELETE",
            path: `/api/work/${encodeURIComponent(input.goalID)}/memory/${encodeURIComponent(input.key)}`,
            successStatus: 200,
            declaredStatuses: [404, 409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
    },
    messages: {
      list: (input: MessagesListInput, requestOptions?: RequestOptions) =>
        request<MessagesListOutput>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/message`,
            query: {
              limit: input["limit"],
              order: input["order"],
              boundary: input["boundary"],
              cursor: input["cursor"],
            },
            successStatus: 200,
            declaredStatuses: [400, 404, 500, 401],
            empty: false,
          },
          requestOptions,
        ),
    },
    models: {
      list: (input?: ModelsListInput, requestOptions?: RequestOptions) =>
        request<ModelsListOutput>(
          {
            method: "GET",
            path: `/api/model`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [503, 401, 400],
            empty: false,
          },
          requestOptions,
        ),
    },
    providers: {
      list: (input?: ProvidersListInput, requestOptions?: RequestOptions) =>
        request<ProvidersListOutput>(
          {
            method: "GET",
            path: `/api/provider`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [503, 401, 400],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: ProvidersGetInput, requestOptions?: RequestOptions) =>
        request<ProvidersGetOutput>(
          {
            method: "GET",
            path: `/api/provider/${encodeURIComponent(input.providerID)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [404, 503, 401, 400],
            empty: false,
          },
          requestOptions,
        ),
      models: (input: ProvidersModelsInput, requestOptions?: RequestOptions) =>
        request<ProvidersModelsOutput>(
          {
            method: "GET",
            path: `/api/provider/${encodeURIComponent(input.providerID)}/models`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [404, 503, 401, 400],
            empty: false,
          },
          requestOptions,
        ),
    },
    integrations: {
      list: (input?: IntegrationsListInput, requestOptions?: RequestOptions) =>
        request<IntegrationsListOutput>(
          {
            method: "GET",
            path: `/api/integration`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: IntegrationsGetInput, requestOptions?: RequestOptions) =>
        request<IntegrationsGetOutput>(
          {
            method: "GET",
            path: `/api/integration/${encodeURIComponent(input.integrationID)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      connectKey: (input: IntegrationsConnectKeyInput, requestOptions?: RequestOptions) =>
        request<IntegrationsConnectKeyOutput>(
          {
            method: "POST",
            path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/key`,
            query: { location: input["location"] },
            body: { key: input["key"], inputs: input["inputs"], label: input["label"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      connectOauth: (input: IntegrationsConnectOauthInput, requestOptions?: RequestOptions) =>
        request<IntegrationsConnectOauthOutput>(
          {
            method: "POST",
            path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/oauth`,
            query: { location: input["location"] },
            body: { methodID: input["methodID"], inputs: input["inputs"], label: input["label"] },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
      attemptStatus: (input: IntegrationsAttemptStatusInput, requestOptions?: RequestOptions) =>
        request<IntegrationsAttemptStatusOutput>(
          {
            method: "GET",
            path: `/api/integration/attempt/${encodeURIComponent(input.attemptID)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      attemptComplete: (input: IntegrationsAttemptCompleteInput, requestOptions?: RequestOptions) =>
        request<IntegrationsAttemptCompleteOutput>(
          {
            method: "POST",
            path: `/api/integration/attempt/${encodeURIComponent(input.attemptID)}/complete`,
            query: { location: input["location"] },
            body: { code: input["code"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      attemptCancel: (input: IntegrationsAttemptCancelInput, requestOptions?: RequestOptions) =>
        request<IntegrationsAttemptCancelOutput>(
          {
            method: "DELETE",
            path: `/api/integration/attempt/${encodeURIComponent(input.attemptID)}`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [401, 400],
            empty: true,
          },
          requestOptions,
        ),
    },
    credentials: {
      update: (input: CredentialsUpdateInput, requestOptions?: RequestOptions) =>
        request<CredentialsUpdateOutput>(
          {
            method: "PATCH",
            path: `/api/credential/${encodeURIComponent(input.credentialID)}`,
            query: { location: input["location"] },
            body: { label: input["label"] },
            successStatus: 204,
            declaredStatuses: [401, 400],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: CredentialsRemoveInput, requestOptions?: RequestOptions) =>
        request<CredentialsRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/credential/${encodeURIComponent(input.credentialID)}`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [401, 400],
            empty: true,
          },
          requestOptions,
        ),
    },
    mcp: {
      status: (input?: McpStatusInput, requestOptions?: RequestOptions) =>
        request<McpStatusOutput>(
          {
            method: "GET",
            path: `/api/mcp`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      resources: (input?: McpResourcesInput, requestOptions?: RequestOptions) =>
        request<McpResourcesOutput>(
          {
            method: "GET",
            path: `/api/mcp/resources`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      connect: (input: McpConnectInput, requestOptions?: RequestOptions) =>
        request<McpConnectOutput>(
          {
            method: "POST",
            path: `/api/mcp/${encodeURIComponent(input.name)}/connect`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      disconnect: (input: McpDisconnectInput, requestOptions?: RequestOptions) =>
        request<McpDisconnectOutput>(
          {
            method: "POST",
            path: `/api/mcp/${encodeURIComponent(input.name)}/disconnect`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
    },
    "server.customization": {
      list: (input?: ServerCustomizationListInput, requestOptions?: RequestOptions) =>
        request<ServerCustomizationListOutput>(
          {
            method: "GET",
            path: `/api/customization`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      saveMCP: (input: ServerCustomizationSaveMCPInput, requestOptions?: RequestOptions) =>
        request<ServerCustomizationSaveMCPOutput>(
          {
            method: "PUT",
            path: `/api/customization/mcp/${encodeURIComponent(input.name)}`,
            query: { location: input["location"] },
            body: { config: input["config"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      removeMCP: (input: ServerCustomizationRemoveMCPInput, requestOptions?: RequestOptions) =>
        request<ServerCustomizationRemoveMCPOutput>(
          {
            method: "DELETE",
            path: `/api/customization/mcp/${encodeURIComponent(input.name)}`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      toggleMCP: (input: ServerCustomizationToggleMCPInput, requestOptions?: RequestOptions) =>
        request<ServerCustomizationToggleMCPOutput>(
          {
            method: "PUT",
            path: `/api/customization/mcp/${encodeURIComponent(input.name)}/enabled`,
            query: { location: input["location"] },
            body: { enabled: input["enabled"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      toggleSkill: (input: ServerCustomizationToggleSkillInput, requestOptions?: RequestOptions) =>
        request<ServerCustomizationToggleSkillOutput>(
          {
            method: "PUT",
            path: `/api/customization/skill/${encodeURIComponent(input.name)}/enabled`,
            query: { location: input["location"] },
            body: { enabled: input["enabled"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
    },
    permissions: {
      listRequests: (input?: PermissionsListRequestsInput, requestOptions?: RequestOptions) =>
        request<PermissionsListRequestsOutput>(
          {
            method: "GET",
            path: `/api/permission/request`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      listSaved: (input?: PermissionsListSavedInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: PermissionsListSavedOutput }>(
          {
            method: "GET",
            path: `/api/permission/saved`,
            query: { projectID: input?.["projectID"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      removeSaved: (input: PermissionsRemoveSavedInput, requestOptions?: RequestOptions) =>
        request<PermissionsRemoveSavedOutput>(
          {
            method: "DELETE",
            path: `/api/permission/saved/${encodeURIComponent(input.id)}`,
            successStatus: 204,
            declaredStatuses: [401, 400],
            empty: true,
          },
          requestOptions,
        ),
      create: (input: PermissionsCreateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: PermissionsCreateOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/permission`,
            body: {
              id: input["id"],
              action: input["action"],
              resources: input["resources"],
              save: input["save"],
              metadata: input["metadata"],
              source: input["source"],
              agent: input["agent"],
            },
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      list: (input: PermissionsListInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: PermissionsListOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/permission`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      get: (input: PermissionsGetInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: PermissionsGetOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/permission/${encodeURIComponent(input.requestID)}`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      reply: (input: PermissionsReplyInput, requestOptions?: RequestOptions) =>
        request<PermissionsReplyOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/permission/${encodeURIComponent(input.requestID)}/reply`,
            body: { reply: input["reply"], message: input["message"] },
            successStatus: 204,
            declaredStatuses: [404, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
    },
    files: {
      list: (input?: FilesListInput, requestOptions?: RequestOptions) =>
        request<FilesListOutput>(
          {
            method: "GET",
            path: `/api/fs/list`,
            query: { location: input?.["location"], path: input?.["path"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      find: (input: FilesFindInput, requestOptions?: RequestOptions) =>
        request<FilesFindOutput>(
          {
            method: "GET",
            path: `/api/fs/find`,
            query: { location: input["location"], query: input["query"], type: input["type"], limit: input["limit"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
    },
    commands: {
      list: (input?: CommandsListInput, requestOptions?: RequestOptions) =>
        request<CommandsListOutput>(
          {
            method: "GET",
            path: `/api/command`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      render: (input: CommandsRenderInput, requestOptions?: RequestOptions) =>
        request<CommandsRenderOutput>(
          {
            method: "POST",
            path: `/api/command/render`,
            query: { location: input["location"] },
            body: { name: input["name"], arguments: input["arguments"], agent: input["agent"] },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
    },
    skills: {
      list: (input?: SkillsListInput, requestOptions?: RequestOptions) =>
        request<SkillsListOutput>(
          {
            method: "GET",
            path: `/api/skill`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
    },
    memory: {
      listPages: (input?: MemoryListPagesInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryListPagesOutput }>(
          {
            method: "GET",
            path: `/api/memory/pages`,
            query: { location: input?.["location"], layer: input?.["layer"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      getPage: (input: MemoryGetPageInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryGetPageOutput }>(
          {
            method: "GET",
            path: `/api/memory/pages/${encodeURIComponent(input.id)}`,
            query: { location: input["location"], layer: input["layer"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      updatePage: (input: MemoryUpdatePageInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryUpdatePageOutput }>(
          {
            method: "PATCH",
            path: `/api/memory/pages/${encodeURIComponent(input.id)}`,
            query: { location: input["location"], layer: input["layer"] },
            body: { summary: input["summary"], body: input["body"], expected: input["expected"] },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      removePage: (input: MemoryRemovePageInput, requestOptions?: RequestOptions) =>
        request<MemoryRemovePageOutput>(
          {
            method: "DELETE",
            path: `/api/memory/pages/${encodeURIComponent(input.id)}`,
            query: { location: input["location"], layer: input["layer"] },
            successStatus: 204,
            declaredStatuses: [401, 400],
            empty: true,
          },
          requestOptions,
        ),
      prepareTidy: (input: MemoryPrepareTidyInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryPrepareTidyOutput }>(
          {
            method: "POST",
            path: `/api/memory/tidy`,
            query: { location: input["location"] },
            body: {
              requestID: input["requestID"],
              layer: input["layer"],
              model: input["model"],
              tokens: input["tokens"],
              dailyTokens: input["dailyTokens"],
            },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      listTidy: (input?: MemoryListTidyInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryListTidyOutput }>(
          {
            method: "GET",
            path: `/api/memory/tidy`,
            query: { location: input?.["location"], layer: input?.["layer"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      getTidy: (input: MemoryGetTidyInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryGetTidyOutput }>(
          {
            method: "GET",
            path: `/api/memory/tidy/${encodeURIComponent(input.id)}`,
            query: { location: input["location"], layer: input["layer"] },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      startTidy: (input: MemoryStartTidyInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryStartTidyOutput }>(
          {
            method: "POST",
            path: `/api/memory/tidy/${encodeURIComponent(input.id)}/start`,
            query: {
              location: input["location"],
              layer: input["layer"],
              checkpoint: input["checkpoint"],
              resumeTokens: input["resumeTokens"],
            },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      cancelTidy: (input: MemoryCancelTidyInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryCancelTidyOutput }>(
          {
            method: "POST",
            path: `/api/memory/tidy/${encodeURIComponent(input.id)}/cancel`,
            query: { location: input["location"], layer: input["layer"] },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      recovery: (input?: MemoryRecoveryInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryRecoveryOutput }>(
          {
            method: "GET",
            path: `/api/memory/recovery`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      resolveRecovery: (input: MemoryResolveRecoveryInput, requestOptions?: RequestOptions) =>
        request<MemoryResolveRecoveryOutput>(
          {
            method: "POST",
            path: `/api/memory/recovery`,
            query: { location: input["location"] },
            body: { decision: input["decision"], ids: input["ids"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      list: (input?: MemoryListInput, requestOptions?: RequestOptions) =>
        request<MemoryListOutput>(
          {
            method: "GET",
            path: `/api/memory`,
            query: { location: input?.["location"], layer: input?.["layer"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: MemoryCreateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryCreateOutput }>(
          {
            method: "POST",
            path: `/api/memory`,
            query: { location: input["location"] },
            body: { layer: input["layer"], kind: input["kind"], text: input["text"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      update: (input: MemoryUpdateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: MemoryUpdateOutput }>(
          {
            method: "PATCH",
            path: `/api/memory/${encodeURIComponent(input.id)}`,
            query: { location: input["location"], layer: input["layer"], expected: input["expected"] },
            body: { text: input["text"], kind: input["kind"], status: input["status"] },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      remove: (input: MemoryRemoveInput, requestOptions?: RequestOptions) =>
        request<MemoryRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/memory/${encodeURIComponent(input.id)}`,
            query: { location: input["location"], layer: input["layer"], expected: input["expected"] },
            successStatus: 204,
            declaredStatuses: [409, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
      clear: (input?: MemoryClearInput, requestOptions?: RequestOptions) =>
        request<MemoryClearOutput>(
          {
            method: "DELETE",
            path: `/api/memory`,
            query: { location: input?.["location"], layer: input?.["layer"], expected: input?.["expected"] },
            successStatus: 204,
            declaredStatuses: [409, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
      refreshContext: (input?: MemoryRefreshContextInput, requestOptions?: RequestOptions) =>
        request<MemoryRefreshContextOutput>(
          {
            method: "POST",
            path: `/api/memory/context/refresh`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
    },
    "server.memoryAutomatic": {
      getAutomatic: (input?: ServerMemoryAutomaticGetAutomaticInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: ServerMemoryAutomaticGetAutomaticOutput }>(
          {
            method: "GET",
            path: `/api/memory/automatic`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      confirmAutomatic: (input: ServerMemoryAutomaticConfirmAutomaticInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: ServerMemoryAutomaticConfirmAutomaticOutput }>(
          {
            method: "PUT",
            path: `/api/memory/automatic`,
            query: { location: input["location"] },
            body: {
              requestID: input["requestID"],
              expected: input["expected"],
              model: input["model"],
              tokens: input["tokens"],
              dailyTokens: input["dailyTokens"],
            },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      disableAutomatic: (input: ServerMemoryAutomaticDisableAutomaticInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: ServerMemoryAutomaticDisableAutomaticOutput }>(
          {
            method: "POST",
            path: `/api/memory/automatic/disable`,
            query: { location: input["location"] },
            body: { expected: input["expected"] },
            successStatus: 200,
            declaredStatuses: [409, 401, 400],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
    },
    events: {
      subscribe: (requestOptions?: RequestOptions): AsyncIterable<EventsSubscribeOutput> =>
        sse<EventsSubscribeOutput>(
          { method: "GET", path: `/api/event`, successStatus: 200, declaredStatuses: [401, 400], empty: false },
          requestOptions,
        ),
    },
    ptys: {
      list: (input?: PtysListInput, requestOptions?: RequestOptions) =>
        request<PtysListOutput>(
          {
            method: "GET",
            path: `/api/pty`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      create: (input?: PtysCreateInput, requestOptions?: RequestOptions) =>
        request<PtysCreateOutput>(
          {
            method: "POST",
            path: `/api/pty`,
            query: { location: input?.["location"] },
            body: {
              command: input?.["command"],
              args: input?.["args"],
              cwd: input?.["cwd"],
              title: input?.["title"],
              env: input?.["env"],
            },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: PtysGetInput, requestOptions?: RequestOptions) =>
        request<PtysGetOutput>(
          {
            method: "GET",
            path: `/api/pty/${encodeURIComponent(input.ptyID)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [404, 401, 400],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: PtysUpdateInput, requestOptions?: RequestOptions) =>
        request<PtysUpdateOutput>(
          {
            method: "PUT",
            path: `/api/pty/${encodeURIComponent(input.ptyID)}`,
            query: { location: input["location"] },
            body: { title: input["title"], size: input["size"] },
            successStatus: 200,
            declaredStatuses: [404, 401, 400],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: PtysRemoveInput, requestOptions?: RequestOptions) =>
        request<PtysRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/pty/${encodeURIComponent(input.ptyID)}`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [404, 401, 400],
            empty: true,
          },
          requestOptions,
        ),
    },
    questions: {
      listRequests: (input?: QuestionsListRequestsInput, requestOptions?: RequestOptions) =>
        request<QuestionsListRequestsOutput>(
          {
            method: "GET",
            path: `/api/question/request`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
      list: (input: QuestionsListInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: QuestionsListOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/question`,
            successStatus: 200,
            declaredStatuses: [404, 400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      reply: (input: QuestionsReplyInput, requestOptions?: RequestOptions) =>
        request<QuestionsReplyOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/question/${encodeURIComponent(input.requestID)}/reply`,
            body: { answers: input["answers"] },
            successStatus: 204,
            declaredStatuses: [404, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
      reject: (input: QuestionsRejectInput, requestOptions?: RequestOptions) =>
        request<QuestionsRejectOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/question/${encodeURIComponent(input.requestID)}/reject`,
            query: { reason: input["reason"] },
            successStatus: 204,
            declaredStatuses: [404, 400, 401],
            empty: true,
          },
          requestOptions,
        ),
    },
    references: {
      list: (input?: ReferencesListInput, requestOptions?: RequestOptions) =>
        request<ReferencesListOutput>(
          {
            method: "GET",
            path: `/api/reference`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [401, 400],
            empty: false,
          },
          requestOptions,
        ),
    },
    projectCopies: {
      create: (input: ProjectCopiesCreateInput, requestOptions?: RequestOptions) =>
        request<ProjectCopiesCreateOutput>(
          {
            method: "POST",
            path: `/experimental/project/${encodeURIComponent(input.projectID)}/copy`,
            query: { location: input["location"] },
            body: { strategy: input["strategy"], directory: input["directory"], name: input["name"] },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: ProjectCopiesRemoveInput, requestOptions?: RequestOptions) =>
        request<ProjectCopiesRemoveOutput>(
          {
            method: "DELETE",
            path: `/experimental/project/${encodeURIComponent(input.projectID)}/copy`,
            query: { location: input["location"] },
            body: { directory: input["directory"], force: input["force"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      refresh: (input: ProjectCopiesRefreshInput, requestOptions?: RequestOptions) =>
        request<ProjectCopiesRefreshOutput>(
          {
            method: "POST",
            path: `/experimental/project/${encodeURIComponent(input.projectID)}/copy/refresh`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
    },
  }
}

function appendQuery(params: URLSearchParams, key: string, value: unknown): void {
  if (value === undefined || value === null) return
  if (Array.isArray(value)) {
    for (const item of value) appendQuery(params, key, item)
    return
  }
  if (typeof value === "object") {
    for (const [child, item] of Object.entries(value)) appendQuery(params, `${key}[${child}]`, item)
    return
  }
  params.append(key, String(value))
}

async function json(response: Response): Promise<unknown> {
  if (!isContentType(response, "application/json") && !response.headers.get("content-type")?.includes("+json")) {
    try {
      await response.body?.cancel()
    } catch {}
    throw new ClientError("UnsupportedContentType")
  }
  let text: string
  try {
    text = await response.text()
  } catch (cause) {
    throw new ClientError("Transport", { cause })
  }
  if (text === "") throw new ClientError("MalformedResponse")
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new ClientError("MalformedResponse", { cause })
  }
}

function isContentType(response: Response, expected: string) {
  return response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() === expected
}
