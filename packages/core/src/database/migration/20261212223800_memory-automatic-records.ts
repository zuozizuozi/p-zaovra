import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

// Frozen subset of the host recorder's grammar. A migration may not import
// live memory services or change its interpretation as future parsers evolve.
function setting(text: string) {
  if (text.length > 200 || /[\r\n]/.test(text)) return
  const sentence = text
    .trim()
    .replace(/[。.!！]$/, "")
    .replace(/\s+/g, " ")
  const chinese =
    /^(?:以后|今后)(?:在)?(?:本|这个|当前)(?:项目|仓库|工程)的([\p{L}\p{N}_ -]{1,48}?)(固定为|默认为|上限为|下限为) *[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*$/u.exec(
      sentence,
    )
  if (chinese && !/(?:如果|除非|仅当|不要|不再|暂时|不能|并且|或者|示例|可能|禁止|不必)/.test(sentence))
    return "zh:" + chinese[1].trim() + ":" + chinese[2]
  const english = /^from now on,? set (?:the |this project's )?([a-z\d_ -]{1,48}) to [\w-]+(?:\.[\w-]+)*$/i.exec(
    sentence,
  )
  if (english && !/\b(?:if|unless|and|or|not|instead|except|only|temporarily)\b/i.test(sentence))
    return "en:" + english[1].trim().toLowerCase()
}

export default {
  id: "20261212223800_memory-automatic-records",
  up(tx) {
    return Effect.gen(function* () {
      const retired = "superseded by a later explicit user setting"
      const stale = (id: string, reason: string) =>
        tx.run(sql`
        UPDATE memory_note SET status='stale', verification=${reason}, file_revision=file_revision+1
        WHERE id=${id} AND time_deleted IS NULL AND origin='program'
      `)
      const newest = new Map<string, { time: number; ids: string[] }>()
      let cursor = ""
      while (true) {
        const rows = yield* tx.all<{
          id: string
          scope: string
          kind: string
          text: string
          time_observed: number
        }>(sql`
          SELECT id, scope, kind, text, time_observed FROM memory_note
          WHERE id>${cursor} AND scope<>'user' AND origin='program' AND time_deleted IS NULL AND length(text)<=400
            AND (
              (kind='preference' AND key GLOB 'said:*' AND status='verified' AND verification='the user''s own words')
              OR (kind='practice' AND key GLOB 'check:*' AND status IN ('verified','unverified') AND verification='exit 0')
            )
          ORDER BY id LIMIT 512
        `)
        if (!rows.length) break
        cursor = rows.at(-1)!.id
        for (const row of rows) {
          if (typeof row.text !== "string" || !Number.isSafeInteger(row.time_observed)) continue
          if (process.platform !== "win32" && /^dir_[a-f0-9]{24}$/.test(row.scope)) continue
          if (row.kind === "practice") {
            // Printing a command is not running it. Do not guess the intent of
            // arbitrary scripts or change user-confirmed or reviewed evidence.
            if (
              /^(?:test|lint|build|typecheck): \x60(?:echo|printf|write-(?:output|host)|out-string)\s/i.test(row.text)
            )
              yield* stale(row.id, "printed output is not evidence of a passed check")
            continue
          }
          const field = setting(row.text)
          if (!field) continue
          const key = JSON.stringify([row.scope, field])
          const previous = newest.get(key)
          if (!previous || row.time_observed > previous.time) {
            if (previous) for (const id of previous.ids) yield* stale(id, retired)
            newest.set(key, { time: row.time_observed, ids: [row.id] })
          } else if (row.time_observed < previous.time) yield* stale(row.id, retired)
          // Equal timestamps are inconclusive. Never infer user intent from UUID order.
          else previous.ids.push(row.id)
        }
      }
    })
  },
} satisfies DatabaseMigration.Migration
