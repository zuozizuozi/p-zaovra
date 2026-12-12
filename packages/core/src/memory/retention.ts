export * as MemoryRetention from "./retention"

import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { Database } from "../database/database"
import type { SessionSchema } from "../session/schema"
import { SessionMessageTable } from "../session/sql"

// Only explicit memory instructions qualify. "Do not save test files" can
// itself be a standing project preference. A refusal can precede or follow
// the content, including across blank lines and the recorder's scan boundary.
const zh =
  /(?:不要|不必|不用|不需要|不能|禁止|别|无需|请勿|切勿)(?:\s*(?:(?:再|永久|长期|自动)\s*)?(?:记住|记下)|[^。！？!?\r\n]{0,40}?(?:写入|记入|存入|保存到|保存为|记录到|加入|添加到|放入|形成|作为|当作)(?:你的|我的|项目|用户|个人|全局|长期|永久|跨会话|的|\s){0,6}记忆)/
const en =
  /(?:^|[.!?,:;。！？\n][ \t]*)(?:please\s+)?(?:do\s+not|don['’]t|never)\s+(?:ever\s+)?(?:remember\b|memori[sz]e\b|(?:store|save|keep|put|add|record)\s+(?:this|that|it|these|the following)\b[^.!?\r\n]{0,48}?\b(?:as|in|to|into)\s+(?:(?:a|your|my|project|long[- ]term|persistent)\s+){0,3}memory\b)/i

export function declined(text: string) {
  return zh.test(text) || en.test(text.trimStart())
}

const prompt = sql<string | null>`json_extract(${SessionMessageTable.data}, '$.text')`

/** Check the prompt at the source sequence, not the latest prompt at the time of a delayed write. */
export const at = Effect.fn("MemoryRetention.at")(function* (
  db: Database.Interface["db"],
  id: SessionSchema.ID,
  seq: number,
) {
  const row = yield* db
    .select({ text: prompt })
    .from(SessionMessageTable)
    .where(
      and(
        eq(SessionMessageTable.session_id, id),
        eq(SessionMessageTable.type, "user"),
        lte(SessionMessageTable.seq, seq),
      ),
    )
    .orderBy(desc(SessionMessageTable.seq))
    .get()
    .pipe(Effect.orDie)
  return typeof row?.text === "string" && declined(row.text)
})

/** Load only user prompts of candidate sessions, once per page. Replies can
 * echo an opted-out request. Omit that range and any derived session title,
 * keeping later turns available. Original chat history is never rewritten. */
export const history = Effect.fn("MemoryRetention.history")(function* (
  db: Database.Interface["db"],
  ids: readonly SessionSchema.ID[],
) {
  const excluded = new Map<SessionSchema.ID, { start: number; end: number }[]>()
  if (ids.length) {
    const rows = yield* db
      .select({ id: SessionMessageTable.session_id, seq: SessionMessageTable.seq, text: prompt })
      .from(SessionMessageTable)
      .where(and(inArray(SessionMessageTable.session_id, [...new Set(ids)]), eq(SessionMessageTable.type, "user")))
      .orderBy(asc(SessionMessageTable.session_id), asc(SessionMessageTable.seq))
      .all()
      .pipe(Effect.orDie)
    for (const row of rows) {
      const ranges = excluded.get(row.id) ?? []
      const last = ranges.at(-1)
      if (last && last.end === Infinity) last.end = row.seq
      if (typeof row.text !== "string" || !declined(row.text)) continue
      ranges.push({ start: row.seq, end: Infinity })
      excluded.set(row.id, ranges)
    }
  }
  return {
    hidden: (id: SessionSchema.ID, seq: number) =>
      excluded.get(id)?.some((r) => r.start <= seq && seq < r.end) ?? false,
    title: (id: SessionSchema.ID, title: string) => (excluded.has(id) ? "Conversation" : title),
  }
})
