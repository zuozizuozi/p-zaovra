import { describe, expect, test } from "bun:test"
import type { AssistantMessage, Message, UserMessage } from "@zaovra-ai/sdk/v2"
import { isTimelineReady, loadOlderTimeline, selectUserMessages, selectVisibleUserMessages } from "./model"

const user = (id: string) => ({ id, role: "user" }) as UserMessage
const assistant = (id: string) => ({ id, role: "assistant" }) as AssistantMessage

describe("timeline model", () => {
  test("promoted user messages follow execution order, with local and unpromoted bubbles last", () => {
    const items = [
      { ...user("msg_1"), time: { created: 3 }, seq: -1 },
      { ...user("msg_2"), time: { created: 4 }, seq: 180 },
      { ...user("msg_3"), time: { created: 5 } },
      { ...user("msg_4"), time: { created: 6 }, seq: 54 },
      { ...user("msg_5"), time: { created: 7 }, seq: 179 },
    ]
    const users = selectUserMessages(items)
    expect(users.map((item) => item.id)).toEqual(["msg_1", "msg_4", "msg_5", "msg_2", "msg_3"])
    expect(selectVisibleUserMessages(users, "msg_2").map((item) => item.id)).toEqual(["msg_1", "msg_4", "msg_5"])
    expect(items[1].id).toBe("msg_2")
  })

  test("selects users and applies the revert boundary", () => {
    const messages: Message[] = [user("msg_1"), assistant("msg_2"), user("msg_3"), user("msg_5")]
    const users = selectUserMessages(messages)

    expect(users.map((message) => message.id)).toEqual(["msg_1", "msg_3", "msg_5"])
    expect(selectVisibleUserMessages(users, "msg_5").map((message) => message.id)).toEqual(["msg_1", "msg_3"])
    expect(selectVisibleUserMessages(users)).toBe(users)
  })

  test("revert keeps chronologically older shell continuations despite their ID prefix", () => {
    const messages = [user("msg_old"), user("msg_bash_old"), user("msg_new")]
    expect(selectVisibleUserMessages(messages, "msg_new").map((message) => message.id)).toEqual([
      "msg_old",
      "msg_bash_old",
    ])
  })

  test("waits for an assistant-only load to hydrate its user root", () => {
    expect(isTimelineReady([assistant("msg_2")], true)).toBe(false)
    expect(isTimelineReady([user("msg_1"), assistant("msg_2")], true)).toBe(true)
    expect(isTimelineReady([], false)).toBe(true)
  })

  test("loads exactly one opaque cursor page", async () => {
    let calls = 0
    const anchors: Array<string | boolean> = []

    await loadOlderTimeline({
      sessionID: () => "ses_test",
      more: () => true,
      loading: () => false,
      loadMore: async () => {
        calls += 1
      },
      before: () => anchors.push("before"),
      after: (done) => anchors.push("after", done),
    })

    expect(calls).toBe(1)
    expect(anchors).toEqual(["before", "after", true])
  })

  test("stops when a page adds no raw messages", async () => {
    let calls = 0
    await loadOlderTimeline({
      sessionID: () => "ses_test",
      more: () => true,
      loading: () => false,
      loadMore: async () => {
        calls += 1
      },
    })

    expect(calls).toBe(1)
  })

  test("does not restore an anchor after the session changes", async () => {
    let sessionID = "ses_old"
    let restore = 0

    await loadOlderTimeline({
      sessionID: () => sessionID,
      more: () => true,
      loading: () => false,
      loadMore: async () => {
        sessionID = "ses_new"
      },
      after: () => {
        restore += 1
      },
    })

    expect(restore).toBe(0)
  })

  test("releases the anchor when loading history fails", async () => {
    let restore = 0

    await expect(
      loadOlderTimeline({
        sessionID: () => "ses_test",
        more: () => true,
        loading: () => false,
        loadMore: async () => {
          throw new Error("history failed")
        },
        after: () => {
          restore += 1
        },
      }),
    ).rejects.toThrow("history failed")

    expect(restore).toBe(1)
  })
})
