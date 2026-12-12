import { WorkMergeReview } from "@zaovra-ai/core/work/merge-review"
import { $ } from "bun"
import { afterAll, describe, expect } from "bun:test"
import { DurableEventManifest } from "@zaovra-ai/schema/durable-event-manifest"
import { AgentV2 } from "@zaovra-ai/core/agent"
import { Work } from "@zaovra-ai/core/work"
import { LLMError, InvalidProviderOutputReason } from "@zaovra-ai/llm"
import { Database } from "@zaovra-ai/core/database/database"
import { EventV2 } from "@zaovra-ai/core/event"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { FSUtil } from "@zaovra-ai/core/fs-util"
import { Git } from "@zaovra-ai/core/git"
import { AppProcess } from "@zaovra-ai/core/process"
import { WorkAcceptance } from "@zaovra-ai/core/work/acceptance"
import { Global } from "@zaovra-ai/core/global"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { ProjectV2 } from "@zaovra-ai/core/project"
import { SessionV2 } from "@zaovra-ai/core/session"
import { SessionExecution } from "@zaovra-ai/core/session/execution"
import { SessionMessage } from "@zaovra-ai/core/session/message"
import { SessionInputTable, SessionMessageTable } from "@zaovra-ai/core/session/sql"
import { SessionProjector } from "@zaovra-ai/core/session/projector"
import { SessionStore } from "@zaovra-ai/core/session/store"
import { WorkExecution } from "@zaovra-ai/core/work/execution"
import { WorkExecutionLocal } from "@zaovra-ai/core/work/execution-local"
import { WorkController } from "@zaovra-ai/core/work/controller"
import { WorkRecovery } from "@zaovra-ai/core/work/recovery"
import { WorkArchitect } from "@zaovra-ai/core/work/architect"
import { WorkPlanner } from "@zaovra-ai/core/work/planner"
import { WorkProjector } from "@zaovra-ai/core/work/projector"
import { WorkReviewer } from "@zaovra-ai/core/work/reviewer"
import { WorkRemoteJob } from "@zaovra-ai/core/work/remote-job"
import { WorkRunner } from "@zaovra-ai/core/work/runner"
import { WorkGoalTable, WorkTaskTable, WorkWorkerTable } from "@zaovra-ai/core/work/sql"
import { WorkStore } from "@zaovra-ai/core/work/store"
import { WorkVerifier } from "@zaovra-ai/core/work/verifier"
import { DateTime, Effect, Fiber, Layer } from "effect"
import { adjust } from "effect/testing/TestClock"
import { eq } from "drizzle-orm"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const projects = Layer.succeed(
  ProjectV2.Service,
  ProjectV2.Service.of({
    resolve: (directory) => Effect.succeed({ id: ProjectV2.ID.global, directory }),
    directories: () => Effect.succeed([]),
    commit: () => Effect.void,
  }),
)
const reviewers = Layer.succeed(
  WorkReviewer.Service,
  WorkReviewer.Service.of({
    run: (input) =>
      Effect.succeed(
        Work.ReviewOutput.make({
          criteria: input.criteria.map((criterion) => ({
            criterionID: criterion.id,
            verdict: "pass",
            findings: [],
            allowsRepair: false,
          })),
        }),
      ),
  }),
)
const failingReviewers = Layer.succeed(
  WorkReviewer.Service,
  WorkReviewer.Service.of({
    run: (input) =>
      Effect.succeed(
        Work.ReviewOutput.make({
          criteria: input.criteria.map((criterion) => ({
            criterionID: criterion.id,
            verdict: "fail",
            findings: [{ code: "missing_test", message: "Missing boundary test", severity: "error" }],
            allowsRepair: true,
          })),
        }),
      ),
  }),
)
const nonRepairingReviewers = Layer.succeed(
  WorkReviewer.Service,
  WorkReviewer.Service.of({
    run: (input) =>
      Effect.succeed(
        Work.ReviewOutput.make({
          criteria: input.criteria.map((criterion) => ({
            criterionID: criterion.id,
            verdict: "fail",
            findings: [{ code: "manual_only", message: "Requires manual approval", severity: "error" }],
            allowsRepair: false,
          })),
        }),
      ),
  }),
)
const recoveryReviewers = Layer.succeed(
  WorkReviewer.Service,
  WorkReviewer.Service.of({
    run: (input) =>
      Effect.succeed(
        Work.ReviewOutput.make({
          criteria: input.criteria.map((criterion) => ({
            criterionID: criterion.id,
            verdict:
              input.task.acceptance?.scope === "final" || input.task.title === "Implement the recovery plan"
                ? "pass"
                : "fail",
            findings:
              input.task.acceptance?.scope === "final" || input.task.title === "Implement the recovery plan"
                ? []
                : [{ code: "stalled", message: "The original approach is still stalled", severity: "error" }],
            allowsRepair:
              input.task.acceptance?.scope !== "final" && input.task.title !== "Implement the recovery plan",
          })),
        }),
      ),
  }),
)
const planners = Layer.succeed(
  WorkPlanner.Service,
  WorkPlanner.Service.of({
    run: (input) =>
      Effect.succeed(
        Work.PlanOutput.make({
          tasks: [
            {
              key: "implementation",
              title: "Implement the Goal",
              instructions: input.goal.objective,
              dependsOn: [],
              role: "build",
              isolation: "shared",
              criteria: input.goal.acceptanceCriteria.map((criterion) => criterion.id),
            },
          ],
        }),
      ),
  }),
)
const architects = Layer.succeed(
  WorkArchitect.Service,
  WorkArchitect.Service.of({
    run: (input) => {
      const blocked = input.tasks.filter(
        (task) => task.status === "blocked" && task.role !== "work-architect" && task.role !== "work-planner",
      )
      return Effect.succeed(
        Work.ReplanOutput.make({
          supersedes: blocked.map((task) => task.id),
          tasks: [
            {
              key: "recovery",
              title: "Implement the recovery plan",
              instructions: "Address the recorded failure with a different implementation approach",
              dependsOn: [],
              role: "build",
              isolation: "shared",
              criteria: blocked.flatMap((task) => task.criteria),
            },
          ],
        }),
      )
    },
  }),
)
const runnerNodes = LayerNode.group([
  Database.node,
  EventV2.node,
  FSUtil.node,
  AppProcess.node,
  Git.node,
  SessionProjector.node,
  SessionStore.node,
  SessionV2.node,
  WorkProjector.node,
  WorkRemoteJob.node,
  WorkStore.node,
  WorkController.node,
  Work.node,
  WorkRunner.node,
  WorkMergeReview.node,
])
const artifactRoot = path.join(os.tmpdir(), `zaovra-work-runner-${process.pid}-${Date.now()}`)
afterAll(() => fs.rm(artifactRoot, { recursive: true, force: true }))
const runnerLayer = (
  reviewerLayer: Layer.Layer<WorkReviewer.Service>,
  executionLayer: Layer.Layer<SessionExecution.Service> = SessionExecution.noopLayer,
  plannerLayer: Layer.Layer<WorkPlanner.Service> = planners,
) =>
  AppNodeBuilder.build(runnerNodes, [
    [ProjectV2.node, projects],
    [Global.node, Global.layerWith({ data: artifactRoot })],
    [SessionExecution.node, executionLayer],
    [WorkExecution.node, WorkExecution.noopLayer],
    [WorkArchitect.node, architects],
    [WorkPlanner.node, plannerLayer],
    [WorkReviewer.node, reviewerLayer],
  ])
const it = testEffect(runnerLayer(reviewers))
const finalRepairIt = testEffect(
  runnerLayer(
    Layer.succeed(
      WorkReviewer.Service,
      WorkReviewer.Service.of({
        run: (input) =>
          Effect.gen(function* () {
            const failed = input.task.acceptance?.scope === "final" && input.attempt.number === 2
            if (input.task.acceptance?.scope === "local") {
              expect(
                input.criteria.every(
                  (criterion) => !input.goal.acceptanceCriteria.some((global) => global.id === criterion.id),
                ),
              ).toBe(true)
            }
            return {
              criteria: input.criteria.map((criterion) => ({
                criterionID: criterion.id,
                verdict: failed ? ("fail" as const) : ("pass" as const),
                findings: failed
                  ? [
                      {
                        message: "Fix the mobile contrast",
                        severity: "error" as const,
                        taskID: input.task.dependsOn[0]!,
                      },
                    ]
                  : [],
                allowsRepair: failed,
              })),
            }
          }),
      }),
    ),
  ),
)
const changedFinal = (file: string) =>
  testEffect(
    runnerLayer(
      Layer.succeed(
        WorkReviewer.Service,
        WorkReviewer.Service.of({
          run: (input) =>
            Effect.gen(function* () {
              if (input.task.acceptance?.scope === "final")
                yield* Effect.promise(() => Bun.write(path.join(input.goal.location.directory, file), "external edit"))
              return {
                criteria: input.criteria.map((criterion) => ({
                  criterionID: criterion.id,
                  verdict: "pass" as const,
                  findings: [],
                  allowsRepair: false,
                })),
              }
            }),
        }),
      ),
    ),
  )
