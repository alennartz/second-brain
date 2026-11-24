import { expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { Static } from "@sinclair/typebox";
import { createSdkAgentRuntime } from "../../src/agent-runtime";
import type { Json } from "../../src/core/json";
import { isJson } from "../../src/core/json";

/** The provider trace fields this test reads; trace records carry more. */
const traceEventSchema = Type.Object({
  type: Type.String(),
  data: Type.Optional(Type.Object({
    content: Type.Optional(Type.Array(Type.Object({
      type: Type.String(),
      name: Type.Optional(Type.String()),
      arguments: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    }))),
    chunk: Type.Optional(Type.Object({
      choices: Type.Optional(Type.Array(Type.Object({
        delta: Type.Object({
          tool_calls: Type.Optional(Type.Array(Type.Object({
            function: Type.Optional(Type.Object({ arguments: Type.Optional(Type.String()) })),
          }))),
        }),
      }))),
    })),
    status: Type.Optional(Type.Number()),
    headers: Type.Optional(Type.Record(Type.String(), Type.String())),
  })),
});
type TraceEvent = Static<typeof traceEventSchema>;

function parseTraceEvent(line: string): TraceEvent {
  const value: unknown = JSON.parse(line);
  if (!Value.Check(traceEventSchema, value)) {throw new Error(`Invalid trace event: ${line}`);}
  return value;
}

function delta(value: unknown, finish_reason: string | null = null) {
  return {
    id: "trace-response", object: "chat.completion.chunk", created: 1, model: "trace-model",
    choices: [{ index: 0, delta: value, finish_reason }],
  };
}

test("traces provider argument fragments and the resulting validation failure without changing requests", async () => {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-provider-trace-"));
  const requests: Array<Json> = [];
  let executions = 0;
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body: unknown = await request.json();
      if (!isJson(body)) {throw new Error("Invalid trace request body");}
      requests.push(body);
      const chunks = requests.length === 1 ? [
        delta({ role: "assistant", tool_calls: [{ index: 0, id: "trace-call", type: "function", function: { name: "lookup", arguments: "{" } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: "}" } }] }),
        delta({}, "tool_calls"),
      ] : [delta({ role: "assistant", content: "complete" }), delta({}, "stop")];
      return new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n", {
        headers: { "content-type": "text/event-stream", "x-request-id": "trace-request", "set-cookie": "private-cookie" },
      });
    },
  });
  try {
    const modelsPath = join(directory, "models.json");
    await writeFile(modelsPath, JSON.stringify({ providers: { "trace-provider": {
      baseUrl: `http://127.0.0.1:${server.port}/v1`, api: "openai-completions", apiKey: "test-key",
      models: [{ id: "trace-model", name: "Trace model", reasoning: false, input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 131_072, maxTokens: 16_384 }],
    } } }));
    const modelRuntime = await ModelRuntime.create({ authPath: join(directory, "auth.json"), modelsPath, allowModelNetwork: false, refreshOnCreate: false });
    const runtime = createSdkAgentRuntime({ modelRuntime, cwd: directory, agentDir: directory, sessionDir: join(directory, "sessions"), providerTrace: true });
    const result = await runtime.run({
      workflow: "recall", model: { provider: "trace-provider", model: "trace-model", thinkingLevel: "off" },
      systemPrompt: "Use lookup.", prompt: "Find evidence.", toolNames: [], customTools: [{
        name: "lookup", description: "Look up evidence.", parameters: Type.Object({ id: Type.String() }, { additionalProperties: false }),
        execute: async () => { executions++; return { toolName: "lookup", structuredContent: {} }; },
      }],
    });
    expect(result.lastAssistantText).toBe("complete");
    expect(result.toolResults.some(tool => tool.toolName === "lookup" && tool.isError)).toBe(true);
    expect(executions).toBe(0);
    const folder = join(directory, "sessions", "recall", "provider-traces");
    const files = await readdir(folder);
    expect(files).toHaveLength(1);
    const path = join(folder, files[0]);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    const raw = await readFile(path, "utf8");
    const events = raw.trim().split("\n").map(parseTraceEvent);
    expect(events.filter(event => event.type === "request").map(event => JSON.stringify(event.data))).toEqual(requests.map(body => JSON.stringify(body)));
    const argumentsText = events.filter(event => event.type === "provider_chunk")
      .flatMap(event => event.data?.chunk?.choices ?? [])
      .flatMap(choice => choice.delta.tool_calls ?? [])
      .map(call => call.function?.arguments ?? "").join("");
    expect(argumentsText).toBe("{}");
    expect(events.some(event => event.type === "parsed_assistant" && (event.data?.content?.some(block => block.type === "toolCall" && block.name === "lookup" && Object.keys(block.arguments ?? {}).length === 0) ?? false))).toBe(true);
    expect(events.some(event => event.type === "response" && event.data?.status === 200 && event.data.headers?.["x-request-id"] === "trace-request")).toBe(true);
    expect(raw).not.toContain("private-cookie");
    expect(raw).not.toContain("test-key");
  } finally {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
});
