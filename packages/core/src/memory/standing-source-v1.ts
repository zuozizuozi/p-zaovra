// Frozen, import-free grammar shared with the quoted-instructions migration.
// Future recorder changes must not retroactively change legacy decisions.
const standing =
  /以后[^。！？!?\n]{0,12}?(?:都|不要|别|请|要|只|用|记得|一律)|今后|从现在(?:起|开始)|记住|永远不要|一律|from now on|going forward|remember (?:that|to)\b|\balways (?:use|run|reply|answer|write|ask)\b|\bnever (?:use|run|commit|push|delete)\b|\b(?:do not|don't) ever\b/i

// A scoped rule may name the field and unit before it states the constraint.
// Do not expand the general "以后" pattern to arbitrary future plans.
const projectRule =
  /以后(?:在|对|对于)?(?:本|该|这个|当前)(?:项目|仓库|工程)[^。！？!?\n]{0,80}?(?:固定为|限制为|上限为|下限为|必须|统一用|统一使用|默认为|默认使用)/

export function standingCue(text: string) {
  return standing.test(text) || projectRule.test(text)
}

// A quoted "from now on" is not a user preference. Keep the original offsets
// and line breaks so an actual instruction can still include a quoted value.
const quotation =
  /“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"(?:\\.|[^"\\\n])*"|(?<![\p{L}\p{N}])'[^'\n]+'(?![\p{L}\p{N}])|(\x60+)[^\x60\n]+\1/gu
const sourceParagraph =
  /^[ \t]*(?:(?:请)?(?:翻译|转述|分析|解释|引用)[^。！？!?\r\n:：]{0,40}|原文|举例|示例|例子|example|quote|(?:please )?translate\b[^.\r\n:]{0,48})[ \t]*[:：][^\r\n]*(?:\r?\n(?![ \t]*\r?\n)[^\r\n]*)*/gim
export const recallQuestion =
  /^(?:(?:请问[，, ]*)?你.*记住.*(?:吗|么|没有|了没)[。！!…]?|(?:do|did|can) you (?:still )?remember\b)/i

function mask(value: string) {
  return value.replace(/[^\r\n]/g, "\uFFFC")
}

export function instructionCues(input: string) {
  return input
    .replace(sourceParagraph, mask)
    .replace(/^[ \t]*>[^\r\n]*/gm, mask)
    .replace(quotation, mask)
}
