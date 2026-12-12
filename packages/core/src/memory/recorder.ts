export * as MemoryRecorder from "./recorder"

import path from "node:path"
import { eq } from "drizzle-orm"
import { Effect, Layer, Stream } from "effect"
import { SessionRequest } from "@zaovra-ai/schema/session-request"
import { type CheckKind, inferredCheck, informational } from "../check-command"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import { EventV2 } from "../event"
import { SessionEvent } from "../session/event"
import type { SessionSchema } from "../session/schema"
import { SessionTable } from "../session/sql"
import { Hash } from "../util/hash"
import { MemoryStore } from "./store"
import { MemoryRetention } from "./retention"

/**
 * Notes the host records by itself, at no model cost: checks that passed, and standing
 * instructions the user gave in their own words. Nothing here asks a model what to remember.
 */

const kinds: readonly CheckKind[] = ["test", "typecheck", "lint", "build"]
const recognised: ReadonlyArray<readonly [CheckKind, RegExp]> = [
  [
    "test",
    /^(?:(?:python3?\s+-m\s+)?pytest|(?:npx\s+)?(?:vitest|jest)|(?:go|cargo|dotnet|mvn|(?:\.\/)?gradlew?)\s+test)(?:\s|$)/,
  ],
  ["typecheck", /^(?:(?:npx\s+)?tsc\s+(?:.*\s)?--noEmit|mypy)(?:\s|$)/],
  ["lint", /^(?:(?:npx\s+)?eslint|ruff\s+check)(?:\s|$)/],
  ["build", /^(?:go|cargo|dotnet)\s+build(?:\s|$)/],
]

/** The check a command performs, from what the model declared or from the command itself. */
export function checkKind(command: string, declared?: string): CheckKind | undefined {
  if (informational(command) || /^(?:echo|printf|write-(?:output|host)|out-string)(?:\s|$)/i.test(command)) return
  const known = kinds.find((kind) => kind === declared)
  if (known) return known
  if (declared) return undefined
  return inferredCheck(command) ?? recognised.find(([, expression]) => expression.test(command))?.[0]
}

