import type { TSchema } from "@sinclair/typebox";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import type { AgentSessionEvent, ExtensionFactory, ModelRuntime, ToolAnnotations } from '@earendil-works/pi-coding-agent';
import { Value } from "@sinclair/typebox/value";
import type { WorkflowModelRef } from "../core/config";
import type { Logger } from "../core/logger";
import { asJsonObject, isJson } from "../core/json.ts";
import type { Json } from "../core/json.ts";
import { createProviderTraceExtension } from "./provider-trace";

export type { ThinkingLevel, WorkflowModelRef } from "../core/config";
export type StructuredToolResult = { toolName: string; structuredContent: Json; isError?: boolean; stop?: boolean };
/** One session event as Pi forwards it; the workflows read the tool call fields. */
export type AgentEvent = {
  type: string;
  toolName?: string;
  toolCallId?: string;
  args?: Json;
  result?: Json;
  isError?: boolean;
};
/** Reads the workflow-facing fields of one session event, keeping only JSON values. */
function agentEvent(event: AgentSessionEvent): AgentEvent {
  const projected: AgentEvent = { type: event.type };
  if ("toolName" in event) {projected.toolName = event.toolName;}
  if ("toolCallId" in event) {projected.toolCallId = event.toolCallId;}
  if ("isError" in event) {projected.isError = event.isError;}
  if ("args" in event) { const args: unknown = event.args; if (isJson(args)) {projected.args = args;} }
  if ("result" in event) { const result: unknown = event.result; if (isJson(result)) {projected.result = result;} }
  return projected;
}

export type AgentTool = {
  name: string;
  label?: string;
  description: string;
  promptSnippet?: string;
  promptGuidelines?: ReadonlyArray<string>;
  annotations?: ToolAnnotations;
  parameters: TSchema;
  outputSchema?: TSchema;
  execute(input: unknown, signal: AbortSignal): Promise<StructuredToolResult>;
};
export type WorkflowName = "ingest" | "recall" | "distill" | "deduplicate" | "connect";
export type AgentRunRequest = {
  workflow: WorkflowName;
  model: WorkflowModelRef;
  systemPrompt: string;
  prompt: string;
  toolNames: ReadonlyArray<string>;
  customTools?: ReadonlyArray<AgentTool>;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
  followUp?: (result: AgentRunResult) => string | undefined;
};
export type AgentRunResult = {
  settled: boolean;
  aborted: boolean;
  lastAssistantText?: string;
  toolResults: ReadonlyArray<StructuredToolResult>;
};
export interface AgentRuntime { run(request: AgentRunRequest): Promise<AgentRunResult> }

export type SdkAgentRuntimeOptions = {
  modelRuntime: ModelRuntime;
  cwd: string;
  agentDir: string;
  sessionDir: string;
  logger?: Logger;
  providerTrace?: boolean;
  extensionPaths?: ReadonlyArray<string>;
};

