import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

// Keep this historical grammar private. Sharing even an import-free helper
// with the live recorder makes Rollup import the awaiting Node entry point
// from this migration. That cycle prevents the desktop server from loading.
const standing =
  /以后[^。！？!?\n]{0,12}?(?:都|不要|别|请|要|只|用|记得|一律)|今后|从现在(?:起|开始)|记住|永远不要|一律|from now on|going forward|remember (?:that|to)\b|\balways (?:use|run|reply|answer|write|ask)\b|\bnever (?:use|run|commit|push|delete)\b|\b(?:do not|don't) ever\b/i

// A scoped rule may name the field and unit before it states the constraint.
// Do not expand the general "以后" pattern to arbitrary future plans.
const projectRule =
  /以后(?:在|对|对于)?(?:本|该|这个|当前)(?:项目|仓库|工程)[^。！？!?\n]{0,80}?(?:固定为|限制为|上限为|下限为|必须|统一用|统一使用|默认为|默认使用)/

function standingCue(text: string) {
  return standing.test(text) || projectRule.test(text)
}

// A quoted "from now on" is not a user preference. Keep the original offsets
// and line breaks so an actual instruction can still include a quoted value.
const quotation =
  /“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"(?:\\.|[^"\\\n])*"|(?<![\p{L}\p{N}])'[^'\n]+'(?![\p{L}\p{N}])|(\x60+)[^\x60\n]+\1/gu
const sourceParagraph =
  /^[ \t]*(?:(?:请)?(?:翻译|转述|分析|解释|引用)[^。！？!?\r\n:：]{0,40}|原文|举例|示例|例子|example|quote|(?:please )?translate\b[^.\r\n:]{0,48})[ \t]*[:：][^\r\n]*(?:\r?\n(?![ \t]*\r?\n)[^\r\n]*)*/gim
const recallQuestion =
  /^(?:(?:请问[，, ]*)?你.*记住.*(?:吗|么|没有|了没)[。！!…]?|(?:do|did|can) you (?:still )?remember\b)/i

function mask(value: string) {
  return value.replace(/[^\r\n]/g, "\uFFFC")
}

function instructionCues(input: string) {
  return input
    .replace(sourceParagraph, mask)
    .replace(/^[ \t]*>[^\r\n]*/gm, mask)
    .replace(quotation, mask)
}

export default {
  id: "20261213040000_memory-quoted-instructions",
  up(tx) {
    return Effect.gen(function* () {
      // Require one unedited observation and an exact, unique match in its
      // original user turn. Never infer a replacement from older stale notes.
      let cursor = ""
      while (true) {
        const rows = yield* tx.all<{ id: string; scope: string; key: string; text: string; prompt: string | null }>(sql`
          SELECT n.id,n.scope,n.key,n.text,
            CASE WHEN json_valid(m.data) THEN substr(json_extract(m.data,'$.text'),1,4001) END AS prompt
          FROM memory_note n
          JOIN session_message m ON m.session_id=n.session_id AND m.seq=n.seq AND m.type='user'
          WHERE n.id>${cursor} AND n.scope<>'user' AND n.time_deleted IS NULL
            AND n.origin='program' AND n.kind='preference' AND n.status='verified'
            AND n.verification='the user''s own words' AND n.key GLOB 'said:*'
            AND n.file_revision=0 AND n.hits=1 AND length(n.text) BETWEEN 4 AND 200
          ORDER BY n.id LIMIT 128
        `)
        if (!rows.length) break
        cursor = rows.at(-1)!.id
        for (const row of rows) {
          if (process.platform !== "win32" && /^dir_[a-f0-9]{24}$/.test(row.scope)) continue
          if (typeof row.prompt !== "string" || row.prompt.length > 4000 || typeof row.text !== "string") continue
          const start = row.prompt.indexOf(row.text)
          if (start < 0 || start !== row.prompt.lastIndexOf(row.text) || !standingCue(row.text)) continue
          const digest = createHash("sha1").update(row.text.toLowerCase().replace(/\s+/g, " ")).digest("hex")
          if (row.key !== "said:" + digest) continue
          const visible = instructionCues(row.prompt).slice(start, start + row.text.length)
          if (!recallQuestion.test(row.text) && standingCue(visible)) continue
          yield* tx.run(sql`
            UPDATE memory_note SET status='stale',
              verification='quoted example or recall question', file_revision=file_revision+1
            WHERE id=${row.id}
          `)
        }
      }
    })
  },
} satisfies DatabaseMigration.Migration
