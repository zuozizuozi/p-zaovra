import { afterEach, expect, mock, test } from "bun:test"
import { ErrorBoundary } from "solid-js"
import { createStore } from "solid-js/store"
import { render } from "solid-js/web"
import { I18nProvider } from "@zaovra-ai/ui/context/i18n"
import { createZaovraClient } from "@zaovra-ai/sdk/v2/client"
import { dict } from "../../src/i18n/en"

const language = { locale: () => "en", t: (key: string) => dict[key as keyof typeof dict] ?? key }
let target: () => { scope: string; client: ReturnType<typeof createZaovraClient> }
mock.module("@/context/language", () => ({ useLanguage: () => language }))
mock.module("@/context/server-sdk", () => ({ useServerSDK: () => target }))
let enabled = true
mock.module("@/context/server-sync", () => ({
  useServerSync: () => () => ({
    data: { config: { memory: { enabled } } },
    session: { lineage: { peek: () => undefined } },
  }),
}))
// Keep this fixture on the ordinary-note controls; other panels have separate DOM suites.
mock.module("../../src/components/settings-v2/memory-tidy", () => ({ MemoryTidyPanel: () => null }))
mock.module("../../src/components/settings-v2/memory-pages", () => ({
  MemoryPagesPanel: () => null,
  MemorySourceLink: () => null,
}))
const { SettingsMemoryV2 } = await import("../../src/components/settings-v2/memory")
let dispose: (() => void) | undefined
let move: (value: { server?: string; directory?: string }) => void
let failedRead: "project" | "user" | undefined
const renderErrors: unknown[] = []
let response: "ok" | "null" | "failure" | "conflict" = "ok"
let revision: number | "deleted" = 0
let heldRead: ReturnType<typeof Promise.withResolvers<void>> | undefined
let held: ReturnType<typeof Promise.withResolvers<void>> | undefined
const calls: {
  expected: string | null
  server: string
  directory: string | null
  layer: string | null
  method: string
  path: string
  body: Record<string, unknown>
}[] = []
const reads: string[] = []
const note = {
  id: "note",
  scope: "fixture",
  kind: "preference",
  text: "Original note",
  origin: "model",
  status: "unverified",
  hits: 1,
  time: { created: 1, updated: 1, observed: 1 },
}

async function until(check: () => boolean) {
  for (let i = 0; i < 150; i++) {
    if (check()) return
    await Bun.sleep(10)
  }
  throw new Error("Note DOM did not settle: " + document.body.textContent?.slice(-500))
}
function section(layer = "project") {
  return document.querySelector<HTMLElement>(`[data-slot="settings-memory-section"][data-layer="${layer}"]`)!
}
function button(key: keyof typeof dict, layer = "project") {
  return [...section(layer).querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === dict[key],
  )!
}
function input(edit = false, layer = "project") {
  return section(layer).querySelector<HTMLInputElement>(
    `input[aria-label="${language.t(edit ? "common.edit" : `settings.memory.${layer}.add`)}"]`,
  )!
}
function fill(value: string, edit = false, layer = "project") {
  input(edit, layer).value = value
  input(edit, layer).dispatchEvent(new Event("input", { bubbles: true }))
}
function busy() {
  return section().querySelector<HTMLFieldSetElement>("fieldset")?.disabled === true
}
async function mount() {
  const [state, setState] = createStore({ server: "a", directory: "/a" })
  move = (value) => setState(value)
  const endpoints = Object.fromEntries(
    ["a", "b"].map((server) => [
      server,
      createZaovraClient({
        baseUrl: `http://${server}.invalid`,
        throwOnError: true,
        fetch: async (request) => {
          const url = new URL(request.url)
          if (request.method === "GET") {
            reads.push(server + ":" + url.searchParams.get("location[directory]") + ":" + url.pathname)
            if (url.pathname === "/api/memory/recovery")
              return Response.json({
                data: {
                  scope: "fixture",
                  directory: state.directory,
                  frozen: false,
                  automaticFrozen: false,
                  state: "none",
                  deleted: 0,
                  notes: [],
                },
              })
            if (url.pathname === "/api/memory") {
              if (heldRead) await heldRead.promise
              if (url.searchParams.get("layer") === failedRead)
                return Response.json({ message: "Read unavailable" }, { status: 503 })
              const current = { ...note, text: revision ? "Newer content" : note.text, fileRevision: revision }
              return Response.json({ data: revision === "deleted" ? [] : [current], version: "list-" + revision })
            }
            throw new Error("Unexpected read: " + url.pathname)
          }
          const body = request.body ? await request.json() : {}
          calls.push({
            expected: url.searchParams.get("expected"),
            server,
            directory: url.searchParams.get("location[directory]"),
            layer: url.searchParams.get("layer"),
            method: request.method,
            path: url.pathname,
            body,
          })
          const result = response
          if (held) await held.promise
          if (result === "conflict")
            return Response.json({ _tag: "MemoryNoteConflict", message: "Changed" }, { status: 409 })
          if (result === "failure") return Response.json({ message: "Rejected" }, { status: 503 })
          if (url.pathname === "/api/memory/context/refresh") return Response.json({ accepted: result === "ok" })
          if (request.method === "DELETE") return new Response(null, { status: 204 })
          return Response.json({ data: result === "null" ? null : { ...note, ...body } })
        },
      }),
    ]),
  )
  target = () => ({ scope: state.server, client: endpoints[state.server] })
  const node = document.createElement("main")
  document.body.append(node)
  dispose = render(
    () => (
      <I18nProvider value={language}>
        <ErrorBoundary
          fallback={(error) => {
            renderErrors.push(error)
            return <p data-slot="unexpected-boundary">Unexpected note read error</p>
          }}
        >
          <SettingsMemoryV2 directory={state.directory} />
        </ErrorBoundary>
      </I18nProvider>
    ),
    node,
  )
  if (failedRead) return
  await until(
    () =>
      !!button("common.edit") &&
      document.querySelector<HTMLFieldSetElement>('[data-slot="memory-project"]')?.disabled === false,
  )
}
afterEach(() => {
  dispose?.()
  dispose = undefined
  heldRead?.resolve()
  heldRead = undefined
  held?.resolve()
  held = undefined
  document.body.replaceChildren()
  calls.length = 0
  reads.length = 0
  enabled = true
  response = "ok"
  revision = 0
  failedRead = undefined
  renderErrors.length = 0
})

