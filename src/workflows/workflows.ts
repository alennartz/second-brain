import { createHash } from "node:crypto";
import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { ingestPrompt, recallPrompt, distillPrompt, dedupPrompt, connectPrompt } from "./prompts";
import type { AgentEvent, AgentRuntime, AgentTool } from "../agent-runtime";
import type { WorkflowModelRef } from "../core/config";
import { errorReporter } from "../core/logger";
import type { Logger } from "../core/logger";
import { InvalidInputError } from '../core/types';
import { asJsonObject, isJson } from '../core/json';
import type { Json, JsonObject } from '../core/json';
import type { EdgeId, NodeId } from '../core/types';
import { maxTimestamp } from "../core/timestamps";
import { withKnowledgeContext } from "../../packages/pi-second-brain/lib/bridge.ts";

export type WorkflowModel = WorkflowModelRef;
export type WorkflowTool = AgentTool;
export type WorkflowRuntime = AgentRuntime;

export type IngestMutationDiagnostic = {
  intake_id: string;
  chunk_ids: ReadonlyArray<string>;
  tool_name: string;
  tool_call_id?: string;
  argument_keys: ReadonlyArray<string>;
  kind?: "article" | "entity";
  node_id?: string;
  field?: string;
  payload_hash: string;
  error: string;
};
export type WorkflowDependencies = {
  runtime: WorkflowRuntime;
  model: WorkflowModel;
  logger?: Logger;
  onIngestDiagnostic?: (diagnostic: IngestMutationDiagnostic) => void;
};

