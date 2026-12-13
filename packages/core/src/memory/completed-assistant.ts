import { Schema } from "effect"
import { SessionMessage } from "../session/message"
import type { SessionMessageTable } from "../session/sql"

// The projector also sets time.completed on failed, cancelled and intermediate
// steps. Only a clean final answer can authorize post-session processing.
export function completedAssistant(row: Pick<typeof SessionMessageTable.$inferSelect, "id" | "type" | "data">) {
  if (row.type !== "assistant") return false
  const message = Schema.decodeUnknownOption(SessionMessage.Assistant)({ ...row.data, id: row.id, type: row.type })
  if (message._tag === "None") return false
  const { time, finish, error, termination } = message.value
  return time.completed !== undefined && finish === "stop" && !error && !termination
}
