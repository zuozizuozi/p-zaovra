import { LSP } from "@zaovra-ai/core/lsp"
import fs from "fs/promises"
import path from "path"
import { fileURLToPath } from "url"
import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { FileMutation } from "@zaovra-ai/core/file-mutation"
import { FSUtil } from "@zaovra-ai/core/fs-util"
import { Global } from "@zaovra-ai/core/global"
import { Location } from "@zaovra-ai/core/location"
import { LocationMutation } from "@zaovra-ai/core/location-mutation"
import { PermissionV2 } from "@zaovra-ai/core/permission"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { SessionV2 } from "@zaovra-ai/core/session"
import { ToolRegistry } from "@zaovra-ai/core/tool/registry"
import { ToolOutputStore } from "@zaovra-ai/core/tool-output-store"
import { EditTool } from "@zaovra-ai/core/tool/edit"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { toolIdentity, executeTool, settleTool, toolDefinitions } from "./lib/tool"

const sessionID = SessionV2.ID.make("ses_edit_tool_test")
const assertions: PermissionV2.AssertInput[] = []
const writes: string[] = []
// Backup storage is separate from the project's one conditional mutation.
const projectWrites = () =>
  writes.filter((file) => !FSUtil.contains(path.join(Global.Path.data, "session-file-backup"), file))
let reads = 0
let denyAction: string | undefined
let afterRead = (_target: string, _content: Uint8Array): Effect.Effect<void> => Effect.void

const permission = Layer.succeed(
  PermissionV2.Service,
  PermissionV2.Service.of({
    assert: (input) =>
      Effect.sync(() => assertions.push(input)).pipe(
        Effect.andThen(
          input.action === denyAction ? Effect.fail(new PermissionV2.BlockedError({ rules: [] })) : Effect.void,
        ),
      ),
    ask: () => Effect.die("unused"),
    reply: () => Effect.die("unused"),
    get: () => Effect.die("unused"),
    forSession: () => Effect.die("unused"),
    list: () => Effect.die("unused"),
  }),
)

const reset = () => {
  assertions.length = 0
  writes.length = 0
  reads = 0
  denyAction = undefined
  afterRead = () => Effect.void
}

const filesystem = Layer.effect(
  FSUtil.Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    return FSUtil.Service.of({
      ...fs,
      readFile: (target) =>
        fs
          .readFile(target)
          .pipe(
            Effect.tap((content) =>
              Effect.sync(() => reads++).pipe(Effect.andThen(Effect.suspend(() => afterRead(target, content)))),
            ),
          ),
      writeWithDirs: (target, content, mode) =>
        Effect.sync(() => writes.push(target)).pipe(Effect.andThen(fs.writeWithDirs(target, content, mode))),
      writeFile: (target, content, options) =>
        Effect.sync(() => writes.push(target)).pipe(Effect.andThen(fs.writeFile(target, content, options))),
      writeFileString: (target, content, options) =>
        Effect.sync(() => writes.push(target)).pipe(Effect.andThen(fs.writeFileString(target, content, options))),
    })
  }),
).pipe(Layer.provide(LayerNode.compile(FSUtil.node)))

const withTool = <A, E, R>(directory: string, body: (registry: ToolRegistry.Interface) => Effect.Effect<A, E, R>) => {
  const activeLocation = Layer.succeed(
    Location.Service,
    Location.Service.of(location({ directory: AbsolutePath.make(directory) })),
  )
  return Effect.gen(function* () {
    return yield* body(yield* ToolRegistry.Service)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(
        LayerNode.group([
          ToolRegistry.node,
          ToolRegistry.toolsNode,
          LocationMutation.node,
          FileMutation.node,
          EditTool.node,
          LSP.node,
        ]),
        [
          [FSUtil.node, filesystem],
          [Location.node, activeLocation],
          [PermissionV2.node, permission],
          [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
        ],
      ),
    ),
  )
}

const call = (input: typeof EditTool.Input.Type, id = "call-edit") => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: "edit", input },
})

const it = testEffect(Layer.empty)