export type SessionOptions = {
  workflow: WorkflowName;
  model: WorkflowModelRef;
  systemPrompt: string;
  toolNames: ReadonlyArray<string>;
  customTools: ReadonlyArray<AgentTool>;
  persistence: "file";
  builtInTools: ReadonlyArray<never>;
  resources: ReadonlyArray<never>;
};
export interface RuntimeSession {
  prompt(text: string, options: { signal: AbortSignal; onEvent?: (event: AgentEvent) => void }): Promise<AgentRunResult>;
  abort(): Promise<void>;
  dispose(): Promise<void>;
}
export type SessionFactory = (options: SessionOptions) => Promise<RuntimeSession>;
function removePiDocsSection(prompt: string): string {
  const start = prompt.indexOf("\n<docs>");
  if (start < 0) {return prompt;}
  const endTag = "</docs>";
  const end = prompt.indexOf(endTag, start);
  return end < 0 ? prompt : `${prompt.slice(0, start)}${prompt.slice(end + endTag.length)}`;
}
function createWorkflowPromptExtension(systemPrompt: string): ExtensionFactory {
  return pi => {
    pi.on("before_agent_start", event => {
      const toolsStart = event.systemPrompt.indexOf("<tools>");
      if (toolsStart < 0) {return { systemPrompt };}
      const generatedSections = removePiDocsSection(event.systemPrompt.slice(toolsStart));
      return { systemPrompt: `${systemPrompt}\n\n${generatedSections}` };
    });
  };
}
export function createSdkAgentRuntime(options: SdkAgentRuntimeOptions): AgentRuntime {
  return createAgentRuntime(async request => {
    const model = options.modelRuntime.getModel(request.model.provider, request.model.model);
    if (!model) {throw new Error(`Unknown model: ${request.model.provider}/${request.model.model}`);}
    const results: Array<StructuredToolResult> = [];
    const termination = { requested: false };
    const customNames = new Set(request.customTools?.map(tool => tool.name) ?? []);
    const customToolCallIds = new Set<string>();
    const activeTools = [...request.toolNames, ...(request.customTools?.map(tool => tool.name) ?? [])];
    const settingsManager = SettingsManager.inMemory({
      compaction: { enabled: false },
      retry: { enabled: false },
      defaultTools: activeTools,
    });
    const sessionDir = join(options.sessionDir, request.workflow);
    mkdirSync(options.sessionDir, { recursive: true, mode: 0o700 });
    chmodSync(options.sessionDir, 0o700);
    mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
    chmodSync(sessionDir, 0o700);
    const sessionManager = SessionManager.create(options.cwd, sessionDir);
    const extensionFactories = [createWorkflowPromptExtension(request.systemPrompt)];
    if (options.providerTrace) {extensionFactories.push(createProviderTraceExtension(
      join(sessionDir, "provider-traces", `${sessionManager.getSessionId()}.jsonl`),
      sessionManager.getSessionId(), request.workflow, options.logger,
    ));}
    const resourceLoader = new DefaultResourceLoader({
      cwd: options.cwd, agentDir: options.agentDir, settingsManager,
      additionalExtensionPaths: [...(options.extensionPaths ?? [])],
      noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
      extensionFactories,
      agentsFilesOverride: () => ({ agentsFiles: [] }),
      systemPromptOverride: () => undefined,
    });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
      cwd: options.cwd, agentDir: options.agentDir, model, thinkingLevel: request.model.thinkingLevel,
      modelRuntime: options.modelRuntime, resourceLoader, settingsManager,
      sessionManager,
      tools: activeTools,
      customTools: (request.customTools ?? []).map(tool => ({
        name: tool.name, label: tool.label ?? tool.name, description: tool.description, parameters: tool.parameters,
        ...(tool.promptSnippet && { promptSnippet: tool.promptSnippet }),
        ...(tool.promptGuidelines && { promptGuidelines: [...tool.promptGuidelines] }),
        ...(tool.annotations && { annotations: tool.annotations }),
        ...(tool.outputSchema && { outputSchema: tool.outputSchema }),
        async execute(toolCallId, input, signal) {
          try {
            if (signal?.aborted) {throw new Error("Tool execution aborted");}
            if (!Value.Check(tool.parameters, input)) {throw new Error("Invalid tool parameters");}
            const result = await tool.execute(input, signal ?? new AbortController().signal);
            if (!result.isError && tool.outputSchema && !Value.Check(tool.outputSchema, result.structuredContent)) {throw new Error("Invalid tool output");}
            customToolCallIds.add(toolCallId);
            results.push(result);
            if (result.stop) { termination.requested = true; queueMicrotask(() => { void session.abort(); }); }
            const structuredContent = result.structuredContent;
            if (!isJson(structuredContent)) {throw new Error("Invalid tool output");}
            return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], details: result, structuredContent, isError: result.isError };
          } catch (error) {
            customToolCallIds.add(toolCallId);
            const result = { toolName: tool.name, structuredContent: { error: String(error) }, isError: true };
            results.push(result);
            throw error;
          }
        },
      })),
    });
    try {
      await session.bindExtensions({});
      session.setActiveToolsByName(activeTools);
    } catch (error) { session.dispose(); throw error; }
    return {
      async prompt(text, execution) {
        const unsubscribe = session.subscribe(event => {
          execution.onEvent?.(agentEvent(event));
          if (event.type === "tool_execution_end" && (!customNames.has(event.toolName) || !customToolCallIds.has(event.toolCallId))) {
            const eventResult: unknown = event.result;
            const result = isJson(eventResult) ? eventResult : null;
            const structuredContent = asJsonObject(result)?.structuredContent ?? result;
            results.push({ toolName: event.toolName, structuredContent, isError: event.isError });
          }
        });
        try {
          await session.prompt(text);
          await session.waitForIdle();
          const lastAssistantText = session.getLastAssistantText();
          return { settled: true, aborted: execution.signal.aborted && !termination.requested, ...(lastAssistantText !== undefined && { lastAssistantText }), toolResults: results };
        } finally {
          unsubscribe();
          const path = sessionManager.getSessionFile();
          if (path && existsSync(path)) {chmodSync(path, 0o600);}
        }
      },
      abort: () => session.abort(),
      async dispose() { session.dispose(); },
    };
  });
}
export function createAgentRuntime(factory?: SessionFactory): AgentRuntime {
  if (!factory) {throw new Error("A session factory is required");}
  return { async run(request) {
    const signal = request.signal ?? new AbortController().signal;
    if (signal.aborted) {return { settled: true, aborted: true, toolResults: [] };}
    const session = await factory({ workflow: request.workflow, model: request.model, systemPrompt: request.systemPrompt, toolNames: request.toolNames, customTools: [...(request.customTools ?? [])], persistence: "file", builtInTools: [], resources: [] });
    const cancellation = { pending: Promise.resolve() };
    const abort = () => { cancellation.pending = session.abort(); };
    signal.addEventListener("abort", abort, { once: true });
    try {
      if (signal.aborted) { abort(); return { settled: true, aborted: true, toolResults: [] }; }
      let result = await session.prompt(request.prompt, { signal, onEvent: request.onEvent });
      while (request.followUp && !signal.aborted && !result.aborted) {
        const followUp = request.followUp(result);
        if (followUp === undefined) {break;}
        result = await session.prompt(followUp, { signal, onEvent: request.onEvent });
      }
      return result;
    } finally {
      signal.removeEventListener("abort", abort);
      try { await cancellation.pending; } finally { await session.dispose(); }
    }
  } };
}
