import type {
  ClaimedBatch,
  EdgeId,
  EdgeRecord,
  IntakeChunkDraft,
  IntakeChunkRecord,
  IntakeQueueSnapshot,
  MemorySearchResult,
  NewEdge,
  NewNode,
  NodeFields,
  NodeId,
  NodeRecord,
  Timestamp,
} from "../core/types.ts";

/**
 * Domain-only transaction scope for composite graph mutations.
 *
 * The scope never exposes SurrealDB values. The storage implementation commits
 * all calls or rolls them back when the callback rejects.
 */
export type UnlinkedCooccurrenceCandidate = { fromId: NodeId; toId: NodeId; sharedArticleIds: ReadonlyArray<NodeId> };
export type MutationContext = { freshnessAt?: Timestamp };
export type ArticleDirectoryRequest = { query?: string; after?: NodeId; limit: number };
export type ArticleDirectoryEntry = Pick<NodeRecord, "id" | "summary"> & { preview: string };
export type ArticleDirectoryPage = { articles: ReadonlyArray<ArticleDirectoryEntry>; nextCursor?: NodeId };
export interface ArticleDirectoryStorage {
  listArticles(request: ArticleDirectoryRequest): Promise<ArticleDirectoryPage>;
}
export type EdgeUpdateFields = { context?: string; edge_type?: string; in?: NodeId; out?: NodeId; freshnessAt?: Timestamp; citationCount?: number; lastCitedAt?: Timestamp; accessCount?: number; lastAccessedAt?: Timestamp };

export interface StorageTransaction {
  createNode(input: NewNode, context?: MutationContext): Promise<NodeRecord>;
  getNode(id: NodeId): Promise<NodeRecord | undefined>;
  updateNodeFields(id: NodeId, fields: NodeFields, context?: MutationContext): Promise<NodeRecord | undefined>;
  deleteNode(id: NodeId): Promise<void>;
  /** Retargets entity links and carries legacy references before a node merge removes its losers. */
  redirectArticleReferences(survivorId: NodeId, loserIds: ReadonlyArray<NodeId>): Promise<void>;

  createEdge(input: NewEdge, context?: MutationContext): Promise<EdgeRecord>;
  getEdge(id: EdgeId): Promise<EdgeRecord | undefined>;
  deleteEdge(id: EdgeId): Promise<void>;
  updateEdgeFields(id: EdgeId, fields: EdgeUpdateFields): Promise<EdgeRecord | undefined>;
  getIncomingEdges(id: NodeId): Promise<ReadonlyArray<EdgeRecord>>;
  getOutgoingEdges(id: NodeId): Promise<ReadonlyArray<EdgeRecord>>;
  /** Edges touching any of the given nodes, in one pass over the relation tables. */
  getEdgesForNodes(ids: ReadonlyArray<NodeId>): Promise<ReadonlyArray<EdgeRecord>>;
  getEdgesByType(edgeType: string): Promise<ReadonlyArray<EdgeRecord>>;
  findEdges(from: NodeId, edgeType: string, to: NodeId): Promise<ReadonlyArray<EdgeRecord>>;
  createIntakeChunks(
    intakeId: string,
    chunks: ReadonlyArray<IntakeChunkDraft>,
    idempotencyKey?: string,
  ): Promise<number>;
}

export interface Storage {
  countNodes(): Promise<number>;
  selectDreamBatch(kind: "entity" | "all" | "article", limit: number): Promise<ReadonlyArray<NodeRecord>>;
  incrementDreamAge(nodeIds: ReadonlyArray<NodeId>): Promise<void>;
  /** Records citations for existing supported record IDs and returns the number updated. */
  recordCitations(ids: ReadonlyArray<string>, at: Timestamp): Promise<number>;
  /** Records one access for each existing supported record ID and returns the number updated. */
  recordAccess(ids: ReadonlyArray<string>, at: Timestamp): Promise<number>;
  withTransaction<T>(operation: (transaction: StorageTransaction) => Promise<T>): Promise<T>;
  init(): Promise<void>;
  close(): Promise<void>;