it.live("locates a multiline edit mismatch without echoing other source lines or guessing a replacement", () =>
  Effect.acquireUseRelease(
    Effect.promise(() => tmpdir()),
    (tmp) =>
      Effect.gen(function* () {
        reset()
        const file = path.join(tmp.path, "handler.txt")
        const before =
          "// previous\r\n\r\nfunction result() {\r\n  const values = collect()\r\n  return privateValue\r\n}\r\n"
        yield* Effect.promise(() => fs.writeFile(file, before))
        yield* withTool(tmp.path, (registry) =>
          Effect.gen(function* () {
            const result = yield* settleTool(
              registry,
              call({
                path: "handler.txt",
                oldString: "\nfunction result() {\n  const values = collect()\n  return result.values\n}",
                newString: "function result() { return [] }",
              }),
            )
            if (result.result.type !== "error" || typeof result.result.value !== "string")
              throw Error("expected a diagnostic")
            expect(result.result.value).toContain("Line 3: function result()")
            expect(result.result.value).toContain("file line 5 (oldString line 4)")
            expect(result.result.value).not.toContain("privateValue")
            expect(result.result.value).not.toContain("result.values")
            expect(projectWrites()).toHaveLength(0)
            expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe(before)
          }),
        )
      }),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  ),
)

it.live("K50 gives bounded candidate lines after an exact-match failure without writing", () =>
  Effect.acquireUseRelease(
    Effect.promise(() => tmpdir()),
    (tmp) =>
      Effect.gen(function* () {
        reset()
        const before = Array.from({ length: 12 }, () => "    return value;").join("\n") + "\n"
        yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "candidate.txt"), before))
        yield* withTool(tmp.path, (registry) =>
          Effect.gen(function* () {
            const result = yield* settleTool(
              registry,
              call({ path: "candidate.txt", oldString: " return   value;", newString: "return changed;" }),
            )
            expect(result.result.type).toBe("error")
            if (result.result.type !== "error") throw Error("expected exact-match failure")
            if (typeof result.result.value !== "string") throw Error("expected a readable exact-match diagnostic")
            expect(result.result.value).toContain("Candidate lines")
            expect(result.result.value).toContain("Line 1:")
            expect(result.result.value).toContain("Line 5:")
            expect(result.result.value).not.toContain("Line 6:")
            expect(Buffer.byteLength(result.result.value)).toBeLessThan(3000)
            const repeated = yield* settleTool(
              registry,
              call(
                { path: "candidate.txt", oldString: "return value;\n    different", newString: "value" },
                "call-multi",
              ),
            )
            if (repeated.result.type !== "error" || typeof repeated.result.value !== "string")
              throw Error("expected a diagnostic")
            expect(repeated.result.value.match(/First difference/g)).toHaveLength(5)
            expect(repeated.result.value).toContain("file line 6 (oldString line 2)")
            expect(repeated.result.value).not.toContain("Line 6:")
            expect(Buffer.byteLength(repeated.result.value)).toBeLessThan(3000)
            expect(projectWrites()).toHaveLength(0)
            expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "candidate.txt"), "utf8"))).toBe(before)
          }),
        )
      }),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  ),
)

