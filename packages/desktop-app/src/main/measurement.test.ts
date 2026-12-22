import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { createMeasurement, type MeasurementState } from "./measurement"

const version = "0.3.1-beta.1"

function fixture(initial?: MeasurementState, build = version) {
  let now = Date.parse("2026-12-17T15:59:30Z")
  let online = true
  let disk = initial
  const sent: { action: string; data: Record<string, unknown> }[] = []
  const meter = createMeasurement({
    initial,
    version: build,
    now: () => now,
    changed: () => {},
    persist: (value) => {
      disk = structuredClone(value)
    },
    send: async (action, data) => {
      sent.push({ action, data })
      if (!online) throw new Error("offline")
      return 204
    },
  })
  return {
    meter,
    sent,
    disk: () => disk,
    add: (ms: number) => {
      now += ms
    },
    online: (val: boolean) => {
      online = val
    },
  }
}

describe("optional install activity", () => {
  test("no choice or a decline never allocates an identifier or posts", async () => {
    const f = fixture()
    f.meter.accepted(0)
    await f.meter.flush()
    expect(f.disk()).toBeUndefined()
    f.meter.choose(false)
    f.meter.accepted(1)
    await f.meter.flush()
    expect(f.disk()).toEqual({ declined: true, erase: [] })
    expect(f.sent).toHaveLength(0)
    f.meter.close()
  })
  test("one join, two windows, ten accepted tasks and a restart on the same day", async () => {
    const f = fixture()
    const status = f.meter.choose(true)
    const id = f.disk()?.consent?.id
    expect(JSON.stringify(status)).not.toContain(id!)
    await f.meter.flush()
    for (let idx = 0; idx < 10; idx++) f.meter.accepted(status.revision)
    await f.meter.flush()
    expect(f.sent.map((s) => s.data)).toEqual(
      [false, true].map((active) => ({
        version,
        installation_id: id,
        platform: "windows",
        date: "2026-12-17",
        first_observed: true,
        first_active: active,
        agent_active: active,
      })),
    )
    f.meter.close()
    const second = fixture(f.disk(), "0.3.2-beta.1")
    second.meter.accepted(second.meter.status().revision)
    await second.meter.flush()
    expect(second.sent).toHaveLength(0)
    second.add(60000)
    second.meter.accepted(second.meter.status().revision)
    await second.meter.flush()
    expect(second.sent[0].data).toMatchObject({
      date: "2026-12-18",
      installation_id: id,
      first_observed: false,
      first_active: false,
      version: "0.3.2-beta.1",
    })
    second.meter.close()
  })
  test("across Beijing midnight an offline join remains separate from a later first active day", async () => {
    const f = fixture()
    f.online(false)
    const { revision } = f.meter.choose(true)
    await f.meter.flush()
    f.add(60000)
    f.meter.accepted(revision)
    f.online(true)
    await f.meter.flush()
    await f.meter.flush()
    expect(f.sent.slice(1).map((s) => [s.data.date, s.data.first_observed, s.data.first_active])).toEqual([
      ["2026-12-17", true, false],
      ["2026-12-18", false, true],
    ])
    f.meter.close()
  })
  test("expired outbox entries disappear without re-aging the installation", async () => {
    const f = fixture()
    const { revision } = f.meter.choose(true)
    for (let i = 0; i < 12; i++) {
      f.meter.accepted(revision)
      f.add(86400000)
    }
    expect(f.disk()?.consent?.pending).toHaveLength(7)
    await f.meter.flush()
    expect(f.sent[0].data).toMatchObject({
      first_observed: false,
      first_active: false,
      agent_active: true,
      date: "2026-12-23",
    })
    f.meter.close()
  })
  test("a task arriving during the first request is not lost", async () => {
    const f = fixture()
    const { revision } = f.meter.choose(true)
    const first = f.meter.flush()
    f.meter.accepted(revision)
    await first
    await f.meter.flush()
    expect(f.sent.map((i) => i.data.agent_active)).toEqual([false, true])
    f.meter.close()
  })
  test("offline withdrawal persists only a deletion proof and the next consent gets a new ID", async () => {
    const f = fixture()
    const { revision } = f.meter.choose(true)
    f.meter.accepted(revision)
    const id = f.disk()!.consent!.id
    const proof = createHash("sha256")
      .update("zaovra:erase:v1:" + id)
      .digest("hex")
    f.online(false)
    f.meter.choose(false)
    await f.meter.flush()
    expect(f.disk()).toEqual({ declined: true, erase: [proof] })
    f.meter.close()
    const r = fixture(f.disk())
    await r.meter.flush()
    expect(r.sent).toEqual([{ action: "erase", data: { erasure_key: proof } }])
    expect(r.meter.status().deleting).toBeFalse()
    r.meter.choose(true)
    expect(r.disk()!.consent!.id).not.toBe(id)
    r.meter.close()
  })
  test("an in-flight success or stale window cannot recreate withdrawn activity", async () => {
    const f = fixture()
    const { revision } = f.meter.choose(true)
    const inflight = f.meter.flush()
    f.meter.choose(false)
    f.meter.choose(true)
    f.meter.accepted(revision)
    await inflight
    await f.meter.flush()
    await f.meter.flush()
    expect(f.sent.map((i) => i.action)).toEqual(["daily", "erase", "daily"])
    expect(f.sent[2].data.agent_active).toBeFalse()
    expect(f.sent[0].data.installation_id).not.toEqual(f.sent[2].data.installation_id)
    f.meter.close()
  })
})