const changedFinalIt = changedFinal("changed.txt")
const cachedFinalIt = changedFinal(".pytest_cache/result.txt")
const reviewIt = testEffect(runnerLayer(failingReviewers))
const nonRepairIt = testEffect(runnerLayer(nonRepairingReviewers))
const replanIt = testEffect(runnerLayer(recoveryReviewers))
const retryExecution = { calls: 0 }
const retryIt = testEffect(
  runnerLayer(
    reviewers,
    Layer.succeed(
      SessionExecution.Service,
      SessionExecution.Service.of({
        active: Effect.succeed(new Set()),
        resume: () =>
          Effect.sync(() => ++retryExecution.calls).pipe(
            Effect.flatMap((calls) => (calls < 3 ? Effect.die("temporary provider failure") : Effect.void)),
          ),
        wake: () => Effect.void,
        interrupt: () => Effect.void,
      }),
    ),
  ),
)
const concurrency = { active: 0, maximum: 0 }
const concurrencyIt = testEffect(
  runnerLayer(
    reviewers,
    Layer.succeed(
      SessionExecution.Service,
      SessionExecution.Service.of({
        active: Effect.succeed(new Set()),
        resume: () =>
          Effect.sync(() => {
            concurrency.active++
            concurrency.maximum = Math.max(concurrency.maximum, concurrency.active)
          }).pipe(
            Effect.andThen(Effect.sleep("50 millis")),
            Effect.ensuring(
              Effect.sync(() => {
                concurrency.active--
              }),
            ),
          ),
        wake: () => Effect.void,
        interrupt: () => Effect.void,
      }),
    ),
  ),
)
const goalID = Work.GoalID.make("goal_runner")
const providerFailureIt = testEffect(
  runnerLayer(
    reviewers,
    Layer.succeed(
      SessionExecution.Service,
      SessionExecution.Service.of({
        active: Effect.succeed(new Set()),
        resume: () =>
          Effect.fail(
            new LLMError({
              module: "SessionRunner",
              method: "run",
              reason: new InvalidProviderOutputReason({
                message: "Model output limit reached before the turn completed",
              }),
            }),
          ),
        wake: () => Effect.void,
        interrupt: () => Effect.void,
      }),
    ),
  ),
)

