import { describe, expect } from "bun:test"
import { $ } from "bun"
import fs from "fs/promises"
import path from "path"
import { Cause, Effect, Exit, Layer } from "effect"
import { FSUtil } from "@zaovra-ai/core/fs-util"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { Git } from "@zaovra-ai/core/git"
import { AbsolutePath, RelativePath } from "@zaovra-ai/core/schema"
import { branch, commit, gitRemote } from "./fixture/git"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(LayerNode.compile(Git.node))

describe("Git", () => {
  for (const mode of ["failure", "cancellation"] as const)
    it.live(
      `84-S1 cleans incomplete split-index seed after ${mode}`,
      () =>
        Effect.gen(function* () {
          const root = yield* Effect.acquireRelease(
            Effect.promise(() => tmpdir()),
            (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
          )
          yield* Effect.promise(() => initRepo(root.path))
          yield* Effect.promise(async () => {
            await fs.writeFile(path.join(root.path, "tracked.txt"), "source\n")
            await $`git add .`.cwd(root.path).quiet()
            await $`git commit -m initial`.cwd(root.path).quiet()
            await $`git update-index --split-index`.cwd(root.path).quiet()
          })
          const git = yield* Git.Service
          const source = yield* git.repo.discover(AbsolutePath.make(root.path))
          if (!source) throw new Error("Source repository missing")
          const before = yield* Effect.promise(() => fs.readFile(path.join(source.gitDirectory, "index")))
          const config = yield* Effect.promise(() => fs.readFile(path.join(source.gitDirectory, "config")))
          if (mode === "failure") {
            const same = yield* git.repo
              .create({ worktree: source.worktree, gitDirectory: source.gitDirectory, seed: source })
              .pipe(Effect.exit)
            expect(Exit.isFailure(same)).toBe(true)
            expect(yield* Effect.promise(() => fs.readFile(path.join(source.gitDirectory, "config")))).toEqual(config)
          }
          const shared = yield* Effect.promise(() =>
            fs.readdir(source.gitDirectory).then((names) => names.filter((name) => name.startsWith("sharedindex."))),
          )
          const originals = yield* Effect.promise(() =>
            Promise.all(shared.map((name) => fs.readFile(path.join(source.gitDirectory, name)))),
          )
          const filesystem = yield* FSUtil.Service.pipe(Effect.provide(LayerNode.compile(FSUtil.node)))
          const storage = AbsolutePath.make(path.join(root.path, "storage"))
          const result = yield* Git.Service.use((service) =>
            service.repo.create({ worktree: source.worktree, gitDirectory: storage, seed: source }),
          ).pipe(
            Effect.provide(
              Layer.fresh(
                LayerNode.compile(Git.node, [
                  [
                    FSUtil.node,
                    Layer.succeed(FSUtil.Service, {
                      ...filesystem,
                      // Fail only after a real temporary shared-index copy exists.
                      copyFile: (from, to) =>
                        filesystem
                          .copyFile(from, to)
                          .pipe(
                            Effect.andThen(
                              path.basename(to).startsWith("sharedindex.")
                                ? mode === "cancellation"
                                  ? Effect.interrupt
                                : filesystem.copyFile(path.join(root.path, "missing-seed-source"), to)
                                : Effect.void,
                            ),
                          ),
                    }),
                  ],
                ]),
              ),
            ),
            Effect.exit,
          )
          expect(Exit.isFailure(result)).toBe(true)
          if (Exit.isFailure(result) && mode === "cancellation") expect(Cause.hasInterrupts(result.cause)).toBe(true)
          expect(
            (yield* Effect.promise(() => fs.readdir(storage))).filter(
              (name) => name === "index" || name.startsWith("sharedindex."),
            ),
          ).toEqual([])
          expect(yield* Effect.promise(() => fs.readFile(path.join(source.gitDirectory, "index")))).toEqual(before)
          expect(
            yield* Effect.promise(() =>
              Promise.all(shared.map((name) => fs.readFile(path.join(source.gitDirectory, name)))),
            ),
          ).toEqual(originals)
          const repository = yield* git.repo.create({ worktree: source.worktree, gitDirectory: storage, seed: source })
          expect(
            yield* git.tree.capture({ repository, scopes: [RelativePath.make(".")], ignores: source }),
          ).toBeString()
          expect(
            (yield* Effect.promise(() => fs.readdir(storage))).filter((name) => name.startsWith("sharedindex.")),
          ).toEqual([])
        }),
      15000,
    )

  it.live("clones a remote and reads checkout metadata", () =>
    withRemote((fixture) =>
      Effect.gen(function* () {
        const git = yield* Git.Service
        const target = AbsolutePath.make(path.join(fixture.root, "checkout"))
        const repository = yield* git.repo.clone({ remote: fixture.remote, directory: target })

        expect(yield* git.remote.get(repository)).toBe(fixture.remote)
        expect(yield* git.history.head(repository)).toBeString()
        expect(yield* git.history.branch(repository)).toBe("main")
        expect(yield* git.history.defaultRemoteBranch(repository)).toBe("main")
        expect(repository.worktree).toBe(target)
        expect(repository.gitDirectory).toBe(AbsolutePath.make(path.join(target, ".git")))
        expect(repository.commonDirectory).toBe(repository.gitDirectory)
        expect(yield* read(path.join(target, "README.md"))).toBe("one\n")
      }),
    ),
  )

  it.live("fetches, checks out, and resets remote changes", () =>
    withRemote((fixture) =>
      Effect.gen(function* () {
        const git = yield* Git.Service
        const target = AbsolutePath.make(path.join(fixture.root, "checkout"))
        const repository = yield* git.repo.clone({ remote: fixture.remote, directory: target })

        yield* Effect.promise(() => commit(fixture.source, "two\n", "second"))
        yield* git.sync.fetchRemotes(repository)
        yield* git.sync.resetHard(repository, "origin/main")
        expect(yield* read(path.join(target, "README.md"))).toBe("two\n")

        yield* Effect.promise(() => branch(fixture.source, "feature/docs", "feature\n"))
        yield* git.sync.fetchBranch(repository, { branch: "feature/docs" })
        yield* git.sync.checkoutRemoteBranch(repository, { branch: "feature/docs" })
        yield* git.sync.resetHard(repository, "origin/feature/docs")
        expect(yield* git.history.branch(repository)).toBe("feature/docs")
        expect(yield* read(path.join(target, "README.md"))).toBe("feature\n")
      }),
    ),
  )
})

function withRemote<A, E, R>(body: (fixture: Awaited<ReturnType<typeof gitRemote>>) => Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.promise(async () => {
      const root = await tmpdir()
      return { root, fixture: await gitRemote(root.path) }
    }),
    (input) => body(input.fixture),
    (input) => Effect.promise(() => input.root[Symbol.asyncDispose]()),
  )
}

