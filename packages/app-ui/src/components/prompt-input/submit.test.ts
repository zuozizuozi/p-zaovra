import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createStore } from "solid-js/store"
import type { Prompt, PromptStore } from "@/context/prompt"
import type { ModelSelection } from "@/context/local"
import type { SessionV2Info, SessionMessage, SessionInputAdmitted, ZaovraClient } from "@zaovra-ai/sdk/v2/client"
import { createServerSession } from "@/context/server-session"

let createPromptSubmit: typeof import("./submit").createPromptSubmit
let sendFollowupDraft: typeof import("./submit").sendFollowupDraft

const createdClients: string[] = []
const createdSessions: string[] = []
const enabledAutoAccept: Array<{ server: string; sessionID: string; directory: string }> = []
const optimistic: Array<{
  directory?: string
  sessionID?: string
  message: {
    agent: string
    model: { providerID: string; modelID: string }
    variant?: string
  }
}> = []
const optimisticSeeded: boolean[] = []
const storedSessions: Record<string, Array<{ id: string; title?: string }>> = {}
const promoted: Array<{ directory: string; sessionID: string }> = []
const sentShell: string[] = []
const syncedDirectories: string[] = []
const promotedDrafts: Array<{ draftID: string; server: string; sessionId: string }> = []

let params: { id?: string } = {}
let search: { draftId?: string } = {}
let selected = "/repo/worktree-a"
let variant: string | undefined
let modelType: "chat" | "asr" = "chat"
let composerPending = false
let serverExited = false
let permissionServer = "server-a"
let createSessionGate: Promise<void> | undefined
let sendGate: Promise<void> | undefined
const sentPrompts: string[] = []
const sentTo: string[] = []
let revertGate: Promise<void> | undefined
const reverted: string[] = []

const promptValue: Prompt = [{ type: "text", content: "ls", start: 0, end: 2 }]
const [promptStore, setPromptStore] = createStore<PromptStore>({
  prompt: promptValue,
  cursor: 0,
  context: { items: [] },
})
const prompt = {
  store: [() => promptStore, setPromptStore] as [() => PromptStore, typeof setPromptStore],
  ready: Object.assign(() => true, { promise: Promise.resolve(true) }),
  current: () => promptValue,
  cursor: () => 0,
  dirty: () => true,
  model: {
    current: () => undefined,
    set: () => undefined,
  },
  reset: () => undefined,
  set: () => undefined,
  context: {
    add: () => undefined,
    remove: () => undefined,
    removeComment: () => undefined,
    updateComment: () => undefined,
    replaceComments: () => undefined,
    items: () => [],
  },
  capture: () => prompt,
}

const clientFor = (directory: string) => {
  createdClients.push(directory)
  return {
    v2: {
      session: {
        revert: {
          commit: async ({ sessionID }: { sessionID: string }) => {
            await revertGate
            reverted.push(sessionID)
            return { data: undefined }
          },
        },
        create: async () => {
          await createSessionGate
          createdSessions.push(directory)
          const id = `session-${createdSessions.length}`
          return {
            data: {
              data: {
                id,
                projectID: "project",
                cost: 0,
                tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                time: { created: 1, updated: 1 },
                title: `New session ${createdSessions.length}`,
                location: { directory },
              },
            },
          }
        },
        switchAgent: async () => ({ data: undefined }),
        switchModel: async () => ({ data: undefined }),
        prompt: async ({ sessionID }: { sessionID: string }) => {
          sentTo.push(sessionID)
          sentPrompts.push(directory)
          await sendGate
          return { data: undefined }
        },
        shell: async ({ sessionID }: { sessionID: string }) => {
          sentTo.push(sessionID)
          sentShell.push(directory)
          await sendGate
          return { data: undefined }
        },
        interrupt: async () => ({ data: undefined }),
      },
    },
    session: {
      create: async () => {
        await createSessionGate
        createdSessions.push(directory)
        return {
          data: {
            id: `session-${createdSessions.length}`,
            title: `New session ${createdSessions.length}`,
          },
        }
      },
      shell: async () => {
        sentShell.push(directory)
        return { data: undefined }
      },
      prompt: async () => ({ data: undefined }),
      promptAsync: async () => ({ data: undefined }),
      command: async () => ({ data: undefined }),
      abort: async () => ({ data: undefined }),
    },
    worktree: {
      create: async () => ({ data: { directory: `${directory}/new` } }),
    },
  }
}

