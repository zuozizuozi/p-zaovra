import { expect, test } from "bun:test"
import { DateTime } from "effect"
import { ModelV2 } from "@zaovra-ai/core/model"
import { ProviderV2 } from "@zaovra-ai/core/provider"
import { SessionMessage } from "@zaovra-ai/core/session/message"
import { SessionEfficiency } from "@zaovra-ai/core/session/efficiency"
import { SessionSchema } from "@zaovra-ai/core/session/schema"
import { HostHints } from "@zaovra-ai/core/system-context/host-hints"

const time = { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) }
function calls(names: string[]): SessionMessage.Assistant {
  return {
    id: SessionMessage.ID.create(),
    type: "assistant",
    agent: "build",
    time,
    model: { id: ModelV2.ID.make("model"), providerID: ProviderV2.ID.make("provider") },
    content: names.map((name, index) => ({
      type: "tool",
      id: `call-${index}`,
      name,
      time,
      state: {
        status: "completed",
        input: { command: "node --version", description: `probe ${index}` },
        content: [],
        structured: {},
      },
    })),
  }
}

test("interleaved repeated probes are advisory, preserve history, and ignore labels", () => {
  const history = [calls(["bash", "read", "bash"])]
  const before = JSON.stringify(history)
  expect(SessionEfficiency.repeatedInspection(history)).toEqual([
    { tool: "bash", previousCallID: "call-0", callID: "call-2" },
  ])
  expect(JSON.stringify(history)).toBe(before)
})

test("O6 efficiency ignores only root observation fields and retains actual inputs", () => {
  const history = (change: Record<string, unknown> = {}): SessionMessage.Assistant => ({
    ...calls([]),
    content: calls(["bash", "bash"]).content.map((part, index) => {
      if (part.type !== "tool" || part.state.status !== "completed") return part
      return {
        ...part,
        state: {
          ...part.state,
          input: {
            command: "printf ok",
            progress_hypothesis: `hypothesis ${index}`,
            progress_expected_evidence: `evidence ${index}`,
            ...(index ? change : {}),
          },
        },
      }
    }),
  })
  expect(SessionEfficiency.repeatedInspection([history()])).toHaveLength(1)
  for (const change of [
    { command: "printf changed" },
    { workdir: "other" },
    { timeout: 123 },
    { environment: { OMP_NUM_THREADS: "1" } },
  ]) {
    expect(SessionEfficiency.repeatedInspection([history(change)])).toEqual([])
  }
})

test("O6 identity retains nested fields and unknown tool semantics", () => {
  expect(SessionEfficiency.fingerprint("bash", { command: "ok", description: "a" })).toBe(
    SessionEfficiency.fingerprint("bash", { description: "b", command: "ok" }),
  )
  expect(SessionEfficiency.fingerprint("custom", { description: "a" })).not.toBe(
    SessionEfficiency.fingerprint("custom", { description: "b" }),
  )
  expect(SessionEfficiency.fingerprint("bash", { environment: { description: "a" } })).not.toBe(
    SessionEfficiency.fingerprint("bash", { environment: { description: "b" } }),
  )
})

test("two consecutive host-confirmed empty edits get a single review without sharing their input", () => {
  const failed = (
    id: string,
    options: { provider?: boolean; changed?: boolean; message?: string; structured?: boolean } = {},
  ): SessionMessage.Assistant => ({
    ...calls([]),
    content: [
      {
        type: "tool",
        id,
        time,
        name: "edit",
        provider: { executed: options.provider ?? false },
        state: {
          status: "error",
          input: {
            path: "untrusted.cjs",
            oldString: "private snippet",
            newString: options.changed ? "new" : "private snippet",
          },
          content: [],
          structured: options.structured ? { files: [] } : {},
          error: {
            type: "unknown",
            message: options.message ?? "No changes to apply: oldString and newString are identical.",
          },
        },
      },
    ],
  })
  const one = failed("one")
  const two = failed("two")
  const review: SessionMessage.Message = {
    type: "synthetic",
    id: SessionMessage.ID.create(),
    sessionID: SessionSchema.ID.make("ses_review"),
    time,
    text: HostHints.unchangedEdit(),
  }
  expect(review.text).toStartWith("Unchanged edit review:")
  expect(review.text).not.toContain("private snippet")
  expect(SessionEfficiency.repeatedUnchangedEdit([one])).toBe(false)
  expect(SessionEfficiency.repeatedUnchangedEdit([calls(["bash"]), one, two])).toBe(true)
  expect(SessionEfficiency.repeatedUnchangedEdit([one, two, review])).toBe(false)
  expect(SessionEfficiency.repeatedUnchangedEdit([one, calls(["read"]), two])).toBe(false)
  expect(SessionEfficiency.repeatedUnchangedEdit([one, two, calls(["edit"])])).toBe(false)
  expect(SessionEfficiency.repeatedUnchangedEdit([one, two, failed("third")])).toBe(false)
  for (const options of [{ provider: true }, { changed: true }, { message: "Unknown effect" }, { structured: true }])
    expect(SessionEfficiency.repeatedUnchangedEdit([one, failed("exception", options)])).toBe(false)
})

test("an edit rejected as unchanged does not mask a read loop", () => {
  const history = (message: string, structured: Record<string, unknown> = {}): SessionMessage.Assistant => ({
    ...calls([]),
    content: calls(["read", "edit", "read"]).content.map((part) => {
      if (part.type !== "tool" || part.name !== "edit") return part
      return {
        ...part,
        state: {
          status: "error",
          input: { path: "ledger.ts", oldString: "x", newString: "x" },
          structured,
          content: [],
          error: { type: "unknown", message },
        },
      }
    }),
  })
  const unchanged = "No changes to apply: oldString and newString are identical."
  expect(SessionEfficiency.repeatedInspection([history(unchanged)])).toEqual([
    { tool: "read", previousCallID: "call-0", callID: "call-2" },
  ])
  expect(SessionEfficiency.repeatedInspection([history("Outcome may have occurred")])).toEqual([])
  expect(SessionEfficiency.repeatedInspection([history(unchanged, { phase: "mutation", reason: "timeout" })])).toEqual(
    [],
  )
  expect(SessionEfficiency.repeatedInspection([calls(["read", "edit", "read"])])).toEqual([])
})

test("edits reset probe history and one durable review suppresses further reminders", () => {
  expect(SessionEfficiency.repeatedInspection([calls(["bash", "write", "bash"])])).toEqual([])
  expect(
    SessionEfficiency.repeatedInspection([
      calls(["read", "read"]),
      {
        type: "synthetic",
        id: SessionMessage.ID.create(),
        sessionID: SessionSchema.ID.make("ses_efficiency"),
        time,
        text: "Repeated inspection review: []",
      },
      calls(["read", "read"]),
    ]),
  ).toEqual([])
})