describe("WorkRunner", () => {
  providerFailureIt.effect("blocks a failed provider turn without replaying the Work attempt or verifying it", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Do not report truncated output as success",
        acceptanceCriteria: [],
      })
      yield* runner.run({ goalID, force: true })
      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 1 } })
      expect(yield* store.attempts(created.tasks[0].id)).toMatchObject([
        { kind: "execute", status: "failed", failure: { retryable: false } },
      ])
      expect(yield* store.evaluations(created.tasks[0].id)).toEqual([])
    }),
  )
  it.effect("runs a durable Planner Attempt before executing its validated graph", () =>
    Effect.gen(function* () {
      const directory = yield* Effect.promise(() => tmpdir())
      yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make(directory.path) },
        objective: "Implement the planned feature",
        planning: true,
        acceptanceCriteria: [{ description: "Feature is complete", required: true, evidence: "review" }],
      })

      yield* runner.run({ goalID, force: true })

      const tasks = yield* work.tasks(goalID)
      expect(yield* work.get(goalID)).toMatchObject({ status: "completed", usage: { attempts: 5 } })
      expect(tasks).toHaveLength(3)
      expect(tasks.find((task) => task.acceptance?.scope === "final")).toMatchObject({
        status: "completed",
        role: "qa",
        criteria: created.goal.acceptanceCriteria.map((criterion) => criterion.id),
      })
      expect(tasks.find((task) => task.role === "build")?.criteria).not.toContain(
        created.goal.acceptanceCriteria[0]!.id,
      )
      expect(tasks.find((task) => task.role === "work-planner")).toMatchObject({
        id: created.tasks[0]?.id,
        status: "completed",
      })
      expect(tasks.find((task) => task.role === "build")).toMatchObject({ status: "completed" })
      expect(yield* store.attempts(created.tasks[0].id)).toMatchObject([{ kind: "plan", status: "succeeded" }])
      const sessions = yield* SessionV2.Service
      const listed = yield* sessions.list()
      for (const task of tasks) {
        const attempts = yield* store.attempts(task.id)
        for (const attempt of attempts) {
          const session = listed.find((session) => session.id === attempt.sessionID)
          expect(session?.title.startsWith(`${task.title} · `)).toBe(true)
          expect(session?.title.endsWith(` · #${attempt.number}`)).toBe(true)
          expect(session?.inheritedDeadline).toBe(DateTime.toEpochMillis(created.goal.time.created) + 43_200_000)
          if (!attempt.sessionID) throw new Error("Local Attempt must own a Session")
          expect(yield* sessions.deadline(attempt.sessionID)).toBe(session?.inheritedDeadline)
          // This graph uses noop SessionExecution and fixed Planner/Reviewer.
          // Execute admits a durable prompt; it does not promote model history.
          if (attempt.kind === "execute")
            expect(yield* sessions.pendingInputs(attempt.sessionID)).toMatchObject([
              { prompt: { runPolicy: { mode: "unattended" } } },
            ])
        }
      }
    }),
  )

  it.effect("resumes a blocked Goal after credentials or subscription are repaired", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const events = yield* EventV2.Service
      const taskID = Work.TaskID.make("task_resume_after_auth")
      yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Continue after authentication is repaired",
        acceptanceCriteria: [{ description: "Task completes", required: true, evidence: "review" }],
        tasks: [{ id: taskID, title: "Resume implementation", instructions: "Continue the durable task" }],
      })
      yield* events.publish(Work.Event.GoalActivated, { goalID, timestamp: DateTime.makeUnsafe(2) })
      yield* events.publish(Work.Event.TaskReadied, {
        goalID,
        taskID,
        status: "ready",
        timestamp: DateTime.makeUnsafe(3),
      })
      yield* events.publish(Work.Event.TaskStarted, {
        goalID,
        taskID,
        status: "running",
        timestamp: DateTime.makeUnsafe(4),
      })
      yield* events.publish(Work.Event.TaskBlocked, {
        goalID,
        taskID,
        status: "blocked",
        reason: "SubscriptionRequiredError",
        timestamp: DateTime.makeUnsafe(5),
      })
      yield* events.publish(Work.Event.GoalBlocked, {
        goalID,
        reason: "SubscriptionRequiredError",
        timestamp: DateTime.makeUnsafe(6),
      })

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "completed" })
      expect((yield* work.tasks(goalID)).find((task) => task.id === taskID)).toMatchObject({ status: "completed" })
    }),
  )

  it.effect("runs an independent Architect Attempt and replaces a blocked Task with a durable recovery DAG", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const events = yield* EventV2.Service
      const store = yield* WorkStore.Service
      const blockedID = Work.TaskID.make("task_architect_blocked")
      yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Recover a blocked implementation",
        acceptanceCriteria: [{ description: "Recovery is complete", required: true, evidence: "review" }],
        budget: { maxReplans: 1 },
        tasks: [{ id: blockedID, title: "Failed implementation", instructions: "Original approach" }],
      })
      yield* events.publish(Work.Event.GoalActivated, { goalID, timestamp: DateTime.makeUnsafe(2) })
      yield* events.publish(Work.Event.TaskReadied, {
        goalID,
        taskID: blockedID,
        status: "ready",
        timestamp: DateTime.makeUnsafe(3),
      })
      yield* events.publish(Work.Event.TaskStarted, {
        goalID,
        taskID: blockedID,
        status: "running",
        timestamp: DateTime.makeUnsafe(4),
      })
      yield* events.publish(Work.Event.TaskBlocked, {
        goalID,
        taskID: blockedID,
        status: "blocked",
        reason: "Original approach made no progress",
        timestamp: DateTime.makeUnsafe(5),
      })
      yield* events.publish(Work.Event.GoalBlocked, {
        goalID,
        reason: "Original approach made no progress",
        timestamp: DateTime.makeUnsafe(6),
      })
      const architectTask = yield* work.requestReplan({
        goalID,
        taskID: Work.TaskID.make("task_architect_replan"),
        reason: "Use failure evidence to choose a different implementation",
      })

      yield* runner.run({ goalID, force: false })

      const tasks = yield* work.tasks(goalID)
      expect(yield* work.get(goalID)).toMatchObject({ status: "completed", usage: { attempts: 3 } })
      expect(tasks.find((task) => task.id === blockedID)).toMatchObject({ status: "superseded" })
      expect(tasks.find((task) => task.id === architectTask.id)).toMatchObject({
        status: "completed",
        role: "work-architect",
      })
      expect(tasks.find((task) => task.title === "Implement the recovery plan")).toMatchObject({
        status: "completed",
        role: "build",
      })
      expect(yield* store.attempts(architectTask.id)).toMatchObject([{ kind: "replan", status: "succeeded" }])
    }),
  )

  it.effect("finishes an Architect Task after restart when its replacement graph was already committed", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const events = yield* EventV2.Service
      const store = yield* WorkStore.Service
      const blockedID = Work.TaskID.make("task_replan_crash_blocked")
      const replacementID = Work.TaskID.make("task_replan_crash_replacement")
      yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Recover a committed replan",
        acceptanceCriteria: [{ description: "Recovery is complete", required: true, evidence: "review" }],
        tasks: [{ id: blockedID, title: "Blocked", instructions: "Blocked implementation" }],
      })
      yield* events.publish(Work.Event.GoalActivated, { goalID, timestamp: DateTime.makeUnsafe(2) })
      yield* events.publish(Work.Event.TaskReadied, {
        goalID,
        taskID: blockedID,
        status: "ready",
        timestamp: DateTime.makeUnsafe(3),
      })
      yield* events.publish(Work.Event.TaskStarted, {
        goalID,
        taskID: blockedID,
        status: "running",
        timestamp: DateTime.makeUnsafe(4),
      })
      yield* events.publish(Work.Event.TaskBlocked, {
        goalID,
        taskID: blockedID,
        status: "blocked",
        reason: "Blocked before replan",
        timestamp: DateTime.makeUnsafe(5),
      })
      const architectTask = yield* work.requestReplan({
        goalID,
        taskID: Work.TaskID.make("task_replan_crash_architect"),
        reason: "Recover after graph commit",
      })
      yield* events.publish(Work.Event.TaskReadied, {
        goalID,
        taskID: architectTask.id,
        status: "ready",
        timestamp: DateTime.makeUnsafe(6),
      })
      yield* events.publish(Work.Event.TaskStarted, {
        goalID,
        taskID: architectTask.id,
        status: "running",
        timestamp: DateTime.makeUnsafe(7),
      })
      const runningArchitect = yield* store.getTask(architectTask.id)
      if (!runningArchitect) return yield* Effect.die("Architect Task projection missing")
      const attemptID = Work.AttemptID.make("attempt_replan_crash")
      yield* events.publish(Work.Event.AttemptAdmitted, {
        goalID,
        timestamp: DateTime.makeUnsafe(8),
        info: Work.AttemptInfo.make({
          id: attemptID,
          goalID,
          taskID: architectTask.id,
          kind: "replan",
          number: 1,
          status: "admitted",
          inputRevision: runningArchitect.revision,
          time: { created: DateTime.makeUnsafe(8) },
        }),
      })
      yield* events.publish(Work.Event.AttemptStarted, {
        goalID,
        attemptID,
        ownerID: "owner-before-crash",
        fence: 1,
        timestamp: DateTime.makeUnsafe(9),
      })
      yield* events.publish(Work.Event.AttemptSettled, {
        goalID,
        attemptID,
        ownerID: "owner-before-crash",
        fence: 1,
        status: "succeeded",
        timestamp: DateTime.makeUnsafe(10),
      })
      const criterionID = (yield* work.get(goalID)).acceptanceCriteria[0].id
      yield* events.publish(Work.Event.TaskGraphReplanned, {
        goalID,
        architectTaskID: architectTask.id,
        supersededTaskIDs: [blockedID],
        timestamp: DateTime.makeUnsafe(11),
        tasks: [
          Work.TaskInfo.make({
            id: replacementID,
            goalID,
            title: "Committed recovery",
            instructions: "Complete the committed recovery",
            dependsOn: [blockedID],
            role: "build",
            status: "pending",
            criteria: [criterionID],
            attemptCount: 0,
            time: { created: DateTime.makeUnsafe(11), updated: DateTime.makeUnsafe(11) },
            revision: 0,
          }),
        ],
      })

      yield* runner.run({ goalID, force: false })

      expect(yield* work.get(goalID)).toMatchObject({ status: "completed", usage: { attempts: 3 } })
      expect(yield* store.getTask(architectTask.id)).toMatchObject({ status: "completed" })
      expect(yield* store.getTask(replacementID)).toMatchObject({ status: "completed" })
      return yield* Effect.void
    }),
  )

  replanIt.effect("automatically escalates a no-progress review loop to the bounded Architect", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Escape a stalled implementation strategy",
        acceptanceCriteria: [{ description: "The corrected strategy passes", required: true, evidence: "review" }],
        budget: { maxRepairAttempts: 3, maxReplans: 1 },
      })

      yield* runner.run({ goalID, force: true })

      const tasks = yield* work.tasks(goalID)
      expect(yield* work.get(goalID)).toMatchObject({ status: "completed", usage: { attempts: 7, repairs: 1 } })
      expect(tasks.find((task) => task.title === "Escape a stalled implementation strategy")).toMatchObject({
        status: "superseded",
      })
      expect(tasks.filter((task) => task.role === "work-architect")).toMatchObject([{ status: "completed" }])
      expect(tasks.find((task) => task.title === "Implement the recovery plan")).toMatchObject({
        status: "completed",
      })
    }),
  )

  concurrencyIt.live("runs independent isolated Tasks with bounded parallelism", () =>
    Effect.gen(function* () {
      concurrency.active = 0
      concurrency.maximum = 0
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const firstID = Work.TaskID.make("task_parallel_first")
      const secondID = Work.TaskID.make("task_parallel_second")
      yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Run independent Tasks",
        acceptanceCriteria: [],
        budget: { maxParallelTasks: 2 },
        tasks: [
          {
            id: firstID,
            title: "First",
            instructions: "First isolated Task",
            location: { directory: AbsolutePath.make("/isolated-first") },
          },
          {
            id: secondID,
            title: "Second",
            instructions: "Second isolated Task",
            location: { directory: AbsolutePath.make("/isolated-second") },
          },
        ],
      })

      yield* runner.run({ goalID, force: true })

      expect(concurrency.maximum).toBe(2)
      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 2 } })
    }),
  )

  it.live(
    "merges an isolated Task change set into the Goal workspace",
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(
          Effect.promise(() => tmpdir()),
          (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
        )
        yield* Effect.promise(async () => {
          await $`git init`.cwd(root.path).quiet()
          await $`git config core.fsmonitor false`.cwd(root.path).quiet()
          await $`git config commit.gpgsign false`.cwd(root.path).quiet()
          await $`git config user.email test@zaovra.test`.cwd(root.path).quiet()
          await $`git config user.name Test`.cwd(root.path).quiet()
          await fs.writeFile(path.join(root.path, "base.txt"), "base\n")
          await $`git add .`.cwd(root.path).quiet()
          await $`git commit -m initial`.cwd(root.path).quiet()
        })
        const destination = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(root.path)))
        const isolated = AbsolutePath.make(`${root.path}-work-runner-isolated`)
        yield* Effect.addFinalizer(() =>
          Effect.promise(() => fs.rm(isolated, { recursive: true, force: true })).pipe(Effect.ignore),
        )
        const git = yield* Git.Service
        const repository = yield* git.repo
          .discover(destination)
          .pipe(Effect.flatMap((result) => (result ? Effect.succeed(result) : Effect.die("Repository not found"))))
        const isolatedRepository = yield* git.worktree.create({ repository, directory: isolated })
        const content = "isolated change\n".repeat(6_000)
        yield* Effect.promise(() => fs.writeFile(path.join(isolated, "feature.txt"), content))
        yield* Effect.addFinalizer(() =>
          git.worktree.remove({ repository: isolatedRepository, directory: isolated, force: true }).pipe(Effect.ignore),
        )
        const work = yield* Work.Service
        const runner = yield* WorkRunner.Service
        const created = yield* work.create({
          id: goalID,
          location: { directory: destination },
          objective: "Merge isolated work",
          acceptanceCriteria: [],
          tasks: [
            {
              title: "Implement in isolation",
              instructions: "Create the feature",
              location: { directory: isolated },
            },
          ],
        })

        yield* runner.run({ goalID, force: true })

        const reviews = yield* WorkMergeReview.Service
        const taskID = created.tasks[0]!.id
        expect(yield* work.tasks(goalID)).toMatchObject([{ status: "merging" }])
        expect(yield* Effect.promise(() => Bun.file(path.join(destination, "feature.txt")).exists())).toBe(false)
        const pending = yield* reviews.read(goalID, taskID)
        expect(pending.approved).toBe(false)
        expect(pending.diff).toContain("isolated change")
        yield* reviews.decide(goalID, taskID, pending.token, false)
        yield* runner.run({ goalID, force: true })
        expect(yield* work.tasks(goalID)).toMatchObject([{ status: "merging" }])
        yield* reviews.decide(goalID, taskID, pending.token, true)
        yield* Effect.promise(() => Bun.write(path.join(destination, "base.txt"), "user change\n"))
        expect((yield* reviews.read(goalID, taskID)).approved).toBe(false)
        expect((yield* reviews.decide(goalID, taskID, pending.token, true).pipe(Effect.exit))._tag).toBe("Failure")
        yield* runner.run({ goalID, force: true })
        expect(yield* work.tasks(goalID)).toMatchObject([{ status: "merging" }])
        const refreshed = yield* reviews.read(goalID, taskID)
        yield* reviews.decide(goalID, taskID, refreshed.token, true)
        yield* Effect.promise(() => Bun.write(path.join(isolated, "feature.txt"), "changed candidate\n"))
        expect((yield* reviews.read(goalID, taskID)).approved).toBe(false)
        yield* runner.run({ goalID, force: true })
        expect(yield* Effect.promise(() => Bun.file(path.join(destination, "feature.txt")).exists())).toBe(false)
        yield* Effect.promise(() => Bun.write(path.join(isolated, "feature.txt"), content))
        const restored = yield* reviews.read(goalID, taskID)
        yield* reviews.decide(goalID, taskID, restored.token, true)
        yield* runner.run({ goalID, force: true })

        expect(yield* work.get(goalID)).toMatchObject({ status: "completed" })
        expect(yield* work.tasks(goalID)).toMatchObject([{ id: created.tasks[0]?.id, status: "completed" }])
        const history = yield* EventV2.readAggregate((yield* Database.Service).db, {
          aggregateID: goalID,
          limit: 100,
          manifest: DurableEventManifest.WorkDurable,
        })
        const prepared = history.events.find((event) => event.type === Work.Event.TaskMergeStarted.type)
        if (!prepared || prepared.type !== Work.Event.TaskMergeStarted.type)
          throw new Error("Merge input event missing")
        expect(prepared.data.changes).toBeUndefined()
        expect(prepared.data.artifact).toMatchObject({ digest: prepared.data.digest, mediaType: "text/x-diff" })
        expect(
          (yield* Effect.promise(() => fs.readFile(path.join(destination, "feature.txt"), "utf8"))).replaceAll(
            "\r\n",
            "\n",
          ),
        ).toBe(content)
        expect(
          yield* Effect.promise(() =>
            fs.stat(isolated).then(
              () => true,
              () => false,
            ),
          ),
        ).toBe(false)
      }),
    // Multiple independent Git snapshots and approval invalidations can run
    // past a minute on Windows. Keep the runner's actual leases unchanged.
    process.platform === "win32" ? 240_000 : 60_000,
  )

  it.live(
    "blocks self-committed isolated work without applying a partial diff",
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(
          Effect.promise(() => tmpdir()),
          (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
        )
        yield* Effect.promise(async () => {
          await $`git init`.cwd(root.path).quiet()
          await $`git config core.fsmonitor false`.cwd(root.path).quiet()
          await $`git config commit.gpgsign false`.cwd(root.path).quiet()
          await $`git config user.email test@zaovra.test`.cwd(root.path).quiet()
          await $`git config user.name Test`.cwd(root.path).quiet()
          await fs.writeFile(path.join(root.path, "base.txt"), "base\n")
          await $`git add .`.cwd(root.path).quiet()
          await $`git commit -m initial`.cwd(root.path).quiet()
        })
        const destination = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(root.path)))
        const isolated = AbsolutePath.make(`${root.path}-work-runner-isolated`)
        yield* Effect.addFinalizer(() =>
          Effect.promise(() => fs.rm(isolated, { recursive: true, force: true })).pipe(Effect.ignore),
        )
        const git = yield* Git.Service
        const repository = yield* git.repo
          .discover(destination)
          .pipe(Effect.flatMap((result) => (result ? Effect.succeed(result) : Effect.die("Repository not found"))))
        const isolatedRepository = yield* git.worktree.create({ repository, directory: isolated })
        const content = "isolated change\n".repeat(6_000)
        yield* Effect.promise(async () => {
          await fs.writeFile(path.join(isolated, "committed.txt"), "committed work\n")
          await $`git add .`.cwd(isolated).quiet()
          await $`git commit -m feature`.cwd(isolated).quiet()
          await fs.writeFile(path.join(isolated, "feature.txt"), content)
        })
        yield* Effect.addFinalizer(() =>
          git.worktree.remove({ repository: isolatedRepository, directory: isolated, force: true }).pipe(Effect.ignore),
        )
        const work = yield* Work.Service
        const runner = yield* WorkRunner.Service
        const created = yield* work.create({
          id: goalID,
          location: { directory: destination },
          objective: "Merge isolated work",
          acceptanceCriteria: [],
          tasks: [
            {
              title: "Implement in isolation",
              instructions: "Create the feature",
              location: { directory: isolated },
            },
          ],
        })

        yield* runner.run({ goalID, force: true })

        expect(yield* work.get(goalID)).toMatchObject({ status: "blocked" })
        expect(yield* work.tasks(goalID)).toMatchObject([{ id: created.tasks[0]?.id, status: "blocked" }])
        const database = yield* Database.Service
        const history = yield* EventV2.readAggregate(database.db, {
          aggregateID: goalID,
          limit: 100,
          manifest: DurableEventManifest.WorkDurable,
        })
        const conflict = history.events.find((event) => event.type === Work.Event.TaskMergeConflicted.type)
        if (!conflict || conflict.type !== Work.Event.TaskMergeConflicted.type) throw new Error("Missing conflict")
        expect(conflict.data.reason).toContain("1 个提交")
        const ref = conflict.data.reason.match(/refs\/zaovra\/snapshots\/[^；]+/)?.[0]
        expect(ref).toBeDefined()
        expect(yield* Effect.promise(() => $`git show ${`${ref}:committed.txt`}`.cwd(root.path).text())).toBe(
          "committed work\n",
        )
        expect(yield* Effect.promise(() => fs.stat(isolated).then(() => true))).toBe(true)
        expect(
          yield* Effect.promise(() =>
            fs.stat(path.join(destination, "feature.txt")).then(
              () => true,
              () => false,
            ),
          ),
        ).toBe(false)
        expect(
          yield* Effect.promise(() =>
            fs.stat(path.join(destination, "committed.txt")).then(
              () => true,
              () => false,
            ),
          ),
        ).toBe(false)
      }),
    60_000,
  )

  it.live(
    "archives cancelled isolated work before removing its worktree",
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(
          Effect.promise(() => tmpdir()),
          (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
        )
        yield* Effect.promise(async () => {
          await $`git init`.cwd(root.path).quiet()
          await $`git config core.fsmonitor false`.cwd(root.path).quiet()
          await $`git config commit.gpgsign false`.cwd(root.path).quiet()
          await $`git config user.email test@zaovra.test`.cwd(root.path).quiet()
          await $`git config user.name Test`.cwd(root.path).quiet()
          await fs.writeFile(path.join(root.path, "base.txt"), "base\n")
          await $`git add .`.cwd(root.path).quiet()
          await $`git commit -m initial`.cwd(root.path).quiet()
        })
        const destination = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(root.path)))
        const isolated = AbsolutePath.make(`${root.path}-work-runner-cancelled`)
        yield* Effect.addFinalizer(() =>
          Effect.promise(() => fs.rm(isolated, { recursive: true, force: true })).pipe(Effect.ignore),
        )
        const git = yield* Git.Service
        const repository = yield* git.repo
          .discover(destination)
          .pipe(Effect.flatMap((result) => (result ? Effect.succeed(result) : Effect.die("Repository not found"))))
        yield* git.worktree.create({ repository, directory: isolated })
        yield* Effect.promise(() => fs.writeFile(path.join(isolated, "unfinished.txt"), "recoverable work\n"))
        const work = yield* Work.Service
        yield* work.create({
          id: goalID,
          location: { directory: destination },
          objective: "Cancel isolated work safely",
          acceptanceCriteria: [],
          tasks: [
            {
              id: Work.TaskID.make("task_cancelled"),
              title: "Isolated",
              instructions: "Work",
              location: { directory: isolated },
            },
          ],
        })

        yield* work.cancel(goalID, "Test cancellation")

        expect(yield* work.get(goalID)).toMatchObject({ status: "cancelled" })
        expect(
          yield* Effect.promise(() =>
            fs.stat(isolated).then(
              () => true,
              () => false,
            ),
          ),
        ).toBe(false)
        const history = yield* EventV2.readAggregate((yield* Database.Service).db, {
          aggregateID: goalID,
          limit: 100,
          manifest: DurableEventManifest.WorkDurable,
        })
        const archived = history.events.find((event) => event.type === Work.Event.TaskIsolationArchived.type)
        expect(archived?.data).toMatchObject({ taskID: "task_cancelled", reason: "cancelled" })
      }),
    60_000,
  )

  it.effect("completes semantic criteria through an independent reviewer Session and Attempt", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const db = (yield* Database.Service).db
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Implement the feature",
        acceptanceCriteria: [{ description: "Tests pass", required: true, evidence: "test" }],
      })

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "completed", usage: { attempts: 2 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "completed", attemptCount: 2 })
      const attempts = yield* store.attempts(created.tasks[0].id)
      expect(attempts).toMatchObject([
        { kind: "execute", status: "succeeded", number: 1 },
        { kind: "review", status: "succeeded", number: 2 },
      ])
      expect(new Set(attempts.map((attempt) => attempt.sessionID)).size).toBe(2)
      expect(yield* db.select().from(SessionInputTable).all().pipe(Effect.orDie)).toHaveLength(1)
      expect((yield* store.evidence(created.tasks[0].id)).map((item) => item.producer).sort()).toEqual([
        "git-host/1",
        "work-reviewer/1",
      ])
      expect(yield* store.evaluations(created.tasks[0].id)).toMatchObject([{ verdict: "pass" }])
    }),
  )

  it.effect("does not create another Attempt after independent review completes", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Implement the feature",
        acceptanceCriteria: [{ description: "Tests pass", required: true, evidence: "test" }],
      })

      yield* runner.run({ goalID, force: true })
      yield* runner.run({ goalID, force: false })

      expect(yield* store.attempts(created.tasks[0].id)).toHaveLength(2)
    }),
  )

  reviewIt.effect("runs execute, review, repair, and review before no-progress stops rework", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Implement the feature",
        acceptanceCriteria: [{ description: "Boundary behavior is correct", required: true, evidence: "review" }],
      })

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 4, repairs: 1 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "blocked", attemptCount: 4 })
      expect(yield* store.attempts(created.tasks[0].id)).toMatchObject([
        { kind: "execute", status: "succeeded" },
        { kind: "review", status: "succeeded" },
        { kind: "repair", status: "succeeded" },
        { kind: "review", status: "succeeded" },
      ])
      expect(
        (yield* store.evaluations(created.tasks[0].id)).filter((evaluation) => evaluation.verdict === "fail"),
      ).toHaveLength(2)
    }),
  )

  nonRepairIt.effect("blocks reviewer failures that explicitly forbid automatic repair", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Require manual review",
        acceptanceCriteria: [{ description: "Manual approval is present", required: true, evidence: "review" }],
      })

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 2, repairs: 0 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "blocked", attemptCount: 2 })
      expect(yield* store.attempts(created.tasks[0].id)).toMatchObject([
        { kind: "execute", status: "succeeded" },
        { kind: "review", status: "succeeded" },
      ])
    }),
  )

  retryIt.effect("blocks an unclassified execution defect instead of replaying possible side effects", () =>
    Effect.gen(function* () {
      retryExecution.calls = 0
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Preserve an execution with an unknown outcome",
        budget: { maxAttemptsPerTask: 5 },
        acceptanceCriteria: [{ description: "Work completes", required: true, evidence: "review" }],
      })

      yield* runner.run({ goalID, force: true })

      expect(retryExecution.calls).toBe(1)
      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 1 } })
      expect(yield* store.attempts(created.tasks[0].id)).toMatchObject([
        { kind: "execute", status: "failed", failure: { retryable: false } },
      ])
    }),
  )

  retryIt.effect("keeps unknown execution outcomes blocked when runner wakeups repeat", () =>
    Effect.gen(function* () {
      retryExecution.calls = 0
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Do not mistake a repeated wakeup for recovery approval",
        budget: { maxAttemptsPerTask: 3 },
        acceptanceCriteria: [{ description: "Work completes", required: true, evidence: "review" }],
      })

      yield* runner.run({ goalID, force: true })

      expect(retryExecution.calls).toBe(1)
      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 1 } })
      yield* runner.run({ goalID, force: false })
      yield* runner.run({ goalID, force: true })
      expect(retryExecution.calls).toBe(1)
      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 1 } })
      expect(yield* store.attempts(created.tasks[0].id)).toMatchObject([
        { kind: "execute", status: "failed", failure: { retryable: false } },
      ])
    }),
  )

  it.live("enforces the Goal duration budget before admitting provider work", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Respect the duration budget",
        budget: { maxDurationMs: 1 },
        acceptanceCriteria: [{ description: "Work completes", required: true, evidence: "review" }],
      })

      yield* Effect.sleep("5 millis")
      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "budget_exhausted", usage: { attempts: 0 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "blocked", attemptCount: 0 })
    }),
  )

  it.effect("enforces the durable provider-turn budget before admitting more work", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Respect the provider-turn budget",
        budget: { maxTurns: 1 },
        acceptanceCriteria: [{ description: "Work completes", required: true, evidence: "review" }],
      })
      yield* db
        .update(WorkGoalTable)
        .set({ usage: { attempts: 0, repairs: 0, turns: 1, cost: 0 } })
        .where(eq(WorkGoalTable.id, goalID))
        .run()
        .pipe(Effect.orDie)

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "budget_exhausted", usage: { turns: 1 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "blocked", attemptCount: 0 })
    }),
  )

  it.effect("enforces the durable cost budget before admitting more work", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Respect the cost budget",
        budget: { maxCost: 0.5 },
        acceptanceCriteria: [{ description: "Work completes", required: true, evidence: "review" }],
      })
      yield* db
        .update(WorkGoalTable)
        .set({ usage: { attempts: 0, repairs: 0, turns: 0, cost: 0.5 } })
        .where(eq(WorkGoalTable.id, goalID))
        .run()
        .pipe(Effect.orDie)

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "budget_exhausted", usage: { cost: 0.5 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "blocked", attemptCount: 0 })
    }),
  )

  it.effect("blocks the Goal instead of fabricating a Handoff when Session messages cannot be decoded", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const events = yield* EventV2.Service
      const sessions = yield* SessionV2.Service
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Preserve Handoff integrity",
        acceptanceCriteria: [],
      })
      const taskID = created.tasks[0].id
      const sessionID = SessionV2.ID.make("ses_corrupt_handoff")
      yield* sessions.create({ id: sessionID, location: created.goal.location, agent: AgentV2.ID.make("build") })
      yield* events.publish(Work.Event.GoalActivated, { goalID, timestamp: DateTime.makeUnsafe(2) })
      yield* events.publish(Work.Event.TaskReadied, {
        goalID,
        taskID,
        status: "ready",
        timestamp: DateTime.makeUnsafe(3),
      })
      yield* events.publish(Work.Event.TaskStarted, {
        goalID,
        taskID,
        status: "running",
        timestamp: DateTime.makeUnsafe(4),
      })
      const task = yield* store
        .getTask(taskID)
        .pipe(Effect.flatMap((value) => (value ? Effect.succeed(value) : Effect.die("Task projection missing"))))
      const attemptID = Work.AttemptID.make("attempt_corrupt_handoff")
      yield* events.publish(Work.Event.AttemptAdmitted, {
        goalID,
        timestamp: DateTime.makeUnsafe(5),
        info: Work.AttemptInfo.make({
          id: attemptID,
          goalID,
          taskID,
          kind: "execute",
          number: 1,
          sessionID,
          status: "admitted",
          inputRevision: task.revision,
          time: { created: DateTime.makeUnsafe(5) },
        }),
      })
      yield* events.publish(Work.Event.AttemptStarted, {
        goalID,
        attemptID,
        ownerID: "runtime-1",
        fence: 1,
        timestamp: DateTime.makeUnsafe(6),
      })
      const corruptMessage: typeof SessionMessageTable.$inferInsert = {
        id: SessionMessage.ID.make("msg_corrupt_handoff"),
        session_id: sessionID,
        type: "assistant",
        seq: 1,
        data: { time: { created: 1 } },
      }
      yield* db.insert(SessionMessageTable).values(corruptMessage).run().pipe(Effect.orDie)
      yield* events.publish(Work.Event.AttemptSettled, {
        goalID,
        attemptID,
        status: "succeeded",
        ownerID: "runtime-1",
        fence: 1,
        timestamp: DateTime.makeUnsafe(7),
      })
      yield* events.publish(Work.Event.TaskVerificationStarted, {
        goalID,
        taskID,
        status: "verifying",
        timestamp: DateTime.makeUnsafe(8),
      })
      yield* events.publish(Work.Event.TaskCompleted, {
        goalID,
        taskID,
        status: "completed",
        timestamp: DateTime.makeUnsafe(9),
      })

      yield* runner.run({ goalID, force: false })

      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked" })
      expect(yield* store.getTask(taskID)).toMatchObject({ status: "completed" })
      expect(yield* store.handoff(taskID)).toBeUndefined()
    }),
  )

  it.live("completes only after the runtime records passing command evidence", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const temp = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      const directory = AbsolutePath.make(temp.path)
      const created = yield* work.create({
        id: goalID,
        location: { directory },
        objective: "Implement the feature",
        acceptanceCriteria: [
          {
            description: "Tests pass",
            required: true,
            evidence: "test",
            verifier: { type: "command", command: 'bun -e "process.exit(0)"' },
          },
        ],
      })

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "completed", usage: { attempts: 2 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "completed" })
      expect(yield* store.evidence(created.tasks[0].id)).toMatchObject([
        { kind: "test", payload: { type: "command", exitCode: 0 } },
        { kind: "diff", producer: "git-host/1" },
        { kind: "review" },
      ])
      expect(yield* store.evaluations(created.tasks[0].id)).toMatchObject([
        { verdict: "pass", findings: [] },
        { verdict: "pass", findings: [] },
      ])
    }),
  )

  it.live("stops after the same verifier failure signature makes no progress", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const directory = AbsolutePath.make(yield* fs.makeTempDirectoryScoped())
      const created = yield* work.create({
        id: goalID,
        location: { directory },
        objective: "Implement the feature",
        budget: { maxRepairAttempts: 3 },
        acceptanceCriteria: [
          {
            description: "Tests pass",
            required: true,
            evidence: "test",
            verifier: { type: "command", command: 'bun -e "process.exit(7)"' },
          },
        ],
      })

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 2, repairs: 1 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "blocked", attemptCount: 2 })
      expect(yield* store.evidence(created.tasks[0].id)).toHaveLength(2)
      expect(yield* store.evaluations(created.tasks[0].id)).toMatchObject([
        { verdict: "fail", findings: [{ code: "unexpected_exit" }] },
        { verdict: "fail", findings: [{ code: "unexpected_exit" }] },
      ])

      yield* runner.run({ goalID, force: true })
      expect(yield* work.get(goalID)).toMatchObject({ status: "blocked", usage: { attempts: 2 } })
      expect(yield* store.attempts(created.tasks[0].id)).toHaveLength(2)
    }),
  )

  it.live("exhausts the explicit Attempt budget without accepting a failed verifier", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const directory = AbsolutePath.make(yield* fs.makeTempDirectoryScoped())
      const created = yield* work.create({
        id: goalID,
        location: { directory },
        objective: "Implement the feature",
        budget: { maxAttemptsPerTask: 1 },
        acceptanceCriteria: [
          {
            description: "Tests pass",
            required: true,
            evidence: "test",
            verifier: { type: "command", command: 'bun -e "process.exit(7)"' },
          },
        ],
      })

      yield* runner.run({ goalID, force: true })

      expect(yield* work.get(goalID)).toMatchObject({ status: "budget_exhausted", usage: { attempts: 1 } })
      expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "blocked", attemptCount: 1 })
      expect(yield* store.evaluations(created.tasks[0].id)).toMatchObject([{ verdict: "fail" }])
    }),
  )

  it.live(
    "settles a remote Agent Attempt and applies its verified cumulative patch",
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(
          Effect.promise(() => tmpdir()),
          (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
        )
        yield* Effect.promise(async () => {
          await $`git init`.cwd(root.path).quiet()
          await $`git config core.fsmonitor false`.cwd(root.path).quiet()
          await $`git config commit.gpgsign false`.cwd(root.path).quiet()
          await $`git config user.email test@zaovra.test`.cwd(root.path).quiet()
          await $`git config user.name Test`.cwd(root.path).quiet()
          await fs.writeFile(path.join(root.path, "base.txt"), "base\n")
          await $`git add .`.cwd(root.path).quiet()
          await $`git commit -m initial`.cwd(root.path).quiet()
        })
        const directory = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(root.path)))
        const git = yield* Git.Service
        const repository = yield* git.repo
          .discover(directory)
          .pipe(Effect.flatMap((result) => (result ? Effect.succeed(result) : Effect.die("Repository not found"))))
        yield* Effect.promise(() => fs.writeFile(path.join(directory, "remote-agent.txt"), "remote Agent output\n"))
        const changes = yield* git.change.capture({ repository, path: directory })
        yield* git.change.discard({ repository, path: directory, index: "reset", untracked: "remove" })
        const workerID = Work.WorkerID.make("worker_runner_remote_agent")
        yield* (yield* Database.Service).db
          .insert(WorkWorkerTable)
          .values({
            id: workerID,
            runtime_id: Work.WorkerRuntimeID.make("worker_runtime_runner_remote"),
            capacity: 1,
            label: "Remote Agent Worker",
            capabilities: ["execute", "mcp"],
            workspace_roots: [directory],
            execution_mode: "remote",
            location_mappings: [{ controllerRoot: directory, workerRoot: directory }],
            time_created: Date.now(),
            time_heartbeat: Date.now(),
            expires_at: Date.now() + 60_000,
          })
          .run()
          .pipe(Effect.orDie)
        const work = yield* Work.Service
        const runner = yield* WorkRunner.Service
        const jobs = yield* WorkRemoteJob.Service
        const store = yield* WorkStore.Service
        const criterionID = Work.CriterionID.make("criterion_remote_agent_review")
        const created = yield* work.create({
          id: goalID,
          workerID,
          location: { directory },
          objective: "Apply remote Agent work",
          acceptanceCriteria: [
            { id: criterionID, description: "Remote implementation is correct", required: true, evidence: "review" },
          ],
          tasks: [
            {
              title: "Remote implementation",
              instructions: "Create remote-agent.txt",
              role: "developer",
              criteria: [criterionID],
            },
          ],
        })
        const run = yield* runner.run({ goalID, force: true }).pipe(Effect.forkChild)
        const assignment = yield* Effect.gen(function* () {
          while (true) {
            const claimed = (yield* jobs.claim({
              workerID,
              runtimeID: Work.WorkerRuntimeID.make("worker_runtime_runner_remote"),
              capacity: 1,
              recoverableJobIDs: [],
            })).jobs[0]
            if (claimed) return claimed
            yield* Effect.sleep(10)
          }
        })
        expect(assignment.operation).toMatchObject({ type: "agent", agent: "work-developer" })
        const digest = Work.ArtifactDigest.make(new Bun.CryptoHasher("sha256").update(changes).digest("hex"))
        const artifact = yield* jobs.uploadArtifact({
          workerID,
          jobID: assignment.id,
          fence: assignment.fence,
          label: "workspace.patch",
          digest,
          size: Buffer.byteLength(changes),
          content: changes,
        })
        const response =
          'Implemented remotely. <work-handoff>{"summary":"Remote implementation complete","items":[{"kind":"result","text":"Created remote-agent.txt","memory":"task"}]}</work-handoff>'
        expect(
          yield* jobs.complete({
            workerID,
            jobID: assignment.id,
            fence: assignment.fence,
            result: Work.WorkerAgentResult.make({
              type: "agent",
              sessionID:
                assignment.operation.type === "agent"
                  ? assignment.operation.sessionID
                  : SessionV2.ID.make("ses_invalid"),
              status: "succeeded",
              finalResponse: response,
              responseDigest: Work.ArtifactDigest.make(new Bun.CryptoHasher("sha256").update(response).digest("hex")),
              outputTruncated: false,
              stepCount: 2,
              toolCallCount: 1,
              baseRevision:
                assignment.operation.type === "agent" ? assignment.operation.artifactCapture.baseRevision : undefined,
              workspaceDigest: digest,
              artifacts: [artifact!],
            }),
          }),
        ).toBeTrue()
        const reviewAssignment = yield* Effect.gen(function* () {
          while (true) {
            const claimed = (yield* jobs.claim({
              workerID,
              runtimeID: Work.WorkerRuntimeID.make("worker_runtime_runner_remote"),
              capacity: 1,
              recoverableJobIDs: [],
            })).jobs[0]
            if (claimed) return claimed
            yield* Effect.sleep(10)
          }
        })
        expect(reviewAssignment.operation).toMatchObject({
          type: "agent",
          agent: "review",
          artifactCapture: { startDigest: digest },
        })
        const reviewArtifact = yield* jobs.uploadArtifact({
          workerID,
          jobID: reviewAssignment.id,
          fence: reviewAssignment.fence,
          label: "workspace.patch",
          digest,
          size: Buffer.byteLength(changes),
          content: changes,
        })
        const reviewResponse = JSON.stringify({
          criteria: [{ criterionID, verdict: "pass", findings: [], allowsRepair: false }],
        })
        expect(
          yield* jobs.complete({
            workerID,
            jobID: reviewAssignment.id,
            fence: reviewAssignment.fence,
            result: Work.WorkerAgentResult.make({
              type: "agent",
              sessionID:
                reviewAssignment.operation.type === "agent"
                  ? reviewAssignment.operation.sessionID
                  : SessionV2.ID.make("ses_invalid"),
              status: "succeeded",
              finalResponse: reviewResponse,
              responseDigest: Work.ArtifactDigest.make(
                new Bun.CryptoHasher("sha256").update(reviewResponse).digest("hex"),
              ),
              outputTruncated: false,
              stepCount: 1,
              toolCallCount: 0,
              baseRevision:
                reviewAssignment.operation.type === "agent"
                  ? reviewAssignment.operation.artifactCapture.baseRevision
                  : undefined,
              workspaceDigest: digest,
              artifacts: [reviewArtifact!],
            }),
          }),
        ).toBeTrue()
        yield* Fiber.join(run)

        expect(yield* work.get(goalID)).toMatchObject({ status: "completed", usage: { attempts: 2 } })
        expect(yield* store.getTask(created.tasks[0].id)).toMatchObject({ status: "completed" })
        expect(yield* store.handoff(created.tasks[0].id)).toMatchObject({ summary: "Remote implementation complete" })
        expect(
          (yield* Effect.promise(() => fs.readFile(path.join(directory, "remote-agent.txt"), "utf8"))).replaceAll(
            "\r\n",
            "\n",
          ),
        ).toBe("remote Agent output\n")
        expect((yield* jobs.list(goalID)).filter((job) => job.operation.type === "agent")).toHaveLength(2)
      }),
    60_000,
  )

  it.effect("rebuilds Evaluation from durable Evidence without rerunning a verifier after restart", () =>
    Effect.gen(function* () {
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const store = yield* WorkStore.Service
      const events = yield* EventV2.Service
      const created = yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make("/project") },
        objective: "Implement the feature",
        acceptanceCriteria: [
          {
            description: "Tests pass",
            required: true,
            evidence: "test",
            verifier: { type: "command", command: "this-command-must-not-run" },
          },
        ],
      })
      const timestamp = yield* DateTime.now
      yield* events.publish(Work.Event.GoalActivated, { goalID, timestamp })
      yield* events.publish(Work.Event.TaskReadied, {
        goalID,
        taskID: created.tasks[0].id,
        status: "ready",
        timestamp,
      })
      yield* events.publish(Work.Event.TaskStarted, {
        goalID,
        taskID: created.tasks[0].id,
        status: "running",
        timestamp,
      })
      const task = yield* store.getTask(created.tasks[0].id)
      if (!task) return yield* Effect.die("Task projection missing")
      const attemptID = Work.AttemptID.make("attempt_evidence_recovery")
      yield* events.publish(Work.Event.AttemptAdmitted, {
        goalID,
        timestamp,
        info: Work.AttemptInfo.make({
          id: attemptID,
          goalID,
          taskID: task.id,
          kind: "execute",
          number: 1,
          status: "admitted",
          inputRevision: task.revision,
          time: { created: timestamp },
        }),
      })
      yield* events.publish(Work.Event.AttemptStarted, {
        goalID,
        attemptID,
        ownerID: "recovery-test",
        fence: 1,
        timestamp,
      })
      yield* events.publish(Work.Event.AttemptSettled, {
        goalID,
        attemptID,
        status: "succeeded",
        ownerID: "recovery-test",
        fence: 1,
        timestamp,
      })
      yield* events.publish(Work.Event.TaskVerificationStarted, {
        goalID,
        taskID: task.id,
        status: "verifying",
        timestamp,
      })
      const goal = yield* store.getGoal(goalID)
      const attempt = yield* store.getAttempt(attemptID)
      if (!goal || !attempt) return yield* Effect.die("Work projection missing")
      const criterion = goal.acceptanceCriteria[0]
      yield* events.publish(Work.Event.EvidenceRecorded, {
        goalID,
        timestamp,
        info: Work.EvidenceInfo.make({
          id: WorkVerifier.id({ goal, task, attempt, criterion }),
          goalID,
          taskID: task.id,
          attemptID,
          criterionIDs: [criterion.id],
          kind: "test",
          producer: "work-verifier/command",
          payload: { type: "command", command: "recorded", exitCode: 0, output: "", outputTruncated: false },
          createdAt: timestamp,
        }),
      })

      yield* runner.run({ goalID, force: false })

      expect(yield* work.get(goalID)).toMatchObject({ status: "completed" })
      expect((yield* store.evidence(task.id)).map((evidence) => evidence.producer).sort()).toEqual([
        "git-host/1",
        "work-reviewer/1",
        "work-verifier/command",
      ])
      const evaluations = yield* store.evaluations(task.id)
      expect(evaluations.map((evaluation) => evaluation.evaluator).sort()).toEqual(["work-reviewer", "work-verifier"])
      expect(evaluations.every((evaluation) => evaluation.verdict === "pass")).toBe(true)
      return yield* Effect.void
    }),
  )
})

