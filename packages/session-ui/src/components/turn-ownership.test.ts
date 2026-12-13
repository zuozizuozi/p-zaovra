import { expect, test } from "bun:test"
import type { AssistantMessage, Message, Part, UserMessage } from "@zaovra-ai/sdk/v2"
import { activeTurnMessage, displayTurnOwners, turnDuration, turnStarts } from "./turn-ownership"

const user = (id: string, created: number): UserMessage => ({
  id,
  sessionID: "session",
  role: "user",
  time: { created },
  agent: "build",
  model: { providerID: "fixture", modelID: "fixture" },
})
const text = (id: string, source?: string): Extract<Part, { type: "text" }> => ({
  id: `${id}:text`,
  messageID: id,
  sessionID: "session",
  type: "text",
  text: "structural fixture",
  synthetic: true,
  metadata: source ? { zaovraSourceMessageID: source } : undefined,
})
const human = (id: string): Part => ({ ...text(id), synthetic: false })
const answer = (id: string, parentID: string, created: number) =>
  ({
    id,
    parentID,
    sessionID: "session",
    role: "assistant",
    time: { created, completed: created + 1 },
  }) as AssistantMessage

test("execution time spans the first assistant step to the final result, including tools between steps", () => {
  const start = 8 * 60 * 60 * 1000
  const first = answer("step", "queued", start)
  const last = answer("report", "synthetic", start + 4900)
  expect(turnDuration([last, first])).toBe(4901)
  expect(turnDuration([first, last])).toBe(4901)
})

test("promotion excludes waiting behind another turn and includes the first provider response", () => {
  const prompt = user("queued", 2)
  const delay = 8 * 60 * 60 * 1000
  const first = answer("first", "queued", delay + 10000)
  const starts = turnStarts([
    answer("previous", "prior", delay - 1),
    { ...prompt, time: { created: 2, promoted: delay + 1000 } },
    first,
  ])
  expect(turnDuration([first], starts.get("queued"))).toBe(9001)
})

test("legacy turns only exclude proven waits from the same session", () => {
  const starts = turnStarts([
    user("prior", 1),
    answer("first", "prior", 9000),
    { ...answer("other", "second", 11000), sessionID: "second" },
    user("queued", 2),
    user("later", 15000),
  ])
  expect(starts.get("prior")).toBe(1)
  expect(starts.get("queued")).toBe(9001)
  expect(starts.get("later")).toBe(15000)
})

test("incomplete and invalid assistant timings cannot fabricate a duration", () => {
  const pending = { time: { created: 1 } }
  const reversed = { time: { created: 6, completed: 5 } }
  expect(turnDuration([])).toBeUndefined()
  expect(turnDuration([pending, reversed])).toBeUndefined()
  expect(turnDuration([pending, reversed, { time: { created: 20, completed: 20 } }])).toBe(0)
})

test("the sanitized two-round shell fixture uses creation order, never shell ID order", () => {
  const messages = [
    user("msg_1_human", 1),
    user("msg_bash_1", 2),
    answer("msg_2_answer", "msg_bash_1", 4),
    user("msg_3_human", 6),
    user("msg_bash_2", 7),
    answer("msg_4_answer", "msg_bash_2", 9),
  ]
  const before = messages.toSorted((a, b) => a.id.localeCompare(b.id))
  const owners = displayTurnOwners(before, (id) => (id.startsWith("msg_bash") ? [text(id)] : [human(id)]))
  expect(owners.get("msg_bash_1")).toBe("msg_1_human")
  expect(owners.get("msg_bash_2")).toBe("msg_3_human")
  expect(before.map((m) => m.id)).toEqual([...before].map((m) => m.id).sort())
})

test("explicit completion source wins over a newer human and survives reconnect ordering", () => {
  const messages: Message[] = [user("old", 1), answer("old-answer", "old", 2), user("new", 3), user("completion", 4)]
  const owners = displayTurnOwners(messages.toReversed(), (id) => (id === "completion" ? [text(id, "old-answer")] : []))
  expect(owners.get("completion")).toBe("old")
  expect(owners.get("new")).toBe("new")
})

