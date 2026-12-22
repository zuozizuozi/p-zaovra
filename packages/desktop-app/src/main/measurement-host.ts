import { app, BrowserWindow } from "electron"
import { CHANNEL } from "./constants"
import { getStore } from "./store"
import { createMeasurement, sendMeasurement, type MeasurementState } from "./measurement"
import { isTrustedRendererUrl } from "./windows"

export const measurementStore = "zaovra.measurement.v1"

export function measurementHost() {
  if (
    !app.isPackaged ||
    CHANNEL !== "beta" ||
    process.platform !== "win32" ||
    process.env.CI ||
    process.env.ZAOVRA_NO_METRICS === "1"
  )
    return
  const version = app.getVersion()
  if (!/^\d+\.\d+\.\d+-beta\.\d+$/.test(version)) return
  try {
    const storage = getStore(measurementStore)
    const meter = createMeasurement({
      initial: storage.get("state") as MeasurementState | undefined,
      version,
      now: Date.now,
      send: sendMeasurement,
      persist: (value) => storage.set("state", value),
      changed: () => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (win.isDestroyed() || win.webContents.isDestroyed() || !isTrustedRendererUrl(win.webContents.getURL()))
            continue
          win.webContents.send("measurement-changed")
        }
      },
    })
    app.once("will-quit", meter.close)
    return meter
  } catch {
    // If consent cannot be read, keep measurement off and leave the workspace available.
    return
  }
}
