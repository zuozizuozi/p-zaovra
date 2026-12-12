// Request-level checks of the ordered feed's wiring: what happens when answers and events cross.
import { describe, expect, test } from "bun:test"
import type { ZaovraClient } from "@zaovra-ai/sdk/v2/client"
import { DurableEventManifest } from "@zaovra-ai/schema/durable-event-manifest"
import { createKernel, type Wire } from "./kernel"
import { createServerSession } from "../src/context/server-session"

const sessionID = "ses_ordered"
const versions = new Map<string, string>(
  [...DurableEventManifest.SessionDurable.definitions.entries()].map(([versioned, definition]) => [
    definition.type,
    versioned,
  ]),
)
const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

function server() {
  const kernel = createKernel({ sessionID, events: [] })
  const state = { seq: 0 }
  const commit = (type: string, data: Record<string, unknown>) => {
    const event: Wire = {
      kind: "durable",
      id: "evt_" + state.seq,
      type: "session.next." + type,
      versioned: versions.get("session.next." + type)!,
      seq: state.seq++,
      data: { sessionID, timestamp: 1_000 + state.seq, ...data },
    }
    kernel.commit(event)
    return event
  }
  const prompt = (id: string, delivery = "steer") => ({
    messageID: id,
    prompt: { text: id, files: [], agents: [] },
    delivery,
  })
  commit("prompted", prompt("msg_first"))
  return { kernel, commit, prompt }
}

const connected = { type: "server.connected", properties: { replay: "initial", sync: 1 } }

test("recovery uses the last durable context, excluding waiting inputs and unloaded older pages", async () => {
  const { kernel, commit, prompt } = server()
  Array.from({ length: 40 }, (_, index) => commit("prompted", prompt("msg_page_" + index)))
  commit("prompted", prompt("msg_active"))
  commit("context.updated", { messageID: "msg_context", text: "task facts" })
  commit("prompt.admitted", prompt("msg_steer"))
  commit("prompt.admitted", prompt("msg_queued", "queue"))
  const store = createServerSession(kernel.client as unknown as ZaovraClient)
  store.apply(connected)
  await store.sync(sessionID)
  const expected = { visibleID: "msg_active", messageID: "msg_context" }
  expect(store.history.complete(sessionID)).toBe(false)
  expect(store.history.recovery(sessionID)).toEqual(expected)
  expect(store.data.pending_input[sessionID].map((row) => row.id)).toEqual(["msg_steer", "msg_queued"])
  await store.history.loadMore(sessionID, 10)
  expect(store.history.recovery(sessionID)).toEqual(expected)
  store.evict(sessionID)
  expect(store.history.recovery(sessionID)).toBeUndefined()
})

test("an unfinished assistant owns recovery instead of a later queued input", async () => {
  const { kernel, commit, prompt } = server()
  commit("step.started", { assistantMessageID: "msg_partial", agent: "build", model: { id: "m", providerID: "p" } })
  commit("prompt.admitted", prompt("msg_queued", "queue"))
  const store = createServerSession(kernel.client as unknown as ZaovraClient)
  store.apply(connected)
  await store.sync(sessionID)
  expect(store.history.recovery(sessionID)).toEqual({ visibleID: "msg_partial", messageID: "msg_partial" })
})

test("ordered snapshots request real turn boundaries and older pages inherit the opaque cursor mode", async () => {
  const { kernel, commit, prompt } = server()
  Array.from({ length: 40 }, (_, index) => commit("prompted", prompt(`msg_page_${index}`)))
  const requests: { limit?: number; cursor?: string; boundary?: string; order?: string }[] = []
  const client = {
    ...kernel.client,
    v2: {
      ...kernel.client.v2,
      session: {
        ...kernel.client.v2.session,
        messages: (input: (typeof requests)[number]) => {
          requests.push(input)
          return kernel.client.v2.session.messages(input)
        },
      },
    },
  }
  const store = createServerSession(client as unknown as ZaovraClient)
  store.apply(connected)
  await store.sync(sessionID)
  expect(requests[0]).toMatchObject({ boundary: "turn", order: "desc" })
  expect(requests[0]?.cursor).toBeUndefined()
  await store.history.loadMore(sessionID, 10)
  expect(requests).toHaveLength(2)
  expect(requests[1]?.cursor).toBeDefined()
  expect(requests[1]?.boundary).toBeUndefined()
  expect(requests[1]?.order).toBeUndefined()
})

