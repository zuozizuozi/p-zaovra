// Help-text snapshots for every CLI command + key subcommand. Catches
// accidental flag removals, renames, and reordering in a single sweep —
// any change to the user-visible CLI surface shows up here as a diff.
//
// This is the broad coverage layer that makes the future Effect CLI
// migration (yargs → effect-smol/cli) safe to attempt: if a refactor
// preserves the surface, the snapshots stay green; if it doesn't, the
// diff tells you exactly which command(s) changed.
//
// Snapshots are taken at COLUMNS=120 so wrapping is stable across
// terminal sizes. The default zaovra tui command is excluded —
// `zaovra --help` includes an ASCII banner that pulls in the install
// version (changes per release), so we'd snapshot a moving target.
import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { cliIt } from "../../lib/cli-process"
import { normalizeForSnapshot } from "../../lib/snapshot"

// Yargs can wrap the default onto another line or split the path itself.
// Only normalize the actual project directory, never the adjacent runtime profile.
function normalize(text: string, home: string): string {
  const expected = normalizeForSnapshot(home)
  return normalizeForSnapshot(
    text.replace(/\[default:\s+"([^"]+)"\]/g, (raw, value: string) => {
      const lines = normalizeForSnapshot(value).split(/\r?\n[ \t]*/)
      const path = new RegExp("^" + lines.map((line) => RegExp.escape(line)).join(" *") + "$")
      return path.test(expected) || path.test(home) ? '[default: "<HOME>"]' : raw
    }),
    { pathReplacements: [[/\s+\[string\] \[default: "<HOME>"\]/g, ' [string] [default: "<HOME>"]']] },
  )
}

// Top-level commands. Order matches what `zaovra --help` prints today;
// keep it in that order so the snapshot file reads as a table of contents.
// `completion` is intentionally excluded — it's a yargs built-in that emits
// top-level help on `--help` and exits 1; not a real zaovra command.
const TOP_LEVEL = [
  "acp",
  "mcp",
  "attach",
  "run",
  "debug",
  "providers", // aliased to `auth`
  "agent",
  "upgrade",
  "uninstall",
  "serve",
  "web",
  "models",
  "github",
  "pr",
  "session",
  "plugin",
  "db",
] as const

// Subcommands worth pinning. Not exhaustive — the goal is one snapshot per
// distinct argv shape, not every leaf. Add new entries when a subcommand
// gains user-visible flags that we want to lock in.
const SUBCOMMANDS = [
  ["mcp", "list"],
  ["mcp", "add"],
  ["mcp", "auth"],
  ["mcp", "logout"],
  ["providers", "list"],
  ["providers", "login"],
  ["providers", "logout"],
  ["agent", "create"],
  ["agent", "list"],
  ["session", "list"],
  ["session", "delete"],
  ["github", "install"],
  ["github", "run"],
  ["db", "path"],
] as const

// Fixed wrap width so a developer's terminal doesn't affect snapshots.
// yargs honors COLUMNS; CI runners typically default to 80 which produces
// different wraps from a 200-col local terminal.
const SNAPSHOT_ENV = { COLUMNS: "120" }

describe("zaovra CLI help-text snapshots", () => {
  test("normalizes temporary home defaults wrapped after the colon", () => {
    const home = "F:/fixture/oc-cli-AbC123/project"
    expect(
      normalize('--cwd  working directory  [string] [default:\n    "F:/fixture/oc-cli-AbC123/project"]', home),
    ).toBe('--cwd  working directory [string] [default: "<HOME>"]')
  })

  test("normalizes a wrapped project directory without hiding another fixture or the runtime profile", () => {
    const home = "C:\\tmp\\oc-cli-AbC123\\project"
    const wrapped = '--cwd  working directory\r\n  [string] [default: "C:\\tmp\\oc-cli-AbC\r\n  123\\project"]'
    expect(normalize(wrapped, home)).toBe('--cwd  working directory [string] [default: "<HOME>"]')
    const spaced =
      '--cwd  working directory [string] [default:\n    "C:\\test fixture\n  with spaces\\oc-cli-AbC\n  123\\project"]'
    expect(normalize(spaced, "C:\\test fixture with spaces\\oc-cli-AbC123\\project")).toBe(
      '--cwd  working directory [string] [default: "<HOME>"]',
    )
    for (const path of ["C:\\tmp\\oc-cli-AbC123\\profile", "C:\\tmp\\oc-cli-a1b2c3\\project", "user-project"]) {
      const line = `--cwd  working directory [string] [default: "${path}"]`
      expect(normalize(line, home)).toBe(line)
    }
  })

  // Single test, parallel spawns. Each command's help fires under
  // `concurrency: 8` — wall-clock stays under ~10s even for ~35 commands,
  // versus ~1 minute if we serialized.
  cliIt.live(
    "every documented command emits stable help text",
    ({ home, zaovra }) =>
      Effect.gen(function* () {
        const topLevel = yield* zaovra.spawn(["--help"], { env: SNAPSHOT_ENV })
        expect(topLevel.exitCode).toBe(0)
        expect(topLevel.stderr.endsWith("\n")).toBe(true)
        expect(topLevel.stderr).toContain("--mini")
        expect(topLevel.stderr).not.toContain("--thinking")
        expect(topLevel.stderr).not.toContain("--variant")
        expect(topLevel.stderr).not.toContain("--demo")
        for (const removed of ["stats", "export", "import"]) {
          expect(topLevel.stderr).not.toMatch(new RegExp(`zaovra ${removed}\\b`))
        }

        const argvs: Array<readonly string[]> = [...TOP_LEVEL.map((c) => [c] as const), ...SUBCOMMANDS]

        // Spawn in parallel, then assert in argv order so snapshot output is
        // deterministic and per-command failures don't abort the rest of
        // the sweep. `Effect.partition` is the canonical "run all, separate
        // failures from successes" primitive — no mutable accumulator needed.
        const [failures, results] = yield* Effect.partition(
          argvs,
          (argv) =>
            Effect.gen(function* () {
              const result = yield* zaovra.spawn([...argv, "--help"], { env: SNAPSHOT_ENV })
              if (result.exitCode !== 0) {
                return yield* Effect.fail(`zaovra ${argv.join(" ")}: exit ${result.exitCode}`)
              }
              return { argv, result }
            }),
          { concurrency: 8 },
        )

        for (const { argv, result } of results) {
          // yargs writes --help to stderr, not stdout. Snapshotting stderr
          // means our test catches the help body; stdout for these commands
          // is expected to be empty.
          expect(normalize(result.stderr, home)).toMatchSnapshot(`zaovra ${argv.join(" ")} --help`)
        }
        if (failures.length > 0) {
          throw new Error(`Help text failed for:\n  ${failures.join("\n  ")}`)
        }
      }),
    180_000,
  )
})