export type IngestBatch = {
  intakeId: string;
  leaseToken: string;
  attemptCount?: number;
  chunks: ReadonlyArray<{ id: string; chunkIndex: number; content: string; source: string; hints: ReadonlyArray<string>; capturedAt: string }>;
};
export type IngestOutcome = { clean: boolean; aborted: boolean; errors: ReadonlyArray<string>; retryable?: boolean; touchedArticleIds?: ReadonlyArray<string> };
export interface IngestWorkflow {
  run(batch: IngestBatch, signal?: AbortSignal): Promise<IngestOutcome>;
}
const ingestNames = ["memory_search", "memory_get_node", "memory_explore", "memory_store_node", "memory_store_edge", "memory_update_node"];
const readNames = ["memory_search", "memory_get_node", "memory_explore"];
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const ingestMutationTools = new Set(["memory_store_node", "memory_store_edge", "memory_update_node"]);
const dreamMutationTools = new Set(["memory_store_node", "memory_store_edge", "memory_update_node", "memory_merge_nodes", "memory_merge_edges", "memory_remove_edge", "memory_rename_edge_type"]);
/** The runtime refuses to execute a call whose arguments the output token limit truncated. Nothing mutated, so it is not a mutation failure. */
const refusedCallMarker = "was not executed: the response hit the output token limit";
function refusedCall(result: { structuredContent?: Json }): boolean {
  const value = result.structuredContent;
  return (typeof value === "string" ? value : JSON.stringify(value ?? "")).includes(refusedCallMarker);
}
const editableFields = new Set(["name", "type", "description", "content", "source", "summary"]);
/** The domain kind named by a node ID prefix. */
function kindFromId(id: string | undefined): "article" | "entity" | undefined {
  const kind = id?.split(":")[0];
  return kind === "article" || kind === "entity" ? kind : undefined;
}
function argumentsRecord(value: Json | undefined): JsonObject {
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return isJson(parsed) ? asJsonObject(parsed) ?? {} : {};
    } catch { return {}; }
  }
  return asJsonObject(value) ?? {};
}
function serializedArguments(value: unknown): string {
  try { return JSON.stringify(value) ?? String(value); }
  catch { return String(value); }
}
function diagnosticError(event: AgentEvent): string {
  const result = asJsonObject(event.result);
  const structured = result?.structuredContent ?? event.result ?? null;
  const details = asJsonObject(structured);
  const message = typeof details?.error === "string" ? details.error : "Tool execution failed";
  const normalized = message.replaceAll(/\\s+/g, " ").trim();
  return normalized.length > 240 ? `${normalized.slice(0, 240)}…` : normalized;
}
function mutationDiagnostic(batch: IngestBatch, event: AgentEvent, args: JsonObject): IngestMutationDiagnostic {
  const rawId = args.id ?? args.survivorId;
  const nodeId = typeof rawId === "string" && /^(article|entity):[a-zA-Z0-9_⟨⟩-]+$/.test(rawId) ? rawId : undefined;
  const kind = args.kind === "article" || args.kind === "entity" ? args.kind : kindFromId(nodeId);
  const field = typeof args.field === "string" && editableFields.has(args.field) ? args.field : undefined;
  const toolName = String(event.toolName);
  const callId = typeof event.toolCallId === "string" ? event.toolCallId : undefined;
  const payload = serializedArguments(args);
  return {
    intake_id: batch.intakeId,
    chunk_ids: batch.chunks.map(chunk => chunk.id),
    tool_name: toolName,
    ...(callId && { tool_call_id: callId }),
    argument_keys: Object.keys(args).sort(),
    ...(kind && { kind }),
    ...(nodeId && { node_id: nodeId }),
    ...(field && { field }),
    payload_hash: createHash("sha256").update(payload).digest("hex"),
    error: diagnosticError(event),
  };
}
function resultErrors(result: Awaited<ReturnType<WorkflowRuntime["run"]>>, mutationTools?: ReadonlySet<string>, tolerated?: (result: { structuredContent?: Json }) => boolean) {
  const toolErrors = result.toolResults.filter(t => t.isError && (!mutationTools || mutationTools.has(t.toolName)) && !tolerated?.(t));
  return [...toolErrors.map(t => JSON.stringify(t.structuredContent) ?? "Tool execution failed"), ...(!result.settled ? ["Run did not settle"] : [])];
}
function isNonRetryableIngestError(error: string): boolean {
  return /Field does not belong to node kind|Required node field is blank|Exact edit requires one match|Invalid tool parameters|Invalid storeNode input/.test(error);
}
function nonRetryableOutcome(errors: ReadonlyArray<string>): Pick<IngestOutcome, "retryable"> {
  return errors.some(isNonRetryableIngestError) ? { retryable: false } : {};
}
export function createIngestWorkflow(d: WorkflowDependencies, guidance: string): IngestWorkflow {
  const systemPrompt = `${ingestPrompt}\n\n${guidance}`;
  return { async run(batch, signal) {
    const diagnostics: Array<IngestMutationDiagnostic> = [];
    const pendingArguments = new Map<string, Json>();
    const touchedArticles = new Set<string>();
    const report = d.onIngestDiagnostic ?? errorReporter("Ingest mutation failed", d.logger);
    const onEvent = (event: AgentEvent) => {
      if (!ingestMutationTools.has(String(event.toolName))) {return;}
      const callId = typeof event.toolCallId === "string" ? event.toolCallId : undefined;
      if (event.type === "tool_execution_start") {
        if (callId) {pendingArguments.set(callId, event.args ?? null);}
        return;
      }
      if (event.type !== "tool_execution_end") {return;}
      if (!event.isError) {
        const id = asJsonObject(asJsonObject(event.result)?.structuredContent)?.id;
        if (typeof id === "string" && id.startsWith("article:")) {touchedArticles.add(id);}
        if (callId) {pendingArguments.delete(callId);}
        return;
      }
      const args = argumentsRecord(event.args ?? (callId ? pendingArguments.get(callId) : undefined));
      const diagnostic = mutationDiagnostic(batch, event, args);
      diagnostics.push(diagnostic);
      report(diagnostic);
      if (callId) {pendingArguments.delete(callId);}
    };
    try {
      if (signal?.aborted) {return { clean: false, aborted: true, errors: [] };}
      const freshnessAt = maxTimestamp(batch.chunks.map(chunk => chunk.capturedAt));
      const result = await withKnowledgeContext(freshnessAt ? { freshnessAt } : {}, () => d.runtime.run({ workflow: "ingest", model: d.model, systemPrompt, prompt: JSON.stringify({ ...batch, chunks: [...batch.chunks].sort((a,b) => a.chunkIndex-b.chunkIndex) }), toolNames: [...ingestNames], signal, onEvent }));
      // Ingest does not tolerate a refused call: the batch may be incomplete, so it retries.
      const errors = [...resultErrors(result, ingestMutationTools), ...diagnostics.map(diagnostic => `Ingest mutation failed: ${JSON.stringify(diagnostic)}`)];
      const aborted = result.aborted || !!signal?.aborted;
      const touchedArticleIds = [...touchedArticles];
      return { clean: !aborted && !errors.length, aborted, errors, ...nonRetryableOutcome(errors), ...(touchedArticleIds.length > 0 && { touchedArticleIds }) };
    } catch (error) {
      const errors = [errorText(error), ...diagnostics.map(diagnostic => `Ingest mutation failed: ${JSON.stringify(diagnostic)}`)];
      return { clean: false, aborted: !!signal?.aborted, errors, ...nonRetryableOutcome(errors) };
    }
  } };
}