describe("execution status", () => {
  test("an answer that a session is idle outranks an older report that it started", async () => {
    const { kernel } = server()
    const store = createServerSession(kernel.client as unknown as ZaovraClient)
    store.apply(connected)
    await store.sync(sessionID)
    // The session starts and stops; both reports are still in transit.
    const started = kernel.setActive(true)!
    kernel.setActive(false)
    // A reconnect asks which sessions are active. The answer does not list this one.
    store.apply({ type: "server.connected", properties: { replay: "reset", sync: 1 } })
    await settle()
    store.apply(started)
    expect(store.data.session_status[sessionID]?.type ?? "idle").toBe("idle")
  })

  test("a newer report still applies after an answer", async () => {
    const { kernel } = server()
    const store = createServerSession(kernel.client as unknown as ZaovraClient)
    store.apply(connected)
    await store.sync(sessionID)
    store.apply({ type: "server.connected", properties: { replay: "reset", sync: 1 } })
    await settle()
    store.apply(kernel.setActive(true)!)
    expect(store.data.session_status[sessionID]?.type).toBe("busy")
    store.apply(kernel.setActive(false)!)
    expect(store.data.session_status[sessionID]?.type).toBe("idle")
  })

  test("a slow answer cannot undo a newer report", async () => {
    const { kernel } = server()
    const held: (() => void)[] = []
    const active = kernel.client.v2.session.execution
    const client = {
      ...kernel.client,
      v2: {
        ...kernel.client.v2,
        session: {
          ...kernel.client.v2.session,
          // The answer is computed when asked and delivered when released.
          execution: async () => {
            const answer = await active()
            await new Promise<void>((resolve) => held.push(resolve))
            return answer
          },
        },
      },
    }
    const store = createServerSession(client as unknown as ZaovraClient)
    store.apply(connected)
    await store.sync(sessionID)
    await settle()
    // Asked while idle; the session starts before the answer arrives.
    store.apply(kernel.setActive(true)!)
    held.splice(0).forEach((release) => release())
    await settle()
    expect(store.data.session_status[sessionID]?.type).toBe("busy")
  })
})

describe("switching to the ordered feed", () => {
  test("a delayed legacy metadata read cannot replace the queue installed on connect", async () => {
    const { kernel, commit, prompt } = server()
    const gate = Promise.withResolvers<void>()
    const waiting = Promise.withResolvers<void>()
    const client = {
      ...kernel.client,
      v2: {
        ...kernel.client.v2,
        session: {
          ...kernel.client.v2.session,
          get: async (_input: unknown, options?: unknown) => {
            const result = await kernel.client.v2.session.get()
            // Only the legacy message loader reads uncached metadata without options.
            if (!options) {
              waiting.resolve()
              await gate.promise
            }
            return result
          },
          pendingInputs: async () => ({ data: { data: [] } }),
        },
      },
    }
    const store = createServerSession(client as unknown as ZaovraClient)
    store.pin(sessionID)
    const early = store.sync(sessionID)
    await waiting.promise
    commit("prompt.admitted", prompt("msg_queued", "queue"))
    store.apply(connected)
    try {
      for (let spins = 0; spins < 60 && !store.data.pending_input[sessionID]?.length; spins++) await settle()
      expect(store.pendingDelivery(sessionID, "msg_queued")).toBe("queue")
    } finally {
      gate.resolve()
    }
    await early
    expect(store.data.pending_input[sessionID]?.map((item) => item.id)).toEqual(["msg_queued"])
    expect(store.pendingDelivery(sessionID, "msg_queued")).toBe("queue")
  })

  test("answers to requests made before the switch change nothing afterwards", async () => {
    const { kernel, commit, prompt } = server()
    const gate: { release?: () => void; asked: boolean } = { asked: false }
    const client = {
      ...kernel.client,
      v2: {
        ...kernel.client.v2,
        session: {
          ...kernel.client.v2.session,
          // The pre-switch read of pending inputs: it saw none, and its answer is late.
          pendingInputs: () => {
            gate.asked = true
            return new Promise((resolve) => {
              gate.release = () => resolve({ data: { data: [] } })
            })
          },
        },
      },
    }
    const store = createServerSession(client as unknown as ZaovraClient)
    store.pin(sessionID)
    // The session is opened before the event stream has connected.
    const early = store.sync(sessionID)
    for (let spins = 0; spins < 100 && !gate.asked; spins++) await settle()
    expect(gate.asked).toBe(true)
    commit("prompt.admitted", prompt("msg_queued", "queue"))
    store.apply(connected)
    await store.resync(sessionID)
    expect(store.data.pending_input[sessionID]?.map((input) => input.id)).toEqual(["msg_queued"])
    gate.release?.()
    await early.catch(() => undefined)
    await settle()
    expect(store.data.pending_input[sessionID]?.map((input) => input.id)).toEqual(["msg_queued"])
    expect(store.pendingDelivery(sessionID, "msg_queued")).toBe("queue")
    expect(store.history.loading(sessionID)).toBe(false)
  })
})

