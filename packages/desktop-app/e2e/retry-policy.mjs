import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { setTimeout as delay } from "node:timers/promises"
import { mainPath } from "./main-path.mjs"

// node e2e/retry-policy.mjs <executable> <fresh evidence path> [--dev]
// --dev runs Electron against this package's built renderer and backend.
const dev = process.argv[4] === "--dev"
const record = resolve(process.argv[3])
const calls = []
const evidence = { source: process.env.ZAOVRA_SOURCE_SHA, dev, calls, checkpoints: [], passed: false }
let phase
let hits = 0

function chunk(delta, finish_reason = null) {
  const data = {
    id: "retry-" + phase,
    object: "chat.completion.chunk",
    created: 1,
    model: "mp-main",
    choices: [{ index: 0, delta, finish_reason }],
  }
  return "data: " + JSON.stringify(data) + "\n\n"
}

const run = await mainPath({
  executable: process.argv[2],
  record,
  source: evidence.source,
  packaged: !dev,
  launchArgs: dev ? [resolve(import.meta.dirname, "..")] : [],
  async respond(body, response) {
    const n = ++hits
    calls.push({
      phase,
      n,
      at: Date.now(),
      digest: createHash("sha256").update(JSON.stringify(body)).digest("hex"),
      users: body.messages.filter((message) => message.role === "user").length,
    })
    // The provider has received the entire request even when it sends no headers.
    if (n === 1 && phase === "headers") return response.destroy()
    if (n === 1 && typeof phase === "number") {
      response.writeHead(phase, { "Content-Type": "application/json" })
      return response.end(JSON.stringify({ error: { message: "Temporarily unavailable", type: "server_error" } }))
    }
    response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" })
    if (n === 1 && (phase === "frame" || phase === "text")) {
      response.write(phase === "frame" ? ": received\n\n" : chunk({ role: "assistant", content: "PARTIAL_RESULT" }))
      await delay(160)
      return response.destroy()
    }
    response.end(chunk({ role: "assistant", content: "COMPLETE_" + phase }) + chunk({}, "stop") + "data: [DONE]\n\n")
  },
})

let db
try {
  await run.fresh()
  await run.connect()
  evidence.client = run.report.runtime.version
  db = new DatabaseSync(join(run.report.runtime.userData, "backend/data/zaovra/zaovra.db"), { readOnly: true })
  const prompt = run.page.locator('[data-component="prompt-input"][contenteditable="true"]')
  const recovery = run.page.locator('[data-component="session-recovery"]').last()
  const button = recovery.getByRole("button", { name: "继续", exact: true })
  const inputs = () =>
    db.prepare("SELECT id, admitted_seq, promoted_seq FROM session_input ORDER BY admitted_seq").all()
  const attempts = () =>
    db
      .prepare("SELECT data FROM event WHERE type = 'session.next.quality.progress.1'")
      .all()
      .map((row) => JSON.parse(row.data))
      .filter(
        (item) =>
          item.category === "cache" && item.details.phase === "attempt" && item.details.attempt.phase === "start",
      )
      .map((item) => item.details.attempt.id)

  for (const scenario of ["headers", "frame", "text", "resume", 500, 502, 504, 503]) {
    phase = scenario
    hits = 0
    const previous = inputs()
    const clock = Date.now()
    const success = phase === 503 || phase === "resume"
    if (phase === "resume") {
      await button.click()
    } else {
      await prompt.fill("单次发送测试 " + phase + "。仅回复测试结果。")
      await prompt.press("Enter")
    }
    if (success) {
      await run.page.getByText("COMPLETE_" + phase, { exact: true }).waitFor({ state: "visible" })
    } else {
      await button.waitFor({ state: "visible" })
      await recovery.getByRole("alert").filter({ hasText: "可能已计费" }).waitFor({ state: "visible" })
    }
    await run.page.getByRole("button", { name: /^(停止|Stop)$/ }).waitFor({ state: "hidden" })
    const current = inputs()
    assert.equal(current.length, previous.length + 1)
    assert.deepEqual(current.slice(0, previous.length), previous)
    assert(current.every((row) => row.promoted_seq > row.admitted_seq))
    assert.equal(hits, phase === 503 ? 2 : 1)
    const ids = attempts()
    assert.equal(ids.length, calls.length)
    assert.equal(new Set(ids).size, calls.length)
    const last = JSON.parse(
      db.prepare("SELECT data FROM session_message WHERE type = 'assistant' ORDER BY seq DESC LIMIT 1").get().data,
    )
    assert.equal(last.finish, success ? "stop" : "error")
    if (!success) assert.equal(last.error.metadata.requestOutcome, "unknown")
    if (phase === 503) assert(calls.at(-1).at - calls.at(-2).at >= 4800)
    if (phase === "resume") {
      // Explicit recovery admits a separate verification instruction, never a duplicate of the original task.
      const users = run.requests.at(-1).messages.filter((message) => message.role === "user")
      assert.equal(users.length, calls.at(-2).users + 1)
      assert.equal(users.filter((message) => JSON.stringify(message.content).includes("单次发送测试 text")).length, 1)
      assert.match(JSON.stringify(users.at(-1).content), /核对现场/)
    }
    evidence.checkpoints.push({ phase, hits, elapsedMs: Date.now() - clock, current, ids, finish: last.finish })
    await run.capture("request-" + phase)
  }
  evidence.passed = true
} finally {
  db?.close()
  await run.close()
  await writeFile(join(record, "retry-policy.json"), JSON.stringify(evidence, null, 2) + "\n")
}
