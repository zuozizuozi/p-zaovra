export type CheckKind = "test" | "typecheck" | "lint" | "build"

export function informational(command: string) {
  return /(?:^|\s)(?:--help|-h|--version|--listTests|--list-only|--dry-run|--collect-only)(?:\s|$)/.test(command)
}

/** An inferred check describes the runner, never the scope or assertions it covers. */
export function inferredCheck(command: string): CheckKind | undefined {
  if (/[;&|<>\r\n]/.test(command) || informational(command)) return
  const text = command.trim()
  if (/^node(?:\.exe)?\s+--test(?:\s|$)/.test(text)) return "test"
  return /^(?:bun|npm|pnpm|yarn)(?:\s+run)?\s+(build|test|lint|typecheck)(?:\s|$)/.exec(text)?.[1] as
    | CheckKind
    | undefined
}
