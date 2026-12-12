import { Effect } from "effect"
import { lstat, open, unlink } from "node:fs/promises"
import type { BigIntStats } from "node:fs"

// Keep the script out of serialized command metadata. ChildProcess copies options
// when attaching stdin or piping commands, so the staging plan travels with them.
const script = Symbol("zaovra-shell-script")

export function deferredScript(file: string | undefined, content: string) {
  return file ? { [script]: () => ({ file, content }) } : {}
}

async function cleanup(file: string, owned: BigIntStats) {
  // The shell normally consumes the file before it evaluates user code. Never
  // remove a replacement created at the same name during a long-running job.
  const current = await lstat(file, { bigint: true }).catch(() => undefined)
  if (
    !current?.isFile() ||
    current.dev !== owned.dev ||
    current.ino !== owned.ino ||
    current.birthtimeNs !== owned.birthtimeNs
  )
    return
  await unlink(file).catch(() => undefined)
}

export function stageScript(options: object) {
  const prepare = (options as ReturnType<typeof deferredScript>)[script]
  if (!prepare) return Effect.void
  const { file, content } = prepare()
  return Effect.acquireRelease(
    Effect.tryPromise(async () => {
      const handle = await open(file, "wx", 0o600)
      try {
        const owned = await handle.stat({ bigint: true })
        await handle.writeFile(content).catch(async (error) => {
          await cleanup(file, owned)
          throw error
        })
        return owned
      } finally {
        await handle.close()
      }
    }),
    (owned) => Effect.promise(() => cleanup(file, owned)),
  ).pipe(Effect.asVoid)
}