function read(file: string) {
  return Effect.promise(() => fs.readFile(file, "utf8")).pipe(Effect.map((content) => content.replace(/\r\n/g, "\n")))
}

async function initRepo(directory: string) {
  await $`git init`.cwd(directory).quiet()
  await $`git config core.fsmonitor false`.cwd(directory).quiet()
  await $`git config commit.gpgsign false`.cwd(directory).quiet()
  await $`git config user.email test@zaovra.test`.cwd(directory).quiet()
  await $`git config user.name Test`.cwd(directory).quiet()
  await $`git commit --allow-empty -m root`.cwd(directory).quiet()
}

describe("Git worktrees", () => {
  it.live("discovers paths with spaces, non-ASCII and embedded lines from a nested directory", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      const repo = path.join(root.path, process.platform === "win32" ? "仓库 A" : "仓库 A\nB")
      const child = path.join(repo, "nested")
      yield* Effect.promise(async () => {
        await fs.mkdir(child, { recursive: true })
        await initRepo(repo)
      })
      const canonical = yield* Effect.promise(() => fs.realpath(repo))
      const git = yield* Git.Service
      expect(yield* git.repo.discover(AbsolutePath.make(child))).toMatchObject({
        worktree: canonical,
        gitDirectory: path.join(canonical, ".git"),
        commonDirectory: path.join(canonical, ".git"),
      })
    }),
  )

  it.live("creates, lists, and removes linked worktrees", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      yield* Effect.promise(() => initRepo(root.path))
      const directory = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(root.path)))
      const worktree = AbsolutePath.make(`${root.path}-git-worktree`)
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => fs.rm(worktree, { recursive: true, force: true })).pipe(Effect.ignore),
      )
      const git = yield* Git.Service
      const repo = yield* git.repo.discover(directory)
      if (!repo) throw new Error("Repository not found")

      yield* git.worktree.create({ repository: repo, directory: worktree })

      expect((yield* git.worktree.list(repo)).some((entry) => entry.directory.endsWith("-git-worktree"))).toBe(true)
      const linked = yield* git.repo.discover(worktree)
      expect(linked?.worktree).toBe(AbsolutePath.make(yield* Effect.promise(() => fs.realpath(worktree))))
      expect(linked?.commonDirectory).toBe(repo.commonDirectory)
      expect(linked?.gitDirectory).not.toBe(repo.gitDirectory)
      if (!linked) throw new Error("Linked worktree not found")
      yield* git.worktree.remove({ repository: linked, directory: worktree, force: false })
      expect((yield* git.worktree.list(repo)).some((entry) => entry.directory.endsWith("-git-worktree"))).toBe(false)
    }),
  )
})

