export * as MemoryContext from "./context"

import { Effect, Layer, Schema } from "effect"
import { Memory } from "@zaovra-ai/schema/memory"
import { Config } from "../config"
import { makeLocationNode } from "../effect/app-node"
import { Location } from "../location"
import { SessionOwnership } from "../session/ownership"
import { SystemContext } from "../system-context/index"
import { SystemContextRegistry } from "../system-context/registry"
import { MemoryRecorder } from "./recorder"
import { MemoryRetention } from "./retention"
import { MemoryStore } from "./store"
import { MemoryPages } from "./pages"
import { MemoryFileEvidence } from "./file-evidence"

/** The index is carried by every request, and a long one is obeyed less; a full index means tidy up, not raise the cap. */
export const maxLines = 60
export const maxBytes = 4096

const order: ReadonlyArray<Memory.Kind> = ["preference", "convention", "decision", "practice", "pitfall"]

const day = (time: number) => new Date(time).toISOString().slice(0, 10)
const layerLabel = (scope: Memory.Scope) => (scope === Memory.Scope.user ? "[user]" : "[project]")

/** The lines of the startup index: only notes that were checked, the user's own words first. */
export function lines(notes: ReadonlyArray<Memory.Note>, limits = { maxLines, maxBytes }) {
  return bounded(
    notes
      .filter((note) => note.status === "verified" && MemoryFileEvidence.usable(note))
      .filter(MemoryRetention.shareNote)
      .toSorted(
        (left, right) =>
          order.indexOf(left.kind) - order.indexOf(right.kind) ||
          right.hits - left.hits ||
          right.time.observed - left.time.observed ||
          (left.id < right.id ? -1 : 1),
      )
      .map((note) =>
        // What the user asked for in their own words is a standing request, not an observation.
        note.kind === "preference" && MemoryStore.protectedByUser(note)
          ? `- ${layerLabel(note.scope)} [the user asked] ${note.text.replace(/\s+/g, " ")} (${day(note.time.observed)})`
          : `- ${layerLabel(note.scope)} [${note.kind}] ${note.text.replace(/\s+/g, " ")} (${(note.verification ?? note.origin).replace(/\s+/g, " ")}; last seen ${day(note.time.observed)})`,
      ),
    limits.maxLines,
    limits.maxBytes,
  )
}

export function index(
  notes: ReadonlyArray<Memory.Note>,
  pages: ReadonlyArray<Memory.Page>,
  limits = { maxLines, maxBytes },
  modelTools = true,
) {
  const current = pages.filter((page) => page.status === "current" && MemoryRetention.sharePage(page))
  const covered = new Set(current.flatMap((page) => page.sources.map((source) => source.id)))
  return bounded(
    [
      ...lines(
        notes.filter((note) => MemoryStore.protectedByUser(note)),
        limits,
      ),
      ...current.map((page) => {
        const summary = `- ${layerLabel(page.scope)} [topic] ${page.title.replace(/\s+/g, " ")}: ${page.summary.replace(/\s+/g, " ")}`
        return modelTools
          ? `${summary} (memory_page read ${page.id}; layer ${page.scope === Memory.Scope.user ? "user" : "project"})`
          : summary
      }),
      ...lines(
        notes.filter((note) => !MemoryStore.protectedByUser(note) && !covered.has(note.id)),
        limits,
      ),
    ],
    limits.maxLines,
    limits.maxBytes,
  )
}

