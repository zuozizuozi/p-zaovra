import { expect } from "bun:test"
import { Effect, Stream } from "effect"
import { LLM, LLMError, LLMEvent } from "../../src"
import { OpenAIChat } from "../../src/protocols/openai-chat"
import { OpenAICompatibleChat } from "../../src/protocols/openai-compatible-chat"
import { Auth, LLMClient } from "../../src/route"
import { it } from "../lib/effect"
import { fixedResponse } from "../lib/http"
import { deltaChunk, usageChunk } from "../lib/openai-chunks"
import { sseEvents } from "../lib/sse"

for (const route of [OpenAIChat.route, OpenAICompatibleChat.route]) {
  const request = LLM.request({
    model: route
      .with({ endpoint: { baseURL: "https://fixture832.invalid/v1" }, auth: Auth.none })
      .model({ id: "glm-fixture832", provider: "fixture" }),
    prompt: "Fixture only",
    tools: [{ name: "lookup", description: "Lookup fixture", inputSchema: { type: "object" } }],
  })

  for (const fixture of [
    { label: "omitted", id: undefined, name: undefined, empty: false },
    { label: "null", id: null, name: null, empty: false },
    { label: "empty-id", id: "", name: undefined, empty: false },
    { label: "empty-name", id: undefined, name: "", empty: false },
    { label: "empty-both", id: "", name: "", empty: false },
    { label: "empty-metadata", id: "", name: "", empty: true },
  ]) {
    it.effect("832 " + route.id + " retains indexed identity for " + fixture.label + " continuation", () =>
      Effect.gen(function* () {
        const body = sseEvents(
          deltaChunk({
            role: "assistant",
            tool_calls: [{ index: 0, id: "call_832", function: { name: "lookup", arguments: '{"query":' } }],
          }),
          deltaChunk({
            tool_calls: [
              {
                index: 0,
                id: fixture.id,
                function: { name: fixture.name, arguments: fixture.empty ? "" : '"safe"' },
              },
            ],
          }),
          deltaChunk({ tool_calls: [{ index: 0, function: { arguments: fixture.empty ? '"safe"}' : "}" } }] }),
          deltaChunk({}, "tool_calls"),
          usageChunk({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }),
        )
        const response = yield* LLMClient.generate(request).pipe(
          Effect.provide(fixedResponse(body, { status: 200, headers: { "content-type": "text/event-stream" } })),
        )
        expect(response.finishReason).toBe("tool-calls")
        expect(response.toolCalls).toMatchObject([{ id: "call_832", name: "lookup", input: { query: "safe" } }])
        expect(response.events.filter(LLMEvent.is.toolInputStart)).toHaveLength(1)
        expect(response.events.filter(LLMEvent.is.toolInputEnd)).toHaveLength(1)
        expect(response.events.filter(LLMEvent.is.toolCall)).toHaveLength(1)
        expect(response.events.filter(LLMEvent.is.finish)).toHaveLength(1)
        expect(
          response.events
            .filter(LLMEvent.is.toolInputDelta)
            .map((event) => event.text)
            .join(""),
        ).toBe('{"query":"safe"}')
        expect(response.usage?.totalTokens).toBe(15)
      }),
    )
  }

  for (const fixture of [
    { label: "no-id", id: undefined, name: "lookup" },
    { label: "no-name", id: "call_832", name: undefined },
    { label: "neither", id: undefined, name: undefined },
    { label: "null", id: null, name: null },
    { label: "empty-id", id: "", name: "lookup" },
    { label: "empty-name", id: "call_832", name: "" },
  ]) {
    it.effect("832 " + route.id + " rejects genuinely missing initial " + fixture.label, () =>
      Effect.gen(function* () {
        const events: LLMEvent[] = []
        const error = yield* LLMClient.stream(request).pipe(
          Stream.runForEach((event) => Effect.sync(() => events.push(event))),
          Effect.provide(
            fixedResponse(
              sseEvents(
                deltaChunk({
                  tool_calls: [{ index: 0, id: fixture.id, function: { name: fixture.name, arguments: "{}" } }],
                }),
                deltaChunk({}, "tool_calls"),
              ),
              { status: 200, headers: { "content-type": "text/event-stream" } },
            ),
          ),
          Effect.flip,
        )
        expect(error).toBeInstanceOf(LLMError)
        expect(error.reason._tag).toBe("InvalidProviderOutput")
        expect(error.reason.message).toBe("OpenAI Chat tool call delta is missing id or name")
        expect(events.filter(LLMEvent.is.toolCall)).toEqual([])
      }),
    )
  }

  it.effect("832 " + route.id + " cannot borrow another index identity", () =>
    Effect.gen(function* () {
      const events: LLMEvent[] = []
      const error = yield* LLMClient.stream(request).pipe(
        Stream.runForEach((event) => Effect.sync(() => events.push(event))),
        Effect.provide(
          fixedResponse(
            sseEvents(
              deltaChunk({
                tool_calls: [{ index: 0, id: "known_832", function: { name: "lookup", arguments: "{}" } }],
              }),
              deltaChunk({ tool_calls: [{ index: 1, id: "", function: { name: "", arguments: "{}" } }] }),
              deltaChunk({}, "tool_calls"),
            ),
          ),
        ),
        Effect.flip,
      )
      expect(error.reason._tag).toBe("InvalidProviderOutput")
      expect(events.filter(LLMEvent.is.toolCall)).toEqual([])
    }),
  )

  it.effect("832 " + route.id + " keeps parallel indexed calls separate with blank continuations", () =>
    Effect.gen(function* () {
      const response = yield* LLMClient.generate(request).pipe(
        Effect.provide(
          fixedResponse(
            sseEvents(
              deltaChunk({
                tool_calls: [
                  { index: 0, id: "first_832", function: { name: "lookup", arguments: '{"n":' } },
                  { index: 1, id: "second_832", function: { name: "lookup", arguments: '{"n":' } },
                ],
              }),
              deltaChunk({
                tool_calls: [
                  { index: 1, id: "", function: { name: "", arguments: "2}" } },
                  { index: 0, id: "", function: { name: "", arguments: "1}" } },
                ],
              }),
              deltaChunk({}, "tool_calls"),
            ),
          ),
        ),
      )
      expect(response.toolCalls).toMatchObject([
        { id: "first_832", name: "lookup", input: { n: 1 } },
        { id: "second_832", name: "lookup", input: { n: 2 } },
      ])
      expect(response.events.filter(LLMEvent.is.toolInputStart)).toHaveLength(2)
      expect(response.events.filter(LLMEvent.is.finish)).toHaveLength(1)
    }),
  )

  const tool = (index: number, id: string | undefined, input: string, name?: string) =>
    deltaChunk({ tool_calls: [{ index, id, function: { name, arguments: input } }] })
  const readCalls = (...chunks: ReturnType<typeof tool>[]) =>
    LLMClient.generate(request).pipe(
      Effect.provide(
        fixedResponse(
          sseEvents(
            ...chunks,
            deltaChunk({}, "tool_calls"),
            usageChunk({ prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 }),
          ),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
      ),
    )

  it.effect(route.id + " keeps both call ids when a gateway reuses index zero", () =>
    Effect.gen(function* () {
      const result = yield* readCalls(
        tool(0, "a", '{"city":"Paris"}', "lookup"),
        tool(0, "b", '{"city":"', "lookup"),
        tool(0, undefined, 'London"}'),
      )
      expect(result.toolCalls.map((call) => [call.id, call.input])).toEqual([
        ["a", { city: "Paris" }],
        ["b", { city: "London" }],
      ])
      expect(result.events.filter(LLMEvent.is.toolInputStart).map((e) => e.id)).toEqual(["a", "b"])
      expect(result.events.filter(LLMEvent.is.toolInputEnd).map((e) => e.id)).toEqual(["a", "b"])
      expect(result.events.filter(LLMEvent.is.finish)).toHaveLength(1)
      expect(result.usage?.totalTokens).toBe(10)
    }),
  )

  it.effect(route.id + " routes explicit interleaved continuations by id without stealing the next index", () =>
    Effect.gen(function* () {
      const result = yield* readCalls(
        tool(0, "a", '{"n":', "lookup"),
        tool(0, "b", '{"n":', "lookup"),
        tool(1, "c", '{"n":', "lookup"),
        tool(0, "b", "2}"),
        tool(1, undefined, "3}"),
        tool(0, "a", "1}"),
      )
      expect(result.toolCalls.map((call) => [call.id, call.input])).toEqual([
        ["a", { n: 1 }],
        ["b", { n: 2 }],
        ["c", { n: 3 }],
      ])
    }),
  )

  for (const fixture of [
    {
      name: "ambiguous anonymous continuation",
      chunks: [tool(0, "a", '{"n":', "lookup"), tool(0, "b", '{"n":', "lookup"), tool(0, undefined, "4}")],
      rejected: ["a", "b"],
    },
    {
      name: "id reused on a different index",
      chunks: [tool(0, "a", "{}", "lookup"), tool(2, "a", "{}", "lookup")],
      rejected: ["a"],
    },
    {
      name: "id changing its name",
      chunks: [tool(0, "a", '{"n":', "lookup"), tool(0, "a", "3}", "another")],
      rejected: ["a"],
    },
    {
      name: "a broken sibling on a reused index",
      chunks: [tool(1, "a", "{", "lookup")],
      rejected: ["a"],
    },
  ]) {
    it.effect(route.id + " rejects " + fixture.name + " without losing valid siblings or usage", () =>
      Effect.gen(function* () {
        const result = yield* readCalls(tool(1, "ok", "{}", "lookup"), ...fixture.chunks)
        expect(result.toolCalls.map((call) => call.id)).toEqual(["ok"])
        expect(result.events.filter(LLMEvent.is.toolError).map((e) => [e.id, e.inputRejected])).toEqual(
          fixture.rejected.map((id) => [id, true]),
        )
        expect(result.usage?.totalTokens).toBe(10)
      }),
    )
  }
}
