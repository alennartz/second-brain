import { errorReporter } from "../core/logger";
import type { Logger } from "../core/logger";

export type IntakeBody = { text: string; hints?: Array<string>; source?: string; captured_at: string };
export type RecallBody = { question: string; hints?: Array<string> };
export type Context = {
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
  unprocessed: Array<Record<string, unknown>>;
};
export type RecallResponse = { answer: string; context: Context | null };
export type NodeProjection = Record<string, unknown>;
export type ChunkProjection = Record<string, unknown>;
export type SearchResponse = {
  nodes: Array<NodeProjection>;
  unprocessed: Array<ChunkProjection>;
};
export type GraphConnection = { edge: Record<string, unknown>; node: Record<string, unknown> };
export type GraphResponse = {
  node: Record<string, unknown>;
  connections: Array<GraphConnection>;
};
export type RefreshResult =
  | { id: string; status: "found"; node: Record<string, unknown>; connections: Array<GraphConnection> }
  | { id: string; status: "missing" };
export type RefreshResponse = { results: Array<RefreshResult> };
export type DreamJob = {
  job_id: string;
  status: "pending" | "running" | "complete" | "failed";
  error: string | null;
};
export type PipelineSnapshot = {
  ready: number;
  leased: number;
  retry_wait: number;
  paused: number;
  processed: number;
  oldest_ready_at: string | null;
  oldest_retry_at: string | null;
  worker_count: number;
  active_leases: number;
  stuck_intakes: Array<Record<string, unknown>>;
  recent_errors: Array<Record<string, unknown>>;
};
export interface HttpApplication {
  enqueue(request: IntakeBody & { idempotency_key?: string }): Promise<{ chunks_stored: number }>;
  pipelineSnapshot(): Promise<PipelineSnapshot>;
  pause(intakeId: string): Promise<number>;
  resume(intakeId: string): Promise<number>;
  discard(intakeId: string): Promise<number>;
  startDream(): Promise<DreamJob>;
  getDreamJob(jobId: string): Promise<DreamJob | undefined>;
  beginShutdown?(): void;
  waitForDreamJobs?(): Promise<void>;
  recall(request: RecallBody): Promise<RecallResponse>;
  getGraph(recordId: string): Promise<GraphResponse | undefined>;
  search(request: { query: string; limit?: number }): Promise<SearchResponse>;
  refreshGraph(ids: ReadonlyArray<string>): Promise<RefreshResponse>;
}
export interface RecallEvidenceStore {
  getNode(id: string): Promise<Record<string, unknown> | undefined>;
  getEdge(id: string): Promise<Record<string, unknown> | undefined>;
  getUnprocessed(id: string): Promise<Record<string, unknown> | undefined>;
  recordCitations(ids: ReadonlyArray<string>, at: string): Promise<number>;
}
export interface RecallAnswerSource {
  run(question: string, signal?: AbortSignal, hints?: ReadonlyArray<string>): Promise<{
    answer: string;
    nodeIds?: ReadonlyArray<string>; edgeIds?: ReadonlyArray<string>; unprocessedIds?: ReadonlyArray<string>;
  }>;
}
export type RecallServiceOptions = {
  clock?: () => Date;
  logger?: Logger;
  onCitationError?: (error: unknown) => void;
};
export interface RecallService {
  recall(request: RecallBody): Promise<RecallResponse>;
}
async function resolveCitations(ids: ReadonlyArray<string>, read: (id: string) => Promise<Record<string, unknown> | undefined>) {
  const records = await Promise.all(ids.map(id => read(id)));
  return {
    records: records.filter((record): record is Record<string, unknown> => record !== undefined),
    missing: records.some(record => record === undefined),
  };
}

export function createRecallService(
  workflow: RecallAnswerSource,
  storage: RecallEvidenceStore,
  options: RecallServiceOptions = {},
): RecallService {
  const clock = options.clock ?? (() => new Date());
  const onCitationError = options.onCitationError ?? errorReporter("Recall citation counters could not be saved", options.logger);
  return { async recall(request) {
    const result = await workflow.run(request.question, undefined, request.hints);
    const nodeIds = result.nodeIds ?? [], edgeIds = result.edgeIds ?? [], unprocessedIds = result.unprocessedIds ?? [];
    const citationIds = [...new Set([...nodeIds, ...edgeIds, ...unprocessedIds])];
    if (citationIds.length) {
      try {
        await storage.recordCitations(citationIds, clock().toISOString());
      } catch (error) {
        onCitationError(error);
      }
    }
    if (!nodeIds.length && !edgeIds.length && !unprocessedIds.length) {return { answer: result.answer, context: null };}
    const [nodes, edges, unprocessed] = await Promise.all([
      resolveCitations(nodeIds, id => storage.getNode(id)),
      resolveCitations(edgeIds, id => storage.getEdge(id)),
      resolveCitations(unprocessedIds, id => storage.getUnprocessed(id)),
    ]);
    if (nodes.missing || edges.missing || unprocessed.missing) {return { answer: result.answer, context: null };}
    return { answer: result.answer, context: { nodes: nodes.records, edges: edges.records, unprocessed: unprocessed.records } };
  } };
}
export type HttpFailureKind = "unavailable" | "invalid" | "conflict" | "upstream";
export class HttpApplicationError extends Error {
  constructor(public readonly kind: HttpFailureKind, message: string) {
    super(message);
    this.name = "HttpApplicationError";
  }
}