beforeAll(async () => {
  const rootClient = clientFor("/repo/main")

  mock.module("@solidjs/router", () => ({
    useNavigate: () => () => undefined,
    useParams: () => params,
    useLocation: () => ({}),
    useSearchParams: () => [search, () => undefined],
  }))

  mock.module("@zaovra-ai/sdk/v2/client", () => ({
    createZaovraClient: (input: { directory: string }) => {
      createdClients.push(input.directory)
      return clientFor(input.directory)
    },
  }))

  mock.module("@zaovra-ai/ui/toast", () => ({
    Toast: { Region: () => null },
    showToast: () => 0,
  }))

  mock.module("@zaovra-ai/core/util/encode", () => ({
    base64Encode: (value: string) => value,
  }))

  mock.module("@/context/local", () => ({
    useLocal: () => ({
      model: {
        current: () => ({ id: "model", provider: { id: "provider" } }),
        variant: { current: () => variant },
      },
      agent: {
        current: () => ({ name: "agent" }),
      },
      session: {
        promote(directory: string, sessionID: string) {
          promoted.push({ directory, sessionID })
        },
      },
    }),
  }))
  mock.module("@/context/models", () => ({ useModels: () => ({ type: () => modelType }) }))

  mock.module("@/context/permission", () => {
    const state = (server: string) => ({
      enableAutoAccept(sessionID: string, directory: string) {
        enabledAutoAccept.push({ server, sessionID, directory })
      },
    })
    return { usePermission: () => ({ currentServerState: () => state(permissionServer) }) }
  })

  mock.module("@/context/server", () => ({
    useServer: () => ({ key: "server-key" }),
  }))

  mock.module("@/context/tabs", () => ({
    useTabs: () => ({
      composerPending: () => composerPending,
      draft: () => ({ server: "project-server" }),
      promoteDraft: (draftID: string, session: { server: string; sessionId: string }) => {
        promotedDrafts.push({ draftID, ...session })
      },
    }),
  }))

  mock.module("@/context/prompt", () => ({
    usePrompt: () => prompt,
  }))

  mock.module("@/context/layout", () => ({
    useLayout: () => ({
      handoff: {
        setTabs: () => undefined,
      },
    }),
  }))

  mock.module("@/context/sdk", () => ({
    useSDK: () => {
      const sdk = {
        scope: "local",
        get serverExited() {
          return serverExited
        },
        directory: "/repo/main",
        client: rootClient,
        url: "http://localhost:4096",
        createClient(opts: any) {
          return clientFor(opts.directory)
        },
      }
      return () => sdk
    },
  }))

  mock.module("@/context/sync", () => ({
    useSync: () => () => ({
      data: { command: [] },
      session: {
        optimistic: {
          add: (value: {
            directory?: string
            sessionID?: string
            message: { agent: string; model: { providerID: string; modelID: string; variant?: string } }
          }) => {
            optimistic.push(value)
            optimisticSeeded.push(
              !!value.directory &&
                !!value.sessionID &&
                !!storedSessions[value.directory]?.find((item) => item.id === value.sessionID)?.title,
            )
          },
          remove: () => undefined,
        },
      },
      set: () => undefined,
    }),
  }))

  mock.module("@/context/server-sync", () => ({
    useServerSync: () => () => ({
      session: {
        remember: () => undefined,
        set: () => undefined,
      },
      child: (directory: string) => {
        syncedDirectories.push(directory)
        storedSessions[directory] ??= []
        return [
          { session: storedSessions[directory] },
          (...args: unknown[]) => {
            if (args[0] !== "session") return
            const next = args[1]
            if (typeof next === "function") {
              storedSessions[directory] = next(storedSessions[directory]) as Array<{ id: string; title?: string }>
              return
            }
            if (Array.isArray(next)) {
              storedSessions[directory] = next as Array<{ id: string; title?: string }>
            }
          },
        ]
      },
    }),
  }))

  mock.module("@/context/platform", () => ({
    usePlatform: () => ({
      fetch: fetch,
    }),
  }))

  mock.module("@/context/language", () => ({
    useLanguage: () => ({
      t: (key: string) => key,
    }),
  }))

  const mod = await import("./submit")
  createPromptSubmit = mod.createPromptSubmit
  sendFollowupDraft = mod.sendFollowupDraft
})