finalRepairIt.effect("routes final rejection to a business repair Task and executes final acceptance again", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() => tmpdir())
    yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
    const work = yield* Work.Service
    const runner = yield* WorkRunner.Service
    const store = yield* WorkStore.Service
    yield* work.create({
      id: goalID,
      location: { directory: AbsolutePath.make(directory.path) },
      objective: "Build coffee page",
      planning: true,
      acceptanceCriteria: [{ description: "Whole product, plan and summary", required: true, evidence: "review" }],
    })
    yield* runner.run({ goalID, force: true })
    expect(yield* work.get(goalID)).toMatchObject({ status: "completed", usage: { repairs: 1 } })
    const tasks = yield* work.tasks(goalID)
    const final = tasks.find((task) => task.acceptance?.scope === "final")!
    const repair = tasks.find((task) => task.title.startsWith("Repair:"))!
    expect(repair).toMatchObject({ role: "build", status: "completed", acceptance: { scope: "local" } })
    expect(final.dependsOn).toContain(repair.id)
    expect((yield* store.attempts(final.id)).map((attempt) => attempt.kind)).toEqual([
      "execute",
      "review",
      "execute",
      "review",
    ])
  }),
)

changedFinalIt.effect("does not complete when a tracked file changes during a passing final review", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() => tmpdir())
    yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
    yield* Effect.promise(async () => {
      await $`git init`.cwd(directory.path).quiet()
      await Bun.write(path.join(directory.path, "changed.txt"), "original")
      await $`git add changed.txt`.cwd(directory.path).quiet()
    })
    const work = yield* Work.Service
    const runner = yield* WorkRunner.Service
    yield* work.create({
      id: goalID,
      location: { directory: AbsolutePath.make(directory.path) },
      objective: "Check current files",
      planning: true,
      acceptanceCriteria: [{ description: "Current product is correct", required: true, evidence: "review" }],
    })
    yield* runner.run({ goalID, force: true })
    expect(yield* work.get(goalID)).toMatchObject({ status: "blocked" })
    expect((yield* work.tasks(goalID)).find((task) => task.acceptance?.scope === "final")).toMatchObject({
      status: "blocked",
    })
  }),
)

