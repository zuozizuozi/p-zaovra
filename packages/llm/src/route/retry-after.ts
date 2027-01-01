// RFC 9110 §5.6.7 and §10.2.3. Date.parse alone also accepts signed numbers,
// ISO timestamps and normalized invalid dates, none of which is an HTTP-date.
const obsolete =
  /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/
const asctime = /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) ( \d|\d{2}) (\d{2}:\d{2}:\d{2}) (\d{4})$/

function httpDate(value: string, now: number) {
  const old = obsolete.exec(value)
  if (old) {
    // RFC 850 dates use the most recent matching year no more than 50 years ahead.
    const limit = new Date(now)
    limit.setUTCFullYear(limit.getUTCFullYear() + 50)
    const year = Math.floor(limit.getUTCFullYear() / 100) * 100 + Number(old[4])
    const date = (year: number) =>
      old[1].slice(0, 3) + ", " + old[2] + " " + old[3] + " " + year + " " + old[5] + " GMT"
    return Date.parse(date(year)) > limit.getTime() ? date(year - 100) : date(year)
  }
  const asc = asctime.exec(value)
  if (asc) return asc[1] + ", " + asc[3].replace(" ", "0") + " " + asc[2] + " " + asc[5] + " " + asc[4] + " GMT"
  return value
}

// Keep excessive delays distinguishable from missing hints. Both retry owners
// reject values outside the timer range instead of replacing them with a short wait.
function delay(value: string, scale: number) {
  return Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(Number(value) * scale))
}

export function retryAfterMs(headers: Record<string, string>, now: number) {
  const ms = headers["retry-after-ms"]?.trim()
  if (ms && /^\d+(?:\.\d+)?$/.test(ms)) return delay(ms, 1)
  const value = headers["retry-after"]?.trim()
  if (!value) return
  if (/^\d+$/.test(value)) return delay(value, 1000)
  const date = httpDate(value, now)
  const time = Date.parse(date)
  if (Number.isFinite(time) && new Date(time).toUTCString() === date) return Math.max(0, time - now)
}
