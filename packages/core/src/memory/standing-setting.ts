import { Hash } from "../util/hash"

/**
 * Match only a complete, explicit single-value assignment. The subject and
 * operation must match literally: a default, a limit and a fixed value can
 * coexist. Never split a compound instruction or infer a semantic opposite.
 */
export function standingSetting(note: { key: string; text: string; sourceText?: string }) {
  if (note.text.length > 200 || /[\r\n]/.test(note.text)) return
  // The recorder stores an adjacent explanation under the instruction's key.
  // Never derive an assignment from an arbitrary prefix of a compound note.
  const reason =
    /(?<=[。.!！])\s*(?:原因(?:是|在于)|这是因为|the reason (?:is\b|for this is\b)|this is because\b)[^。.!！?？;；]+[。.!！]?$/i.exec(
      note.text,
    )
  const text = reason ? note.text.slice(0, reason.index) : note.text
  if (note.sourceText !== undefined && text !== note.sourceText) return
  if (reason) {
    if (note.key !== "said:" + Hash.fast(text.toLowerCase().replace(/\s+/g, " "))) return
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
