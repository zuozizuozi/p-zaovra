import { expect } from "bun:test"
import { Deferred, Effect, Exit, Fiber, Stream } from "effect"
import { FetchHttpClient } from "effect/unstable/http"
import { LLM } from "../src"
import { configure } from "../src/providers/anthropic"
import { RequestExecutor } from "../src/route"
import { it, testEffect } from "./lib/effect"
import { fixedResponse, runtimeLayer, truncatedStream } from "./lib/http"

const http = testEffect(runtimeLayer(FetchHttpClient.layer))
const request = (baseURL: string) =>
  LLM.request({ model: configure({ apiKey: "fixture-only", baseURL }).model("claude-test"), prompt: "hello" })
const frame = (event: object) => "data: " + JSON.stringify(event) + "\n\n"
const start = frame({ type: "message_start", message: { usage: { input_tokens: 5, cache_read_input_tokens: 1 } } })
const reasoning =
  frame({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "think" } }) +
  frame({ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig-test" } }) +
  frame({ type: "content_block_stop", index: 0 })
const text = frame({ type: "content_block_start", index: 1, content_block: { type: "text", text: "complete" } })
const close = frame({ type: "content_block_stop", index: 1 })
const answer = start + reasoning + text + close
const finish = frame({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } })
const stop = frame({ type: "message_stop" })
const tool = frame({
  type: "content_block_start",
  index: 2,
  content_block: { type: "tool_use", id: "tool1", name: "sample", input: {} },
})
const providerError = frame({ type: "error", error: { type: "overloaded_error", message: "unavailable" } })
const toolFinish = frame({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 7 } })
const toolStop = frame({ type: "content_block_stop", index: 2 })
const hosted = frame({
  type: "content_block_start",
  index: 2,
  content_block: { type: "server_tool_use", id: "web1", name: "web_search", input: {} },
})
const full = answer + finish + stop
const sample = request("https://fixture.test")
function recorded() {
  const sent: string[] = []
  const receipts: RequestExecutor.CompletedAttempt[] = []
  const run = (input = sample) =>
    LLM.stream(input).pipe(
      Stream.runCollect,
      Effect.provideService(RequestExecutor.RequestAdmission, ({ id }) =>
        Effect.sync(() => {
          sent.push(id)
        }),
      ),
      Effect.provideService(RequestExecutor.RequestCompletion, (item) =>
        Effect.sync(() => {
          receipts.push(item)
        }),
      ),
    )
  return { sent, receipts, run }
}

for (const mode of ["reuse", "stall", "pings", "stop"] as const) {
  http.live(
    "Anthropic HTTP tail: " + mode,
    () =>
      Effect.gen(function* () {
        const ports: number[] = []
        const ended: number[] = []
        const pending = new Set<ReturnType<typeof setTimeout>>()
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              port: 0,
              hostname: "127.0.0.1",
              async fetch(req, server) {
                await req.text()
                const port = server.requestIP(req)?.port ?? 0
                ports.push(port)
                return new Response(
                  new ReadableStream<Uint8Array>({
                    start(controller) {
                      const send = (event: string) => controller.enqueue(new TextEncoder().encode(event))
                      const later = (f: () => void, ms: number) => {
                        const timer = setTimeout(() => {
                          pending.delete(timer)
                          if (controller.desiredSize !== null) f()
                        }, ms)
                        pending.add(timer)
                      }
                      send(answer + finish)
                      later(() => {
                        send(stop)
                        if (mode === "reuse")
                          later(() => {
                            ended.push(port)
                            controller.close()
                          }, 80)
                        if (mode === "pings") {
                          const ping = () => {
                            send(frame({ type: "ping" }))
                            later(ping, 80)
                          }
                          later(ping, 80)
                        }
                      }, 5)
                    },
                  }),
                  { headers: { "Content-Type": "text/event-stream" } },
                )
              },
            }),
          ),
          (server) =>
            Effect.promise(async () => {
              for (const timer of pending) clearTimeout(timer)
              await server.stop(true)
            }),
        )
        const input = request(server.url.href)
        const run = recorded()
        if (mode === "stop") {
          const seen = yield* Deferred.make<void>()
          const task = yield* LLM.stream(input).pipe(
            Stream.tap((event) => (event.type === "finish" ? Deferred.succeed(seen, undefined) : Effect.void)),
            Stream.runDrain,
            Effect.provideService(RequestExecutor.RequestCompletion, (item) =>
              Effect.sync(() => {
                run.receipts.push(item)
              }),
            ),
            Effect.forkChild,
          )
          yield* Deferred.await(seen).pipe(Effect.timeout(1500))
          yield* Effect.sleep(20)
          yield* Fiber.interrupt(task)
          expect(run.receipts).toHaveLength(0)
          expect(ports).toHaveLength(1)
          return
        }
        const turns = mode === "reuse" ? 2 : 1
        for (let i = 0; i < turns; i++) {
          const events = yield* run.run(input).pipe(Effect.timeout(2500))
          expect(events.filter((event) => event.type === "finish")).toHaveLength(1)
          expect(events.find((event) => event.type === "reasoning-end")?.providerMetadata).toMatchObject({
            anthropic: { signature: "sig-test" },
          })
          expect(run.receipts[i]?.usage).toMatchObject({ inputTokens: 6, outputTokens: 7, totalTokens: 13 })
          if (mode === "reuse") expect(ended).toHaveLength(i + 1)
        }
        expect(run.receipts.map((item) => item.id)).toEqual(run.sent)
        expect(run.sent).toHaveLength(turns)
        expect(ports).toHaveLength(turns)
        expect(ports[0]).toBeGreaterThan(0)
        expect(new Set(ports).size).toBe(1)
      }),
    6000,
  )
}

