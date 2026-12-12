import type { Todo } from "@zaovra-ai/sdk/v2"

export function todoDeliveryComplete(input: {
  todos: Todo[]
  working: boolean
  userCreated?: number
  userID?: string
  userSeq?: number
  pending?: boolean
  message?: {
    time: { created: number; completed?: number }
    seq?: number
    turn?: string
    finish?: string
    error?: unknown
  }
}) {
  if (input.working || input.pending || !input.todos.length || input.todos.some((todo) => todo.status !== "completed"))
    return false
  const message = input.message
  if (message?.turn && input.userID && message.turn !== input.userID) return false
  return (
    !!message &&
    input.userCreated !== undefined &&
    (input.userSeq === undefined
      ? message.time.created >= input.userCreated
      : message.seq !== undefined && message.seq > input.userSeq) &&
    typeof message.time.completed === "number" &&
    message.finish === "stop" &&
    !message.error
  )
}