  createNode(input: NewNode, context?: MutationContext): Promise<NodeRecord>;
  getNode(id: NodeId): Promise<NodeRecord | undefined>;
  updateNodeFields(id: NodeId, fields: NodeFields, context?: MutationContext): Promise<NodeRecord | undefined>;
  deleteNode(id: NodeId): Promise<void>;

  createEdge(input: NewEdge, context?: MutationContext): Promise<EdgeRecord>;
  getEdge(id: EdgeId): Promise<EdgeRecord | undefined>;
  deleteEdge(id: EdgeId): Promise<void>;
  updateEdgeFields(id: EdgeId, fields: EdgeUpdateFields): Promise<EdgeRecord | undefined>;
  getIncomingEdges(id: NodeId): Promise<ReadonlyArray<EdgeRecord>>;
  getOutgoingEdges(id: NodeId): Promise<ReadonlyArray<EdgeRecord>>;
  getEdgesForNodes(ids: ReadonlyArray<NodeId>): Promise<ReadonlyArray<EdgeRecord>>;
  findEdges(from: NodeId, edgeType: string, to: NodeId): Promise<ReadonlyArray<EdgeRecord>>;

  searchCandidates(query: string, limit: number): Promise<MemorySearchResult>;
  findSimilarCandidates(id: NodeId, limit: number): Promise<ReadonlyArray<NodeRecord>>;
  getEdgesByType(edgeType: string): Promise<ReadonlyArray<EdgeRecord>>;
  findUnlinkedCooccurrenceCandidates(limit: number): Promise<ReadonlyArray<UnlinkedCooccurrenceCandidate>>;

  createIntakeChunks(
    intakeId: string,
    chunks: ReadonlyArray<IntakeChunkDraft>,
    idempotencyKey?: string,
  ): Promise<number>;
  claimIntakeBatch(
    workerId: string,
    maxChars: number,
    leaseSeconds: number,
  ): Promise<ClaimedBatch | undefined>;
  renewIntakeBatch(leaseToken: string, leaseSeconds: number): Promise<number>;
  /** Marks a clean batch processed instead of deleting it, and records batch chunk IDs as evidence on the touched articles. */
  completeIntakeBatch(leaseToken: string, articleIds?: ReadonlyArray<NodeId>): Promise<number>;
  releaseIntakeBatch(
    leaseToken: string,
    error: string,
    nextAttemptAt?: Timestamp,
  ): Promise<void>;
  getIntakeChunks(ids: ReadonlyArray<NodeId>): Promise<ReadonlyArray<IntakeChunkRecord>>;
  searchIntakeChunks(query: string, limit: number): Promise<ReadonlyArray<IntakeChunkRecord>>;
  setIntakePaused(intakeId: string, paused: boolean): Promise<number>;
  deleteIntake(intakeId: string): Promise<number>;
  intakeQueueSnapshot(): Promise<IntakeQueueSnapshot>;
}

export class StorageStub implements Storage {
  async countNodes(): Promise<number> { throw new Error("not implemented"); }
  async selectDreamBatch(_kind: "entity" | "all" | "article", _limit: number): Promise<ReadonlyArray<NodeRecord>> { throw new Error("not implemented"); }
  async incrementDreamAge(_nodeIds: ReadonlyArray<NodeId>): Promise<void> { throw new Error("not implemented"); }
  async recordCitations(_ids: ReadonlyArray<string>, _at: Timestamp): Promise<number> { throw new Error("not implemented"); }
  async recordAccess(_ids: ReadonlyArray<string>, _at: Timestamp): Promise<number> { throw new Error("not implemented"); }
  async updateEdgeFields(_id: EdgeId, _fields: EdgeUpdateFields): Promise<EdgeRecord | undefined> { throw new Error("not implemented"); }
  async getEdgesByType(_edgeType: string): Promise<ReadonlyArray<EdgeRecord>> {
    throw new Error("not implemented");
  }

  async findUnlinkedCooccurrenceCandidates(_limit: number): Promise<ReadonlyArray<UnlinkedCooccurrenceCandidate>> {
    throw new Error("not implemented");
  }

