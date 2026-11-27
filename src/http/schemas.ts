import { Type } from '@sinclair/typebox';
import type { TUnsafe } from '@sinclair/typebox';
import { t } from "elysia";
import type { ArticlesQuery, ArticlesResponse, DreamJob, GraphResponse, IntakeBody, PipelineSnapshot, RecallBody, RecallResponse, RefreshResponse, SearchResponse } from "./contracts";
import { timestampPattern } from "../core/timestamps";

export interface HttpSchemas {
  ingestBody: TUnsafe<IntakeBody>;
  ingestHeaders: TUnsafe<{ "idempotency-key"?: string }>;
  ingestResponse: TUnsafe<{ chunks_stored: number }>;
  recallBody: TUnsafe<RecallBody>;
  recallResponse: TUnsafe<RecallResponse>;
  searchBody: TUnsafe<{ query: string; limit?: number }>;
  searchResponse: TUnsafe<SearchResponse>;
  articlesQuery: TUnsafe<ArticlesQuery>;
  articlesResponse: TUnsafe<ArticlesResponse>;
  graphParams: TUnsafe<{ record_id: string }>;
  graphResponse: TUnsafe<GraphResponse>;
  refreshBody: TUnsafe<{ ids: Array<string> }>;
  refreshResponse: TUnsafe<RefreshResponse>;
  intakeParams: TUnsafe<{ intake_id: string }>;
  intakeResponse: TUnsafe<{ intake_id: string }>;
  discardResponse: TUnsafe<{ intake_id: string; chunks_discarded: number }>;
  dreamParams: TUnsafe<{ job_id: string }>;
  dreamResponse: TUnsafe<DreamJob>;
  pipelineResponse: TUnsafe<PipelineSnapshot>;
  healthResponse: TUnsafe<{ status: "ok" }>;
}

