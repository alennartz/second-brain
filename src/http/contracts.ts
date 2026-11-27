import { errorReporter } from "../core/logger";
import type { Logger } from "../core/logger";
import type { EdgeRecord, IntakeChunkRecord, IntakeQueueSnapshot, NodeRecord, Timestamp } from "../core/types";
import type { NodeView, UnprocessedView } from "../../packages/pi-second-brain/lib/graph.ts";

export type IntakeBody = { text: string; hints?: Array<string>; source?: string; captured_at: string };
export type RecallBody = { question: string; hints?: Array<string> };

/** A graph node as the wire carries it: stored fields and the access counters, with timestamps named in snake case. */
export type NodeProjection = Pick<NodeRecord, "id" | "table" | "content" | "source" | "summary" | "name" | "type" | "description" | "evidence"> & {
  dream_age?: NonNullable<NodeRecord["dreamAge"]>;
  created_at?: NonNullable<NodeRecord["createdAt"]>;
  updated_at?: NonNullable<NodeRecord["updatedAt"]>;
  freshness_at?: NonNullable<NodeRecord["freshnessAt"]>;
  citation_count?: NonNullable<NodeRecord["citationCount"]>;
  last_cited_at?: NonNullable<NodeRecord["lastCitedAt"]>;
  access_count?: NonNullable<NodeRecord["accessCount"]>;
  last_accessed_at?: NonNullable<NodeRecord["lastAccessedAt"]>;
};
/** A relationship as the wire carries it; `table` repeats the type prefix of the ID. */
export type EdgeProjection = Pick<EdgeRecord, "id" | "from" | "to" | "context" | "count" | "createdAt" | "updatedAt"> & {
  table: string;
  freshness_at?: NonNullable<EdgeRecord["freshnessAt"]>;
  citation_count?: NonNullable<EdgeRecord["citationCount"]>;
  last_cited_at?: NonNullable<EdgeRecord["lastCitedAt"]>;
  access_count?: NonNullable<EdgeRecord["accessCount"]>;
  last_accessed_at?: NonNullable<EdgeRecord["lastAccessedAt"]>;
};
/** Source evidence as recall returns it: the stored chunk fields without queue and lease state. */
export type ChunkProjection = Pick<IntakeChunkRecord, "id" | "intake_id" | "chunk_index" | "total_chunks" | "content" | "source" | "hints"> & {
  created_at?: NonNullable<IntakeChunkRecord["created_at"]>;
  captured_at?: NonNullable<IntakeChunkRecord["captured_at"]>;
  citation_count?: NonNullable<IntakeChunkRecord["citation_count"]>;
  last_cited_at?: NonNullable<IntakeChunkRecord["last_cited_at"]>;
  access_count?: NonNullable<IntakeChunkRecord["access_count"]>;
  last_accessed_at?: NonNullable<IntakeChunkRecord["last_accessed_at"]>;
  unprocessed: true;
};
export type Context = {
  nodes: Array<NodeProjection>;
  edges: Array<EdgeProjection>;
  unprocessed: Array<ChunkProjection>;
};
export type RecallResponse = { answer: string; context: Context | null };
export type SearchResponse = {
  nodes: Array<NodeView>;
  unprocessed: Array<UnprocessedView>;
};
export type ArticlesQuery = { query?: string; after?: string; limit?: number };
export type ArticlesResponse = {
  articles: Array<{ id: string; summary?: string; preview: string }>;
  next_cursor?: string;
};
export type GraphConnection = { edge: EdgeProjection; node: NodeProjection };
export type GraphResponse = {
  node: NodeProjection;
  connections: Array<GraphConnection>;
};
export type RefreshResult =
  | { id: string; status: "found"; node: NodeProjection; connections: Array<GraphConnection> }
  | { id: string; status: "missing" };
export type RefreshResponse = { results: Array<RefreshResult> };
export type DreamJob = {
  job_id: string;
  status: "pending" | "running" | "complete" | "failed";
  error: string | null;
};
export type PipelineSnapshot = IntakeQueueSnapshot;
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
  listArticles(request: ArticlesQuery): Promise<ArticlesResponse>;
  refreshGraph(ids: ReadonlyArray<string>): Promise<RefreshResponse>;
}
export interface RecallEvidenceStore {
  getNode(id: string): Promise<NodeProjection | undefined>;
  getEdge(id: string): Promise<EdgeProjection | undefined>;
  getUnprocessed(id: string): Promise<ChunkProjection | undefined>;
  recordCitations(ids: ReadonlyArray<string>, at: Timestamp): Promise<number>;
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
async function resolveCitations<T>(ids: ReadonlyArray<string>, read: (id: string) => Promise<T | undefined>): Promise<{ records: Array<T>; missing: boolean }> {
  const records: Array<T | undefined> = await Promise.all(ids.map(id => read(id)));
  return {
    records: records.filter((record): record is T => record !== undefined),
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