  async withTransaction<T>(
    _operation: (transaction: StorageTransaction) => Promise<T>,
  ): Promise<T> {
    throw new Error("not implemented");
  }

  async init(): Promise<void> {
    throw new Error("not implemented");
  }

  async close(): Promise<void> {
    throw new Error("not implemented");
  }

  async createNode(_input: NewNode, _context?: MutationContext): Promise<NodeRecord> {
    throw new Error("not implemented");
  }

  async getNode(_id: NodeId): Promise<NodeRecord | undefined> {
    throw new Error("not implemented");
  }

  async updateNodeFields(
    _id: NodeId,
    _fields: NodeFields,
    _context?: MutationContext,
  ): Promise<NodeRecord | undefined> {
    throw new Error("not implemented");
  }

  async deleteNode(_id: NodeId): Promise<void> {
    throw new Error("not implemented");
  }

  async createEdge(_input: NewEdge, _context?: MutationContext): Promise<EdgeRecord> {
    throw new Error("not implemented");
  }

  async getEdge(_id: EdgeId): Promise<EdgeRecord | undefined> {
    throw new Error("not implemented");
  }

  async deleteEdge(_id: EdgeId): Promise<void> {
    throw new Error("not implemented");
  }

  async getIncomingEdges(_id: NodeId): Promise<ReadonlyArray<EdgeRecord>> {
    throw new Error("not implemented");
  }

  async getOutgoingEdges(_id: NodeId): Promise<ReadonlyArray<EdgeRecord>> {
    throw new Error("not implemented");
  }

  async getEdgesForNodes(_ids: ReadonlyArray<NodeId>): Promise<ReadonlyArray<EdgeRecord>> {
    throw new Error("not implemented");
  }

  async findEdges(
    _from: NodeId,
    _edgeType: string,
    _to: NodeId,
  ): Promise<ReadonlyArray<EdgeRecord>> {
    throw new Error("not implemented");
  }

  async searchCandidates(_query: string, _limit: number): Promise<MemorySearchResult> {
    throw new Error("not implemented");
  }

  async findSimilarCandidates(
    _id: NodeId,
    _limit: number,
  ): Promise<ReadonlyArray<NodeRecord>> {
    throw new Error("not implemented");
  }

  async createIntakeChunks(
    _intakeId: string,
    _chunks: ReadonlyArray<IntakeChunkDraft>,
    _idempotencyKey?: string,
  ): Promise<number> {
    throw new Error("not implemented");
  }

  async claimIntakeBatch(
    _workerId: string,
    _maxChars: number,
    _leaseSeconds: number,
  ): Promise<ClaimedBatch | undefined> {
    throw new Error("not implemented");
  }

  async renewIntakeBatch(_leaseToken: string, _leaseSeconds: number): Promise<number> {
    throw new Error("not implemented");
  }

  async completeIntakeBatch(_leaseToken: string, _articleIds?: ReadonlyArray<NodeId>): Promise<number> {
    throw new Error("not implemented");
  }

  async releaseIntakeBatch(
    _leaseToken: string,
    _error: string,
    _nextAttemptAt?: Timestamp,
  ): Promise<void> {
    throw new Error("not implemented");
  }

  async getIntakeChunks(_ids: ReadonlyArray<NodeId>): Promise<ReadonlyArray<IntakeChunkRecord>> {
    throw new Error("not implemented");
  }

  async searchIntakeChunks(
    _query: string,
    _limit: number,
  ): Promise<ReadonlyArray<IntakeChunkRecord>> {
    throw new Error("not implemented");
  }

  async setIntakePaused(_intakeId: string, _paused: boolean): Promise<number> {
    throw new Error("not implemented");
  }

  async deleteIntake(_intakeId: string): Promise<number> {
    throw new Error("not implemented");
  }

  async intakeQueueSnapshot(): Promise<IntakeQueueSnapshot> {
    throw new Error("not implemented");
  }
}

export { StorageStub as StubStorage };
