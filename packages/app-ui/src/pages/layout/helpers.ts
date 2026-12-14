import { getFilename } from "@zaovra-ai/core/util/path"
import { type Session } from "@zaovra-ai/sdk/v2/client"
import { pathKey } from "@/utils/path-key"
import projectIcon from "../../../public/favicon-v3.svg?url"
import type { ServerConnection } from "@/context/server"
import type { HomeProjectSelection } from "@/context/layout"

type SessionStore = {
  session?: Session[]
  path: { directory: string }
}

function sortSessions(now: number) {
  const oneMinuteAgo = now - 60 * 1000
  return (a: Session, b: Session) => {
    const aUpdated = a.time.updated ?? a.time.created
    const bUpdated = b.time.updated ?? b.time.created
    const aRecent = aUpdated > oneMinuteAgo
    const bRecent = bUpdated > oneMinuteAgo
    if (aRecent && bRecent) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    if (aRecent && !bRecent) return -1
    if (!aRecent && bRecent) return 1
    return bUpdated - aUpdated
  }
}

const isRootVisibleSession = (session: Session, directory: string) =>
  pathKey(session.directory) === pathKey(directory) && !session.parentID && !session.time?.archived

export const roots = (store: SessionStore) =>
  (store.session ?? []).filter((session) => isRootVisibleSession(session, store.path.directory))

export const sortedRootSessions = (store: SessionStore, now: number) => roots(store).sort(sortSessions(now))

export const latestRootSession = (stores: SessionStore[], now: number) =>
  stores.flatMap(roots).sort(sortSessions(now))[0]

export function hasProjectPermissions<T>(
  request: Record<string, T[] | undefined> | undefined,
  include: (item: T) => boolean = () => true,
) {
  return Object.values(request ?? {}).some((list) => list?.some(include))
}

export const childSessionOnPath = (sessions: Session[] | undefined, rootID: string, activeID?: string) => {
  if (!activeID || activeID === rootID) return
  const map = new Map((sessions ?? []).map((session) => [session.id, session]))
  let id = activeID

  while (id) {
    const session = map.get(id)
    if (!session?.parentID) return
    if (session.parentID === rootID) return session
    id = session.parentID
  }
}

export function displayName(
  project: { name?: string; worktree: string },
  language?: { t: (key: "project.defaultName") => string },
) {
  const folder = getFilename(project.worktree)
  if (project.name && project.name !== "Default Project") return project.name
  if (folder && folder !== "Default Project") return folder
  if (folder === "Default Project" || project.name === "Default Project")
    return language?.t("project.defaultName") ?? "Default project"
  return language?.t("project.defaultName") ?? "Default project"
}

// Build labels from the full list so filtering down to a single match never
// hides which copy is selected. Aliases and project identifiers stay intact.
export function projectLabels(
  projects: ReadonlyArray<Parameters<typeof displayName>[0]>,
  language?: Parameters<typeof displayName>[1],
) {
  const groups = new Map<string, Map<string, string>>()
  for (const project of projects) {
    const name = displayName(project, language)
    const labels = groups.get(name) ?? new Map<string, string>()
    labels.set(pathKey(project.worktree), name)
    groups.set(name, labels)
  }
  for (const [name, labels] of groups) {
    if (labels.size < 2) continue
    const roots = [...labels.keys()]
    const paths = roots.map((root) => root.split("/"))
    // Skip shared trailing folders, then include just enough parents to
    // distinguish siblings (including nested checkouts and drive roots).
    while (paths.every((path) => path.length && path.at(-1) === paths[0]?.at(-1))) {
      for (const path of paths) path.pop()
    }
    const limit = Math.max(...paths.map((path) => path.length))
    for (let depth = 1; depth <= limit; depth++) {
      const hints = paths.map((path) => path.slice(-depth).join("/") || "/")
      if (depth < limit && new Set(hints).size !== roots.length) continue
      roots.forEach((root, i) => labels.set(root, name + " · " + hints[i]))
      break
    }
  }
  return (project: Parameters<typeof displayName>[0]) => {
    const name = displayName(project, language)
    return groups.get(name)?.get(pathKey(project.worktree)) ?? name
  }
}

export function toggleHomeProjectSelection(
  current: HomeProjectSelection | undefined,
  server: ServerConnection.Key,
  directory: string,
): HomeProjectSelection {
  if (current?.server === server && current.directory === directory) return { server }
  return { server, directory }
}

export function closeHomeProject(
  selected: HomeProjectSelection | undefined,
  server: ServerConnection.Key,
  projects: { close: (directory: string) => void },
  directory: string,
) {
  projects.close(directory)
  if (selected?.server === server && selected.directory === directory) return { server }
  return selected
}

export function homeProjectNavigation(active: ServerConnection.Key, server: ServerConnection.Key, href: string) {
  if (active === server) return { href }
  return { server, href }
}

export function homeProjectDirectories(result: string | string[] | null) {
  if (!result) return []
  return Array.isArray(result) ? result : [result]
}

export function homeSessionServerStatus(active: boolean, status: () => { working: boolean; tint?: string }) {
  if (!active) return { working: false, tint: undefined }
  return status()
}

const ZAOVRA_PROJECT_ID = "4b0ea68d7af9a6031a7ffda7ad66e0cb83315750"

export function getProjectAvatarSource(id?: string, icon?: { color?: string; url?: string; override?: string }) {
  if (id === ZAOVRA_PROJECT_ID) return projectIcon
  if (icon?.override) return icon.override
  if (icon?.color) return undefined
  return icon?.url
}

export function projectForSession<T extends { id?: string; worktree: string; sandboxes?: string[] }>(
  session: Session,
  projects: T[],
  byID: Map<string, T> = new Map(projects.flatMap((project) => (project.id ? [[project.id, project] as const] : []))),
) {
  const direct = byID.get(session.projectID)
  if (direct) return direct
  const directory = pathKey(session.directory)
  return projects.find(
    (project) =>
      pathKey(project.worktree) === directory || project.sandboxes?.some((sandbox) => pathKey(sandbox) === directory),
  )
}

export const errorMessage = (err: unknown, fallback: string) => {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: { message?: string } }).data
    if (data?.message) return data.message
  }
  if (err instanceof Error) return err.message
  return fallback
}

export const effectiveWorkspaceOrder = (local: string, dirs: string[], persisted?: string[]) => {
  const root = pathKey(local)
  const live = new Map<string, string>()

  for (const dir of dirs) {
    const key = pathKey(dir)
    if (key === root) continue
    if (!live.has(key)) live.set(key, dir)
  }

  if (!persisted?.length) return [local, ...live.values()]

  const result = [local]
  for (const dir of persisted) {
    const key = pathKey(dir)
    if (key === root) continue
    const match = live.get(key)
    if (!match) continue
    result.push(match)
    live.delete(key)
  }

  return [...result, ...live.values()]
}