test("project memory identifies the actual directory separately from personal notes", async () => {
  await mount()
  expect(section().textContent).toContain("/a")
  expect(section("user").textContent).not.toContain("/a")
  move({ directory: "C:\\second\\studio\\same" })
  await until(() => !busy())
  expect(section().textContent).toContain("C:\\second\\studio\\same")
  expect(section().textContent).not.toContain("/a")
  expect(calls).toHaveLength(0)
})

for (const target of ["directory", "server"] as const) {
  test("hide earlier notes during a slow " + target + " switch", async () => {
    await mount()
    expect(section().textContent).toContain(note.text)
    expect(section("user").textContent).toContain(note.text)
    heldRead = Promise.withResolvers<void>()
    revision = 1
    move(target === "directory" ? { directory: "/b" } : { server: "b" })
    await until(() => busy())
    expect(section().textContent).not.toContain(note.text)
    expect(section().textContent).not.toContain(dict["settings.memory.empty"])
    if (target === "server") expect(section("user").textContent).not.toContain(note.text)
    else expect(section("user").textContent).toContain(note.text)
    heldRead.resolve()
    await until(() => !busy() && section().textContent?.includes("Newer content") === true)
    expect(section().textContent).not.toContain(note.text)
    if (target === "server") await until(() => section("user").textContent?.includes("Newer content") === true)
    expect(calls).toHaveLength(0)
  })
}

const refresh = () => document.querySelector<HTMLButtonElement>('[data-action="settings-memory-refresh"]')!

test("a project refresh is explicit, serialized and bound to its location", async () => {
  await mount()
  expect(document.querySelectorAll('[data-action="settings-memory-refresh"]')).toHaveLength(1)
  expect(refresh().closest('[data-slot="settings-memory-section"]')).toBeNull()
  expect(calls).toHaveLength(0)
  held = Promise.withResolvers<void>()
  refresh().click()
  refresh().click()
  await until(() => calls.length > 0)
  expect(refresh().disabled).toBe(true)
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({
    path: "/api/memory/context/refresh",
    method: "POST",
    server: "a",
    directory: "/a",
    layer: null,
    body: {},
  })
  move({ directory: "/b", server: "b" })
  await until(() => !refresh().disabled)
  held.resolve()
  await Bun.sleep(30)
  expect(document.body.textContent).not.toContain(dict["settings.memory.refresh.done"])
  response = "null"
  refresh().click()
  await until(() => !!document.body.textContent?.includes(dict["settings.memory.refresh.failed"]))
  expect(calls[1]).toMatchObject({ server: "b", directory: "/b" })
  response = "ok"
  refresh().click()
  await until(() => !!document.body.textContent?.includes(dict["settings.memory.refresh.done"]))
  expect(document.body.textContent).not.toContain(dict["settings.memory.refresh.failed"])
  expect(calls).toHaveLength(3)
})

