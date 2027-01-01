import { describe, expect } from "bun:test"
import { Effect } from "effect"
import path from "path"
import { parse } from "jsonc-parser"
import { cliIt } from "../lib/cli-process"

describe("zaovra mcp add (current directory)", () => {
  for (const covered of [false, true]) {
    cliIt.concurrent(
      covered
        ? "adds when every inherited name is explicit"
        : "refuses to hide inherited servers on the first definition",
      ({ home, profile }) =>
        Effect.promise(async () => {
          const global = path.join(profile, ".config", "zaovra", "zaovra.json")
          const file = path.join(home, ".zaovra", "zaovra.jsonc")
          const server = { type: "local", command: ["fixture"], environment: { KEY: "global-only" } }
          const servers = {
            local: server,
            remote: { type: "remote", url: "http://127.0.0.1:1234" },
            sleep: { ...server, disabled: true },
          }
          const parent = JSON.stringify({ mcp: { servers } })
          const mcp = {
            local: { enabled: false },
            ...(covered ? { remote: { enabled: true }, sleep: { enabled: false } } : {}),
            unknown: { enabled: false },
          }
          const before = "// keep this comment\r\n" + JSON.stringify({ mcp }) + "\r\n"
          await Bun.write(global, parent)
          await Bun.write(file, before)

          const entry = path.resolve(import.meta.dir, "../../src/index.ts")
          const proc = Bun.spawn([process.execPath, "run", "--conditions=browser", entry, "mcp", "add"], {
            cwd: home,
            env: {
              ...process.env,
              PWD: home,
              HOME: profile,
              USERPROFILE: profile,
              ZAOVRA_TEST_HOME: profile,
              XDG_CONFIG_HOME: path.dirname(path.dirname(global)),
              XDG_DATA_HOME: path.join(profile, "data"),
              XDG_CACHE_HOME: path.join(profile, "cache"),
              XDG_STATE_HOME: path.join(profile, "state"),
              ZAOVRA_DISABLE_AUTOUPDATE: "1",
              ZAOVRA_DISABLE_MODELS_FETCH: "1",
              ZAOVRA_DISABLE_DEFAULT_PLUGINS: "1",
              ZAOVRA_CONFIG_CONTENT: "",
              ZAOVRA_CONFIG_DIR: undefined,
              ZAOVRA_DISABLE_PROJECT_CONFIG: undefined,
            },
            stdin: "pipe",
            stdout: "pipe",
            stderr: "pipe",
            timeout: 30_000,
          })
          const errors = new Response(proc.stderr).text()
          const prompts = ["Location", "Enter MCP server name", "Select MCP server type", "Enter command to run"]
          const answers = ["", "new", "", "fixture --new"]
          let output = ""
          let step = 0
          try {
            for await (const chunk of proc.stdout) {
              output += Buffer.from(chunk).toString()
              if (step >= prompts.length || !output.includes(prompts[step])) continue
              proc.stdin.write(answers[step++] + "\r")
              await proc.stdin.flush()
            }
            const code = await proc.exited
            const text = output + (await errors)
            expect(step, text).toBe(prompts.length)
            expect(await Bun.file(global).text()).toBe(parent)
            const saved = await Bun.file(file).text()
            if (!covered) {
              expect(code, text).not.toBe(0)
              expect(text).toContain("inherited MCP servers")
              expect(saved).toBe(before)
              return
            }
            expect(code, text).toBe(0)
            expect(saved).toContain("// keep this comment")
            expect(parse(saved).mcp).toEqual({ ...mcp, new: { type: "local", command: ["fixture", "--new"] } })
          } finally {
            if (proc.exitCode === null) proc.kill()
            await proc.exited
          }
        }),
      60_000,
    )
  }
})

describe("zaovra mcp add (non-interactive subprocess)", () => {
  cliIt.concurrent(
    "keeps existing switch-only MCP files readable when adding a server",
    ({ profile, zaovra }) =>
      Effect.gen(function* () {
        const file = path.join(profile, ".config", "zaovra", "zaovra.json")
        const current = { old: { enabled: false } }
        yield* Effect.promise(() => Bun.write(file, JSON.stringify({ mcp: current })))
        const result = yield* zaovra.spawn(["mcp", "add", "new", "--url", "https://fixture.invalid/mcp"])
        zaovra.expectExit(result, 0)
        const config = yield* Effect.promise(() => Bun.file(file).json())
        expect(config.mcp).toEqual({ ...current, new: { type: "remote", url: "https://fixture.invalid/mcp" } })
      }),
    60_000,
  )

  cliIt.concurrent(
    "adds a remote server with HTTP headers",
    ({ profile, zaovra }) =>
      Effect.gen(function* () {
        const result = yield* zaovra.spawn([
          "mcp",
          "add",
          "github",
          "--url",
          "https://example.com/mcp",
          "--header",
          "Authorization=Bearer {env:GITHUB_TOKEN}",
          "--header",
          "X-Option=one=two",
        ])
        zaovra.expectExit(result, 0)

        const config = yield* Effect.promise(() =>
          Bun.file(path.join(profile, ".config", "zaovra", "zaovra.json")).json(),
        )
        expect(config.mcp.servers.github).toEqual({
          type: "remote",
          url: "https://example.com/mcp",
          headers: {
            Authorization: "Bearer {env:GITHUB_TOKEN}",
            "X-Option": "one=two",
          },
        })
      }),
    60_000,
  )

  cliIt.concurrent(
    "adds a local server while preserving argv and environment values",
    ({ profile, zaovra }) =>
      Effect.gen(function* () {
        const result = yield* zaovra.spawn([
          "mcp",
          "add",
          "local",
          "--env",
          "API_KEY=secret",
          "--env",
          "VALUE=one=two",
          "--",
          "npx",
          "-y",
          "@example/server",
          "--label",
          "two words",
        ])
        zaovra.expectExit(result, 0)

        const config = yield* Effect.promise(() =>
          Bun.file(path.join(profile, ".config", "zaovra", "zaovra.json")).json(),
        )
        expect(config.mcp.servers.local).toEqual({
          type: "local",
          command: ["npx", "-y", "@example/server", "--label", "two words"],
          environment: {
            API_KEY: "secret",
            VALUE: "one=two",
          },
        })
      }),
    60_000,
  )

  cliIt.concurrent(
    "fails explicit auth when the V2 MCP server is not configured",
    ({ zaovra }) =>
      Effect.gen(function* () {
        const result = yield* zaovra.spawn(["mcp", "auth", "missing"])
        zaovra.expectExit(result, 1)
        expect(result.stderr + result.stdout).toContain("MCP server not found: missing")
      }),
    60_000,
  )

  cliIt.concurrent(
    "fails explicit logout when no V2 MCP credential exists",
    ({ zaovra }) =>
      Effect.gen(function* () {
        const result = yield* zaovra.spawn(["mcp", "logout", "missing"])
        zaovra.expectExit(result, 1)
        expect(result.stderr + result.stdout).toContain("No V2 MCP credential found for: missing")
      }),
    60_000,
  )
})