export function render(
  title: string,
  index: ReadonlyArray<string>,
  limits = { maxLines, maxBytes },
  modelTools = true,
) {
  const open = `<memory title="${title}">`
  const empty =
    "No notes in this index. Treat missing preferences as unknown. Never infer them from file headings or workspace names."
  const rules = (scoped: boolean) =>
    "[user] applies across projects. [project] applies to this project only. Never copy values between layers. " +
    (scoped ? "Apply [explicit request] only in its own scope. " : "Follow [the user asked] as standing requests. ") +
    "Check other entries against the workspace. Current instructions from the user and project files take priority."
  const missingUser = "No [user] entries in this index. The user's general preferences are unknown here."
  const missingProject = "No [project] entries in this index. Project-specific preferences are unknown here."
  const both = "When asked about a missing value, treat it as unknown."
  const suffix = [
    ...(modelTools
      ? ["memory_search finds notes, pages and earlier conversations. memory_page reads pages and sources."]
      : []),
    "</memory>",
  ]
  const selected = bounded(
    index,
    limits.maxLines - 2 - suffix.length,
    limits.maxBytes -
      Buffer.byteLength([open, rules(false) + " ", ...suffix].join("\n")) -
      Math.max(...[missingUser, missingProject, both].map((text) => Buffer.byteLength(text))),
  )
  if (!selected.length) return [open, empty, ...suffix].join("\n")
  const user = selected.some((line) => line.startsWith("- [user] "))
  const project = selected.some((line) => line.startsWith("- [project] "))
  const detail = user === project ? both : user ? missingProject : missingUser
  const body = [open, rules(false) + " " + detail, ...selected]
  // Show an empty layer alongside the entries when possible. Do not evict a
  // real note, or imply that the store itself is empty outside this index.
  if (user !== project && body.length + suffix.length < limits.maxLines) {
    const marker = `- [${user ? "project" : "user"}] (no entries in this index)`
    const marked = [...body, marker, ...suffix].join("\n")
    if (Buffer.byteLength(marked) <= limits.maxBytes) body.push(marker)
  }
  // A user can make a request specific to this project. Keep authorship
  // separate from scope without changing saved snapshots or dropping entries.
  if (selected.some((line) => line.startsWith("- [project] [the user asked] "))) {
    const scoped = [
      open,
      rules(true) + " " + detail,
      ...body
        .slice(2)
        .map((line) => line.replace(/^(- \[(?:user|project)\] )\[the user asked\] /, "$1[explicit request] ")),
      ...suffix,
    ].join("\n")
    if (Buffer.byteLength(scoped) <= limits.maxBytes) return scoped
  }
  return [...body, ...suffix].join("\n")
}

function bounded(input: ReadonlyArray<string>, count = maxLines, bytes = maxBytes) {
  return input.reduce(
    (state, line) =>
      state.lines.length >= count || state.bytes + Buffer.byteLength(line) + 1 > bytes
        ? state
        : { lines: [...state.lines, line], bytes: state.bytes + Buffer.byteLength(line) + 1 },
    { lines: [] as string[], bytes: 0 },
  ).lines
}

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const location = yield* Location.Service
    const registry = yield* SystemContextRegistry.Service
    const store = yield* MemoryStore.Service
    const pages = yield* MemoryPages.Service
    const config = yield* Config.Service
    const scope = yield* store.scope({ project: location.project.id, directory: location.directory })
    const options = Config.latest(yield* config.entries(), "memory")
    const off = options?.enabled !== true
    yield* store.silence(scope, off, location)
    if (off || options?.index?.enabled === false) return
    const limits = { maxLines: options?.index?.maxLines ?? maxLines, maxBytes: options?.index?.maxBytes ?? maxBytes }
    const read = Effect.all([
      store.list(scope),
      store.list(Memory.Scope.user),
      pages.list(scope, "model"),
      pages.list(Memory.Scope.user, "model"),
    ]).pipe(
      Effect.map(([project, user, projectPages, userPages]) =>
        index([...user, ...project], [...userPages, ...projectPages], limits, options?.modelTools),
      ),
    )
    yield* registry.register({
      key: SystemContext.Key.make("memory/index-source"),
      // Do not inject an ordinary two-layer index into a single-layer tidy run.
      // Evaluate per dispatch, never while the location-wide registry is built.
      load: Effect.gen(function* () {
        if ((yield* SessionOwnership.Current)?.memoryTidy) return SystemContext.empty
        return SystemContext.make({
          key: SystemContext.Key.make("memory/index"),
          boundary: yield* store.boundary(scope),
          codec: Schema.toCodecJson(Schema.Array(Schema.String)),
          // SessionContextEpoch owns the admitted snapshot. Another Session must
          // not refresh this prefix for ordinary edits. Erasure or an explicit
          // project refresh revokes it.
          refresh: "generation",
          load: read,
          baseline: (index) => render("User and project memory", index, limits, options?.modelTools),
          update: (_previous, index) =>
            render("User and project memory, replacing the earlier copy", index, limits, options?.modelTools),
        })
      }),
    })
  }),
)

export const node = makeLocationNode({
  name: "memory-context",
  layer,
  deps: [
    Location.node,
    Config.node,
    SystemContextRegistry.node,
    MemoryStore.node,
    MemoryPages.node,
    MemoryRecorder.node,
  ],
})