replanIt.effect("local automatic replanning retains final ownership and waits for the replacement", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() => tmpdir())
    yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
    const work = yield* Work.Service
    const runner = yield* WorkRunner.Service
    yield* work.create({
      id: goalID,
      location: { directory: AbsolutePath.make(directory.path) },
      objective: "Repair local implementation",
      planning: true,
      budget: { maxReplans: 1 },
      acceptanceCriteria: [{ description: "Whole product correct", required: true, evidence: "review" }],
    })
    yield* runner.run({ goalID, force: true })
    expect(yield* work.get(goalID)).toMatchObject({ status: "completed" })
    const tasks = yield* work.tasks(goalID)
    const recovered = tasks.find((task) => task.title === "Implement the recovery plan")!
    const final = tasks.find((task) => task.acceptance?.scope === "final")!
    expect(recovered).toMatchObject({ status: "completed", acceptance: { scope: "local" } })
    expect(final.dependsOn).toContain(recovered.id)
    expect(tasks.filter((task) => task.acceptance?.scope === "final")).toHaveLength(1)
  }),
)

for (const git of [true, false]) {
  cachedFinalIt.effect(`completes when ${git ? "Git-ignored" : "non-Git"} cache appears during final review`, () =>
    Effect.gen(function* () {
      const directory = yield* Effect.promise(() => tmpdir())
      yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
      if (git)
        yield* Effect.promise(async () => {
          await $`git init`.cwd(directory.path).quiet()
          await Bun.write(path.join(directory.path, ".gitignore"), ".pytest_cache/\n")
          await $`git add .gitignore`.cwd(directory.path).quiet()
        })
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      yield* work.create({
        id: goalID,
        location: { directory: AbsolutePath.make(directory.path) },
        objective: "Review the completed product",
        planning: true,
        acceptanceCriteria: [{ description: "Product is correct", required: true, evidence: "review" }],
      })
      yield* runner.run({ goalID, force: true })
      expect(yield* work.get(goalID)).toMatchObject({ status: "completed" })
      expect(
        yield* Effect.promise(() => Bun.file(path.join(directory.path, ".pytest_cache/result.txt")).exists()),
      ).toBe(true)
    }),
  )
}