test("disabled memory cannot refresh project conversations", async () => {
  enabled = false
  await mount()
  expect(refresh().disabled).toBe(true)
  refresh().click()
  expect(calls).toHaveLength(0)
})

test("a rejected save keeps the draft next to the new revision until the user reviews it", async () => {
  await mount()
  button("common.edit").click()
  fill("My unsaved draft", true)
  revision = 1
  response = "conflict"
  button("common.save").click()
  await until(() => calls.length === 1 && !busy())
  expect(calls[0]?.expected).toBe("0")
  expect(input(true).value).toBe("My unsaved draft")
  expect(section().textContent).toContain("Newer content")
  expect(section().querySelector('[role="alert"]')).not.toBeNull()
  expect(button("common.save").disabled).toBe(true)
  input(true).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
  await Bun.sleep(20)
  expect(calls).toHaveLength(1)
  response = "ok"
  section().querySelector<HTMLButtonElement>('[data-action="review-memory-note"]')!.click()
  expect(calls).toHaveLength(1)
  button("common.save").click()
  await until(() => calls.length === 2 && !busy())
  expect(calls[1]).toMatchObject({ expected: "1", body: { text: "My unsaved draft" } })
  expect(input(true)).toBeNull()
})

test("a removed note leaves a copyable draft and no save action", async () => {
  await mount()
  button("common.edit").click()
  fill("Draft of removed note", true)
  revision = "deleted"
  response = "conflict"
  button("common.save").click()
  await until(() => calls.length === 1 && !busy())
  expect(section().textContent).toContain("Draft of removed note")
  expect(button("common.save")).toBeUndefined()
  expect(calls).toHaveLength(1)
})

for (const action of ["settings.memory.clear", "common.delete", "settings.memory.use"] as const) {
  test(action + " uses the displayed version, refreshes on conflict and never retries by itself", async () => {
    await mount()
    const clear = action === "settings.memory.clear"
    if (clear) button(action, "user").click()
    revision = 1
    response = "conflict"
    button(action, "user").click()
    await until(() => calls.length === 1 && !busy())
    expect(calls[0]).toMatchObject({ expected: clear ? "list-0" : "0", layer: "user" })
    expect(section("user").textContent).toContain("Newer content")
    expect(section("user").textContent).not.toContain(dict["settings.memory.clear.confirm"])
    expect(section("user").querySelector('[role="alert"]')).not.toBeNull()
    response = "ok"
    button(action, "user").click()
    if (clear) {
      expect(calls).toHaveLength(1)
      button(action, "user").click()
    }
    await until(() => calls.length === 2 && !busy())
    expect(calls[1]?.expected).toBe(clear ? "list-1" : "1")
  })
}