describe("switching to the ordered feed, mid-resync", () => {
  test("a view that was being resynchronised the old way is read again and keeps receiving messages", async () => {
    const { kernel, commit, prompt } = server()
    const gate: { release?: () => void; asked: boolean } = { asked: false }
    const client = {
      ...kernel.client,
      v2: {
        ...kernel.client.v2,
        session: {
          ...kernel.client.v2.session,
          // Only the old resync asks this; its answer is still on the way when the server announces.
          active: () => {
            gate.asked = true
            return new Promise((resolve) => {
              gate.release = () => resolve({ data: { data: {} } })
            })
          },
        },
      },
    }
    const store = createServerSession(client as unknown as ZaovraClient)
    store.pin(sessionID)
    const early = store.resync(sessionID)
    for (let spins = 0; spins < 100 && !gate.asked; spins++) await settle()
    expect(gate.asked).toBe(true)
    commit("prompt.admitted", prompt("msg_waiting", "queue"))
    store.apply(connected)
    for (let spins = 0; spins < 60 && !store.data.pending_input[sessionID]?.length; spins++) await settle()
    expect(store.pendingDelivery(sessionID, "msg_waiting")).toBe("queue")
    gate.release?.()
    await early.catch(() => undefined)
    await settle()
    await settle()
    expect(store.pendingDelivery(sessionID, "msg_waiting")).toBe("queue")
    // Nobody asked again, and the session is followed.
    expect(store.data.message[sessionID]?.map((message) => message.id)).toEqual(["msg_first", "msg_waiting"])
    const reads = kernel.counts.messages
    const next = commit("prompted", prompt("msg_waiting", "queue"))
    store.apply({
      type: "sync",
      syncEvent: { id: next.id, type: next.versioned, seq: next.seq, aggregateID: sessionID, data: next.data },
    } as Parameters<typeof store.apply>[0])
    expect(store.data.pending_input[sessionID]).toEqual([])
    expect(store.data.message[sessionID]?.map((message) => message.id)).toEqual(["msg_first", "msg_waiting"])
    expect(kernel.counts.messages).toBe(reads)
  })
})

describe("background completions", () => {
  test("a completion whose turn cannot be known is read from the kernel, not guessed", async () => {
    const { kernel, commit, prompt } = server()
    const model = { id: "model", providerID: "provider" }
    commit("step.started", { assistantMessageID: "msg_launcher", agent: "build", model })
    // Enough later messages that the newest page does not reach the launching turn.
    for (let index = 0; index < 30; index++) commit("prompted", prompt("msg_user_" + String(index).padStart(2, "0")))
    const store = createServerSession(kernel.client as unknown as ZaovraClient)
    store.apply(connected)
    await store.sync(sessionID)
    expect(store.data.message[sessionID]?.some((message) => message.id === "msg_launcher")).toBe(false)
    const reads = kernel.counts.messages
    // An older kernel's completion event does not name its turn.
    const done = commit("prompted", {
      ...prompt("msg_done", "queue"),
      completion: { type: "bash-completion", sourceMessageID: "msg_launcher", jobID: "job" },
    })
    store.apply({ type: done.type, properties: done.data })
    store.apply({
      type: "sync",
      syncEvent: { id: done.id, type: done.versioned, seq: done.seq, aggregateID: sessionID, data: done.data },
    } as Parameters<typeof store.apply>[0])
    await settle()
    await settle()
    expect(kernel.counts.messages).toBeGreaterThan(reads)
    const notice = store.data.part.msg_done?.[0]
    expect(notice?.type === "text" && notice.metadata?.zaovraTurn).toBe("msg_first")
  })
})
