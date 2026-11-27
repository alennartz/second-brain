export type NodeId = string;
export type EdgeId = string;
export type Timestamp = string;

export class InvalidInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidInputError";
  }
}

export type NodeKind = "article" | "entity";

export interface NodeFields {
  content?: string;
  source?: string;
  summary?: string;
  name?: string;
  type?: string;
  description?: string;
  dreamAge?: number;
  /** System-maintained citation metadata; not editable through memory_update_node. */
  citationCount?: number;
  lastCitedAt?: Timestamp;
  /** System-maintained access metadata; not editable through memory_update_node. */
  accessCount?: number;
  lastAccessedAt?: Timestamp;
  /** Document chunk IDs this article was organized from. Recorded by the pipeline, not agent-editable. */
  evidence?: ReadonlyArray<string>;
}

export type NewNode =
  | {
      kind: "entity";
      name: string;
      type: string;
      description?: string;
    }
  | {
      kind: "article";
      content: string;
      source?: string;
      summary?: string;
    };

export interface NodeRecord extends NodeFields {
  id: NodeId;
  /** The persisted SurrealDB table name, when returned by storage. */
  table?: NodeKind;
  /** The domain kind, when a caller prefers a discriminant over table. */
  kind?: NodeKind;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  freshnessAt?: Timestamp;
}

export interface NewEdge {
  fromId: NodeId;
  edgeType: string;
  toId: NodeId;
  context?: string;
}

export interface EdgeRecord {
  id: EdgeId;
  from: NodeId;
  to: NodeId;
  /** Canonical edge type. Storage may also expose this as `table`. */
  edgeType: string;
  /** Inline occurrences of the entity in the article, for references only. */
  count?: number;
  table?: string;
  context?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  freshnessAt?: Timestamp;
  citationCount?: number;
  lastCitedAt?: Timestamp;
  accessCount?: number;
  lastAccessedAt?: Timestamp;
}

export interface RankedSearchCandidates {
  bm25: ReadonlyArray<NodeRecord>;
  vector: ReadonlyArray<NodeRecord>;
}

export interface MemorySearchCandidates {
  article: RankedSearchCandidates;
  entity: RankedSearchCandidates;
  intake_chunk: RankedSearchCandidates;
}

export interface UnprocessedEvidence {
  id: NodeId;
  intake_id: string;
  chunk_index: number;
  total_chunks: number;
  content: string;
  source: string;
  hints: ReadonlyArray<string>;
  created_at?: Timestamp;
  captured_at?: Timestamp;
  citation_count?: number;
  last_cited_at?: Timestamp;
  access_count?: number;
  last_accessed_at?: Timestamp;
}

export interface MemorySearchResult {
  nodes: ReadonlyArray<NodeRecord>;
  unprocessed: ReadonlyArray<UnprocessedEvidence>;
}

export interface IntakeChunkDraft {
  chunk_index: number;
  total_chunks: number;
  content: string;
  source?: string;
  hints?: ReadonlyArray<string>;
  captured_at?: Timestamp;
}

export type IntakeChunkState = "ready" | "leased" | "retry_wait" | "paused" | "processed";

export interface IntakeChunkRecord {
  id: NodeId;
  intake_id: string;
  chunk_index: number;
  total_chunks: number;
  content: string;
  source: string;
  hints: ReadonlyArray<string>;
  state: IntakeChunkState;
  attempt_count: number;
  next_attempt_at: Timestamp | null;
  lease_token: string | null;
  lease_expires_at: Timestamp | null;
  last_error: string | null;
  idempotency_key: string | null;
  created_at: Timestamp | null;
  updated_at: Timestamp | null;
  captured_at: Timestamp | null;
  citation_count?: number;
  last_cited_at?: Timestamp;
  access_count?: number;
  last_accessed_at?: Timestamp;
}

export interface ClaimedBatch {
  lease_token: string;
  intake_id: string;
  chunks: ReadonlyArray<IntakeChunkRecord>;
}

/** One stalled intake document as the queue snapshot reports it. */
export interface StuckIntake {
  intake_id: string;
  state: IntakeChunkState;
  attempt_count: number;
  last_error: string | null;
  since: Timestamp;
}

/** The latest staged failure of one intake document as the queue snapshot reports it. */
export interface IntakeQueueError {
  intake_id: string;
  error: string;
  at: Timestamp;
}

export interface IntakeQueueSnapshot {
  ready: number;
  leased: number;
  retry_wait: number;
  paused: number;
  processed: number;
  oldest_ready_at: Timestamp | null;
  oldest_retry_at: Timestamp | null;
  worker_count: number;
  active_leases: number;
  stuck_intakes: ReadonlyArray<StuckIntake>;
  recent_errors: ReadonlyArray<IntakeQueueError>;
}
