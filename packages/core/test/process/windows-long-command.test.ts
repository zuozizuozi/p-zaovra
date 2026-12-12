import { describe, expect } from "bun:test"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Stream } from "effect"
import { AppProcess } from "@zaovra-ai/core/process"
import { deferredScript, stageScript } from "@zaovra-ai/core/shell-script"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(AppProcess.node))

it.live(
  "staging neither overwrites an existing file nor removes a later replacement",
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "fixture-shell-"))),
      (dir) => Effect.promise(() => fs.rm(dir, { recursive: true, force: true })),
    )
    const file = path.join(dir, "script.txt")
    const options = deferredScript(file, "staged script")
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* stageScript(options)
        expect((yield* stageScript(options).pipe(Effect.exit))._tag).toBe("Failure")
        expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("staged script")
        yield* Effect.promise(() => fs.rename(file, path.join(dir, "read.txt")))
        yield* Effect.promise(() => fs.writeFile(file, "different owner", { flag: "wx" }))
      }),
    )
    expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("different owner")
  }),
)

describe.skipIf(process.platform !== "win32")("Windows long commands", () => {
  const scripts = async () =>
    (await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("zaovra-shell-")).toSorted()
  // Windows caps one command line at 32,767 characters; models routinely inline whole scripts.
  const filler = Array.from({ length: 700 }, (_, index) => `$null = '填充行 ${index} ${"x".repeat(30)}'`).join("\n")

  it.live(
    "does not stage an unadmitted script or leave it behind on cancellation",
    Effect.gen(function* () {
      const service = yield* AppProcess.Service
      const before = yield* Effect.promise(scripts)
      const command = AppProcess.shellCommand(filler, process.cwd(), "powershell.exe")
      const prepared = yield* Effect.promise(scripts)
      const signal = AbortSignal.abort()
      const result = yield* service.run(command, { signal }).pipe(Effect.exit)
      expect(result._tag).toBe("Failure")
      expect(yield* Effect.promise(scripts)).toEqual(before)
      expect(prepared).toEqual(before)
    }),
  )

  it.live(
    "cleans an unread script after a failed launch or cancellation during startup",
    Effect.gen(function* () {
      const service = yield* AppProcess.Service
      const before = yield* Effect.promise(scripts)
      const controller = new AbortController()
      const result = yield* service
        .run(AppProcess.shellCommand(filler, process.cwd(), "powershell.exe"), {
          signal: controller.signal,
          onSpawn: () => Effect.sync(() => controller.abort()),
        })
        .pipe(Effect.exit)
      expect(result._tag).toBe("Failure")
      expect(yield* Effect.promise(scripts)).toEqual(before)
      const missing = path.join(process.cwd(), "missing-long-shell-directory")
      const stream = service.runStream(AppProcess.shellCommand(filler, missing, "powershell.exe"))
      expect((yield* Stream.runDrain(stream).pipe(Effect.exit))._tag).toBe("Failure")
      expect(yield* Effect.promise(scripts)).toEqual(before)
    }),
    30000,
  )

  it.live(
    "runs a PowerShell command longer than the command-line limit and removes its script file",
    Effect.gen(function* () {
      const service = yield* AppProcess.Service
      const before = yield* Effect.promise(scripts)
      const command = `${filler}\nWrite-Output 'LONG_COMMAND_SENTINEL_中文'`
      expect(Buffer.byteLength(command)).toBeGreaterThan(30_000)
      const result = yield* service.run(AppProcess.shellCommand(command, process.cwd(), "powershell.exe"))
      expect(result.exitCode).toBe(0)
      expect(result.stdout.toString()).toContain("LONG_COMMAND_SENTINEL_中文")
      expect(yield* Effect.promise(scripts)).toEqual(before)
    }),
    30000,
  )

  it.live(
    "keeps exit codes and structured failure reasons for long PowerShell commands",
    Effect.gen(function* () {
      const service = yield* AppProcess.Service
      const exit = yield* service.run(AppProcess.shellCommand(`${filler}\nexit 7`, process.cwd(), "powershell.exe"))
      expect(exit.exitCode).toBe(7)
      const syntax = yield* service.run(AppProcess.shellCommand(`${filler}\nif (`, process.cwd(), "powershell.exe"), {
        combineOutput: true,
      })
      expect(syntax.reason).toBe("syntax-incompatible")
      const missing = yield* service.run(
        AppProcess.shellCommand(`${filler}\nzaovra_nonexistent_executable_long`, process.cwd(), "powershell.exe"),
        { combineOutput: true },
      )
      expect(missing.reason).toBe("command-not-found")
    }),
    30000,
  )

  // Git Bash, wherever Git is installed. The bash.exe in System32 is the WSL launcher, not a shell.
  const git = Bun.which("git")
  const bash = [
    // git.exe sits one or two directories below the installation root, depending on which one is on PATH.
    ...(git ? [path.resolve(git, "../../bin/bash.exe"), path.resolve(git, "../../../bin/bash.exe")] : []),
    "C:/Program Files/Git/bin/bash.exe",
  ].find((candidate) => existsSync(candidate))

  ;(bash ? it.live : it.live.skip)(
    "runs a Git Bash command longer than the command-line limit and removes its script file",
    Effect.gen(function* () {
      const service = yield* AppProcess.Service
      const before = yield* Effect.promise(scripts)
      const lines = Array.from({ length: 700 }, (_, index) => `: '填充行 ${index} ${"x".repeat(30)}'`)
      const command = [...lines, 'echo "LONG_BASH_SENTINEL_中文 $((6 * 7))"', "exit 5"].join("\n")
      expect(Buffer.byteLength(command)).toBeGreaterThan(30_000)
      const result = yield* service.run(AppProcess.shellCommand(command, process.cwd(), bash!), { combineOutput: true })
      expect(result.output?.toString()).toContain("LONG_BASH_SENTINEL_中文 42")
      expect(result.exitCode).toBe(5)
      expect(yield* Effect.promise(scripts)).toEqual(before)
    }),
    30000,
  )

  it.live(
    "keeps short PowerShell commands inline without touching the temp directory",
    Effect.gen(function* () {
      const before = yield* Effect.promise(scripts)
      AppProcess.shellCommand("Write-Output 'short'", process.cwd(), "powershell.exe")
      expect(yield* Effect.promise(scripts)).toEqual(before)
    }),
  )
})
