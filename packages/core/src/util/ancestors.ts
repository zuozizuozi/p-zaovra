import path from "node:path"

/** Walk to the inclusive boundary using the platform's path semantics.
 * An unrelated stop must never turn a scoped lookup into a full drive scan.
 */
export function* ancestors(start: string, stop?: string) {
  if (stop !== undefined) {
    const relative = path.relative(stop, start)
    if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) return
  }
  let current = start
  while (true) {
    yield current
    if (stop !== undefined && path.relative(stop, current) === "") return
    const parent = path.dirname(current)
    if (parent === current) return
    current = parent
  }
}
