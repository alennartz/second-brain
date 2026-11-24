import { mkdtemp, rm, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentTools } from '@earendil-works/pi-ai';
import type { FauxProviderHandle, FauxResponseStep } from '@earendil-works/pi-ai';
import { ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import { createSdkAgentRuntime } from '../../src/agent-runtime/index.ts';
import { asJsonObject, isJsonObject } from "../../src/core/json.ts";
import type { AgentRunRequest, AgentRuntime, AgentTool, StructuredToolResult, WorkflowModelRef } from '../../src/agent-runtime/index.ts';
import { injectSecondBrainStorage, withKnowledgeContext } from "../../packages/pi-second-brain/lib/bridge.ts";
import { createEmbeddedStorage } from "../../src/storage/embedded.ts";
import type { Storage } from "../../src/storage/storage.ts";
import { EmbedderStub } from "../../src/embeddings/embedder.ts";

const model: WorkflowModelRef = {
  provider: "agent-runtime-smoke",
  model: "deterministic",
  thinkingLevel: "high",
};

type DomainFixture = {
  tools: Array<AgentTool>;
  searchCalls: Array<string>;
  selectedNodeIds: Array<string>;
  signals: Array<AbortSignal>;
};

function readString(input: unknown, key: string): string {
  const value = isJsonObject(input) ? input[key] : undefined;
  if (typeof value !== "string") {
    throw new Error(`${key} must be a string`);
  }
  return value;
}

/** Whether `value` is a message carrying the given role. */
function hasRole(value: unknown, role: string): boolean {
  return typeof value === "object" && value !== null && "role" in value && value.role === role;
}

function createDomainFixture(): DomainFixture {
  const searchCalls: Array<string> = [];
  const selectedNodeIds: Array<string> = [];
  const signals: Array<AbortSignal> = [];
  const searchParameters = Type.Object({ query: Type.String() });
  const searchOutput = Type.Object({ nodes: Type.Array(Type.String()) });
  const selectParameters = Type.Object({ nodeId: Type.String() });
  const selectOutput = Type.Object({ accepted: Type.Boolean() });
  const brokenParameters = Type.Object({});
  const brokenOutput = Type.Object({ ok: Type.Boolean() });

  const searchMemory: AgentTool = {
    name: "searchMemory",
    description: "Search domain memory.",
    parameters: searchParameters,
    outputSchema: searchOutput,
    execute: async (input, signal): Promise<StructuredToolResult> => {
      signals.push(signal);
      const query = isJsonObject(input) ? String(input.query) : "undefined";
      searchCalls.push(query);
      if (signal.aborted) {
        return {
          toolName: "searchMemory",
          structuredContent: { nodes: [] },
          isError: true,
        };
      }
      return {
        toolName: "searchMemory",
        structuredContent: { nodes: [`node-for:${query}`] },
      };
    },
  };

  const selectNode: AgentTool = {
    name: "selectNode",
    description: "Record one selected domain node.",
    parameters: selectParameters,
    outputSchema: selectOutput,
    execute: async (input, signal): Promise<StructuredToolResult> => {
      signals.push(signal);
      const nodeId = readString(input, "nodeId");
      selectedNodeIds.push(nodeId);
      return {
        toolName: "selectNode",
        structuredContent: { accepted: !signal.aborted },
        isError: signal.aborted,
      };
    },
  };

  const brokenStructured: AgentTool = {
    name: "brokenStructured",
    description: "Return invalid structured content for contract tests.",
    parameters: brokenParameters,
    outputSchema: brokenOutput,
    execute: async (_input, signal): Promise<StructuredToolResult> => ({
      toolName: "brokenStructured",
      structuredContent: { ok: "not-a-boolean" },
      isError: signal.aborted,
    }),
  };

  return { tools: [searchMemory, selectNode, brokenStructured], searchCalls, selectedNodeIds, signals };
}

async function withRuntime<T>(
  responses: Array<FauxResponseStep>,
  run: (fixture: { runtime: AgentRuntime; faux: FauxProviderHandle; directory: string }) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-agent-runtime-"));
  const faux = fauxProvider({
    api: "agent-runtime-faux",
    provider: model.provider,
    models: [{ id: model.model, name: "Agent Runtime Deterministic", reasoning: true }],
  });
  faux.setResponses(responses);
  try {
    const modelRuntime = await ModelRuntime.create({
      authPath: join(directory, "auth.json"),
      modelsPath: join(directory, "models.json"),
      allowModelNetwork: false,
      refreshOnCreate: false,
    });
    const fauxApiKey = faux.provider.auth.apiKey;
    if (!fauxApiKey) {
      throw new Error("The faux provider must expose API-key authentication.");
    }
    fauxApiKey.resolve = async ({ credential }) => ({
      auth: { apiKey: credential?.key ?? "agent-runtime-test-key" },
    });
    modelRuntime.registerNativeProvider(faux.provider);
    const runtime = createSdkAgentRuntime({ modelRuntime, cwd: directory, agentDir: directory, sessionDir: join(directory, "sessions") });
    return await run({ runtime, faux, directory });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function request(tools: ReadonlyArray<AgentTool>, prompt = "Use the domain tools."): AgentRunRequest {
  return {
    workflow: "recall",
    model,
    systemPrompt: "Use only the supplied domain tools.",
    prompt,
    toolNames: [],
    customTools: [...tools],
  };
}

describe("SDK-backed agent runtime seam", () => {
  test("persists separate private transcripts in each workflow folder", async () => {
    const workflows = ["ingest", "recall", "deduplicate", "connect", "recall"] as const;
    await withRuntime(workflows.map(() => fauxAssistantMessage("complete")), async ({ runtime, directory }) => {
      for (const [index, workflow] of workflows.entries()) {
        await runtime.run({ ...request([], `request-${index}`), workflow });
      }
      const root = join(directory, "sessions");
      expect((await stat(root)).mode & 0o777).toBe(0o700);
      for (const workflow of new Set(workflows)) {
        const folder = join(root, workflow);
        expect((await stat(folder)).mode & 0o777).toBe(0o700);
        expect(await readdir(folder)).not.toContain("provider-traces");
        const sessions = await SessionManager.list(directory, folder);
        expect(sessions.length).toBe(workflow === "recall" ? 2 : 1);
        for (const session of sessions) {
          expect((await stat(session.path)).mode & 0o777).toBe(0o600);
          const messages = SessionManager.open(session.path).buildSessionContext().messages;
          const users = messages.filter(message => message.role === "user");
          expect(users).toHaveLength(1);
          expect(messages.some(message => message.role === "assistant")).toBe(true);
        }
      }
    });
  });

  test("creates an isolated session per run and selects provider, model, and effort", async () => {
    const domain = createDomainFixture();
    const userCounts: Array<number> = [];
    const modelsSeen: Array<string> = [];
    const effortsSeen: Array<unknown> = [];
    const response = (
      context: { messages: ReadonlyArray<unknown> },
      options: { reasoning?: unknown } | undefined,
      _state: unknown,
      requestModel: { provider: string; id: string },
    ) => {
      userCounts.push(context.messages.filter(message => hasRole(message, "user")).length);
      modelsSeen.push(`${requestModel.provider}/${requestModel.id}`);
      effortsSeen.push(options?.reasoning);
      return fauxAssistantMessage(fauxToolCall("searchMemory", { query: "ideas" }));
    };
    await withRuntime(
      [response, fauxAssistantMessage("first complete"), response, fauxAssistantMessage("second complete")],
      async ({ runtime }) => {
        const first = await runtime.run(request(domain.tools, "first request"));
        const second = await runtime.run(request(domain.tools, "second request"));

        expect(first.settled).toBe(true);
        expect(second.settled).toBe(true);
        expect(domain.searchCalls).toEqual(["ideas", "ideas"]);
        expect(userCounts).toEqual([1, 1]);
        expect(modelsSeen).toEqual([`${model.provider}/${model.model}`, `${model.provider}/${model.model}`]);
        expect(effortsSeen).toEqual([model.thinkingLevel, model.thinkingLevel]);
      },
    );
  });

  test("executes a model-issued direct tool call and preserves structured output", async () => {
    const domain = createDomainFixture();
    await withRuntime(
      [fauxAssistantMessage(fauxToolCall("searchMemory", { query: "ideas" })), fauxAssistantMessage("complete")],
      async ({ runtime }) => {
        const result = await runtime.run(request(domain.tools));

        expect(result.settled).toBe(true);
        expect(result.aborted).toBe(false);
        expect(result.lastAssistantText).toBe("complete");
        expect(domain.searchCalls).toEqual(["ideas"]);
        expect(result.toolResults).toContainEqual(expect.objectContaining({
          toolName: "searchMemory",
          structuredContent: { nodes: ["node-for:ideas"] },
        }));
      },
    );
  });

  test("sends a follow-up prompt in the existing SDK session", async () => {
    const domain = createDomainFixture();
    const userCounts: Array<number> = [];
    const response = (context: { messages: ReadonlyArray<unknown> }) => {
      userCounts.push(context.messages.filter(message => hasRole(message, "user")).length);
      return fauxAssistantMessage(userCounts.length === 1 ? "first" : "second");
    };
    await withRuntime([response, response], async ({ runtime }) => {
      const result = await runtime.run({
        ...request(domain.tools, "first request"),
        followUp: current => current.lastAssistantText === "first" ? "retry request" : undefined,
      });

      expect(result.lastAssistantText).toBe("second");
      expect(userCounts).toEqual([1, 2]);
    });
  });

  test("lets direct tool calls consume earlier structured results", async () => {
    const domain = createDomainFixture();
    await withRuntime(
      [
        fauxAssistantMessage(fauxToolCall("searchMemory", { query: "ideas" })),
        fauxAssistantMessage(fauxToolCall("selectNode", { nodeId: "node-for:ideas" })),
        fauxAssistantMessage("complete"),
      ],
      async ({ runtime }) => {
        const result = await runtime.run(request(domain.tools));
        expect(result.settled).toBe(true);
        expect(domain.searchCalls).toEqual(["ideas"]);
        expect(domain.selectedNodeIds).toEqual(["node-for:ideas"]);
      },
    );
  });

  test("exposes only workflow tools without Codemode, MCP, or discovery", async () => {
    const domain = createDomainFixture();
    const loadouts: Array<Array<string>> = [];
    const response = (context: { messages: ReadonlyArray<{ role: string }> }) => {
      loadouts.push(getCurrentTools(context.messages).map(tool => tool.name).sort());
      return fauxAssistantMessage("complete");
    };
    const workflows = ["ingest", "recall", "deduplicate", "connect"] as const;
    await withRuntime(workflows.map(() => response), async ({ runtime }) => {
      for (const workflow of workflows) {
        await runtime.run({ ...request(domain.tools), workflow });
      }
      for (const names of loadouts) {
        expect(names).toEqual(domain.tools.map(tool => tool.name).sort());
      }
      expect(loadouts).toHaveLength(workflows.length);
    });
  });

  test("reports input schema failures from model-issued tool calls", async () => {
    const domain = createDomainFixture();
    await withRuntime(
      [fauxAssistantMessage(fauxToolCall("searchMemory", { query: 42 })), fauxAssistantMessage("recovered")],
      async ({ runtime }) => {
        const result = await runtime.run(request(domain.tools));

        expect(result.settled).toBe(true);
        expect(result.lastAssistantText).toBe("recovered");
        expect(domain.searchCalls).toEqual([]);
        expect(result.toolResults.some((toolResult) => toolResult.toolName === "searchMemory" && toolResult.isError)).toBe(true);
      },
    );
  });

  test("reports output schema failures from domain tools", async () => {
    const domain = createDomainFixture();
    await withRuntime(
      [fauxAssistantMessage(fauxToolCall("brokenStructured", {})), fauxAssistantMessage("recovered")],
      async ({ runtime }) => {
        const result = await runtime.run(request(domain.tools));

        expect(result.settled).toBe(true);
        expect(result.lastAssistantText).toBe("recovered");
        expect(result.toolResults.some((toolResult) => toolResult.toolName === "brokenStructured" && toolResult.isError)).toBe(true);
      },
    );
  });

  test("cancels a request and leaves disposal to the runtime seam", async () => {
    const domain = createDomainFixture();
    let providerReadyResolve: (() => void) | undefined;
    const providerReady = new Promise<void>((resolve) => {
      providerReadyResolve = resolve;
    });
    const response = (_context: unknown, options: { signal?: AbortSignal } | undefined) =>
      new Promise<ReturnType<typeof fauxAssistantMessage>>((resolve) => {
        const signal = options?.signal;
        if (!signal) {
          resolve(fauxAssistantMessage("unexpected missing signal"));
          return;
        }
        providerReadyResolve?.();
        signal.addEventListener("abort", () => resolve(fauxAssistantMessage("aborted")), { once: true });
      });
    await withRuntime([response], async ({ runtime, directory }) => {
      const controller = new AbortController();
      const pending = runtime.run({ ...request(domain.tools, "cancel this"), signal: controller.signal });
      await providerReady;
      const folder = join(directory, "sessions", "recall");
      const files = await readdir(folder);
      expect(files).toHaveLength(1);
      const sessions = await SessionManager.list(directory, folder);
      expect(sessions[0].firstMessage).toBe("cancel this");
      controller.abort();
      const result = await pending;

      expect(result.aborted).toBe(true);
      expect(result.settled).toBe(true);
    });
  });

  test("loads knowledge tools from the pi package and writes through the injected storage", async () => {
    const directory = await mkdtemp(join(tmpdir(), "second-brain-agent-runtime-"));
    const dbRoot = await mkdtemp(join(tmpdir(), "second-brain-package-"));
    const faux = fauxProvider({
      api: "agent-runtime-faux",
      provider: model.provider,
      models: [{ id: model.model, name: "Agent Runtime Deterministic", reasoning: true }],
    });
    let storage: Storage | undefined;
    try {
      const modelRuntime = await ModelRuntime.create({
        authPath: join(directory, "auth.json"),
        modelsPath: join(directory, "models.json"),
        allowModelNetwork: false,
        refreshOnCreate: false,
      });
      const fauxApiKey = faux.provider.auth.apiKey;
      if (!fauxApiKey) {throw new Error("The faux provider must expose API-key authentication.");}
      fauxApiKey.resolve = async ({ credential }) => ({ auth: { apiKey: credential?.key ?? "agent-runtime-test-key" } });
      modelRuntime.registerNativeProvider(faux.provider);
      storage = createEmbeddedStorage({ dbPath: join(dbRoot, "brain.surreal"), embeddingDimensions: 3, embedder: new EmbedderStub(() => [1, 0, 0]) });
      await storage.init();
      const citedNode = await storage.createNode({ kind: "entity", name: "Known", type: "concept" });
      faux.setResponses([
        fauxAssistantMessage(fauxToolCall("memory_store_node", { kind: "entity", name: "Ada", type: "person" })),
        fauxAssistantMessage(fauxToolCall("memory_get_node", { id: citedNode.id })),
        fauxAssistantMessage(fauxToolCall("memory_cite", { ids: [citedNode.id, citedNode.id] })),
        fauxAssistantMessage("stored"),
      ]);
      injectSecondBrainStorage(storage);
      const runtime = createSdkAgentRuntime({
        modelRuntime,
        cwd: directory,
        agentDir: directory,
        sessionDir: join(directory, "sessions"),
        extensionPaths: [join(import.meta.dir, "..", "..", "packages", "pi-second-brain")],
      });
      const result = await withKnowledgeContext({ freshnessAt: "2026-01-02T03:00:00+02:00" }, () => runtime.run({
        workflow: "ingest",
        model,
        systemPrompt: "Use only the knowledge tools.",
        prompt: "Store Ada as a person.",
        toolNames: ["memory_store_node", "memory_get_node", "memory_cite"],
      }));

      expect(result.settled).toBe(true);
      const stored = result.toolResults.find(toolResult => toolResult.toolName === "memory_store_node");
      expect(stored?.isError).toBeFalsy();
      const storedContent = asJsonObject(stored?.structuredContent);
      const id = typeof storedContent?.id === "string" ? storedContent.id : undefined;
      expect(id).toMatch(/^entity:/);
      expect(await storage.getNode(id!)).toMatchObject({ freshnessAt: "2026-01-02T03:00:00+02:00" });
      const citation = result.toolResults.find(toolResult => toolResult.toolName === "memory_cite");
      expect(citation?.structuredContent).toEqual({ available: true, recorded: 1 });
      expect(await storage.getNode(citedNode.id)).toMatchObject({ citationCount: 1, accessCount: 1, lastAccessedAt: expect.any(String) });
    } finally {
      await storage?.close().catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
      await rm(dbRoot, { recursive: true, force: true });
    }
  });
});