it.effect("completes final acceptance with an oversized asset and invalidates changed asset metadata", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() => tmpdir())
    yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
    const asset = path.join(directory.path, "video.bin")
    yield* Effect.promise(async () => {
      await $`git init`.cwd(directory.path).quiet()
      const file = await fs.open(asset, "w")
      try {
        await file.truncate(65 * 1024 * 1024)
      } finally {
        await file.close()
      }
    })
    const files = yield* FSUtil.Service
    const proc = yield* AppProcess.Service
    const before = yield* WorkAcceptance.fingerprint(files, proc, directory.path)
    expect(before).toBeString()
    const work = yield* Work.Service
    const runner = yield* WorkRunner.Service
    yield* work.create({
      id: goalID,
      location: { directory: AbsolutePath.make(directory.path) },
      objective: "Review the video product",
      planning: true,
      acceptanceCriteria: [{ description: "Product is correct", required: true, evidence: "review" }],
    })
    yield* runner.run({ goalID, force: true })
    expect(yield* work.get(goalID)).toMatchObject({ status: "completed" })
    yield* Effect.promise(() => fs.utimes(asset, new Date(1000), new Date(1000)))
    const modified = yield* WorkAcceptance.fingerprint(files, proc, directory.path)
    expect(modified).toBeString()
    expect(modified).not.toBe(before)
    yield* Effect.promise(() => fs.truncate(asset, 66 * 1024 * 1024))
    yield* Effect.promise(() => fs.utimes(asset, new Date(1000), new Date(1000)))
    expect(yield* WorkAcceptance.fingerprint(files, proc, directory.path)).not.toBe(modified)
  }),
)