export type RecallAnswer = {
  answer: string;
  nodeIds?: ReadonlyArray<NodeId>;
  edgeIds?: ReadonlyArray<EdgeId>;
  unprocessedIds?: ReadonlyArray<NodeId>;
};
export interface RecallWorkflow {
  run(question: string, signal?: AbortSignal, hints?: ReadonlyArray<string>): Promise<RecallAnswer>;
}
type RecallRunState = { answer?: RecallAnswer };
const answerSchema = Type.Object({
  answer: Type.String({ minLength: 1, description: "Final answer text for the user." }),
  nodeIds: Type.Optional(Type.Array(Type.String(), { description: "Cited article or entity IDs returned by this session's read-tool results." })),
  edgeIds: Type.Optional(Type.Array(Type.String(), { description: "Cited edge IDs returned by this session's read-tool results." })),
  unprocessedIds: Type.Optional(Type.Array(Type.String(), { description: "Cited raw evidence chunk IDs returned by this session's read-tool results." })),
}, { additionalProperties: false });
function citedId(value: unknown): string | undefined {
  if (!value || typeof value !== "object") {return undefined;}
  const id = (value as { id?: unknown }).id;
  return typeof id === "string" ? id : undefined;
}

export function createRecallWorkflow(d: WorkflowDependencies, guidance: string): RecallWorkflow {
  const systemPrompt = `${recallPrompt}\n\n${guidance}`;
  return { async run(question, signal, hints = []) {
    signal?.throwIfAborted();
    const state: RecallRunState = {};
    const nodes = new Set<string>(), edges = new Set<string>(), raw = new Set<string>();
    // Citable IDs are records a read returned, including embedded edge stubs.
    const collectEmbeddedEdges = (value: unknown) => {
      if (!isJson(value)) {return;}
      const record = asJsonObject(value);
      if (!record) {return;}
      for (const key of ["inbound", "outbound"] as const) {
        const embedded = record[key];
        if (Array.isArray(embedded)) {
          for (const item of embedded) {
            const id = citedId(item);
            if (id !== undefined) {
              edges.add(id);
            }
          }
        }
      }
    };
    const collect = (value: unknown) => {
      if (!isJson(value)) {return;}
      const record = asJsonObject(value);
      if (!record) {return;}
      for (const [key, set] of [["entities", nodes], ["articles", nodes], ["edges", edges], ["unprocessed", raw]] as const) {
        const listed = record[key];
        if (Array.isArray(listed)) {
          for (const item of listed) {
            const id = citedId(item);
            if (id !== undefined) {
              set.add(id);
            }
            if (key === "entities" || key === "articles") {
              collectEmbeddedEdges(item);
            }
          }
        }
      }
      const id = record.id;
      if (typeof id === "string" && /^(article|entity):/.test(id)) {
        nodes.add(id);
        collectEmbeddedEdges(record);
      }
    };
    const tools: Array<WorkflowTool> = [];
    const onEvent = (event: AgentEvent) => {
      if (event.type !== "tool_execution_end" || event.isError || typeof event.toolName !== "string" || !readNames.includes(event.toolName)) {return;}
      collect(asJsonObject(event.result)?.structuredContent);
    };
    tools.push({ name: "answerRecall", label: "Answer Recall",
      description: "Submit the final answer and any citation IDs. The workflow validates each citation against this session's read-tool results.",
      promptSnippet: "Submit the final recall answer with optional citation IDs.",
      promptGuidelines: [
        "After reading evidence, call answerRecall to submit the final answer.",
        "Use only IDs returned by memory_search, memory_get_node, or memory_explore in answerRecall citation arrays.",
        "When no evidence exists, omit citation arrays from answerRecall.",
      ],
      parameters: answerSchema, outputSchema: answerSchema, execute: async (args, executionSignal) => {
      signal?.throwIfAborted(); executionSignal.throwIfAborted();
      if (!Value.Check(answerSchema, args)) {throw new InvalidInputError("Invalid recall answer");}
      const answer = args as RecallAnswer;
      const nodeIds = answer.nodeIds ?? [], edgeIds = answer.edgeIds ?? [], unprocessedIds = answer.unprocessedIds ?? [];
      if (nodeIds.some(id => !nodes.has(id)) || edgeIds.some(id => !edges.has(id)) || unprocessedIds.some(id => !raw.has(id))) {throw new InvalidInputError("Unknown citation");}
      const normalized: RecallAnswer = {
        answer: answer.answer,
        ...(nodeIds.length > 0 && { nodeIds }),
        ...(edgeIds.length > 0 && { edgeIds }),
        ...(unprocessedIds.length > 0 && { unprocessedIds }),
      };
      state.answer = normalized;
      return { toolName: "answerRecall", structuredContent: normalized, stop: true };
    } });
    const followUpState = { requested: false };
    const result = await d.runtime.run({
      workflow: "recall",
      model: d.model,
      systemPrompt,
      prompt: JSON.stringify({ question, hints }),
      toolNames: [...readNames],
      customTools: tools,
      signal,
      onEvent,
      followUp: current => {
        if (followUpState.requested || state.answer || current.aborted || !current.settled) {return undefined;}
        followUpState.requested = true;
        return "Continue by calling answerRecall.";
      },
    });
    if (signal?.aborted || result.aborted || !result.settled || !state.answer) {throw new InvalidInputError("Recall did not return a validated answer");}
    return state.answer;
  } };
}