for (const complete of [false, true]) {
  http.live("HTTP/1.1 truncated chunked response, stop delivered=" + complete, () =>
    Effect.gen(function* () {
      const content = answer + finish + (complete ? stop : "")
      const listener = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.listen<{ sent?: boolean }>({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              open(socket) {
                socket.data = {}
              },
              data(socket) {
                if (socket.data.sent) return
                socket.data.sent = true
                // No final zero-length chunk. This is a transport failure, not a normal EOF.
                socket.write(
                  "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n" +
                    Buffer.byteLength(content).toString(16) +
                    "\r\n" +
                    content +
                    "\r\n",
                )
                setTimeout(() => socket.end(), 60)
              },
            },
          }),
        ),
        (listener) => Effect.sync(() => listener.stop(true)),
      )
      const run = recorded()
      const exit = yield* run
        .run(request("http://127.0.0.1:" + listener.port))
        .pipe(Effect.provideService(RequestExecutor.AutomaticRetries, false), Effect.timeout(2500), Effect.exit)
      expect(Exit.isSuccess(exit)).toBe(complete)
      expect(run.sent).toHaveLength(1)
      expect(run.receipts.map((item) => item.id)).toEqual(complete ? run.sent : [])
    }),
  )
}

for (const [name, body, success] of [
  ["reset after stop", full, true],
  ["reset before stop", answer + finish, false],
  ["stop without finish", answer + stop, false],
  ["missing usage", answer + frame({ type: "message_delta", delta: { stop_reason: "end_turn" } }) + stop, false],
  ["missing reason", answer + frame({ type: "message_delta", usage: { output_tokens: 7 } }) + stop, false],
  ["pending tool", answer + tool + finish + stop, false],
  ["completed tool", answer + tool + toolStop + toolFinish + stop, true],
  ["tool finish without a tool", answer + toolFinish + stop, false],
  ["pending hosted result", answer + hosted + toolStop + finish + stop, false],
  ["late content", full + tool, false],
  [
    "unclosed empty block",
    answer +
      frame({ type: "content_block_start", index: 2, content_block: { type: "text", text: "" } }) +
      finish +
      stop,
    false,
  ],
  ["pending text", start + text + finish + stop, false],
  ["invalid tail", full + "data: {\n\n", false],
] as const) {
  it.effect("Anthropic stream: " + name, () =>
    Effect.gen(function* () {
      const run = recorded()
      const exit = yield* run.run().pipe(Effect.provide(truncatedStream([body])), Effect.exit)
      expect(Exit.isSuccess(exit)).toBe(success)
      expect(run.sent).toHaveLength(1)
      expect(run.receipts.map((item) => item.id)).toEqual(success ? run.sent : [])
      if (name === "completed tool" && Exit.isSuccess(exit))
        expect(exit.value.filter((event) => event.type === "tool-call")).toHaveLength(1)
      if (success) expect(run.receipts[0]?.usage).toMatchObject({ inputTokens: 6, outputTokens: 7, totalTokens: 13 })
    }),
  )
}

for (const [name, body, count] of [
  ["compatible EOF", answer + finish, 1],
  ["explicit error after stop", full + providerError, 0],
  ["error before stop", answer + providerError + stop, 0],
] as const) {
  it.effect("Anthropic stream: " + name, () =>
    Effect.gen(function* () {
      const run = recorded()
      const events = yield* run.run().pipe(Effect.provide(fixedResponse(body)))
      expect(events.filter((event) => event.type === "provider-error")).toHaveLength(1 - count)
      expect(run.receipts).toHaveLength(count)
      expect(run.sent).toHaveLength(1)
    }),
  )
}
