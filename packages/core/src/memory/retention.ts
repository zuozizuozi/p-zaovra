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
  /(?:不要|不必|不用|不需要|不能|不可|禁止|别|无需|勿|不准)\s*(?:(?:(?:再|永久|长期|自动)\s*)?(?:(?:把|将)[^。！？!?，,；;\r\n]{1,40}?)?(?:记住|记下|记(?=$|[。！？!，,；;\s]))|[^。！？!?\r\n]{0,80}?(?:写[入进到在至]|记[入到在进]|存[入到进为在至]|(?:保存|存储|记录|留存|保留|录入|添加|放)[到为进至在入]|加入|纳入|进入|留下|留在|形成|作为|当作|留作)(?:你的|我的|项目|用户|个人|全局|长期|永久|跨会话|的|\s){0,8}记忆(?!目录|文件|字段|模块|页面|路径|接口|按钮|代码|测试))/
const zhLocal =
  /(?:^|[。！？!?，,；;：:\n]\s*)(?:这(?:条|次|段|些|个)(?:内容|约定|消息|指令|要求|偏好|信息)?\s*)?不(?:进|入|存入|保存到|保存在|加入|写入|记录在|作为)(?:本|我的|你的|项目|用户|全局|个人|长期|跨会话|的|\s){0,6}记忆(?:中|里)?(?=$|[。！？!，,；;\s])/
const en =
  /(?:^|[.!?,:;。！？\n][ \t]*)(?:please\s+)?(?:do\s+not|don['’]t|never)\s+(?:ever\s+)?(?:remember\b|memori[sz]e\b|(?:store|save|keep|put|add|record|retain|commit|write)\s+(?:this|that|it|these|the following)\b[^.!?\r\n]{0,48}?\b(?:as|in|to|into)\s+(?:(?:a|your|my|project|long[- ]term|persistent)\s+){0,3}memor(?:y|ies)\b)/i
const keepOut =
  /(?:^|[.!?,:;。！？\n][ \t]*)(?:please\s+)?keep\s+(?:this|that|it|these)\b[^.!?\r\n]{0,48}?\bout of\s+(?:(?:your|my|project|long[- ]term|persistent)\s+){0,3}memor(?:y|ies)\b/i
const localOnly =
  /(?:^|[.!?,:;。！？；，：\n][ \t]*)(?:(?:请)?(?:仅|只)(?:用于|限于?|在)?(?:本次|这次|当前|本轮|这轮)(?:对话|会话|聊天)(?:中|内)?(?:有效|使用|可用)?|(?:for|in) (?:this|the current) (?:session|conversation|chat) only)(?=$|[.,:;!?。！？，：；\s])/i

function declined(text: string) {
  const input = text.trimStart()
  return zh.test(input) || zhLocal.test(input) || en.test(input) || keepOut.test(input) || localOnly.test(input)
}

// Avoid promoting literal credentials from otherwise ordinary instructions,
// reasons, tool output and older notes. Rules about password handling and token
// budgets must still work. This is a narrow safeguard for explicit values.
const assignment =
  /(?:密码|口令|密钥|秘钥|令牌|(?<![a-z0-9])(?:api[-_ ]?key|password|passwd|passphrase|(?:access|refresh|auth|api)?token|(?:client)?secret|authorization|credential))["']?\s*(?:[=：:]|(?:固定|默认|设置|设)?为|是|is\b)\s*\S/i
const literal =
  /:\/\/[^\s/@:]+:[^\s/@]+@|--(?:api[-_]key|password|passwd|token|secret|authorization|credential)\s+\S|\bBearer\s+[\w.-]{8,}|-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/i

export function sensitive(text: string) {
  return assignment.test(text) || literal.test(text)
}

/** Historical notes with this provenance are for their owner's review only. */
export const declinedSource = "memory declined by source prompt"

export function shareNote(note: { text: string; verification?: string | null }) {
  return (
    note.verification !== declinedSource &&
    !sensitive(note.text) &&
    (!note.verification || !sensitive(note.verification))
  )
}

export function sharePage(page: { title: string; summary: string; body: string }) {
  return !sensitive(page.title) && !sensitive(page.summary) && !sensitive(page.body)
}

export function excludesPrompt(text: string) {
  return declined(text) || sensitive(text)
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
  return typeof row?.text === "string" && excludesPrompt(row.text)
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
      if (typeof row.text !== "string" || !excludesPrompt(row.text)) continue
      ranges.push({ start: row.seq, end: Infinity })
      excluded.set(row.id, ranges)
    }
  }
  return {
    hidden: (id: SessionSchema.ID, seq: number) =>
      excluded.get(id)?.some((r) => r.start <= seq && seq < r.end) ?? false,
    title: (id: SessionSchema.ID, title: string) => (excluded.has(id) || sensitive(title) ? "Conversation" : title),
  }
})
