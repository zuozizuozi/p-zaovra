import type { Message, Part } from "@zaovra-ai/sdk/v2/client"
import { compareTranscript } from "@zaovra-ai/session-ui/turn-ownership"

/**
 * The transcript tail. The store stays sorted by ID for lookup, and
 * neither command IDs nor the creation time of queued inputs define it.
 */
export function newestMessage<T extends Message>(messages: readonly T[] | undefined) {
  return messages?.reduce<T | undefined>(
    (newest, message) => (!newest || compareTranscript(newest, message) < 0 ? message : newest),
    undefined,
  )
}

/**
 * The last thing the user actually sent. Command records and host notices are stored as user
 * messages too, with every part marked synthetic; they are not something the user asked.
 */
export function newestPrompt(
  messages: readonly Message[] | undefined,
  parts: (messageID: string) => readonly Part[] | undefined,
) {
  return newestMessage(
    messages?.filter((message) => {
      if (message.role !== "user") return false
      const own = parts(message.id)
      return !own?.length || own.some((part) => !(part.type === "text" && part.synthetic))
    }),
  )
}
