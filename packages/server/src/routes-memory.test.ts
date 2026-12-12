import { expect, test } from "bun:test"
import path from "node:path"
import fs from "node:fs/promises"

const root = process.env.ZAOVRA_SERVER_TEST_DIR
if (!root || !path.isAbsolute(root)) throw new Error("Use an isolated absolute ZAOVRA_SERVER_TEST_DIR")
for (const [key, directory] of Object.entries({
  HOME: "home",
  USERPROFILE: "home",
  XDG_CONFIG_HOME: "config",
  XDG_DATA_HOME: "data",
  XDG_CACHE_HOME: "cache",
  XDG_STATE_HOME: "state",
  TEMP: "temp",
  TMP: "temp",
  TMPDIR: "temp",
})) {
  process.env[key] = path.join(root, directory)
  await fs.mkdir(process.env[key]!, { recursive: true })
}
process.env.ZAOVRA_TEST_HOME = path.join(root, "home")
process.env.ZAOVRA_DISABLE_MODELS_FETCH = "true"
process.env.ZAOVRA_CONFIG_CONTENT = "{}"
process.env.ZAOVRA_DB = ":memory:"
const { createEmbeddedRoutes } = await import("./routes")
const { Layer } = await import("effect")
const { HttpRouter, HttpServer } = await import("effect/unstable/http")

const enabledConfig = {
  memory: { enabled: true },
  provider: {
    offline: {
      npm: "@ai-sdk/openai",
      options: { baseURL: "http://127.0.0.1:1/v1" },
      models: { offline: { limit: { context: 32000, output: 32 } } },
    },
  },
}

test("individual note changes stay in the requested project and layer even with a stale ID", async () => {
  const a = path.join(root!, "notes-A")
  const b = path.join(root!, "notes-B")
  for (const directory of [a, b]) {
    await fs.mkdir(directory, { recursive: true })
    await Bun.write(path.join(directory, "zaovra.json"), JSON.stringify(enabledConfig))
  }
  const web = HttpRouter.toWebHandler(createEmbeddedRoutes().pipe(Layer.provide(HttpServer.layerServices)), {
    disableLogger: true,
  })
  const call = async (
    directory: string,
    layer: "project" | "user" | undefined,
    method: string,
    id?: string,
    text?: string,
  ) => {
    const url = new URL("http://localhost/api/memory" + (id ? "/" + id : ""))
    url.searchParams.set("location[directory]", directory)
    if (layer) url.searchParams.set("layer", layer)
    const res = await web.handler(
      new Request(url, {
        method,
        headers: { "content-type": "application/json" },
        body: text ? JSON.stringify(method === "POST" ? { layer, kind: "practice", text } : { text }) : undefined,
      }),
    )
    expect(res.status).toBe(method === "DELETE" ? 204 : 200)
    if (method !== "DELETE") return (await res.json()).data
  }
  try {
    const note = await call(a, "project", "POST", undefined, "A only")
    const personal = await call(a, "user", "POST", undefined, "Across projects")
    expect(note.id).toBeTruthy()
    expect(personal.id).toBeTruthy()
    expect(await call(b, "project", "GET")).toEqual([])
    for (const [dir, layer, id] of [
      [b, "project", note.id],
      [b, undefined, note.id],
      [a, "user", note.id],
      [a, "project", personal.id],
      [a, undefined, personal.id],
    ] as const) {
      expect(await call(dir, layer, "PATCH", id, "Wrong destination")).toBeNull()
      await call(dir, layer, "DELETE", id)
    }
    expect(await call(a, "project", "GET")).toEqual([note])
    expect(await call(b, "user", "GET")).toEqual([personal])
    expect((await call(a, undefined, "PATCH", note.id, "A edited")).text).toBe("A edited")
    expect((await call(b, "user", "PATCH", personal.id, "Personal edit")).text).toBe("Personal edit")
    await call(a, "project", "DELETE", note.id)
    await call(b, "user", "DELETE", personal.id)
    expect(await call(a, "project", "GET")).toEqual([])
    expect(await call(a, "user", "GET")).toEqual([])
  } finally {
    await web.dispose()
  }
}, 30000)