/** A passed check as a note, or nothing when the command is not something to repeat later. */
export function practice(input: { command: string; declared?: string; cwd?: string; root: string }) {
  const command = input.command.trim()
  // A script pasted inline or a one-off pipeline is not how the project is checked.
  if (!command || command.length > 160 || /[\r\n;&|<>$`]/.test(command)) return undefined
  if (
    /(?:^|[\s_=-])(?:api[-_]?key|token|password|secret|authorization|credential)(?:[=:\s]|$)|:\/\/[^\s/]+@/i.test(
      command,
    )
  )
    return
  const kind = checkKind(command, input.declared)
  if (!kind) return undefined
  const relative = input.cwd ? path.relative(input.root, input.cwd).replaceAll("\\", "/") : ""
  if (relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) return
  const where = relative
  return {
    kind: "practice" as const,
    key: `check:${kind}:${where}:${command}`,
    text: `${kind}: \`${command}\`${where ? ` in ${where}` : ""}`,
    verification: "exit 0",
  }
}

const standing =
  /以后[^。！？!?\n]{0,12}?(?:都|不要|别|请|要|只|用|记得|一律)|今后|从现在(?:起|开始)|记住|永远不要|一律|from now on|going forward|remember (?:that|to)\b|\balways (?:use|run|reply|answer|write|ask)\b|\bnever (?:use|run|commit|push|delete)\b|\b(?:do not|don't) ever\b/i

// A scoped rule may name the field and unit before it states the constraint.
// Do not expand the general "以后" pattern to arbitrary future plans.
const projectRule =
  /以后(?:在|对|对于)?(?:本|该|这个|当前)(?:项目|仓库|工程)[^。！？!?\n]{0,80}?(?:固定为|限制为|上限为|下限为|必须|统一用|统一使用|默认为|默认使用)/
const optOut =
  /(?:不要|不必|不用|不需要|不能|禁止|别|无需)\s*(?:再|永久|长期|自动)?\s*(?:记住|记下|写入记忆|存入记忆)|\b(?:do not|don't|never)\s+(?:remember|memorize)\b/i
const reference =
  /^(?:请|请你|请帮我|帮我)?记住(?:这个|这条|上述|上面|这些|以上|刚才的|它)?(?:项目|个人)?(?:约定|偏好|要求|规则|习惯|设置|信息|内容)?(?:[，,]\s*(?:请)?(?:只|仅)?(?:回复|回答|确认|回我|说).*)?[。！!.]?$/
const example =
  /^(?:>|[“「『"']|(?:请)?(?:翻译|转述|分析|解释|引用)|(?:示例|例子|原文|举例|example|quote)\s*[:：]|translate\b)/i

// A quoted "from now on" is not a user preference. Keep the original offsets
// and line breaks so an actual instruction can still include a quoted value.
const quotation =
  /“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"(?:\\.|[^"\\\n])*"|(?<![\p{L}\p{N}])'[^'\n]+'(?![\p{L}\p{N}])|(\x60+)[^\x60\n]+\1/gu
const sourceParagraph =
  /^[ \t]*(?:(?:请)?(?:翻译|转述|分析|解释|引用)[^。！？!?\r\n:：]{0,40}|原文|举例|示例|例子|example|quote|(?:please )?translate\b[^.\r\n:]{0,48})[ \t]*[:：][^\r\n]*(?:\r?\n(?![ \t]*\r?\n)[^\r\n]*)*/gim
const recall = /^(?:(?:请问[，, ]*)?你.*记住.*(?:吗|么|没有|了没)[。！!…]?|(?:do|did|can) you (?:still )?remember\b)/i

function mask(value: string) {
  return value.replace(/[^\r\n]/g, "\uFFFC")
}

/** Keep the instruction's identity when retaining its adjacent, explicit reason. */
export function standingInstructions(text: string) {
  if (MemoryRetention.excludesPrompt(text)) return []
  const input = text.slice(0, 4000)
  const fences = SessionRequest.fencedRanges(input)
  const cues = input
    .replace(sourceParagraph, mask)
    .replace(/^[ \t]*>[^\r\n]*/gm, mask)
    .replace(quotation, mask)
  const sentences = Array.from(cues.matchAll(/[\s\S]+?(?:[。！？!?\n]|(?<=\.)\s+|$)/g))
  return sentences
    .flatMap((sentence, index) => {
      // A clipped qualifier can reverse the meaning of a durable instruction.
      if (
        text.length > input.length &&
        sentence.index + sentence[0].length === input.length &&
        !/[。！？!?\n]$|\.\s+$/.test(sentence[0]) &&
        !(input.endsWith(".") && /\s/.test(text[input.length]))
      )
        return []
      const instruction = input.slice(sentence.index, sentence.index + sentence[0].length).trim()
      if (
        instruction.length < 4 ||
        instruction.length > 200 ||
        (!standing.test(sentence[0]) && !projectRule.test(sentence[0])) ||
        recall.test(instruction) ||
        optOut.test(instruction) ||
        reference.test(instruction) ||
        /[?？]$/.test(instruction) ||
        example.test(instruction) ||
        fences.some(([start, end]) => sentence.index < end && sentence.index + sentence[0].length > start)
      )
        return []
      const next = sentences[index + 1]
      // An explicit refusal can qualify the sentence immediately before it.
      if (next && optOut.test(next[0]) && !example.test(next[0].trim())) return []
      if (
        !next ||
        /[\r\n]/.test(sentence[0]) ||
        !/^(?:原因(?:是|在于)|这是因为|the reason (?:is\b|for this is\b)|this is because\b)/i.test(next[0].trim()) ||
        standing.test(next[0]) ||
        projectRule.test(next[0]) ||
        (text.length > input.length && next.index + next[0].length === input.length)
      )
        return [{ instruction, text: instruction }]
      const joined = input.slice(sentence.index, next.index + next[0].length).trim()
      return [{ instruction, text: joined.length <= 200 ? joined : instruction }]
    })
    .slice(0, 3)
}

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const events = yield* EventV2.Service
    const store = yield* MemoryStore.Service
    const session = (id: SessionSchema.ID) =>
      db
        .select({
          project: SessionTable.project_id,
          parent: SessionTable.parent_id,
          directory: SessionTable.directory,
        })
        .from(SessionTable)
        .where(eq(SessionTable.id, id))
        .get()
        .pipe(Effect.orDie)

    // A structured result on its own is not evidence that a local shell ran it.
    const commands = new Map<string, string>()
    const callKey = (data: { sessionID: string; assistantMessageID: string; callID: string }) =>
      JSON.stringify([data.sessionID, data.assistantMessageID, data.callID])
    yield* events.subscribe(SessionEvent.Tool.Called).pipe(
      Stream.runForEach((event) =>
        Effect.sync(() => {
          if (
            event.data.tool !== "bash" ||
            event.data.provider.executed ||
            typeof event.data.input.command !== "string" ||
            event.data.input.command.length > 160
          )
            return
          if (commands.size >= 512) commands.delete(commands.keys().next().value!)
          commands.set(callKey(event.data), event.data.input.command)
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* events.subscribe(SessionEvent.Tool.Failed).pipe(
      Stream.runForEach((event) => Effect.sync(() => commands.delete(callKey(event.data)))),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* events.subscribe(SessionEvent.Tool.Success).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          const command = commands.get(callKey(event.data))
          commands.delete(callKey(event.data))
          if (!command || event.data.provider.executed) return
          const structured = event.data.structured
          const check =
            typeof structured.verification === "object" && structured.verification !== null
              ? (structured.verification as { kind?: unknown; command?: unknown; cwd?: unknown; exit?: unknown })
              : undefined
          const scope = (
            structured.executionRecord as { scope?: { cwd?: unknown; kind?: unknown; command?: unknown } } | undefined
          )?.scope
          if (
            (check?.command !== undefined && check.command !== command) ||
            (check?.exit !== undefined && check.exit !== 0) ||
            (scope?.command !== undefined && scope.command !== command) ||
            (scope?.cwd !== undefined && check?.cwd !== undefined && scope.cwd !== check.cwd)
          )
            return
          // When the tool declined to certify a requested check (e.g. a missing
          // target), do not promote it later by matching just its command text.
          if (!check && scope?.kind) return
          // Only a foreground command that finished cleanly; a job handed to the background has no result yet.
          if (structured.exit !== 0 || structured.timeout === true || structured.job_id !== undefined) return
          const row = yield* session(event.data.sessionID)
          // Child results are suggestions for the parent, not another memory writer.
          if (!row || row.parent) return
          const found = practice({
            command,
            declared: typeof check?.kind === "string" ? check.kind : undefined,
            cwd: typeof check?.cwd === "string" ? check.cwd : typeof scope?.cwd === "string" ? scope.cwd : undefined,
            root: row.directory,
          })
          if (!found) return
          yield* store.observe({
            ...found,
            scope: yield* store.scope(row),
            sessionID: event.data.sessionID,
            seq: event.durable?.seq,
          })
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("memory: could not record a passed check", cause))),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* events.subscribe(SessionEvent.Prompted).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          if (event.data.completion) return
          const sentences = standingInstructions(event.data.prompt.text)
          if (sentences.length === 0) return
          const row = yield* session(event.data.sessionID)
          // A subtask's prompt was written by a model, not by the user.
          if (!row || row.parent) return
          const scope = yield* store.scope(row)
          yield* Effect.forEach(sentences, (sentence) =>
            store.observe({
              scope,
              kind: "preference",
              key: `said:${Hash.fast(sentence.instruction.toLowerCase().replace(/\s+/g, " "))}`,
              text: sentence.text,
              ...(sentence.text === sentence.instruction ? {} : { sourceText: sentence.instruction }),
              verification: MemoryStore.said,
              sessionID: event.data.sessionID,
              seq: event.durable?.seq,
              settled: true,
            }),
          )
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("memory: could not record an instruction", cause))),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
)

export const node = makeGlobalNode({
  name: "memory-recorder",
  layer,
  deps: [Database.node, EventV2.node, MemoryStore.node],
})
