import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

// Frozen recording policy for this upgrade only. Loading live memory code
// from a migration would cycle through the desktop sidecar's entry point.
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

function key(text: string) {
  return "said:" + createHash("sha1").update(text.toLowerCase().replace(/\s+/g, " ")).digest("hex")
}

export default {
  id: "20261213090700_memory-retention-storage",
  up(tx) {
    return Effect.gen(function* () {
      // Preserve originals, the user's own edits, and ambiguous histories.
      // Include an untouched note that the program has since superseded.
      // Its source must stay private even in history and stale-note lookups.
      let cursor = ""
      while (true) {
        const rows = yield* tx.all<{ id: string; scope: string; key: string; text: string; prompt: string | null }>(sql`
          SELECT n.id,n.scope,n.key,n.text,
            CASE WHEN json_valid(m.data) THEN substr(json_extract(m.data,'$.text'),1,65536) END AS prompt
          FROM memory_note n
          JOIN session_message m ON m.session_id=n.session_id AND m.seq=n.seq AND m.type='user'
          WHERE n.id>${cursor} AND n.scope<>'user' AND n.time_deleted IS NULL
            AND n.origin='program' AND n.kind='preference' AND n.key GLOB 'said:*'
            AND ((n.status='verified' AND n.verification='the user''s own words' AND n.file_revision=0)
              OR (n.status='stale' AND n.verification='superseded by a later explicit user setting' AND n.file_revision=1))
            AND n.hits=1 AND length(n.text) BETWEEN 4 AND 200
          ORDER BY n.id LIMIT 32
        `)
        if (!rows.length) break
        cursor = rows.at(-1)!.id
        for (const row of rows) {
          if (process.platform !== "win32" && /^dir_[a-f0-9]{24}$/.test(row.scope)) continue
          if (typeof row.prompt !== "string" || typeof row.text !== "string" || !declined(row.prompt)) continue
          const start = row.prompt.indexOf(row.text)
          if (start < 0 || start >= 4000 || start !== row.prompt.lastIndexOf(row.text)) continue
          // A recorder may have appended an explicit reason to a note while
          // keeping the instruction alone as its identity.
          const instruction = row.text.split(
            /(?<=[。.!！])\s*(?=原因(?:是|在于)|这是因为|the reason (?:is\b|for this is\b)|this is because\b)/i,
            1,
          )[0]
          if (key(row.text) !== row.key && key(instruction) !== row.key) continue
          yield* tx.run(sql`
            UPDATE memory_note SET status='stale',
              verification='memory declined by source prompt', file_revision=file_revision+1
            WHERE id=${row.id}
          `)
        }
      }
    })
  },
} satisfies DatabaseMigration.Migration