describe("Git changes", () => {
  it.live("checks, applies, and recognizes an already applied isolated change set", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      yield* Effect.promise(async () => {
        await initRepo(root.path)
        await fs.writeFile(path.join(root.path, "tracked.txt"), "one\n")
        await $`git add .`.cwd(root.path).quiet()
        await $`git commit -m initial`.cwd(root.path).quiet()
      })
      const git = yield* Git.Service
      const destination = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(root.path)))
      const destinationRepository = yield* git.repo.discover(destination)
      if (!destinationRepository) throw new Error("Repository not found")
      const isolated = AbsolutePath.make(`${root.path}-git-changes`)
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => fs.rm(isolated, { recursive: true, force: true })).pipe(Effect.ignore),
      )
      const isolatedRepository = yield* git.worktree.create({
        repository: destinationRepository,
        directory: isolated,
      })
      yield* Effect.promise(async () => {
        await fs.writeFile(path.join(isolated, "tracked.txt"), "two\n")
        await fs.writeFile(path.join(isolated, "created.txt"), "created\n")
      })
      const changes = yield* git.change.capture({ repository: isolatedRepository, path: isolated })

      expect(yield* git.change.check({ repository: destinationRepository, path: destination, changes })).toBe(true)
      yield* git.change.apply({ repository: destinationRepository, path: destination, changes })
      expect(yield* read(path.join(destination, "tracked.txt"))).toBe("two\n")
      expect(yield* read(path.join(destination, "created.txt"))).toBe("created\n")
      expect(yield* git.change.check({ repository: destinationRepository, path: destination, changes })).toBe(false)
      expect(
        yield* git.change.check({ repository: destinationRepository, path: destination, changes, reverse: true }),
      ).toBe(true)

      yield* git.worktree.remove({ repository: isolatedRepository, directory: isolated, force: true })
    }),
  )
})

describe("Git trees", () => {
  it.live("captures, compares, previews, and restores scoped trees", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      yield* Effect.promise(async () => {
        await initRepo(root.path)
        await fs.mkdir(path.join(root.path, "scope"))
        await fs.writeFile(path.join(root.path, "scope", "tracked.txt"), "one\n")
        await fs.writeFile(path.join(root.path, "outside.txt"), "outside\n")
        await $`git add .`.cwd(root.path).quiet()
        await $`git commit -m initial`.cwd(root.path).quiet()
      })
      const git = yield* Git.Service
      const source = yield* git.repo.discover(AbsolutePath.make(root.path))
      if (!source) throw new Error("Repository not found")
      const storage = AbsolutePath.make(path.join(root.path, ".snapshot"))
      const repository = yield* git.repo.create({ worktree: source.worktree, gitDirectory: storage, seed: source })
      yield* git.index.refresh({ repository, scope: RelativePath.make("scope") })
      const before = yield* git.tree.write(repository)

      yield* Effect.promise(async () => {
        await fs.writeFile(path.join(root.path, "scope", "tracked.txt"), "two\n")
        await fs.writeFile(path.join(root.path, "scope", "added.txt"), "added\n")
        await fs.writeFile(path.join(root.path, "outside.txt"), "changed outside\n")
      })
      yield* git.index.refresh({ repository, scope: RelativePath.make("scope") })
      const after = yield* git.tree.write(repository)

      expect(yield* git.tree.files({ repository, from: before, to: after })).toEqual([
        RelativePath.make("scope/added.txt"),
        RelativePath.make("scope/tracked.txt"),
      ])
      const diffs = yield* git.tree.diff({ repository, from: before, to: after, context: 1 })
      expect(diffs.map((item) => [item.path, item.status])).toEqual([
        [RelativePath.make("scope/added.txt"), "added"],
        [RelativePath.make("scope/tracked.txt"), "modified"],
      ])

      const files = new Map([[RelativePath.make("scope/tracked.txt"), before]])
      const preview = yield* git.tree.preview({ repository, current: after, files, context: 1 })
      expect(preview).toHaveLength(1)
      expect(preview[0]?.path).toBe(RelativePath.make("scope/tracked.txt"))
      yield* git.tree.restore({ repository, files })
      expect(yield* read(path.join(root.path, "scope", "tracked.txt"))).toBe("one\n")
      expect(yield* read(path.join(root.path, "scope", "added.txt"))).toBe("added\n")
      expect(yield* read(path.join(root.path, "outside.txt"))).toBe("changed outside\n")
    }),
  )
})

