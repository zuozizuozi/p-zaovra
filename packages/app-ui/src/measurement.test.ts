import { expect, test } from "bun:test"
import { createSubmissions, type MeasurementAPI } from "./measurement"

function fixture() {
  const calls: number[] = []
  const queue = createSubmissions()
  const api: MeasurementAPI = {
    status: async () => undefined,
    choose: async () => undefined,
    accepted: async (revision) => {
      calls.push(revision)
    },
    subscribe: () => () => {},
  }
  const opt = (allowed = true, revision = 1) =>
    queue.configure({ choice: allowed ? "allowed" : "declined", deleting: false, revision }, api)
  const event = (type: string, id = "request", completion?: string) =>
    queue.observe({
      type: "sync",
      syncEvent: { type: "session.next." + type + ".1", data: { messageID: id, completion } },
    })
  return { calls, queue, opt, event }
}

test("a user prompt only counts on promotion, not on queue admission", () => {
  const f = fixture()
  f.opt()
  f.queue.start("request")
  f.event("prompt.admitted")
  f.event("prompted", "subtask")
  expect(f.calls).toEqual([])
  f.event("prompted")
  f.event("prompted")
  expect(f.calls).toEqual([1])
})
test("cancellations, unacknowledged submissions, automatic completions and unrelated events never count", () => {
  const f = fixture()
  f.opt()
  f.queue.start("request")
  f.event("prompt.cancelled")
  f.event("prompted")
  f.queue.start("failed")
  f.queue.forget("failed")
  f.event("prompted", "failed")
  f.queue.start("background")
  f.event("prompted", "background", "automatic")
  f.event("prompted", "unrelated")
  expect(f.calls).toEqual([])
})
test("later consent never counts older submissions or pending work after withdrawal", () => {
  const f = fixture()
  const before = f.queue.capture()
  f.queue.start("before")
  f.opt()
  f.queue.start("slow-preparation", before)
  f.event("prompted", "slow-preparation")
  f.event("prompted", "before")
  f.queue.start("request")
  f.opt(false, 2)
  f.opt(true, 3)
  f.event("prompted")
  expect(f.calls).toEqual([])
  f.queue.start("new")
  f.queue.observe({ type: "session.next.prompted", properties: { messageID: "new" } })
  expect(f.calls).toEqual([3])
})
