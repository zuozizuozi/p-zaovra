// A task is usually an instruction, not a search query. Keep identifiers
// whole and ignore ordinary connecting words when comparing short requests.
const filler = new Set(
  "an and are as at be can check could current do does for from how in is it me of on or our please project should task that the this to what where which with would you".split(
    " ",
  ),
)

function scan(text: string, visit: (term: string, weight: number, strong: boolean) => void) {
  const normalized = text.normalize("NFKC").toLowerCase()
  let prior = ""
  let end = 0
  for (const match of normalized.matchAll(/[\u3400-\u9fff]+|[a-z0-9_][a-z0-9_.-]*/g)) {
    const word = match[0].replace(/[.-]+$/, "")
    if (!/^[ \t]*$/.test(normalized.slice(end, match.index))) prior = ""
    end = match.index + word.length
    if (/^[\u3400-\u9fff]/.test(word)) {
      if (prior && word.length >= 2) visit(prior + " " + word.slice(0, 2), 0, true)
      for (let i = 1; i < word.length; i++) {
        visit(word.slice(i - 1, i + 1), 1, false)
        if (i >= 3) {
          const phrase = word.slice(i - 3, i + 1)
          if (!/^(?:请先|请帮|帮我|检查|确认|保留|修复|查看|按照|这个|当前|现有)/.test(phrase)) visit(phrase, 0, true)
        }
      }
      prior = word.length >= 2 ? word.slice(-2) : ""
      continue
    }
    if (word.length < 2 || filler.has(word)) {
      prior = ""
      continue
    }
    visit(word, 2, word.length >= 4 && /[._-]/.test(word))
    if (prior && prior !== word) visit(prior + " " + word, 0, true)
    prior = word
  }
}

// Preserve directory context for equal basenames. A path relative to the
// workspace can match an absolute path, but not a different sibling path.
function references(text: string) {
  const files = new Set<string>()
  const names = new Set<string>()
  const normalized = text.normalize("NFKC").toLowerCase().replaceAll("\\", "/")
  for (const match of normalized.matchAll(/[\p{L}\p{N}_@./-]+/gu)) {
    const word = match[0].replace(/^[./]+|[.-]+$/g, "")
    if (/\.[a-z][a-z0-9]*$/.test(word)) files.add(word)
    else if (/^[a-z][a-z0-9]*_[a-z0-9_]+$/.test(word)) names.add(word)
  }
  return { files, names }
}

function matchesPath(paths: Set<string>, candidates: Set<string>) {
  for (const path of paths) {
    if (candidates.has(path)) return true
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      if (candidates.has(path.slice(i + 1))) return true
    }
  }
  return false
}

function conflicts(request: ReturnType<typeof references>, text: string) {
  if (!request.files.size && !request.names.size) return false
  const note = references(text)
  if (request.files.size && note.files.size)
    return !matchesPath(request.files, note.files) && !matchesPath(note.files, request.files)
  return request.names.size > 0 && note.names.size > 0 && ![...request.names].some((name) => note.names.has(name))
}

// Longer requests often mention a single relevant rule among many unrelated
// steps. A file or identifier, two neighboring words, or a four-character
// phrase can select a verified result even if most other terms do not match.
export function rankTask(query: string) {
  const request = references(query)
  const terms = new Map<string, number>()
  const phrases = new Set<string>()
  scan(query, (term, weight, strong) => {
    if (weight) terms.set(term, weight)
    if (strong) phrases.add(term)
  })
  const total = [...terms.values()].reduce((sum, weight) => sum + weight, 0)
  return (text: string, verified = true) => {
    if (!total) return 0
    const hits = new Set<string>()
    let phrase = false
    scan(text, (term) => {
      if (terms.has(term)) hits.add(term)
      if (phrases.has(term)) phrase = true
    })
    const score = [...hits].reduce((sum, term) => sum + terms.get(term)!, 0)
    const direct = score * 2 >= total && (hits.size >= 2 || terms.size === 1)
    if (!direct && !(verified && phrase)) return 0
    return conflicts(request, text) ? 0 : score
  }
}