for (const change of ["directory", "server"] as const) {
  test(`clear confirmation is revoked on ${change} change in the same mounted note panel`, async () => {
    await mount()
    button("settings.memory.clear").click()
    const stale = button("settings.memory.clear")
    expect(section().textContent).toContain(dict["settings.memory.clear.confirm"])
    move(change === "directory" ? { directory: "/b" } : { server: "b" })
    await until(() => document.querySelector<HTMLFieldSetElement>('[data-slot="memory-project"]')?.disabled === false)
    expect(section().textContent).not.toContain(dict["settings.memory.clear.confirm"])
    stale.click()
    expect(calls).toHaveLength(0)
    button("settings.memory.clear").click()
    button("settings.memory.clear").click()
    await until(() => calls.length === 1 && !busy())
    expect(calls[0]).toMatchObject({
      method: "DELETE",
      path: "/api/memory",
      server: change === "server" ? "b" : "a",
      directory: change === "directory" ? "/b" : "/a",
      layer: "project",
    })
  })
}
for (const action of ["add", "save"] as const) {
  for (const failure of ["null", "failure"] as const) {
    test(`${action} ${failure} keeps input and permits a successful retry`, async () => {
      await mount()
      if (action === "save") button("common.edit").click()
      fill("Keep this draft", action === "save")
      response = failure
      button(action === "save" ? "common.save" : "settings.memory.add").click()
      await until(() => !!section().querySelector('[role="alert"]') && !busy())
      expect(input(action === "save").value).toBe("Keep this draft")
      expect(calls).toHaveLength(1)
      response = "ok"
      button(action === "save" ? "common.save" : "settings.memory.add").click()
      await until(() => calls.length === 2 && !busy())
      expect(section().querySelector('[role="alert"]')).toBeNull()
      if (action === "save") expect(input(true)).toBeNull()
      if (action === "add") expect(input().value).toBe("")
    })
  }
}
for (const result of ["ok", "failure"] as const) {
  test(`late ${result} cannot clear a newer draft or error state after switching away and back`, async () => {
    await mount()
    response = result
    held = Promise.withResolvers<void>()
    fill("Old draft")
    button("settings.memory.add").click()
    button("settings.memory.add").click()
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    await until(() => calls.length === 1)
    expect(busy()).toBe(true)
    move({ directory: "/b", server: "b" })
    await until(() => document.querySelector<HTMLFieldSetElement>('[data-slot="memory-project"]')?.disabled === false)
    move({ directory: "/a", server: "a" })
    await until(() => document.querySelector<HTMLFieldSetElement>('[data-slot="memory-project"]')?.disabled === false)
    fill("New target draft")
    const before = reads.length
    held.resolve()
    await Bun.sleep(30)
    expect(input().value).toBe("New target draft")
    expect(section().querySelector('[role="alert"]')).toBeNull()
    expect(reads).toHaveLength(before)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ server: "a", directory: "/a", body: { text: "Old draft", layer: "project" } })
  })
}
test("user clear remains user scoped and rejects duplicate pending confirmation", async () => {
  await mount()
  held = Promise.withResolvers<void>()
  button("settings.memory.clear", "user").click()
  button("settings.memory.clear", "user").click()
  button("settings.memory.clear", "user").click()
  await until(() => calls.length === 1)
  expect(calls[0]).toMatchObject({ method: "DELETE", server: "a", directory: "/a", layer: "user" })
  held.resolve()
  await until(() => !busy())
  expect(section("user").textContent).not.toContain(dict["settings.memory.clear.confirm"])
})

for (const layer of ["project", "user"] as const) {
  test(`${layer} edit, verification and deletion send the selected layer and location`, async () => {
    await mount()
    button("common.edit", layer).click()
    fill("Edited", true, layer)
    button("common.save", layer).click()
    await until(() => calls.length === 1 && !busy() && !!button("settings.memory.use", layer))
    button("settings.memory.use", layer).click()
    await until(() => calls.length === 2 && !busy())
    button("common.delete", layer).click()
    await until(() => calls.length === 3 && !busy())
    for (const call of calls)
      expect(call).toMatchObject({ directory: "/a", layer, server: "a", path: "/api/memory/note" })
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { text: "Edited" } })
    expect(calls[1]).toMatchObject({ method: "PATCH", body: { status: "verified" } })
    expect(calls[2].method).toBe("DELETE")
  })

  test(`${layer} note read failure stays local and can reload without a write`, async () => {
    failedRead = layer
    await mount()
    await until(() => renderErrors.length > 0 || !!section(layer)?.querySelector('[role="alert"]'))
    expect(renderErrors).toEqual([])
    expect(section(layer).textContent).not.toContain(dict["settings.memory.empty"])
    expect(section(layer).querySelector("fieldset")?.disabled).toBe(true)
    expect(calls).toHaveLength(0)
    const refresh = section(layer).querySelector<HTMLButtonElement>('[data-action="reload-memory-notes"]')!
    expect(refresh).not.toBeNull()
    failedRead = undefined
    refresh.click()
    await until(() => !!button("common.edit", layer) && !section(layer).querySelector("fieldset")?.disabled)
    expect(section(layer).querySelector('[role="alert"]')).toBeNull()
    expect(calls).toHaveLength(0)
  })
}

test("accepted note write followed by a failed refresh reports a read error without repeating the write", async () => {
  await mount()
  fill("Accepted draft")
  failedRead = "project"
  button("settings.memory.add").click()
  await until(() => !!section().querySelector('[data-action="reload-memory-notes"]'))
  expect(renderErrors).toEqual([])
  expect(calls).toHaveLength(1)
  expect(input().value).toBe("")
  expect(section().textContent).toContain(dict["settings.memory.read.failed"])
  expect(section().textContent).not.toContain(dict["settings.memory.note.failed"])
  failedRead = undefined
  section().querySelector<HTMLButtonElement>('[data-action="reload-memory-notes"]')!.click()
  await until(() => !section().querySelector('[role="alert"]'))
  expect(calls).toHaveLength(1)
})
