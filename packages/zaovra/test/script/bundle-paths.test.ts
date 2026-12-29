import { expect, test } from "bun:test"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { bundlePaths } from "../../script/bundle-paths"
import { tmpdir } from "../fixture/fixture"

for (const target of ["node", "bun"] as const) {
  test(`bundled CommonJS paths follow the installed ${target} module`, async () => {
    await using tmp = await tmpdir()
    const source = path.join(tmp.path, "build-machine")
    const outdir = path.join(tmp.path, "installed")
    const entry = path.join(source, "entry.ts")
    await Bun.write(entry, 'export default async () => (await import("./dep.cjs")).default')
    await Bun.write(path.join(source, "dep.cjs"), "module.exports = { dir: __dirname, file: __filename }")
    const result = await Bun.build({
      entrypoints: [entry],
      target,
      outdir,
      format: "esm",
      minify: target === "bun",
      splitting: target === "node",
      naming: { entry: "entry.mjs", chunk: "[name]-[hash].mjs" },
      ...bundlePaths,
    })
    expect(result.success).toBe(true)
    const app = await import(pathToFileURL(path.join(outdir, "entry.mjs")).href)
    const paths = await app.default()
    expect(paths.dir).toBe(outdir)
    expect(path.dirname(paths.file)).toBe(outdir)
    expect(await Bun.file(paths.file).exists()).toBe(true)
  })
}