for (const mode of ["steer", "queue", "admit-only"] as const) {
  test(`177 actual submission/admission/history shares attachment identities: ${mode}`, async () => {
    const session: SessionV2Info = {
      id: "ses_fixture",
      projectID: "project",
      title: "Synthetic",
      agent: "build",
      model: { id: "fixture", providerID: "fixture" },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 1, updated: 1 },
      location: { directory: "/synthetic" },
    }
    let admitted: SessionInputAdmitted["prompt"] | undefined
    let adds = 0
    let calls = 0
    const client = {
      v2: {
        session: {
          get: async () => ({ data: { data: session } }),
          pendingInputs: async () => ({ data: { data: [] } }),
          messages: async () => ({
            data: {
              data: [{ id: "msg_fixture", type: "user", time: { created: 2 }, ...admitted } as SessionMessage],
              cursor: {},
            },
          }),
          prompt: async (input: { id: string; prompt: SessionInputAdmitted["prompt"] }) => {
            calls++
            admitted = input.prompt
            if (mode === "steer")
              store.apply({
                type: "session.next.prompted",
                properties: { sessionID: session.id, messageID: input.id, timestamp: 2, prompt: input.prompt },
              })
            return { data: { data: {} } }
          },
        },
      },
      session: { diff: async () => ({ data: [] }), todo: async () => ({ data: [] }) },
    } as unknown as ZaovraClient
    const store = createServerSession(client)
    store.remember({ id: session.id, directory: "/synthetic", title: "Synthetic", time: session.time } as Parameters<
      typeof store.remember
    >[0])
    const input = {
      client,
      serverSync: { session: { set: store.set, watchExecution: async () => undefined } },
      sync: {
        data: { command: [] },
        session: {
          optimistic: {
            add: (input: Parameters<typeof store.optimistic.add>[0]) => {
              adds++
              store.optimistic.add(input)
            },
            remove: store.optimistic.remove,
          },
        },
      },
      messageID: "msg_fixture",
      delivery: mode === "queue" ? "queue" : "steer",
      resume: mode === "admit-only" ? false : undefined,
      draft: {
        sessionID: session.id,
        sessionDirectory: "/synthetic",
        agent: "build",
        model: { modelID: "fixture", providerID: "fixture" },
        context: [],
        prompt: [
          { type: "text", content: "Read images", start: 0, end: 11 },
          ...["one.png", "two.png"].map((filename) => ({
            type: "image",
            id: filename,
            filename,
            mime: "image/png",
            dataUrl: `data:image/png;base64,${btoa(filename)}`,
          })),
        ],
      },
    } as unknown as Parameters<typeof sendFollowupDraft>[0]
    expect(await sendFollowupDraft(input)).toBe(true)
    expect(calls).toBe(1)
    expect(adds).toBe(mode === "admit-only" ? 0 : 1)
    if (mode === "admit-only") return
    expect(store.data.part.msg_fixture.filter((part) => part.type === "file").map((part) => part.filename)).toEqual([
      "one.png",
      "two.png",
    ])
    expect(store.data.part.msg_fixture.map((part) => part.id)).toEqual([
      "msg_fixture:text",
      "msg_fixture:file:0",
      "msg_fixture:file:1",
    ])
    await store.sync(session.id, { force: true })
    expect(store.data.part.msg_fixture.map((part) => part.id)).toEqual([
      "msg_fixture:text",
      "msg_fixture:file:0",
      "msg_fixture:file:1",
    ])
    expect(admitted?.files?.map((file) => file.name)).toEqual(["one.png", "two.png"])
  })
}