export function createHttpSchemas(): HttpSchemas {
  const count = Type.Integer({ minimum: 0 });
  const nullableTime = Type.Union([Type.String(), Type.Null()]);
  const optionalCount = Type.Optional(count);
  const optionalText = Type.Optional(Type.String());
  const nodeTable = Type.Union([Type.Literal("article"), Type.Literal("entity")]);
  const nodeProjection = Type.Object({
    id: Type.String({ minLength: 1 }),
    table: Type.Optional(nodeTable),
    content: optionalText,
    source: optionalText,
    summary: optionalText,
    name: optionalText,
    type: optionalText,
    description: optionalText,
    evidence: Type.Optional(Type.Array(Type.String())),
    dream_age: Type.Optional(Type.Integer()),
    created_at: optionalText,
    updated_at: optionalText,
    freshness_at: optionalText,
    citation_count: optionalCount,
    last_cited_at: optionalText,
    access_count: optionalCount,
    last_accessed_at: optionalText,
  });
  const edgeProjection = Type.Object({
    id: Type.String({ minLength: 1 }),
    from: Type.String({ minLength: 1 }),
    to: Type.String({ minLength: 1 }),
    table: Type.String({ minLength: 1 }),
    context: optionalText,
    count: Type.Optional(Type.Integer({ minimum: 1 })),
    createdAt: optionalText,
    updatedAt: optionalText,
    freshness_at: optionalText,
    citation_count: optionalCount,
    last_cited_at: optionalText,
    access_count: optionalCount,
    last_accessed_at: optionalText,
  });
  const chunkProjection = Type.Object({
    id: Type.String({ minLength: 1 }),
    intake_id: Type.String(),
    chunk_index: Type.Integer(),
    total_chunks: Type.Integer(),
    content: Type.String(),
    source: Type.String(),
    hints: Type.Array(Type.String()),
    created_at: optionalText,
    captured_at: optionalText,
    citation_count: optionalCount,
    last_cited_at: optionalText,
    access_count: optionalCount,
    last_accessed_at: optionalText,
    unprocessed: Type.Literal(true),
  });
  const embeddedEdge = Type.Object({
    id: Type.String({ minLength: 1 }),
    other: Type.String({ minLength: 1 }),
    edgeType: Type.String({ minLength: 1 }),
    accessCount: optionalCount,
    lastAccessedAt: optionalText,
  });
  const searchNode = Type.Object({
    id: Type.String({ minLength: 1 }),
    content: optionalText,
    summary: optionalText,
    evidence: Type.Optional(Type.Array(Type.String())),
    name: optionalText,
    type: optionalText,
    description: optionalText,
    freshnessAt: optionalText,
    citationCount: optionalCount,
    lastCitedAt: optionalText,
    accessCount: optionalCount,
    lastAccessedAt: optionalText,
    inbound: Type.Array(embeddedEdge),
    outbound: Type.Array(embeddedEdge),
  });
  const searchChunk = Type.Object({
    id: Type.String({ minLength: 1 }),
    intake_id: Type.String(),
    chunk_index: Type.Integer(),
    total_chunks: Type.Integer(),
    content: Type.String(),
    source: Type.String(),
    hints: Type.Array(Type.String()),
    created_at: optionalText,
    captured_at: optionalText,
    citation_count: optionalCount,
    last_cited_at: optionalText,
    access_count: optionalCount,
    last_accessed_at: optionalText,
  });
  const connection = Type.Object({ edge: edgeProjection, node: nodeProjection });
  const stuckIntake = Type.Object({
    intake_id: Type.String(),
    state: Type.Union([Type.Literal("ready"), Type.Literal("leased"), Type.Literal("retry_wait"), Type.Literal("paused"), Type.Literal("processed")]),
    attempt_count: Type.Integer(),
    last_error: Type.Union([Type.String(), Type.Null()]),
    since: Type.String(),
  });
  const queueError = Type.Object({ intake_id: Type.String(), error: Type.String(), at: Type.String() });
  return {
    ingestBody: Type.Object({ text: Type.String(), hints: Type.Optional(Type.Array(Type.String())), source: Type.Optional(Type.String()), captured_at: Type.String({ pattern: timestampPattern }) }),
    ingestHeaders: Type.Object({ "idempotency-key": Type.Optional(Type.String()) }),
    ingestResponse: Type.Object({ chunks_stored: count }),
    recallBody: Type.Object({ question: Type.String(), hints: Type.Optional(Type.Array(Type.String())) }),
    recallResponse: Type.Object({ answer: Type.String(), context: Type.Union([Type.Null(), Type.Object({ nodes: Type.Array(nodeProjection), edges: Type.Array(edgeProjection), unprocessed: Type.Array(chunkProjection) })]) }),
    searchBody: Type.Object({ query: Type.String({ minLength: 1 }), limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })) }),
    searchResponse: Type.Object({ nodes: Type.Array(searchNode), unprocessed: Type.Array(searchChunk) }),
    articlesQuery: Type.Object({
      query: optionalText,
      after: Type.Optional(Type.String({ minLength: 1 })),
      limit: Type.Optional(t.Integer({ minimum: 1, maximum: 100 })),
    }),
    articlesResponse: Type.Object({
      articles: Type.Array(Type.Object({
        id: Type.String({ minLength: 1 }),
        summary: optionalText,
        preview: Type.String(),
      }, { additionalProperties: false })),
      next_cursor: optionalText,
    }, { additionalProperties: false }),
    graphParams: Type.Object({ record_id: Type.String({ minLength: 1 }) }),
    graphResponse: Type.Object({ node: nodeProjection, connections: Type.Array(connection) }),
    refreshBody: Type.Object({ ids: Type.Array(Type.String({ minLength: 1 }), { maxItems: 200 }) }),
    refreshResponse: Type.Object({ results: Type.Array(Type.Union([
      Type.Object({ id: Type.String({ minLength: 1 }), status: Type.Literal("found"), node: nodeProjection, connections: Type.Array(connection) }),
      Type.Object({ id: Type.String({ minLength: 1 }), status: Type.Literal("missing") }),
    ])) }),
    intakeParams: Type.Object({ intake_id: Type.String({ minLength: 1 }) }),
    intakeResponse: Type.Object({ intake_id: Type.String({ minLength: 1 }) }),
    discardResponse: Type.Object({ intake_id: Type.String(), chunks_discarded: count }),
    dreamParams: Type.Object({ job_id: Type.String({ minLength: 1 }) }),
    dreamResponse: Type.Object({ job_id: Type.String(), status: Type.Union([Type.Literal("pending"), Type.Literal("running"), Type.Literal("complete"), Type.Literal("failed")]), error: Type.Union([Type.String(), Type.Null()]) }),
    pipelineResponse: Type.Object({ ready: count, leased: count, retry_wait: count, paused: count, processed: count, oldest_ready_at: nullableTime, oldest_retry_at: nullableTime, worker_count: count, active_leases: count, stuck_intakes: Type.Array(stuckIntake), recent_errors: Type.Array(queueError) }),
    healthResponse: Type.Object({ status: Type.Literal("ok") }),
  } satisfies HttpSchemas;
}
