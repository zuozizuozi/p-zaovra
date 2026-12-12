/**
 * Match only a complete, explicit single-value assignment. The subject and
 * operation must match literally: a default, a limit and a fixed value can
 * coexist. Never split a compound instruction or infer a semantic opposite.
 */
export function standingSetting(text: string) {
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