it.effect("fingerprints symlink identity without following its target", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() => tmpdir())
    yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
    const link = path.join(directory.path, "link")
    yield* Effect.promise(async () => {
      await fs.mkdir(path.join(directory.path, "one"))
      await fs.mkdir(path.join(directory.path, "two"))
      await fs.symlink(path.join(directory.path, "one"), link, "junction")
    })
    const files = yield* FSUtil.Service
    const proc = yield* AppProcess.Service
    const first = yield* WorkAcceptance.fingerprint(files, proc, directory.path)
    expect(first).toBeString()
    yield* Effect.promise(async () => {
      await fs.unlink(link)
      await fs.symlink(path.join(directory.path, "two"), link, "junction")
    })
    expect(yield* WorkAcceptance.fingerprint(files, proc, directory.path)).not.toBe(first)
  }),
)

it.effect("fingerprints initialized gitlinks and rejects uninitialized submodules", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() => tmpdir())
    yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
    const sub = path.join(directory.path, "sub")
    yield* Effect.promise(async () => {
      await $`git init`.cwd(directory.path).quiet()
      await fs.mkdir(sub)
      await $`git init`.cwd(sub).quiet()
      await Bun.write(path.join(sub, "file.txt"), "one")
      await $`git add .`.cwd(sub).quiet()
      await $`git -c user.name=Test -c user.email=test@example.test commit -m initial`.cwd(sub).quiet()
      await $`git add sub`.cwd(directory.path).quiet()
    })
    const files = yield* FSUtil.Service
    const proc = yield* AppProcess.Service
    const first = yield* WorkAcceptance.fingerprint(files, proc, directory.path)
    expect(first).toBeString()
    yield* Effect.promise(() => Bun.write(path.join(sub, "file.txt"), "two"))
    const dirty = yield* WorkAcceptance.fingerprint(files, proc, directory.path)
    expect(dirty).toBeString()
    expect(dirty).not.toBe(first)
    yield* Effect.promise(() =>
      $`git -c user.name=Test -c user.email=test@example.test commit -am changed`.cwd(sub).quiet(),
    )
    expect(yield* WorkAcceptance.fingerprint(files, proc, directory.path)).not.toBe(dirty)
    yield* Effect.promise(async () => {
      await fs.rename(path.join(sub, ".git"), path.join(directory.path, "sub-git-backup"))
    })
    expect(yield* WorkAcceptance.fingerprint(files, proc, directory.path)).toBeUndefined()
  }),
)

it.effect("fingerprints unignored new files within the project scope and keeps ignored tracked files", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.promise(() => tmpdir())
    yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
    const project = path.join(directory.path, "project")
    yield* Effect.promise(async () => {
      await $`git init`.cwd(directory.path).quiet()
      await Bun.write(path.join(project, ".gitignore"), "tracked.txt\n")
      await Bun.write(path.join(project, "tracked.txt"), "original")
      await $`git add -f project/tracked.txt`.cwd(directory.path).quiet()
    })
    const files = yield* FSUtil.Service
    const proc = yield* AppProcess.Service
    const before = yield* WorkAcceptance.fingerprint(files, proc, project)
    expect(before).toBeString()
    yield* Effect.promise(() => Bun.write(path.join(directory.path, "outside.txt"), "outside scope"))
    expect(yield* WorkAcceptance.fingerprint(files, proc, project)).toBe(before)
    yield* Effect.promise(() => Bun.write(path.join(project, "新 文件.txt"), "new deliverable"))
    const added = yield* WorkAcceptance.fingerprint(files, proc, project)
    expect(added).toBeString()
    expect(added).not.toBe(before)
    yield* Effect.promise(() => Bun.write(path.join(project, "tracked.txt"), "edited"))
    expect(yield* WorkAcceptance.fingerprint(files, proc, project)).not.toBe(added)
  }),
)

