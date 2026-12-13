import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { fileURLToPath } from "node:url"
import { Agent } from "../src/agent"
import { FileSystem } from "../src/filesystem"
import { Model } from "../src/model"
import { Project } from "../src/project"
import { Pty } from "../src/pty"
import { Question } from "../src/question"
import { Session } from "../src/session"
import { SessionInput } from "../src/session-input"
import { SessionMessage } from "../src/session-message"
import { SessionOutcome } from "../src/session-outcome"
import { SessionUsage } from "../src/session-usage"
import { SessionTodo } from "../src/session-todo"
import { Work } from "../src/work"
import { optional } from "../src/schema"

describe("contract hygiene", () => {
  test("recovery diagnostics and superseded fragments remain optional in old histories", () => {
    const recovery = { id: "retry", started: 1000, ended: 3000, attempts: 2, phase: "recovered" as const }
    const message = Schema.decodeUnknownSync(SessionMessage.Synthetic)({
      type: "synthetic",
      id: SessionMessage.ID.create(),
      sessionID: "ses_test",
      time: { created: 0 },
      text: "diagnostic",
      recovery,
    })
    expect(Schema.encodeSync(SessionMessage.Synthetic)(message).recovery).toEqual(recovery)
    expect(Schema.encodeSync(SessionMessage.Synthetic)({ ...message, recovery: undefined })).not.toHaveProperty(
      "recovery",
    )
    expect(
      Schema.decodeUnknownSync(SessionMessage.AssistantText)({ type: "text", id: "part", text: "old" }).superseded,
    ).toBeUndefined()
    expect(
      Schema.decodeUnknownSync(SessionMessage.AssistantText)({
        type: "text",
        id: "part",
        text: "half",
        superseded: true,
      }).superseded,
    ).toBe(true)
  })
  test("host completion is optional and preserves its validated task identity on the wire", () => {
    const completion = { type: "bash-completion" as const, sourceMessageID: "msg_original", jobID: "job_task" }
    const decode = Schema.decodeUnknownSync(SessionInput.Admitted)
    const input = {
      admittedSeq: 1,
      id: "msg_host",
      sessionID: "ses_task",
      prompt: { text: "Task completed" },
      delivery: "queue",
      timeCreated: 2,
    }
    expect(Schema.encodeSync(SessionInput.Admitted)(decode(input))).not.toHaveProperty("completion")
    expect(Schema.encodeSync(SessionInput.Admitted)(decode({ ...input, completion })).completion).toEqual(completion)
    expect(() =>
      Schema.decodeUnknownSync(SessionMessage.HostCompletion)({ ...completion, sourceMessageID: "invalid" }),
    ).toThrow()
  })
  test("compaction and delivery phases round trip without changing old terminations", () => {
    const stop = { category: "request", message: "paused" } as const
    const decode = Schema.decodeUnknownSync(SessionOutcome.Termination)
    const encode = Schema.encodeSync(SessionOutcome.Termination)
    expect(encode(decode(stop))).toEqual(stop)
    expect(encode({ ...stop, phase: undefined })).not.toHaveProperty("phase")
    const summary = { ...stop, phase: "compaction" } as const
    expect(encode(decode(summary))).toEqual(summary)
    const repair = { category: "budget", phase: "delivery", message: "repair timeout" } as const
    expect(encode(decode(repair))).toEqual(repair)
    expect(() => decode({ ...stop, phase: "other" })).toThrow()
  })

  test("optional properties preserve transformations and omit undefined while encoding", () => {
    const Value = Schema.Struct({ value: optional(Schema.FiniteFromString) })
    expect(Schema.decodeUnknownSync(Value)({ value: "1" })).toEqual({ value: 1 })
    expect(Schema.encodeSync(Value)({ value: 1 })).toEqual({ value: "1" })
    expect(Schema.encodeSync(Value)({ value: undefined })).toEqual({})
  })

  test("todo status and priority preserve arbitrary strings", () => {
    const decode = Schema.decodeUnknownSync(SessionTodo.Info)
    expect(decode({ content: "ship", status: "waiting", priority: "urgent" })).toEqual({
      content: "ship",
      status: "waiting",
      priority: "urgent",
    })
  })

  test("current ID constructors expose create", () => {
    expect(Question.ID.create()).toStartWith("que_")
    expect(Pty.ID.create()).toStartWith("pty_")
    expect(Work.GoalID.create()).toStartWith("goal_")
    expect(Work.TaskID.create()).toStartWith("task_")
    expect(Work.HandoffID.create()).toStartWith("handoff_")
    expect(Work.MemoryResolutionID.create()).toStartWith("memory_resolution_")
    expect(Work.WorkerID.create()).toStartWith("worker_")
    expect(Work.WorkerJobID.create()).toStartWith("worker_job_")
  })

  test("reusable public identifiers are stable and unique", () => {
    const identifiers = [
      Agent.Color,
      FileSystem.Submatch,
      Model.Ref,
      Model.Capabilities,
      Model.Cost,
      Model.Api,
      Project.Icon,
      Project.Commands,
      Project.Time,
      Project.Info,
      Pty.Info,
      Session.ListAnchor,
      SessionMessage.HostCompletion,
      SessionOutcome.ExecutionValue,
      SessionOutcome.ExecutionCondition,
      SessionOutcome.ExecutionEnvironment,
      SessionOutcome.ExecutionContext,
      SessionUsage.CachePoint,
      SessionUsage.CacheReport,
      Work.GoalStatus,
      Work.TaskStatus,
      Work.AttemptStatus,
      Work.Criterion,
      Work.Budget,
      Work.Usage,
      Work.GoalTime,
      Work.GoalInfo,
      Work.TaskTime,
      Work.TaskInfo,
      Work.Failure,
      Work.AttemptTime,
      Work.AttemptInfo,
      Work.EvidenceInfo,
      Work.Finding,
      Work.EvaluationInfo,
      Work.HandoffItemKind,
      Work.MemoryScope,
      Work.HandoffItem,
      Work.HandoffOutput,
      Work.HandoffInfo,
      Work.MemoryResolutionInfo,
      Work.ProjectMemoryCandidate,
      Work.ProjectMemoryEntry,
      Work.ProjectMemoryView,
      Work.WorkerCapability,
      Work.WorkerStatus,
      Work.WorkerCredentialStatus,
      Work.WorkerExecutionMode,
      Work.WorkerLocationMapping,
      Work.WorkerInfo,
      Work.WorkerEnrollment,
      Work.WorkerAssignmentInfo,
      Work.WorkerJobStatus,
      Work.WorkerCommandOperation,
      Work.WorkerFileOperation,
      Work.WorkerJobOperation,
      Work.WorkerCommandResult,
      Work.WorkerFileResult,
      Work.WorkerJobResult,
      Work.WorkerJobAssignment,
      Work.WorkerJobInfo,
      Work.WorkerPollInfo,
      Work.WorkerLeaseInfo,
      Work.GoalPlacementInfo,
      Work.RoleID,
      Work.RoleCapability,
      Work.WorkspaceAccess,
      Work.RoleContract,
    ].map((schema) => schema.ast.annotations?.identifier)

    expect(identifiers.every((identifier) => typeof identifier === "string")).toBe(true)
    expect(new Set(identifiers).size).toBe(identifiers.length)
  })

  test("current source avoids Any and mutable contract wrappers", async () => {
    const files = [...new Bun.Glob("*.ts").scanSync(fileURLToPath(new URL("../src", import.meta.url)))].filter(
      (file) => !file.endsWith("-v1.ts"),
    )
    const source = await Promise.all(
      files.map((file) => Bun.file(new URL(`../src/${file}`, import.meta.url)).text()),
    ).then((values) => values.join("\n"))

    expect(source).not.toContain("Schema.Any")
    expect(source).not.toContain("Schema.mutable")
  })
})
