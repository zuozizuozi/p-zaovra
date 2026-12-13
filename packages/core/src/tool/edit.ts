/**
 * Model-facing V2 exact-edit leaf. Relative paths resolve within the active
 * Location. Absolute paths inside that Location are accepted, while explicit
 * absolute external paths retain mutation capability through a separate
 * external_directory approval before edit approval.
 */
export * as EditTool from "./edit"

import { ToolFailure } from "@zaovra-ai/llm"
import { FileDiff } from "@zaovra-ai/schema/file-diff"
import { createTwoFilesPatch, diffLines } from "diff"
import { Effect, Layer, Schema } from "effect"
import { makeLocationNode } from "../effect/app-node"
import { FileMutation } from "../file-mutation"
import { FileBackup } from "../file-backup"
import { Formatter } from "../formatter"
import { LSP } from "../lsp"
import { FSUtil } from "../fs-util"
import { LocationMutation } from "../location-mutation"
import { PermissionV2 } from "../permission"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"
import { safetyFailure } from "./safety-failure"

export const name = "edit"

export const Input = Schema.Struct({
  path: Schema.String.annotate({
    description:
      "File path to edit. Relative paths resolve within the active Location. Absolute paths inside that Location are accepted; external absolute paths require external_directory approval.",
  }),
  oldString: Schema.String.annotate({
    description: "Smallest exact text to replace. Include enough context for a unique match unless using replaceAll.",
  }),
  newString: Schema.String.annotate({
    description: "Must differ from oldString. Replace only that span without repeating imports or lines outside it.",
  }),
  replaceAll: Schema.Boolean.pipe(Schema.optional).annotate({
    description: "Replace all exact occurrences of oldString (default false)",
  }),
})

export const Output = Schema.Struct({
  backup: FileBackup.Status.pipe(Schema.optional),
  files: Schema.Array(FileDiff.Info),
  replacements: Schema.Number,
  formatting: Formatter.Result.pipe(Schema.optional),
  lsp: LSP.Report.pipe(Schema.optional),
  target: Schema.String.pipe(Schema.optional),
})
export type Output = typeof Output.Type

const normalizeLineEndings = (text: string) => text.replaceAll("\r\n", "\n")
const convertToLineEnding = (text: string, ending: "\n" | "\r\n") =>
  ending === "\n" ? normalizeLineEndings(text) : normalizeLineEndings(text).replaceAll("\n", "\r\n")

function regionLineEnding(content: string, offset: number, length: number) {
  const region = content.slice(offset, offset + length)
  const crlf = region.match(/\r\n/g)?.length ?? 0
  const lf = region.match(/(?<!\r)\n/g)?.length ?? 0
  if (crlf > lf) return "\r\n"
  if (lf > crlf) return "\n"
  if (crlf + lf > 0)
    return region.includes("\r\n") && region.indexOf("\r\n") === region.indexOf("\n") - 1 ? "\r\n" : "\n"
  const next = content.indexOf("\n", offset + length)
  if (next !== -1) return content[next - 1] === "\r" ? "\r\n" : "\n"
  const previous = content.lastIndexOf("\n", offset)
  return previous > 0 && content[previous - 1] === "\r" ? "\r\n" : "\n"
}

const splitBom = (text: string) =>
  text.startsWith("\uFEFF") ? { bom: true, text: text.slice(1) } : { bom: false, text }
const joinBom = (text: string, bom: boolean) => (bom ? `\uFEFF${text}` : text)
const decodeUtf8 = (content: Uint8Array) => {
  const bom = content[0] === 0xef && content[1] === 0xbb && content[2] === 0xbf
  return {
    bom,
    content,
    text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bom ? content.slice(3) : content),
  }
}

const countOccurrences = (content: string, search: string) => {
  if (search === "") return content.length + 1
  let count = 0
  let offset = 0
  while ((offset = content.indexOf(search, offset)) !== -1) {
    count++
    offset += search.length
  }
  return count
}

// Keep the first actual difference visible, even in a long shared preamble
// or minified line. Only show text supplied to the edit.
function preview(before: string, after: string) {
  const oldLines = normalizeLineEndings(before).split("\n")
  const newLines = normalizeLineEndings(after).split("\n")
  let row = 0
  while (row < oldLines.length && oldLines[row] === newLines[row]) row++
  const left = oldLines[row] ?? ""
  const right = newLines[row] ?? ""
  let column = 0
  while (column < left.length && left[column] === right[column]) column++
  const start = Math.max(0, row - 1)
  const excerpt = (lines: string[], prefix: string) => {
    const shown = lines.slice(start, start + 6).map((line, index) => {
      const offset = start + index === row && column >= 200 ? column - 48 : 0
      return (
        prefix + (offset ? "..." : "") + line.slice(offset, offset + 240) + (line.length > offset + 240 ? "..." : "")
      )
    })
    if (start) shown.unshift(prefix + "...")
    if (lines.length > start + 6) shown.push(prefix + "...")
    return shown
  }
  return [...excerpt(oldLines, "-"), ...excerpt(newLines, "+")]
}

