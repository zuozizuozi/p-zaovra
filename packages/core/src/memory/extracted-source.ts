import { Hash } from "../util/hash"

/** Persisted identity shared by extraction, erasure and recovery of older tombstones. */
export function extractedKey(sessionID: string, messageID: string, seq: number) {
  return "extracted:" + Hash.sha256(JSON.stringify([sessionID, messageID, seq]))
}

/** The text a person would recognise as what was said in a stored user or assistant message. */
export function spoken(type: string, data: unknown) {
  if (typeof data !== "object" || data === null) return ""
  if (type === "user") return "text" in data && typeof data.text === "string" ? data.text : ""
  if (type !== "assistant" || !("content" in data) || !Array.isArray(data.content)) return ""
  return data.content
    .flatMap((part: unknown) =>
      typeof part === "object" &&
      part !== null &&
      "type" in part &&
      part.type === "text" &&
      "text" in part &&
      typeof part.text === "string"
        ? [part.text]
        : [],
    )
    .join("\n")
}