test("same-millisecond, missing explicit parent and source cycles remain unassigned", () => {
  const messages = [user("old", 1), user("new", 3), user("same", 3), user("missing", 4), user("cycle", 5)]
  const parts = (id: string) =>
    id === "same" ? [text(id)] : id === "missing" ? [text(id, "absent")] : id === "cycle" ? [text(id, id)] : [human(id)]
  const owners = displayTurnOwners(messages, parts)
  expect(owners.get("same")).toBe("same")
  expect(owners.get("missing")).toBe("missing")
  expect(owners.get("cycle")).toBe("cycle")
})

test("pagination resolves an older source only when that source is hydrated", () => {
  const part = (id: string) => (id === "completion" ? [text(id, "parent")] : [])
  const page = [user("new", 3), user("completion", 4)]
  expect(displayTurnOwners(page, part).get("completion")).toBe("completion")
  expect(displayTurnOwners([user("parent", 1), ...page], part).get("completion")).toBe("parent")
})

test("compaction continuations and stopped-turn followups do not adopt the next input", () => {
  const messages = [user("old", 1), user("compact", 2), answer("stopped", "compact", 3), user("new", 4)]
  const parts = (id: string): Part[] =>
    id === "compact" ? [{ id: "c", messageID: id, sessionID: "session", type: "compaction", auto: true }] : [human(id)]
  expect(displayTurnOwners(messages, parts).get("compact")).toBe("old")
})

test("unhydrated roots and cross-session sources never lend a newer owner", () => {
  const messages = [user("old", 1), user("loading", 3), user("followup", 4)]
  const parts = (id: string) => (id === "loading" ? [] : id === "followup" ? [text(id)] : [human(id)])
  expect(displayTurnOwners(messages, parts).get("followup")).toBe("followup")
  const alien = { ...user("alien", 1), sessionID: "other" }
  expect(
    displayTurnOwners([alien, user("followup", 4)], (id) =>
      id === "followup" ? [text(id, "alien")] : [human(id)],
    ).get("followup"),
  ).toBe("followup")
})

test("a queued input promoted after a later steer owns the next response", () => {
  const messages = [
    { ...user("old", 1), seq: -2 },
    { ...user("queued", 2), seq: 180 },
    { ...user("continue", 3), seq: 54 },
    { ...answer("finished", "continue", 4), seq: 158, finish: "stop" },
    { ...user("receipt", 5), seq: 179 },
    user("pending", 6),
  ]
  const parts = (id: string) => (id === "receipt" ? [text(id)] : [human(id)])
  expect(displayTurnOwners(messages, parts).get("receipt")).toBe("continue")
  expect(activeTurnMessage(messages, parts, { type: "busy" }, (id) => id === "pending")).toBe("queued")
  expect(messages.map((item) => item.id)).toEqual(["old", "queued", "continue", "finished", "receipt", "pending"])
})

test("a turn waiting for an automatic retry is still the active turn", () => {
  const failed = { ...answer("msg_2_failed", "msg_1_human", 2), finish: "error" } as AssistantMessage
  const messages: Message[] = [user("msg_1_human", 1), failed]
  const parts = (id: string) => (id === "msg_1_human" ? [human(id)] : [])
  // The kernel will send the request again: the failed step did not end the turn.
  expect(activeTurnMessage(messages, parts, { type: "retry", attempt: 1, message: "retrying", next: 10 })).toBe(
    "msg_1_human",
  )
  // The same history with no retry pending is a settled turn.
  expect(activeTurnMessage(messages, parts, { type: "busy" })).toBeUndefined()
  expect(activeTurnMessage(messages, parts, { type: "idle" })).toBeUndefined()
})

test("a record with a kernel-recorded turn belongs to it, whatever the clock says", () => {
  // Two human messages share a timestamp and a notice follows: time alone cannot place the notice.
  const messages = [user("first", 1), user("second", 1), user("notice", 2), answer("reply", "notice", 3)]
  const parts = (id: string): Part[] =>
    id === "notice" ? [{ ...text(id), metadata: { zaovraTurn: "first" } }] : id === "reply" ? [] : [human(id)]
  expect(displayTurnOwners(messages, parts).get("notice")).toBe("first")
  // Until the page holding that user message is read, the notice is placed as before.
  expect(displayTurnOwners(messages.slice(1), parts).get("notice")).toBe("second")
})