function candidateLines(content: string, search: string) {
  const expected = normalizeLineEndings(search.slice(0, 64 * 1024)).split("\n", 256)
  const head = expected.slice(0, 32).findIndex((line) => line.trim())
  const anchor = expected[head]?.trim().replace(/\s+/gu, " ")
  if (!anchor || anchor.length > 256) return ""
  const preview = content.slice(0, 256 * 1024)
  const lines = normalizeLineEndings(preview).split("\n", 10_000)
  if (content.length > preview.length) lines.pop()
  const candidates: string[] = []
  for (const [index, line] of lines.entries()) {
    if (line.slice(0, 1024).trim().replace(/\s+/gu, " ") !== anchor) continue
    const candidate = `Line ${index + 1}: ${line.slice(0, 160)}`
    // Point to the difference without exposing more file content. An
    // oldString can start or end in the middle of a line.
    const start = index - head
    const mismatch =
      start < 0 || expected.length === 1
        ? -1
        : expected.findIndex((value, offset) => {
            const actual = lines[start + offset]
            if (actual === undefined) return false
            if (offset === 0) return !actual.endsWith(value)
            if (offset === expected.length - 1) return !actual.startsWith(value)
            return value !== actual
          })
    candidates.push(
      mismatch < 0
        ? candidate
        : `${candidate}\n  First difference at file line ${start + mismatch + 1} (oldString line ${mismatch + 1}).`,
    )
    if (candidates.length >= 5) break
  }
  return candidates.length === 0
    ? ""
    : `\nCandidate lines (bounded hints only; no fuzzy replacement was performed). Read the file and retry with exact text:\n${candidates.join("\n")}`
}

// The requested replacement alone cannot show an import or declaration
// duplicated just outside its match. Report line numbers from the actual
// patch, without copying additional file content or silently fixing the edit.
function duplicateDeclaration(patch: string | undefined) {
  if (!patch || patch.length > 128 * 1024) return
  let row = 0
  let previous = ""
  let added = false
  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith("@@")) {
      row = Number(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)?.[1] ?? 0)
      previous = ""
      continue
    }
    if (!row || (line[0] !== "+" && line[0] !== " ")) continue
    const text = line.slice(1).trim()
    if (
      (added || line[0] === "+") &&
      text === previous &&
      /^(?:(?:export\s+)?(?:const|let|class|function|import|def)\s+|from\s+\S+\s+import\s+)/.test(text)
    )
      return `Edit check: lines ${row - 1} and ${row} now repeat the same declaration. Check the file and remove only an unintended duplicate.`
    previous = text
    added = line[0] === "+"
    row++
  }
}

export const toModelOutput = (output: Output, oldString: string, newString: string) =>
  [
    `Edited file successfully: ${output.files[0]?.file}`,
    `Replacements: ${output.replacements}`,
    "```diff",
    ...(output.formatting ? (output.files[0]?.patch ?? "").split("\n").slice(0, 20) : preview(oldString, newString)),
    "```",
    duplicateDeclaration(output.files[0]?.patch),
    ...(output.formatting?.failed.length
      ? [
          `Automatic formatting failed: ${output.formatting.failed.join(", ")}. Read the file before making further edits.`,
        ]
      : []),
    LSP.describe(output.lsp),
    FileBackup.describe(output.backup),
  ]
    .filter(Boolean)
    .join("\n")

