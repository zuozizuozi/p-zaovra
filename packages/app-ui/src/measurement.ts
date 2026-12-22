export type MeasurementStatus = {
  choice: "undecided" | "allowed" | "declined"
  deleting: boolean
  revision: number
}

export type MeasurementAPI = {
  status: () => Promise<MeasurementStatus | undefined>
  choose: (allow: boolean) => Promise<MeasurementStatus | undefined>
  accepted: (revision: number) => Promise<void>
  subscribe: (fn: () => void) => () => void
}

// Correlate only an explicit user submission made in this window. IDs remain ephemeral
// and are never handed to the host, storage, diagnostics, or the measurement endpoint.
export function createSubmissions() {
  const pending = new Set<string>()
  let current: { revision: number; accepted: (revision: number) => Promise<void> } | undefined
  function configure(state: MeasurementStatus | undefined, api?: MeasurementAPI) {
    if (state?.choice !== "allowed" || !api || current?.revision !== state.revision) pending.clear()
    current = state?.choice === "allowed" && api ? { revision: state.revision, accepted: api.accepted } : undefined
  }
  const capture = () => current?.revision ?? -1
  function start(id: string, submitted = capture()) {
    if (!current || submitted !== current.revision) return
    if (pending.size >= 512) pending.delete(pending.values().next().value!)
    pending.add(id)
  }
  function observe(event: { type: string; syncEvent?: unknown; properties?: unknown }) {
    if (!current || !pending.size) return
    const stable =
      event.type === "sync" ? (event.syncEvent as { type?: string; data?: unknown } | undefined) : undefined
    const kind = stable?.type ?? event.type
    if (!/^session\.next\.(prompted|prompt\.cancelled)(?:\.\d+)?$/.test(kind)) return
    const data = (stable?.data ?? event.properties) as { messageID?: string; completion?: unknown } | undefined
    if (!data?.messageID || !pending.delete(data.messageID) || data.completion || kind.includes("cancelled")) return
    void current.accepted(current.revision).catch(() => {})
  }
  return { configure, capture, start, observe, forget: (id: string) => pending.delete(id) }
}
export const submissions = createSubmissions()