describe("EditTool", () => {
  it.live("does not report a mutation when native line endings cancel a replacement", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          const target = path.join(tmp.path, "windows.txt")
          const before = "\uFEFFfirst\r\nsecond\r\n"
          yield* Effect.promise(() => fs.writeFile(target, before))
          yield* withTool(tmp.path, (registry) =>
            Effect.gen(function* () {
              const result = yield* executeTool(
                registry,
                call({ path: "windows.txt", oldString: "first\r\nsecond", newString: "first\nsecond" }),
              )
              expect(result).toMatchObject({ type: "error", value: expect.stringContaining("No changes to apply:") })
              expect(projectWrites()).toHaveLength(0)
              expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe(before)
            }),
          )
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  test("shows a late change in a bounded preview without leaking unrelated file contents", () => {
    const output: EditTool.Output = {
      files: [
        {
          file: "module.cjs",
          status: "modified",
          additions: 1,
          deletions: 1,
          patch: "@@ -1 +1 @@\n unrelated context\n-old\n+new",
        },
      ],
      replacements: 1,
    }
    for (const common of ["unchanged\n".repeat(90), "x".repeat(600)]) {
      const preview = EditTool.toModelOutput(
        output,
        common + "before-value\n" + "later\n".repeat(80),
        common + "after-value\n" + "later\n".repeat(80),
      )
      expect(preview).toContain("before-value")
      expect(preview).toContain("after-value")
      expect(preview).not.toContain("unrelated context")
      expect(preview.length).toBeLessThan(1000)
    }
  })

  test("flags an adjacent declaration introduced by an edit without exposing surrounding code", () => {
    const line = "const { normalize } = require('./normalize.cjs')"
    const show = (patch: string) =>
      EditTool.toModelOutput(
        {
          files: [{ file: "module.cjs", status: "modified", additions: 1, deletions: 1, patch }],
          replacements: 1,
        },
        "function sum() {}",
        line + "\nfunction sum() {return 0}",
      )
    const duplicate = "Edit check: lines 7 and 8"
    for (const diff of [
      [" " + line, "+" + line, " function sum() {}"],
      ["-// unrelated", "+" + line, " " + line],
      [" " + line, "-// unrelated", "+" + line],
      [" import {foo} from './pkg'", "+import {foo} from './pkg'"],
      ["+from lib import item", "+from lib import item"],
    ]) {
      const report = show(["--- a", "+++ b", "@@ -5,6 +6,7 @@", " unrelated private context", ...diff].join("\r\n"))
      expect(report).toContain(duplicate)
      expect(report).not.toContain("private context")
    }
    for (const diff of [
      [" " + line, " " + line, "+// unrelated"],
      ["-" + line, "+" + line],
      [" " + line, "@@ -1 +8 @@", "+" + line],
      ["+log('repeat')", " log('repeat')"],
      [" " + line, "+const item = 'other'"],
      ["+}", " }"],
    ])
      expect(show(["@@ -7 +7,2 @@", ...diff].join("\n"))).not.toContain("Edit check:")
  })

  it.live("returns the formatted diff and reports formatter failures after a successful edit", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) =>
        Effect.gen(function* () {
          reset()
          const target = path.join(tmp.path, "sample.audit")
          yield* Effect.promise(() => Bun.write(target, "before\n"))
          yield* Effect.promise(() =>
            Bun.write(
              path.join(tmp.path, "zaovra.json"),
              JSON.stringify({
                formatter: {
                  custom: {
                    extensions: [".audit"],
                    command: [
                      process.execPath,
                      "-e",
                      "require('fs').writeFileSync(process.argv[1], 'FORMATTED\\n')",
                      "$FILE",
                    ],
                  },
                  failing: { extensions: [".audit"], command: [process.execPath, "-e", "process.exit(1)"] },
                },
              }),
            ),
          )
          yield* withTool(tmp.path, (registry) =>
            Effect.gen(function* () {
              const settled = yield* settleTool(
                registry,
                call({ path: "sample.audit", oldString: "before", newString: "after" }),
              )
              expect(settled.output?.structured).toMatchObject({
                formatting: { ran: ["custom"], failed: ["failing"] },
                files: [{ additions: 1, deletions: 1, patch: expect.stringContaining("-before\n+FORMATTED") }],
              })
              expect(settled.result).toMatchObject({
                type: "text",
                value: expect.stringContaining("Automatic formatting failed: failing"),
              })
              expect(yield* Effect.promise(() => Bun.file(target).text())).toBe("FORMATTED\n")
            }),
          )
        }),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("registers and replaces relative exact text through FileMutation once", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        const target = path.join(tmp.path, "hello.txt")
        return Effect.promise(() => fs.writeFile(target, "before\nrest\n")).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) =>
              Effect.gen(function* () {
                expect((yield* toolDefinitions(registry)).map((tool) => tool.name)).toEqual(["edit"])
                expect(yield* toolDefinitions(registry, [{ action: "edit", resource: "*", effect: "deny" }])).toEqual(
                  [],
                )
                const settled = yield* settleTool(
                  registry,
                  call({ path: "hello.txt", oldString: "before", newString: "after" }),
                )
                expect(settled.result).toEqual({
                  type: "text",
                  value: "Edited file successfully: hello.txt\nReplacements: 1\n```diff\n-before\n+after\n```",
                })
                expect(settled.output?.structured).toEqual({
                  replacements: 1,
                  files: [
                    {
                      file: "hello.txt",
                      status: "modified",
                      additions: 1,
                      deletions: 1,
                      patch: expect.stringContaining("-before\n+after"),
                    },
                  ],
                })
                expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe("after\nrest\n")
                expect(assertions).toMatchObject([{ sessionID, action: "edit", resources: ["hello.txt"], save: ["*"] }])
                expect(projectWrites()).toEqual([yield* Effect.promise(() => fs.realpath(target))])
              }),
            ),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("accepts an absolute file path inside the active Location", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        const target = path.join(tmp.path, "absolute.txt")
        return Effect.promise(() => fs.writeFile(target, "before")).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) =>
              executeTool(registry, call({ path: target, oldString: "before", newString: "after" })),
            ),
          ),
          Effect.andThen((result) =>
            Effect.gen(function* () {
              expect(result.type).toBe("text")
              expect(assertions.map((input) => input.action)).toEqual(["edit"])
              expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe("after")
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("approves an explicit external absolute path before edit", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) => {
        reset()
        const target = path.join(outside.path, "external.txt")
        return Effect.promise(() => fs.writeFile(target, "before")).pipe(
          Effect.andThen(
            withTool(active.path, (registry) =>
              executeTool(registry, call({ path: target, oldString: "before", newString: "after" })),
            ),
          ),
          Effect.andThen((result) =>
            Effect.gen(function* () {
              expect(result.type).toBe("text")
              expect(assertions.map((input) => input.action)).toEqual(["external_directory", "edit"])
              expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe("after")
              expect(projectWrites()).toHaveLength(1)
            }),
          ),
        )
      },
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("does not write when external_directory or edit approval is denied", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) =>
        Effect.gen(function* () {
          const external = path.join(outside.path, "denied.txt")
          yield* Effect.promise(() => fs.writeFile(external, "before"))
          reset()
          denyAction = "external_directory"
          expect(
            yield* withTool(active.path, (registry) =>
              executeTool(registry, call({ path: external, oldString: "before", newString: "after" })),
            ),
          ).toEqual({
            type: "error",
            value:
              "Tool not executed: permission policy blocked this action. Use an already permitted action or ask the user to change permission.",
          })
          expect(assertions.map((input) => input.action)).toEqual(["external_directory"])
          expect(reads).toBe(0)
          expect(writes).toEqual([])

          reset()
          denyAction = "edit"
          expect(
            yield* withTool(active.path, (registry) =>
              executeTool(registry, call({ path: external, oldString: "before", newString: "after" })),
            ),
          ).toEqual({
            type: "error",
            value:
              "Tool not executed: permission policy blocked this action. Use an already permitted action or ask the user to change permission.",
          })
          expect(assertions.map((input) => input.action)).toEqual(["external_directory", "edit"])
          expect(reads).toBe(0)
          expect(writes).toEqual([])
          expect(yield* Effect.promise(() => fs.readFile(external, "utf8"))).toBe("before")
        }),
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("denied edit reads no target content and does not disclose whether oldString matches", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        denyAction = "edit"
        const target = path.join(tmp.path, "secret.txt")
        return Effect.promise(() => fs.writeFile(target, "secret content")).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) =>
              Effect.gen(function* () {
                const matching = yield* executeTool(
                  registry,
                  call({ path: "secret.txt", oldString: "secret content", newString: "replacement" }),
                )
                const missing = yield* executeTool(
                  registry,
                  call({ path: "secret.txt", oldString: "not present", newString: "replacement" }),
                )

                expect(matching).toEqual({
                  type: "error",
                  value:
                    "Tool not executed: permission policy blocked this action. Use an already permitted action or ask the user to change permission.",
                })
                expect(missing).toEqual(matching)
                expect(assertions.map((input) => input.action)).toEqual(["edit", "edit"])
                expect(reads).toBe(0)
                expect(writes).toEqual([])
              }),
            ),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("rejects no-op, empty, missing, and ambiguous exact replacements", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        const target = path.join(tmp.path, "matches.txt")
        return Effect.promise(() => fs.writeFile(target, "same same")).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) =>
              Effect.gen(function* () {
                expect(
                  yield* executeTool(registry, call({ path: "matches.txt", oldString: "same", newString: "same" })),
                ).toEqual({
                  type: "error",
                  value: "No changes to apply: oldString and newString are identical.",
                })
                const proposed = "future\nimplementation"
                const rejected = yield* executeTool(
                  registry,
                  call({ path: "matches.txt", oldString: proposed, newString: proposed }),
                )
                expect(rejected).toMatchObject({
                  type: "error",
                  value: expect.stringContaining("No file was read or changed"),
                })
                expect(reads).toBe(0)
                expect(writes).toEqual([])
                expect(assertions).toEqual([])
                expect(
                  yield* executeTool(registry, call({ path: "matches.txt", oldString: "", newString: "after" })),
                ).toEqual({
                  type: "error",
                  value: "oldString must not be empty. Use write to create or overwrite a file.",
                })
                expect(
                  yield* executeTool(registry, call({ path: "matches.txt", oldString: "missing", newString: "after" })),
                ).toEqual({
                  type: "error",
                  value:
                    "Could not find oldString in the file. It must match exactly, including whitespace and indentation.",
                })
                expect(
                  yield* executeTool(registry, call({ path: "matches.txt", oldString: "same", newString: "after" })),
                ).toEqual({
                  type: "error",
                  value:
                    "Found multiple exact matches for oldString. Provide more surrounding context or set replaceAll to true.",
                })
                expect(writes).toEqual([])
              }),
            ),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("replaces every exact occurrence when replaceAll is true", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        const target = path.join(tmp.path, "all.txt")
        return Effect.promise(() => fs.writeFile(target, "same same same")).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) =>
              settleTool(registry, call({ path: "all.txt", oldString: "same", newString: "after", replaceAll: true })),
            ),
          ),
          Effect.andThen((settled) =>
            Effect.gen(function* () {
              expect(settled.output?.structured).toMatchObject({ replacements: 3 })
              expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe("after after after")
              expect(projectWrites()).toHaveLength(1)
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("preserves BOM and CRLF line endings", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        const target = path.join(tmp.path, "windows.txt")
        return Effect.promise(() => fs.writeFile(target, "\uFEFFbefore\r\nrest\r\n")).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) =>
              executeTool(registry, call({ path: "windows.txt", oldString: "before\nrest", newString: "after\nrest" })),
            ),
          ),
          Effect.andThen(() => Effect.promise(() => fs.readFile(target, "utf8"))),
          Effect.tap((content) => Effect.sync(() => expect(content).toBe("\uFEFFafter\r\nrest\r\n"))),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("rejects an in-place content change after matching but before conditional commit", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        const target = path.join(tmp.path, "concurrent.txt")
        afterRead = () => (reads === 1 ? Effect.promise(() => fs.writeFile(target, "newer\n")) : Effect.void)
        return Effect.promise(() => fs.writeFile(target, "before\n")).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) =>
              executeTool(registry, call({ path: "concurrent.txt", oldString: "before", newString: "after" })),
            ),
          ),
          Effect.andThen((result) =>
            Effect.gen(function* () {
              expect(result).toEqual({
                type: "error",
                value:
                  "File content changed or does not match expectedContent. Nothing was overwritten. Read the file again before editing.",
              })
              expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe("newer\n")
              expect(writes).toEqual([])
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
})

test("keeps the locked edit schema, semantics docstring, and deferred TODOs visible", async () => {
  const source = (await fs.readFile(new URL("../src/tool/edit.ts", import.meta.url), "utf8")).replaceAll("\r\n", "\n")
  const definition = await Effect.runPromise(
    withTool(path.dirname(fileURLToPath(import.meta.url)), (registry) => toolDefinitions(registry)),
  )
  const schema = definition[0]?.inputSchema as { readonly properties?: Record<string, unknown> }

  expect(Object.keys(schema.properties ?? {}).sort()).toEqual(["newString", "oldString", "path", "replaceAll"])
  expect(source).toContain(
    "absolute external paths retain mutation capability through a separate\n * external_directory approval before edit approval.",
  )
  for (const todo of [
    "Port V1 fuzzy correction strategies only after exact-edit behavior is established: line-trimmed matching, block-anchor fallback, indentation correction, and similarity-threshold review.",
    "Publish watcher/file-edit events after V2 watcher integration exists.",
    "Add snapshots / undo after design exists.",
  ]) {
    expect(source).toContain(`TODO: ${todo}`)
  }
})

it.live("returns current diagnostics after an actual edit", () =>
  Effect.acquireUseRelease(
    Effect.promise(() => tmpdir()),
    (tmp) =>
      Effect.gen(function* () {
        reset()
        yield* Effect.promise(() => Bun.write(path.join(tmp.path, "sample.audit"), "before"))
        yield* Effect.promise(() =>
          Bun.write(
            path.join(tmp.path, "zaovra.json"),
            JSON.stringify({
              lsp: {
                test: {
                  extensions: [".audit"],
                  command: [
                    process.execPath,
                    path.join(import.meta.dirname, "fixture/lsp-diagnostics.cjs"),
                    path.join(tmp.path, "lsp.log"),
                  ],
                },
              },
            }),
          ),
        )
        yield* withTool(tmp.path, (registry) =>
          Effect.gen(function* () {
            // This case verifies current diagnostics on a ready server. Cold
            // initialization is covered separately as pending, never verified.
            const lsp = yield* LSP.Service
            yield* lsp.changed(path.join(tmp.path, "sample.audit"))
            const settled = yield* settleTool(
              registry,
              call({ path: "sample.audit", oldString: "before", newString: "bad" }),
            )
            expect(settled.output?.structured).toMatchObject({
              lsp: { diagnostics: { [path.join(tmp.path, "sample.audit")]: [{ message: "Bad text" }] }, failed: [] },
            })
            expect(settled.result.value).toContain("ERROR: Bad text")
            expect(yield* Effect.promise(() => Bun.file(path.join(tmp.path, "sample.audit")).text())).toBe("bad")
          }),
        )
      }),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  ),
)