/** Deferred V2 edit behavior and UX integrations remain visible at the model-facing seam. */
// TODO: Port V1 fuzzy correction strategies only after exact-edit behavior is established: line-trimmed matching, block-anchor fallback, indentation correction, and similarity-threshold review.
// TODO: Publish watcher/file-edit events after V2 watcher integration exists.
// TODO: Add snapshots / undo after design exists.

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const mutation = yield* LocationMutation.Service
    const files = yield* FileMutation.Service
    const lsp = yield* LSP.Service
    const fs = yield* FSUtil.Service
    const permission = yield* PermissionV2.Service

    yield* tools
      .register({
        [name]: Tool.withPermission(
          Tool.make({
            description:
              "Replace exact text in one UTF-8 file. Invalid UTF-8 is rejected without writing; do not automatically transcode it. Preserve untouched bytes and use the matched region's line endings for replacement text, including mixed-ending files. Relative paths resolve within the active Location. Absolute paths inside the Location are accepted. Explicit external absolute paths require external_directory approval before edit approval.",
            input: Input,
            output: Output,
            toModelOutput: ({ input, output }) => [
              { type: "text", text: toModelOutput(output, input.oldString, input.newString) },
            ],
            execute: (input, context) => {
              const unableToEdit = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
                effect.pipe(
                  Effect.mapError(
                    (error) => safetyFailure(error) ?? new ToolFailure({ message: `Unable to edit ${input.path}` }),
                  ),
                )

              return Effect.gen(function* () {
                const permissionSource = {
                  type: "tool" as const,
                  messageID: context.assistantMessageID,
                  callID: context.toolCallID,
                }
                if (input.oldString === input.newString) {
                  return yield* new ToolFailure({
                    message:
                      "No changes to apply: oldString and newString are identical." +
                      (input.oldString.includes("\n")
                        ? " No file was read or changed by this edit. Copy a short unique oldString from the current file. Put the replacement only in newString. If the current contents are missing from context, read the target first."
                        : ""),
                  })
                }
                if (input.oldString === "") {
                  return yield* new ToolFailure({
                    message: "oldString must not be empty. Use write to create or overwrite a file.",
                  })
                }

                const target = yield* unableToEdit(mutation.resolve({ path: input.path, kind: "file" }))
                const external = target.externalDirectory
                if (external) {
                  yield* unableToEdit(
                    permission.assert({
                      ...LocationMutation.externalDirectoryPermission(external),
                      sessionID: context.sessionID,
                      agent: context.agent,
                      source: permissionSource,
                    }),
                  )
                }

                yield* unableToEdit(
                  permission.assert({
                    action: "edit",
                    resources: [target.resource],
                    save: ["*"],
                    sessionID: context.sessionID,
                    agent: context.agent,
                    source: permissionSource,
                  }),
                )
                const content = yield* unableToEdit(fs.readFile(target.canonical))
                const source = yield* Effect.try({
                  try: () => decodeUtf8(content),
                  catch: () =>
                    new ToolFailure({
                      message: `File is not valid UTF-8: ${input.path}. Nothing was written. Do not automatically transcode or rewrite this file.`,
                    }),
                })
                const mixed = source.text.includes("\r\n") && source.text.replaceAll("\r\n", "").includes("\n")
                const oldString =
                  [
                    input.oldString,
                    convertToLineEnding(input.oldString, "\r\n"),
                    normalizeLineEndings(input.oldString),
                  ].find((value) => source.text.includes(value)) ?? input.oldString
                const replacements = countOccurrences(source.text, oldString)
                if (replacements === 0) {
                  return yield* new ToolFailure({
                    message:
                      "Could not find oldString in the file. It must match exactly, including whitespace and indentation." +
                      candidateLines(source.text, oldString),
                    metadata: { phase: "mutation", reason: "match-failed" },
                  })
                }
                if (replacements > 1 && input.replaceAll !== true) {
                  return yield* new ToolFailure({
                    message:
                      "Found multiple exact matches for oldString. Provide more surrounding context or set replaceAll to true.",
                    metadata: { phase: "mutation", reason: "match-failed" },
                  })
                }

                const replacement = (_match: string, offset: number) =>
                  convertToLineEnding(input.newString, regionLineEnding(source.text, offset, oldString.length))
                const replaced =
                  input.replaceAll === true
                    ? source.text.replaceAll(oldString, replacement)
                    : source.text.replace(oldString, replacement)
                if (replaced === source.text)
                  return yield* new ToolFailure({
                    message: "No changes to apply: preserving the file's line endings leaves the text unchanged.",
                  })
                const result = yield* unableToEdit(
                  files.writeIfUnchanged({
                    sessionID: context.sessionID,
                    target,
                    expected: source.content,
                    content: joinBom(replaced, source.bom),
                    // A whole-file formatter could normalize unrelated mixed-ending lines.
                    format: !mixed,
                  }),
                )
                const diagnostics = yield* lsp.changed(result.target, context.sessionID)
                return {
                  ...(result.backup?.reversible === false ? { backup: result.backup } : {}),
                  ...(Object.keys(diagnostics.diagnostics).length ||
                  diagnostics.failed.length ||
                  diagnostics.pending?.length
                    ? { lsp: diagnostics, target: result.target }
                    : {}),
                  files: [
                    {
                      file: result.resource,
                      patch: createTwoFilesPatch(
                        result.resource,
                        result.resource,
                        source.text,
                        splitBom(result.content ?? replaced).text,
                      ),
                      status: "modified" as const,
                      ...diffLines(source.text, splitBom(result.content ?? replaced).text).reduce(
                        (counts, item) => ({
                          additions: counts.additions + (item.added ? (item.count ?? 0) : 0),
                          deletions: counts.deletions + (item.removed ? (item.count ?? 0) : 0),
                        }),
                        { additions: 0, deletions: 0 },
                      ),
                    },
                  ],
                  replacements,
                  ...(result.formatting ? { formatting: result.formatting } : {}),
                } satisfies Output
              })
            },
          }),
          "edit",
        ),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/edit",
  layer,
  deps: [ToolRegistry.node, LocationMutation.node, FileMutation.node, LSP.node, FSUtil.node, PermissionV2.node],
})
