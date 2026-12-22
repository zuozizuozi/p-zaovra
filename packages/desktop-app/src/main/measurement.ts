import { createHash, randomUUID } from "node:crypto"

type Daily = { date: string; version: string; active: boolean }
type Consent = {
  id: string
  joined: string
  first?: string
  latest?: string
  pending: Daily[]
}
export type MeasurementState = { declined?: true; consent?: Consent; erase: string[] }
type RequestBody =
  | { erasure_key: string }
  | {
      installation_id: string
      date: string
      version: string
      platform: "windows"
      first_observed: boolean
      first_active: boolean
      agent_active: boolean
    }
type Options = {
  version: string
  now: () => number
  initial?: MeasurementState
  persist: (state: MeasurementState) => void
  send: (action: "erase" | "daily", body: RequestBody, signal: AbortSignal) => Promise<number>
  changed: () => void
}

const day = (ts: number) => new Date(ts + 8 * 3600000).toISOString().slice(0, 10)
const proof = (id: string) =>
  createHash("sha256")
    .update("zaovra:erase:v1:" + id)
    .digest("hex")

export const sendMeasurement: Options["send"] = async (action, body, signal) => {
  const response = await fetch("https://zaovra.com/api/metrics/v1/" + action, {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  })
  await response.body?.cancel().catch(() => {})
  return response.status
}

// The main process owns consent and the single outbox for all windows. No task IDs or content enter it.
export function createMeasurement(opts: Options) {
  const initial = opts.initial
  const validDate = (s: string) => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s)
  const validVersion = (s: string) => typeof s === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,5}-beta\.[1-9]\d{0,4}$/.test(s)
  // Ignore malformed local data. A value from another store is never forwarded.
  if (
    initial &&
    (!Array.isArray(initial.erase) ||
      initial.erase.length > 16 ||
      initial.erase.some((key) => typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key)))
  )
    throw new Error("Invalid deletion queue")
  if (initial?.consent) {
    const { id, joined, first, latest, pending } = initial.consent
    if (
      initial.declined ||
      typeof id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
      !validDate(joined) ||
      (first !== undefined && !validDate(first)) ||
      (latest !== undefined && !validDate(latest)) ||
      !Array.isArray(pending) ||
      pending.length > 7 ||
      pending.some((item) => !validDate(item.date) || !validVersion(item.version) || typeof item.active !== "boolean")
    )
      throw new Error("Invalid measurement state")
  }
  let state: MeasurementState = initial ?? { erase: [] }
  let revision = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let inflight: AbortController | undefined
  let closed = false
  let delay = 0
  const status = () => ({
    choice: state.consent ? ("allowed" as const) : state.declined ? ("declined" as const) : ("undecided" as const),
    deleting: state.erase.length > 0,
    revision,
  })
  const save = (next: MeasurementState) => {
    opts.persist(next)
    state = next
  }
  const prune = () => {
    const current = state.consent
    if (!current) return
    const now = opts.now()
    const first = day(now - 6 * 86400000)
    const pending = current.pending.filter((p) => p.date >= first && p.date <= day(now))
    if (pending.length !== current.pending.length) save({ ...state, consent: { ...current, pending } })
  }
  const schedule = () => {
    if (closed || timer || inflight || (!state.erase.length && !state.consent?.pending.length)) return
    timer = setTimeout(() => {
      timer = undefined
      void flush()
    }, delay)
    timer.unref()
  }
  const flush = async () => {
    if (closed || inflight) return
    clearTimeout(timer)
    timer = undefined
    const req = new AbortController()
    inflight = req
    try {
      prune()
      const erase = state.erase[0]
      const consent = state.consent
      const item = consent?.pending[0]
      if (erase) {
        const result = await opts.send("erase", { erasure_key: erase }, req.signal)
        if (closed || req.signal.aborted) return
        if (result !== 204) throw new Error("erase pending")
        save({ ...state, erase: state.erase.filter((key) => key !== erase) })
        opts.changed()
      } else if (consent && item) {
        const result = await opts.send(
          "daily",
          {
            installation_id: consent.id,
            date: item.date,
            version: item.version,
            platform: "windows",
            first_observed: consent.joined === item.date,
            first_active: item.active && consent.first === item.date,
            agent_active: item.active,
          },
          req.signal,
        )
        if (closed || req.signal.aborted || state.consent?.id !== consent.id) return
        if (result !== 204 && result !== 410) throw new Error("delivery pending")
        // A task accepted during the first-observation POST replaces the entry. Preserve that replacement.
        const current = state.consent
        save({ ...state, consent: { ...current, pending: current.pending.filter((p) => p !== item) } })
      }
      delay = 0
    } catch {
      if (!req.signal.aborted) delay = Math.min(3600000, delay ? delay * 2 : 30000)
    } finally {
      inflight = undefined
      schedule()
    }
  }
  const choose = (allow: boolean) => {
    if (closed || typeof allow !== "boolean") return status()
    if (allow && state.consent) return status()
    if (!allow && state.declined) return status()
    const today = day(opts.now())
    const current = state.consent
    if (allow) {
      if (state.erase.length >= 16) throw new Error("Pending deletion requests")
      save({
        erase: state.erase,
        consent: {
          id: randomUUID(),
          joined: today,
          pending: [{ date: today, version: opts.version, active: false }],
        },
      })
    } else {
      save({ declined: true, erase: current ? [...state.erase, proof(current.id)] : state.erase })
    }
    revision++
    inflight?.abort()
    clearTimeout(timer)
    timer = undefined
    delay = 0
    schedule()
    opts.changed()
    return status()
  }
  const accepted = (epoch: number) => {
    if (closed || epoch !== revision || !state.consent) return
    const date = day(opts.now())
    const current = state.consent
    if (date < current.joined || (current.latest && current.latest >= date)) return
    const first = day(opts.now() - 6 * 86400000)
    const pending = current.pending.filter((item) => item.date >= first && item.date < date)
    pending.push({ date, version: opts.version, active: true })
    save({ ...state, consent: { ...current, latest: date, first: current.first ?? date, pending } })
    schedule()
  }
  const close = () => {
    closed = true
    clearTimeout(timer)
    inflight?.abort()
  }
  prune()
  schedule()
  return { status, choose, accepted, close, flush }
}
