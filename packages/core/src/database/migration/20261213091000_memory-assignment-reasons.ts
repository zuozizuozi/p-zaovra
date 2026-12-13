import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

// Freeze both the recorder's identity and the single-assignment grammar here.
// A clause is not a reason unless the original key identifies only the rule.
function setting(note: { key: string; text: string }) {
  if (note.text.length > 200 || /[\r\n]/.test(note.text)) return
  // The recorder stores an adjacent explanation under the instruction's key.
  // Never derive an assignment from an arbitrary prefix of a compound note.
  const reason =
    /(?<=[。.!！])\s*(?:原因(?:是|在于)|这是因为|the reason (?:is\b|for this is\b)|this is because\b)[^。.!！?？;；]+[。.!！]?$/i.exec(
      note.text,
    )
  const text = reason ? note.text.slice(0, reason.index) : note.text
  if (note.key !== "said:" + createHash("sha1").update(text.toLowerCase().replace(/\s+/g, " ")).digest("hex")) return
  if (reason) {
    if (
      /(?:如果|除非|仅当|暂时|仅限|以后|今后|固定为|默认为|\b(?:if|unless|only|temporarily|from now on)\b)/i.test(
        reason[0],
      )
    )
      return
  }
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
  id: "20261213091000_memory-assignment-reasons",
  up(tx) {
    return Effect.gen(function* () {
      const retire = (id: string) =>
        tx.run(sql`
        UPDATE memory_note SET status='stale',verification='superseded by a later explicit user setting',
          file_revision=file_revision+1 WHERE id=${id}
      `)
      const newest = new Map<string, { time: number; ids: string[] }>()
      let cursor = ""
      while (true) {
        const rows = yield* tx.all<{ id: string; scope: string; key: string; text: string; time_observed: number }>(sql`
          SELECT id,scope,key,text,time_observed FROM memory_note
          WHERE id>${cursor} AND scope<>'user' AND time_deleted IS NULL AND origin='program'
            AND kind='preference' AND status='verified' AND verification='the user''s own words'
            AND key GLOB 'said:*' AND length(text) BETWEEN 4 AND 200
          ORDER BY id LIMIT 256
        `)
        if (!rows.length) break
        cursor = rows.at(-1)!.id
        for (const row of rows) {
          if (typeof row.text !== "string" || !Number.isSafeInteger(row.time_observed)) continue
          if (process.platform !== "win32" && /^dir_[a-f0-9]{24}$/.test(row.scope)) continue
          const field = setting(row)
          if (!field) continue
          const key = JSON.stringify([row.scope, field])
          const previous = newest.get(key)
          if (!previous || row.time_observed > previous.time) {
            if (previous) for (const id of previous.ids) yield* retire(id)
            newest.set(key, { time: row.time_observed, ids: [row.id] })
          } else if (row.time_observed < previous.time) yield* retire(row.id)
          else previous.ids.push(row.id)
        }
      }
    })
  },
} satisfies DatabaseMigration.Migration