for (const restore of [false, true]) {
  const test = restore ? changedFinalIt : it
  test.effect(
    `deleted tracked file ${restore ? "restored during review requires reacceptance" : "allows final acceptance"}`,
    () =>
      Effect.gen(function* () {
        const directory = yield* Effect.promise(() => tmpdir())
        yield* Effect.addFinalizer(() => Effect.promise(() => directory[Symbol.asyncDispose]()))
        yield* Effect.promise(async () => {
          await $`git init`.cwd(directory.path).quiet()
          await Bun.write(path.join(directory.path, "changed.txt"), "obsolete")
          await $`git add changed.txt`.cwd(directory.path).quiet()
          await fs.unlink(path.join(directory.path, "changed.txt"))
        })
        const files = yield* FSUtil.Service
        const proc = yield* AppProcess.Service
        const deleted = yield* WorkAcceptance.fingerprint(files, proc, directory.path)
        expect(deleted).toBeString()
        const work = yield* Work.Service
        const runner = yield* WorkRunner.Service
        yield* work.create({
          id: goalID,
          location: { directory: AbsolutePath.make(directory.path) },
          objective: "Remove obsolete code",
          planning: true,
          acceptanceCriteria: [{ description: "Refactor complete", required: true, evidence: "review" }],
        })
        yield* runner.run({ goalID, force: true })
        expect(yield* work.get(goalID)).toMatchObject({ status: restore ? "blocked" : "completed" })
        yield* Effect.promise(() => Bun.write(path.join(directory.path, "changed.txt"), "restored"))
        expect(yield* WorkAcceptance.fingerprint(files, proc, directory.path)).not.toBe(deleted)
      }),
  )
}

const evidenceTransfer = {
  store: undefined as WorkStore.Interface | undefined,
  events: undefined as EventV2.Interface | undefined,
}
const evidenceTransferIt = testEffect(
  runnerLayer(
    Layer.succeed(
      WorkReviewer.Service,
      WorkReviewer.Service.of({
        run: (input) =>
          Effect.gen(function* () {
            const events = evidenceTransfer.events!
            if (input.task.acceptance?.scope === "local") {
              const store = evidenceTransfer.store!
              const older = (yield* store.attempts(input.task.id)).find((item) => item.id !== input.attempt.id)!
              for (const name of ["current", "stale", "older"] as const) {
                yield* events.publish(Work.Event.EvidenceRecorded, {
                  goalID: input.goal.id,
                  timestamp: yield* DateTime.now,
                  info: Work.EvidenceInfo.make({
                    id: Work.EvidenceID.make(`evidence_transfer_${name}`),
                    goalID: input.goal.id,
                    taskID: input.task.id,
                    attemptID: name === "older" ? older.id : input.attempt.id,
                    criterionIDs: input.task.criteria,
                    kind: "command",
                    producer: "session-host/1",
                    payload: {
                      checks: [{ command: "npm test", eligiblePass: name !== "stale", stale: name === "stale" }],
                    },
                    createdAt: DateTime.makeUnsafe(1234),
                  }),
                })
              }
            }
            if (input.task.acceptance?.scope === "final") {
              const commands = input.evidence.filter((item) => item.producer === "session-host/1")
              expect(commands.map((item) => item.id).sort()).toEqual([
                Work.EvidenceID.make("evidence_transfer_current"),
                Work.EvidenceID.make("evidence_transfer_stale"),
              ])
              expect(
                commands.every(
                  (item) => item.taskID !== input.task.id && DateTime.toEpochMillis(item.createdAt) === 1234,
                ),
              ).toBe(true)
              expect(commands.find((item) => item.id === "evidence_transfer_stale")?.payload).toEqual({
                checks: [{ command: "npm test", eligiblePass: false, stale: true }],
              })
            }
            return {
              criteria: input.criteria.map((criterion) => ({
                criterionID: criterion.id,
                verdict: "pass" as const,
                findings: [],
                allowsRepair: false,
              })),
            }
          }),
      }),
    ),
  ),
)
evidenceTransferIt.effect(
  "transfers only the latest successful review command evidence without refreshing stale checks",
  () =>
    Effect.gen(function* () {
      evidenceTransfer.store = yield* WorkStore.Service
      evidenceTransfer.events = yield* EventV2.Service
      const work = yield* Work.Service
      const runner = yield* WorkRunner.Service
      const directory = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (value) => Effect.promise(() => value[Symbol.asyncDispose]()),
      )
      const created = yield* work.create({
        location: { directory: AbsolutePath.make(directory.path) },
        objective: "Check evidence transfer",
        planning: true,
        acceptanceCriteria: [{ description: "Test verified", required: true, evidence: "review" }],
      })
      yield* runner.run({ goalID: created.goal.id, force: true })
      expect((yield* work.get(created.goal.id))?.status).toBe("completed")
    }),
)

const planningFeedbackIt = testEffect(
  runnerLayer(
    reviewers,
    SessionExecution.noopLayer,
    Layer.succeed(
      WorkPlanner.Service,
      WorkPlanner.Service.of({
        run: (input) =>
          Effect.sync(() => {
            if (input.attempt.number > 1) {
              expect(input.previousFailure).toContain("is not assigned to any Task")
              expect(WorkPlanner.prompt(input)).toContain(input.previousFailure!)
            }
            return Work.PlanOutput.make({
              tasks: [
                {
                  key: "build",
                  title: "Build",
                  instructions: "Check",
                  role: "build",
                  isolation: "shared",
                  dependsOn: [],
                  criteria: input.attempt.number === 1 ? [] : input.goal.acceptanceCriteria.map((item) => item.id),
                },
              ],
            })
          }),
      }),
    ),
  ),
)
planningFeedbackIt.effect("supplies the prior planning rejection to the next admitted planning request", () =>
  Effect.gen(function* () {
    const work = yield* Work.Service
    const runner = yield* WorkRunner.Service
    const store = yield* WorkStore.Service
    const directory = yield* Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (value) => Effect.promise(() => value[Symbol.asyncDispose]()),
    )
    const created = yield* work.create({
      location: { directory: AbsolutePath.make(directory.path) },
      objective: "Fix plan coverage",
      planning: true,
      acceptanceCriteria: [{ description: "Covered", required: true, evidence: "review" }],
    })
    yield* runner.run({ goalID: created.goal.id, force: true })
    expect((yield* store.attempts(created.tasks[0].id)).map((item) => item.status)).toEqual(["failed", "succeeded"])
    expect((yield* work.get(created.goal.id))?.status).toBe("completed")
  }),
)

for (const status of ["draft", "paused"] as const)
  for (const command of ["resume", "wake"] as const)
    for (const expired of [true, false])
      it.effect(`442 ${expired ? "retains" : "settles"} ${status} ${command} across Worker admission`, () =>
        Effect.gen(function* () {
          const db = (yield* Database.Service).db
          const work = yield* Work.Service
          const store = yield* WorkStore.Service
          const controller = yield* WorkController.Service
          const id = Work.GoalID.make(`goal_442_${status}_${command}_${expired}`)
          yield* work.create({
            id,
            location: { directory: AbsolutePath.make("/project") },
            objective: "Retain a wake that has not acquired its execution lease",
            acceptanceCriteria: [],
          })
          // Terminal Tasks avoid provider execution while exercising the actual
          // Runner, Goal lease, projector and Controller settlement together.
          yield* db
            .update(WorkTaskTable)
            .set({ status: "superseded" })
            .where(eq(WorkTaskTable.goal_id, id))
            .run()
            .pipe(Effect.orDie)
          yield* db.update(WorkGoalTable).set({ status }).where(eq(WorkGoalTable.id, id)).run().pipe(Effect.orDie)
          yield* db
            .update(WorkWorkerTable)
            .set({ expires_at: expired ? -1 : 60_000 })
            .where(eq(WorkWorkerTable.id, Work.WorkerID.make("worker_local")))
            .run()
            .pipe(Effect.orDie)
          yield* Effect.gen(function* () {
            const execution = yield* WorkExecution.Service
            yield* execution[command](id)
            yield* adjust(0)
            if (expired) {
              expect((yield* store.getGoal(id))?.status).toBe(status)
              expect(yield* controller.dispatches(id)).toMatchObject([
                { signal: "wake", revision: 1, processedRevision: 0, status: "pending" },
              ])
              // A heartbeat restores eligibility. No second wake or resume is sent.
              yield* db
                .update(WorkWorkerTable)
                .set({ expires_at: 60_000 })
                .where(eq(WorkWorkerTable.id, Work.WorkerID.make("worker_local")))
                .run()
                .pipe(Effect.orDie)
              yield* adjust(250)
            }
            expect((yield* store.getGoal(id))?.status).toBe("completed")
            expect(yield* controller.dispatches(id)).toMatchObject([
              { revision: 1, processedRevision: 1, status: "settled" },
            ])
          }).pipe(
            Effect.provide(
              WorkExecutionLocal.layer.pipe(
                Layer.provide(
                  Layer.mock(WorkRecovery.Service, {
                    recover: () =>
                      Effect.succeed({
                        woken: [],
                        paused: [],
                        cancelled: [],
                        recoveredAttempts: [],
                        unknownAttempts: [],
                      }),
                  }),
                ),
              ),
            ),
          )
        }).pipe(Effect.timeout("5 seconds")),
      )