test("production routes bind tidy globals outside Location without starting a provider", async () => {
  const directory = path.join(root!, "project")
  await fs.mkdir(directory, { recursive: true })
  await Bun.write(path.join(directory, "zaovra.json"), JSON.stringify(enabledConfig))
  const web = HttpRouter.toWebHandler(createEmbeddedRoutes().pipe(Layer.provide(HttpServer.layerServices)), {
    disableLogger: true,
  })
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => web.handler(request) })
  const url = (suffix = "") =>
    new URL("/api/memory/tidy" + suffix + "?location%5Bdirectory%5D=" + encodeURIComponent(directory), server.url)
  try {
    const prepared = await fetch(url(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestID: "production-admit-only",
        model: { id: "offline", providerID: "offline" },
        tokens: 1000,
        dailyTokens: 2000,
      }),
    })
    expect(prepared.status).toBe(200)
    const task = (await prepared.json()).data
    expect(task.executing).toBe(false)
    expect(task.state).toBe("active")
    const listed = await fetch(url())
    expect(listed.status).toBe(200)
    expect((await listed.json()).data.map((item: { id: string }) => item.id)).toEqual([task.id])
    const stopped = await fetch(url(`/${task.id}/cancel`), { method: "POST" })
    expect(stopped.status).toBe(200)
    expect((await stopped.json()).data).toMatchObject({
      id: task.id,
      state: "cancelled",
      executing: false,
      usage: { charged: 0, unknown: 0 },
    })
  } finally {
    server.stop(true)
    await web.dispose()
  }
}, 30000)

test("automatic HTTP settings reject an unverified counting route without persisting consent", async () => {
  const directory = path.join(root!, "automatic-project")
  await fs.mkdir(directory, { recursive: true })
  await Bun.write(path.join(directory, "zaovra.json"), JSON.stringify(enabledConfig))
  const web = HttpRouter.toWebHandler(createEmbeddedRoutes().pipe(Layer.provide(HttpServer.layerServices)), {
    disableLogger: true,
  })
  const call = (method = "GET", body?: unknown) => {
    const url = new URL("http://localhost/api/memory/automatic")
    url.searchParams.set("location[directory]", directory)
    return web.handler(
      new Request(url, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    )
  }
  const consent = {
    requestID: "automatic-http",
    model: { id: "offline", providerID: "offline" },
    tokens: 100,
    dailyTokens: 200,
  }
  try {
    expect((await (await call()).json()).data).toBeNull()
    const denied = await call("PUT", consent)
    expect(denied.status, await denied.clone().text()).toBe(409)
    expect((await denied.json()).reason).toBe("count")
    expect((await (await call()).json()).data).toBeNull()
  } finally {
    await web.dispose()
  }
}, 30000)

test("production routes without memory opt-in refuse tidy and automation without creating a task", async () => {
  const directory = path.join(root!, "default-off-project")
  await fs.mkdir(directory, { recursive: true })
  const web = HttpRouter.toWebHandler(createEmbeddedRoutes().pipe(Layer.provide(HttpServer.layerServices)), {
    disableLogger: true,
  })
  const call = (endpoint: string, method = "GET") => {
    const url = new URL(`http://localhost/api/memory/${endpoint}`)
    url.searchParams.set("location[directory]", directory)
    return web.handler(
      new Request(url, {
        method,
        headers: { "content-type": "application/json" },
        body:
          method === "GET"
            ? undefined
            : JSON.stringify({
                requestID: "default-off",
                model: { id: "offline", providerID: "offline" },
                tokens: 100,
                dailyTokens: 200,
              }),
      }),
    )
  }
  try {
    expect((await (await call("automatic")).json()).data).toBeNull()
    for (const [endpoint, method] of [
      ["tidy", "POST"],
      ["automatic", "PUT"],
    ]) {
      const denied = await call(endpoint!, method!)
      expect(denied.status).toBe(409)
      expect((await denied.json()).reason).toBe("unauthorized")
    }
    expect((await (await call("tidy")).json()).data).toEqual([])
    expect((await (await call("automatic")).json()).data).toBeNull()
  } finally {
    await web.dispose()
  }
}, 30000)
