import { isRecord } from "../../utils/record"

const failureType = "type.googleapis.com/google.rpc.QuotaFailure"
const retryType = "type.googleapis.com/google.rpc.RetryInfo"

// RetryInfo usually carries a protobuf duration. Some Gemini endpoints use milliseconds.
function delay(value: unknown) {
  if (typeof value !== "string") return
  const match = /^(\d{1,10}(?:\.\d{1,9})?)(ms|s)$/.exec(value)
  if (!match) return
  const ms = Math.ceil(Number(match[1]) * (match[2] === "s" ? 1000 : 1))
  if (ms <= 60_000) return ms
}

function positive(value: unknown) {
  return (
    (typeof value === "string" && /^[1-9]\d*$/.test(value)) ||
    (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
  )
}

// Only a complete set of short-window violations can override a quota denial.
// A retry hint alone is not evidence that the quota will be replenished.
export function geminiQuota(error: Record<string, unknown>) {
  if (!Array.isArray(error.details)) return
  const details = error.details.filter(isRecord)
  const failures = details.filter((item) => item["@type"] === failureType)
  if (!failures.length) return
  const fixed = { short: false, retryAfterMs: undefined }
  if (error.status !== "RESOURCE_EXHAUSTED" || (error.code !== undefined && error.code !== 429)) return fixed
  const message = typeof error.message === "string" ? error.message : ""
  if (
    /insufficient[-_\s]?(quota|balance|credits)|billing[-_\s]?hard[-_\s]?limit|per[ _-]?(day|month|hour)|daily|余额不足|额度不足/i.test(
      message,
    )
  )
    return fixed
  const limits = Array.from(message.matchAll(/\blimit\s*[:=]\s*([^\s,;]+)/gi), (match) => match[1])
  if (!limits.every(positive)) return fixed
  const short = (value: unknown) => {
    if (!isRecord(value) || typeof value.quotaId !== "string") return false
    if (
      !/Per(Minute|Second)(?:Per|[-_]|$)/.test(value.quotaId) ||
      /Per(Day|Hour|Week|Month|Year)|Daily/i.test(value.quotaId)
    )
      return false
    return value.quotaValue === undefined ? limits.length > 0 : positive(value.quotaValue)
  }
  if (
    !failures.every(({ violations }) => Array.isArray(violations) && violations.length > 0 && violations.every(short))
  )
    return fixed
  const retry = details.find((item) => item["@type"] === retryType)
  return { short: true, retryAfterMs: delay(retry?.retryDelay) }
}