beforeEach(() => {
  createdClients.length = 0
  createdSessions.length = 0
  enabledAutoAccept.length = 0
  optimistic.length = 0
  optimisticSeeded.length = 0
  promoted.length = 0
  promotedDrafts.length = 0
  params = {}
  search = {}
  sentShell.length = 0
  syncedDirectories.length = 0
  selected = "/repo/worktree-a"
  variant = undefined
  modelType = "chat"
  composerPending = false
  serverExited = false
  permissionServer = "server-a"
  createSessionGate = undefined
  sendGate = undefined
  sentPrompts.length = 0
  sentTo.length = 0
  revertGate = undefined
  reverted.length = 0
  for (const key of Object.keys(storedSessions)) delete storedSessions[key]
})

describe("prompt submit worktree selection", () => {
  test("a model marked as ASR cannot admit a chat prompt or create an optimistic session", async () => {
    modelType = "asr"
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: () => 2,
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
    })
    await submit.handleSubmit(new Event("submit"))
    expect(sentPrompts).toHaveLength(0)
    expect(createdSessions).toHaveLength(0)
    expect(optimistic).toHaveLength(0)
    expect(prompt.current()).toEqual(promptValue)
  })
  test("/bug opens local feedback before model admission, without sending a prompt or creating a session", async () => {
    const descriptions: string[] = []
    const receive = (event: Event) =>
      descriptions.push((event as CustomEvent<{ description: string }>).detail.description)
    window.addEventListener("zaovra:feedback", receive)
    const captured = { ...prompt }
    captured.current = () => [{ type: "text", content: "/bug expected result", start: 0, end: 20 }]
    captured.capture = () => captured
    const submit = createPromptSubmit({
      prompt: captured,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: () => 20,
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
    })
    await submit.handleSubmit(new Event("submit"))
    window.removeEventListener("zaovra:feedback", receive)
    expect(descriptions).toEqual(["expected result"])
    expect(sentPrompts).toHaveLength(0)
    expect(createdSessions).toHaveLength(0)
  })
  for (const mode of ["normal", "shell"] as const) {
    const make = (queue?: () => void) => {
      const id = params.id
      return createPromptSubmit({
        prompt,
        info: () => (id ? { id } : undefined),
        shouldQueue: () => !!queue,
        onQueue: queue,
        imageAttachments: () => [],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => mode,
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: () => 2,
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
      })
    }
    test(`keeps the ${mode} draft out of the outbox after local service exit`, async () => {
      params = { id: "working" }
      let queued = 0
      const submitting = make()
      const queuing = make(() => queued++)
      serverExited = true
      const event = new Event("submit", { cancelable: true })
      await queuing.handleSubmit(event)
      expect(event.defaultPrevented).toBe(true)
      expect(queued).toBe(0)
      await submitting.handleSubmit(new Event("submit"))
      expect([...sentPrompts, ...sentShell]).toEqual([])
      expect(optimistic).toEqual([])
      expect(prompt.current()).toEqual(promptValue)
    })
    test(`does not submit to the previous target during tab navigation in ${mode} mode`, async () => {
      composerPending = true
      params = { id: "previous" }
      const previous = make()
      const event = new Event("submit", { cancelable: true })
      await previous.handleSubmit(event)
      expect(event.defaultPrevented).toBe(true)
      expect([...sentPrompts, ...sentShell]).toEqual([])
      expect(createdSessions).toEqual([])
      expect(optimistic).toEqual([])
      expect(prompt.current()).toEqual(promptValue)
      params = { id: "next" }
      composerPending = false
      await Promise.resolve()
      expect(sentTo).toEqual([])
      await make().handleSubmit(new Event("submit"))
      expect(sentTo).toEqual(["next"])
      expect([...sentPrompts, ...sentShell]).toEqual(["/repo/main"])
    })
    test(`admission failure releases the session lock without blocking another session or draft: ${mode}`, async () => {
      const gate = Promise.withResolvers<void>()
      sendGate = gate.promise
      params = { id: "first" }
      const first = make()
      const event = { preventDefault: () => undefined } as Event
      const pending = first.handleSubmit(event)
      await new Promise((resolve) => setTimeout(resolve, 0))
      await first.handleSubmit(event)
      expect([...sentPrompts, ...sentShell]).toHaveLength(1)
      sendGate = undefined
      params = { id: "second" }
      await make().handleSubmit(event)
      params = {}
      search = { draftId: "first" }
      await make().handleSubmit(event)
      expect([...sentPrompts, ...sentShell]).toHaveLength(3)
      gate.reject(new Error("admission failed"))
      await pending
      await first.handleSubmit(event)
      expect([...sentPrompts, ...sentShell]).toHaveLength(4)
    })
  }
  for (const mode of ["normal", "shell"] as const) {
    for (const order of ["event-first", "response-first"] as const) {
      test(`rewind submit lock survives projection and admission: ${mode} ${order}`, async () => {
        params = { id: "existing" }
        const commit = Promise.withResolvers<void>()
        const send = Promise.withResolvers<void>()
        revertGate = commit.promise
        sendGate = send.promise
        let staged = true
        const make = () =>
          createPromptSubmit({
            prompt,
            info: () => ({
              id: "existing",
              directory: "/repo/main",
              projectID: "project",
              title: "Existing",
              version: "dev",
              time: { created: 1, updated: 1 },
              ...(staged ? { revert: { messageID: "rewound" } } : {}),
            }),
            imageAttachments: () => [],
            commentCount: () => 0,
            autoAccept: () => false,
            mode: () => mode,
            working: () => false,
            editor: () => undefined,
            queueScroll: () => undefined,
            promptLength: () => 2,
            addToHistory: () => undefined,
            resetHistoryNavigation: () => undefined,
            setMode: () => undefined,
            setPopover: () => undefined,
          })
        const first = make()
        const second = make()
        const event = { preventDefault: () => undefined } as Event
        const active = first.handleSubmit(event)
        await Promise.resolve()
        if (order === "response-first") {
          commit.resolve()
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
        staged = false
        const duplicate = second.handleSubmit(event)
        commit.resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
        const sent = [...sentPrompts, ...sentShell]
        send.resolve()
        await Promise.all([active, duplicate])
        expect(reverted).toEqual(["existing"])
        expect(sent).toEqual(["/repo/main"])
        expect([...sentPrompts, ...sentShell]).toEqual(["/repo/main"])
        sendGate = undefined
        await first.handleSubmit(event)
        expect([...sentPrompts, ...sentShell]).toHaveLength(2)
      })
    }
  }
  for (const failure of [false, true]) {
    test(`staged rewind settles before new input; failure=${failure}`, async () => {
      params = { id: "existing" }
      const gate = Promise.withResolvers<void>()
      revertGate = gate.promise
      const submit = createPromptSubmit({
        prompt,
        info: () => ({
          id: "existing",
          directory: "/repo/main",
          projectID: "project",
          title: "Existing",
          version: "dev",
          time: { created: 1, updated: 1 },
          revert: { messageID: "rewound" },
        }),
        imageAttachments: () => [],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => "shell",
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: () => 2,
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
      })
      const pending = submit.handleSubmit({ preventDefault: () => undefined } as Event)
      await Promise.resolve()
      await submit.handleSubmit({ preventDefault: () => undefined } as Event)
      expect(sentShell).toEqual([])
      if (failure) gate.reject(new Error("commit failed"))
      else gate.resolve()
      await pending
      expect(reverted).toEqual(failure ? [] : ["existing"])
      expect(sentShell).toEqual(failure ? [] : ["/repo/main"])
      if (failure) {
        revertGate = undefined
        await submit.handleSubmit({ preventDefault: () => undefined } as Event)
        expect(sentShell).toEqual(["/repo/main"])
      }
    })
  }
  for (const scenario of ["switch", "duplicate", "independent", "retry"] as const) {
    test(`new draft creation remains scoped: ${scenario}`, async () => {
      search.draftId = "draft-a"
      const gate = Promise.withResolvers<void>()
      createSessionGate = gate.promise
      const submit = createPromptSubmit({
        prompt,
        info: () => undefined,
        imageAttachments: () => [],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => "shell",
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: () => 2,
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
      })
      const event = { preventDefault: () => undefined } as Event
      const first = submit.handleSubmit(event)
      if (scenario === "switch" || scenario === "independent") search.draftId = "draft-b"
      const second = scenario === "duplicate" || scenario === "independent" ? submit.handleSubmit(event) : undefined
      if (scenario === "retry") gate.reject(new Error("creation failed"))
      else gate.resolve()
      await Promise.all([first, second])
      if (scenario === "retry") {
        createSessionGate = undefined
        await submit.handleSubmit(event)
      }
      expect(createdSessions).toHaveLength(scenario === "independent" ? 2 : 1)
      expect(promotedDrafts[0].draftID).toBe("draft-a")
      if (scenario === "independent") expect(promotedDrafts[1].draftID).toBe("draft-b")
    })
  }
  test("reads the latest worktree accessor value per submit", async () => {
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "shell",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    const event = { preventDefault: () => undefined } as unknown as Event

    await submit.handleSubmit(event)
    selected = "/repo/worktree-b"
    await submit.handleSubmit(event)

    expect(createdClients).toEqual(["/repo/worktree-a", "/repo/worktree-b"])
    expect(createdSessions).toEqual(["/repo/worktree-a", "/repo/worktree-b"])
    expect(sentShell).toEqual(["/repo/worktree-a", "/repo/worktree-b"])
    expect(syncedDirectories).toEqual(["/repo/worktree-a", "/repo/worktree-a", "/repo/worktree-b", "/repo/worktree-b"])
    expect(promoted).toEqual([
      { directory: "/repo/worktree-a", sessionID: "session-1" },
      { directory: "/repo/worktree-b", sessionID: "session-2" },
    ])
    expect(syncedDirectories).toEqual(["/repo/worktree-a", "/repo/worktree-a", "/repo/worktree-b", "/repo/worktree-b"])
  })

  test("applies auto-accept to newly created sessions", async () => {
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => true,
      mode: () => "shell",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    const event = { preventDefault: () => undefined } as unknown as Event

    await submit.handleSubmit(event)

    expect(enabledAutoAccept).toEqual([{ server: "server-a", sessionID: "session-1", directory: "/repo/worktree-a" }])
  })

  test("keeps auto-accept bound to the submission server", async () => {
    let release = () => {}
    createSessionGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => true,
      mode: () => "shell",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    const result = submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    permissionServer = "server-b"
    release()
    await result

    expect(enabledAutoAccept).toEqual([{ server: "server-a", sessionID: "session-1", directory: "/repo/worktree-a" }])
  })

  test("promotes drafts using the selected project's server", async () => {
    search = { draftId: "draft-1" }
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(promotedDrafts).toEqual([{ draftID: "draft-1", server: "project-server", sessionId: "session-1" }])
  })

  test("includes the selected variant on optimistic prompts", async () => {
    params = { id: "session-1" }
    variant = "high"

    const submit = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
    })

    const event = { preventDefault: () => undefined } as unknown as Event

    await submit.handleSubmit(event)

    expect(optimistic).toHaveLength(1)
    expect(optimistic[0]).toMatchObject({
      message: {
        agent: "agent",
        model: { providerID: "provider", modelID: "model", variant: "high" },
      },
    })
  })

  test("uses an injected model selection", async () => {
    params = { id: "session-1" }
    const model = {
      current: () => ({ id: "draft-model", provider: { id: "draft-provider" } }),
      variant: { current: () => "draft-variant" },
    } as unknown as ModelSelection
    const submit = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      model,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(optimistic[0]).toMatchObject({
      message: {
        model: { providerID: "draft-provider", modelID: "draft-model", variant: "draft-variant" },
      },
    })
  })

  test("seeds new sessions before optimistic prompts are added", async () => {
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    const event = { preventDefault: () => undefined } as unknown as Event

    await submit.handleSubmit(event)

    expect(storedSessions["/repo/worktree-a"]).toMatchObject([{ id: "session-1", title: "New session 1" }])
    expect(optimisticSeeded).toEqual([true])
  })
})