export type DreamNodeRecord = { id: string; kind?: string; name?: string; type?: string; description?: string; content?: string; summary?: string; source?: string; evidence?: ReadonlyArray<string>; freshnessAt?: string };
export type DreamPhaseResult = { aborted: boolean; errors: ReadonlyArray<string>; touchedNodeIds?: ReadonlyArray<NodeId> };
export interface DreamWorkflow {
  distill(articles: ReadonlyArray<DreamNodeRecord>, signal?: AbortSignal): Promise<DreamPhaseResult>;
  deduplicate(entities: ReadonlyArray<DreamNodeRecord>, signal?: AbortSignal): Promise<DreamPhaseResult>;
  connect(nodes: ReadonlyArray<DreamNodeRecord>, signal?: AbortSignal): Promise<DreamPhaseResult>;
}
export type DreamGuidance = { distill: string; deduplicate: string; connect: string };
export function createDreamWorkflow(d: WorkflowDependencies, guidance: DreamGuidance): DreamWorkflow {
  const distillationPrompt = `${distillPrompt}\n\n${guidance.distill}`;
  const deduplicationPrompt = `${dedupPrompt}\n\n${guidance.deduplicate}`;
  const connectionPrompt = `${connectPrompt}\n\n${guidance.connect}`;
  async function run(workflow: "distill" | "deduplicate" | "connect", payload: unknown, signal: AbortSignal | undefined, systemPrompt: string, names: ReadonlyArray<string>): Promise<DreamPhaseResult> {
    try {
      if (signal?.aborted) {return { aborted: true, errors: [] };}
      const result = await d.runtime.run({ workflow, model: d.model, systemPrompt, prompt: JSON.stringify(payload), toolNames: [...names], signal });
      const touched = new Set<string>();
      for (const tool of result.toolResults) {
        if (tool.isError) {continue;}
        const structured = asJsonObject(tool.structuredContent);
        const id = asJsonObject(structured?.survivor)?.id ?? structured?.id;
        if (typeof id === "string" && /^(article|entity):/.test(id)) {touched.add(id);}
      }
      return { aborted: result.aborted || !!signal?.aborted, errors: resultErrors(result, dreamMutationTools, refusedCall), touchedNodeIds: [...touched] };
    } catch (error) { return { aborted: !!signal?.aborted, errors: [errorText(error)] }; }
  }
  return {
    distill: (articles, signal) => run("distill", articles, signal, distillationPrompt, ["memory_search", "memory_get_node", "memory_explore", "memory_find_similar", "memory_get_evidence", "memory_store_node", "memory_update_node"]),
    deduplicate: (entities, signal) => run("deduplicate", entities, signal, deduplicationPrompt, ["memory_find_similar", "memory_get_node", "memory_explore", "memory_merge_nodes", "memory_merge_edges", "memory_update_node", "memory_remove_edge", "memory_rename_edge_type"]),
    connect: (nodes, signal) => run("connect", nodes, signal, connectionPrompt, ["memory_find_similar", "memory_suggest_edges", "memory_get_node", "memory_explore", "memory_store_edge", "memory_update_node"]),
  };
}