describe("Worktree recovery snapshots", () => {
  for (const mode of ["committed", "mixed"] as const) {
    it.live(
      `restores ${mode} work after deleting the isolated directory`,
      () =>
        Effect.gen(function* () {
          const root = yield* Effect.acquireRelease(
            Effect.promise(() => tmpdir()),
            (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
          )
          yield* Effect.promise(() => initRepo(root.path))
          const git = yield* Git.Service
          const repo = yield* git.repo.discover(AbsolutePath.make(root.path))
          if (!repo) throw new Error("Missing repository")
          const directory = AbsolutePath.make(path.join(root.path, "isolated"))
          const linked = yield* git.worktree.create({ repository: repo, directory })
          yield* Effect.promise(async () => {
            await fs.writeFile(path.join(directory, ".gitignore"), "ignored.txt\n")
            await fs.writeFile(path.join(directory, "tracked.txt"), "first\n")
            await $`git add .`.cwd(directory).quiet()
            await $`git commit -m first`.cwd(directory).quiet()
            if (mode === "mixed") {
              await fs.writeFile(path.join(directory, "second.txt"), "second\n")
              await $`git add .`.cwd(directory).quiet()
              await $`git commit -m second`.cwd(directory).quiet()
              await fs.writeFile(path.join(directory, "tracked.txt"), "staged version\n")
              await $`git add tracked.txt`.cwd(directory).quiet()
              await $`git update-index --assume-unchanged tracked.txt`.cwd(directory).quiet()
              await $`git update-index --skip-worktree second.txt`.cwd(directory).quiet()
              await fs.writeFile(path.join(directory, "second.txt"), "second changed\n")
              await fs.writeFile(path.join(directory, "tracked.txt"), "changed\n")
              await fs.writeFile(path.join(directory, "binary.bin"), Buffer.from([0, 255, 17, 128]))
              await fs.writeFile(path.join(directory, "ignored.txt"), "not in snapshot")
            }
          })
          const head = yield* git.history.head(linked)
          const before = yield* Effect.promise(() => fs.readFile(path.join(linked.gitDirectory, "index")))
          const first = yield* git.worktree.snapshot({ repository: linked, ref: "refs/zaovra/snapshots/test/first" })
          expect(yield* Effect.promise(() => fs.readFile(path.join(linked.gitDirectory, "index")))).toEqual(before)
          const saved = yield* git.worktree.snapshot({
            repository: linked,
            ref: "refs/zaovra/snapshots/test/second",
            remove: true,
          })
          expect(saved.head).toBe(head!)
          expect(
            yield* Effect.promise(() =>
              fs.stat(directory).then(
                () => true,
                () => false,
              ),
            ),
          ).toBe(false)
          yield* Effect.promise(async () => {
            expect((await $`git rev-parse ${first.ref}`.cwd(root.path).text()).trim()).toBe(first.commit)
            expect((await $`git rev-parse ${`${saved.ref}^`}`.cwd(root.path).text()).trim()).toBe(head!)
            await $`git worktree add --detach ${directory} ${saved.ref}`.cwd(root.path).quiet()
            expect((await fs.readFile(path.join(directory, "tracked.txt"), "utf8")).replaceAll("\r\n", "\n")).toBe(
              mode === "mixed" ? "changed\n" : "first\n",
            )
            if (mode === "mixed") {
              expect(
                (await $`git show ${`${saved.ref}^2:tracked.txt`}`.cwd(root.path).text()).replaceAll("\r\n", "\n"),
              ).toBe("staged version\n")
              expect(await fs.readFile(path.join(directory, "binary.bin"))).toEqual(Buffer.from([0, 255, 17, 128]))
              expect(await fs.readFile(path.join(directory, "second.txt"), "utf8")).toContain("second changed")
              expect(
                await fs.stat(path.join(directory, "ignored.txt")).then(
                  () => true,
                  () => false,
                ),
              ).toBe(false)
            }
          })
        }),
      15_000,
    )
  }

  it.live(
    "keeps the directory and old ref when a new snapshot cannot be persisted",
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(
          Effect.promise(() => tmpdir()),
          (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
        )
        yield* Effect.promise(() => initRepo(root.path))
        const git = yield* Git.Service
        const repo = yield* git.repo.discover(AbsolutePath.make(root.path))
        if (!repo) throw new Error("Missing repository")
        const directory = AbsolutePath.make(path.join(root.path, "isolated"))
        const linked = yield* git.worktree.create({ repository: repo, directory })
        const ref = "refs/zaovra/snapshots/test/old"
        const saved = yield* git.worktree.snapshot({ repository: linked, ref })
        yield* Effect.promise(() => fs.writeFile(path.join(directory, "new.txt"), "new work"))
        expect(
          yield* git.worktree.snapshot({ repository: linked, ref, remove: true }).pipe(
            Effect.flip,
            Effect.map((e) => e._tag),
          ),
        ).toBe("Git.OperationError")
        expect(yield* Effect.promise(() => fs.readFile(path.join(directory, "new.txt"), "utf8"))).toBe("new work")
        expect((yield* Effect.promise(() => $`git rev-parse ${ref}`.cwd(root.path).text())).trim()).toBe(saved.commit)
      }),
    10_000,
  )
})
