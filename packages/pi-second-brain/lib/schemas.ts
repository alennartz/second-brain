import { Type, type Static } from "@sinclair/typebox";

const nodeId = Type.String({ pattern: "^(note|entity):([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Canonical node ID with a note: or entity: prefix. Record keys with special characters wrap in balanced angle brackets." });
const edgeId = Type.String({ pattern: "^[a-z_][a-z0-9_]*:([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Canonical edge ID with a type prefix." });
const text = Type.String({ minLength: 1 });
const edgeType = Type.String({ pattern: "^[a-z_][a-z0-9_]*$", description: "Relationship type: lowercase letters and underscores." });
const limit = Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description: "Maximum results to return." }));

export const nodeFieldsSchema = Type.Object({
  name: Type.Optional(Type.String({ description: "Survivor entity name." })),
  type: Type.Optional(Type.String({ description: "Survivor entity category." })),
  description: Type.Optional(Type.String({ description: "Survivor entity description." })),
  content: Type.Optional(Type.String({ description: "Survivor note text." })),
  source: Type.Optional(Type.String({ description: "Survivor note origin." })),
  summary: Type.Optional(Type.String({ description: "Survivor note digest." })),
}, { additionalProperties: false, description: "Optional field updates applied to the surviving node." });

const embeddedEdgeSchema = Type.Object({
  id: edgeId,
  other: nodeId,
  edgeType,
  accessCount: Type.Optional(Type.Integer({ minimum: 0, description: "Number of explicit record fetches recorded for this edge." })),
  lastAccessedAt: Type.Optional(Type.String({ description: "Time when the edge was last fetched (RFC 3339)." })),
}, { additionalProperties: false, description: "One edge of the node, reduced to the relationship and the far endpoint." });

export const entityRecordSchema = Type.Object({
  id: nodeId,
  name: Type.Optional(Type.String({ description: "Entity name." })),
  type: Type.Optional(Type.String({ description: "Entity category." })),
  description: Type.Optional(Type.String({ description: "Entity description." })),
  inbound: Type.Array(embeddedEdgeSchema, { description: "Edges pointing at this node; other is the source node." }),
  outbound: Type.Array(embeddedEdgeSchema, { description: "Edges this node points at; other is the target node." }),
  freshnessAt: Type.Optional(Type.String({ description: "Recency signal for the information carried by the node: latest capture time where known, creation time as fallback (RFC 3339)." })),
  citationCount: Type.Optional(Type.Integer({ minimum: 0, description: "Number of citation declarations recorded for this node." })),
  lastCitedAt: Type.Optional(Type.String({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  accessCount: Type.Optional(Type.Integer({ minimum: 0, description: "Number of explicit record fetches recorded for this node." })),
  lastAccessedAt: Type.Optional(Type.String({ description: "Time when the node was last fetched (RFC 3339)." })),
});

export const noteRecordSchema = Type.Object({
  id: nodeId,
  content: Type.Optional(Type.String({ description: "Note text." })),
  summary: Type.Optional(Type.String({ description: "Agent-written digest of the note's facts." })),
  evidence: Type.Optional(Type.Array(Type.String({ pattern: "^intake_chunk:", description: "Document chunk ID this note was organized from." }), { description: "Document chunks the pipeline recorded as this note's raw source." })),
  inbound: Type.Array(embeddedEdgeSchema, { description: "Edges pointing at this node; other is the source node." }),
  outbound: Type.Array(embeddedEdgeSchema, { description: "Edges this node points at; other is the target node." }),
  freshnessAt: Type.Optional(Type.String({ description: "Recency signal for the information carried by the node: latest capture time where known, creation time as fallback (RFC 3339)." })),
  citationCount: Type.Optional(Type.Integer({ minimum: 0, description: "Number of citation declarations recorded for this node." })),
  lastCitedAt: Type.Optional(Type.String({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  accessCount: Type.Optional(Type.Integer({ minimum: 0, description: "Number of explicit record fetches recorded for this node." })),
  lastAccessedAt: Type.Optional(Type.String({ description: "Time when the node was last fetched (RFC 3339)." })),
});

export const nodeSchema = Type.Union([entityRecordSchema, noteRecordSchema]);
export const edgeSchema = Type.Object({
  id: edgeId,
  from: nodeId,
  to: nodeId,
  edgeType,
  context: Type.Optional(Type.String({ description: "Optional context recorded on the relationship." })),
  freshnessAt: Type.Optional(Type.String({ description: "Recency signal for the relationship: latest capture time where known, creation time as fallback (RFC 3339)." })),
  citationCount: Type.Optional(Type.Integer({ minimum: 0, description: "Number of citation declarations recorded for this edge." })),
  lastCitedAt: Type.Optional(Type.String({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  accessCount: Type.Optional(Type.Integer({ minimum: 0, description: "Number of explicit record fetches recorded for this edge." })),
  lastAccessedAt: Type.Optional(Type.String({ description: "Time when the edge was last fetched (RFC 3339)." })),
});

const graph = Type.Object({ entities: Type.Array(entityRecordSchema), notes: Type.Array(noteRecordSchema), edges: Type.Array(edgeSchema, { description: "Full records for every edge touching a returned node, including edges whose other endpoint lies outside the result." }) });
const raw = Type.Object({
  id: Type.String({ description: "Document chunk ID with an intake_chunk: prefix." }),
  intake_id: Type.String({ description: "Intake document this chunk belongs to." }),
  chunk_index: Type.Integer({ description: "Zero-based position of the chunk within its intake document." }),
  total_chunks: Type.Integer({ description: "Number of chunks in the intake document." }),
  content: Type.String({ description: "Chunk source text." }),
  source: Type.String({ description: "Chunk origin label from capture." }),
  hints: Type.Array(Type.String(), { description: "Optional hints supplied at capture." }),
  created_at: Type.Optional(Type.String({ description: "Chunk staging time (RFC 3339)." })),
  captured_at: Type.Optional(Type.String({ description: "Client-supplied capture time with UTC offset; describes recording time, not event time (RFC 3339)." })),
  citation_count: Type.Optional(Type.Integer({ minimum: 0, description: "Number of citation declarations recorded for this document chunk." })),
  last_cited_at: Type.Optional(Type.String({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  access_count: Type.Optional(Type.Integer({ minimum: 0, description: "Number of explicit record fetches recorded for this document chunk." })),
  last_accessed_at: Type.Optional(Type.String({ description: "Time when the document chunk was last fetched (RFC 3339)." })),
});

export const storeNodeInput = Type.Union([
  Type.Object({ kind: Type.Literal("entity", { description: "Node kind selector." }), name: Type.String({ minLength: 1, description: "Entity name." }), type: Type.String({ minLength: 1, description: "Entity category." }), description: Type.Optional(Type.String({ description: "Optional entity description." })) }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal("note", { description: "Node kind selector." }), content: Type.String({ minLength: 1, description: "Note text." }), source: Type.Optional(Type.String({ description: "Optional note origin." })), summary: Type.Optional(Type.String({ description: "Optional note digest." })) }, { additionalProperties: false }),
]);
export type StoreNodeInput = Static<typeof storeNodeInput>;
export const storeNodeOutput = nodeSchema;

export const storeEdgeInput = Type.Object({ fromId: nodeId, toId: nodeId, edgeType, context: Type.Optional(Type.String({ description: "Optional context recorded on the relationship." })) }, { additionalProperties: false });
export const storeEdgeOutput = Type.Union([
  Type.Object({ status: Type.Literal("created", { description: "The edge was stored." }), edge: edgeSchema }),
  Type.Object({ status: Type.Literal("skipped", { description: "No edge was stored; see reason." }), reason: Type.Union([Type.Literal("self-edge"), Type.Literal("duplicate")], { description: "Why the edge was skipped." }), edge: Type.Optional(edgeSchema) }),
]);

export const updateNodeInput = Type.Object({
  id: nodeId,
  field: Type.Union([
    Type.Literal("name", { description: "Entity name. Use only for entity nodes." }),
    Type.Literal("type", { description: "Entity category. Use only for entity nodes." }),
    Type.Literal("description", { description: "Entity description. Use only for entity nodes." }),
    Type.Literal("content", { description: "Note text. Use only for note nodes." }),
    Type.Literal("source", { description: "Note origin. Use only for note nodes." }),
    Type.Literal("summary", { description: "Note digest. Use only for note nodes." }),
  ], { description: "Node field to edit. Read the node first and choose a field allowed by its kind." }),
  oldText: Type.String({ minLength: 1, description: "Existing text to replace; must match exactly once." }),
  newText: Type.String({ description: "Replacement text." }),
}, { additionalProperties: false });
export const updateNodeOutput = nodeSchema;

export const searchMemoryInput = Type.Object({ query: Type.String({ minLength: 1, description: "Text to search for." }), limit }, { additionalProperties: false });
export const searchMemoryOutput = Type.Object({ entities: Type.Array(entityRecordSchema), notes: Type.Array(noteRecordSchema), unprocessed: Type.Array(raw), edges: Type.Array(edgeSchema, { description: "Full records for every edge touching a returned node, including edges whose other endpoint lies outside the result." }) });

export const getNodeInput = Type.Object({ id: nodeId }, { additionalProperties: false });
export const getNodeOutput = Type.Union([nodeSchema, Type.Null()]);

export const chunkId = Type.String({ pattern: "^intake_chunk:([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Document chunk ID with an intake_chunk: prefix. Record keys with special characters wrap in balanced angle brackets." });
export const getEvidenceInput = Type.Object({ ids: Type.Array(chunkId, { minItems: 1, maxItems: 50, description: "Document chunk IDs to fetch." }) }, { additionalProperties: false });
const citationId = Type.String({ pattern: "^(note|entity|intake_chunk|[a-z_][a-z0-9_]*):([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Canonical note, entity, edge, or document chunk ID." });
export const recordCitationsInput = Type.Object({ ids: Type.Array(citationId, { minItems: 1, maxItems: 100, description: "Up to 100 memory record IDs that support the answer." }) }, { additionalProperties: false });
export const recordCitationsOutput = Type.Object({
  available: Type.Boolean({ description: "Whether citation counter persistence was available." }),
  recorded: Type.Integer({ minimum: 0, description: "Number of existing records whose citation counters were updated." }),
}, { additionalProperties: false });
export const getEvidenceOutput = Type.Object({ chunks: Type.Array(Type.Object({
  id: chunkId,
  intake_id: Type.String({ description: "Intake document this chunk belongs to." }),
  chunk_index: Type.Integer({ description: "Zero-based position of the chunk within its intake document." }),
  total_chunks: Type.Integer({ description: "Number of chunks in the intake document." }),
  content: Type.String({ description: "Chunk source text." }),
  source: Type.String({ description: "Chunk origin label from capture." }),
  hints: Type.Array(Type.String(), { description: "Optional hints supplied at capture." }),
  state: Type.String({ description: "Chunk lifecycle state; processed chunks passed through the ingestion pipeline." }),
  captured_at: Type.Optional(Type.String({ description: "Client-supplied capture time with UTC offset; describes recording time, not event time (RFC 3339)." })),
  citation_count: Type.Optional(Type.Integer({ minimum: 0, description: "Number of citation declarations recorded for this document chunk." })),
  last_cited_at: Type.Optional(Type.String({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  access_count: Type.Optional(Type.Integer({ minimum: 0, description: "Number of explicit record fetches recorded for this document chunk." })),
  last_accessed_at: Type.Optional(Type.String({ description: "Time when the document chunk was last fetched (RFC 3339)." })),
}, { additionalProperties: false }), { description: "Found chunks in input order; unknown IDs are omitted." }) });

export const exploreGraphInput = Type.Object({ id: nodeId, depth: Type.Optional(Type.Integer({ minimum: 0, maximum: 3, description: "Edge hops to follow." })), limit }, { additionalProperties: false });
export const exploreGraphOutput = graph;

export const findSimilarInput = Type.Object({ id: nodeId, limit }, { additionalProperties: false });
export const findSimilarOutput = graph;

export const findUnlinkedCooccurrencesInput = Type.Object({ limit }, { additionalProperties: false });
export const findUnlinkedCooccurrencesOutput = Type.Array(Type.Object({ fromId: nodeId, toId: nodeId, sharedNoteIds: Type.Array(nodeId) }));

export const mergeNodesInput = Type.Object({
  survivorId: Type.String({ pattern: "^(note|entity):([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Node kept after the merge." }),
  loserIds: Type.Array(Type.String({ pattern: "^(note|entity):([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Node ID removed by the merge." }), { minItems: 1, uniqueItems: true, description: "Nodes folded into the survivor." }),
  survivorFields: Type.Optional(nodeFieldsSchema),
}, { additionalProperties: false });
export const mergeNodesOutput = Type.Object({ survivor: nodeSchema, removedIds: Type.Array(nodeId, { description: "IDs removed by the merge." }) });

export const mergeEdgesInput = Type.Object({
  survivorId: Type.String({ pattern: "^[a-z_][a-z0-9_]*:([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Edge kept after the merge." }),
  loserIds: Type.Array(Type.String({ pattern: "^[a-z_][a-z0-9_]*:([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Edge ID removed by the merge." }), { minItems: 1, uniqueItems: true, description: "Edges folded into the survivor." }),
  context: Type.Optional(Type.String({ description: "Optional context recorded on the surviving edge." })),
}, { additionalProperties: false });
export const mergeEdgesOutput = Type.Object({ survivor: edgeSchema, removedIds: Type.Array(edgeId, { description: "Edge IDs removed by the merge." }) });

export const removeEdgeInput = Type.Object({ id: edgeId }, { additionalProperties: false });
export const removeEdgeOutput = Type.Object({ id: edgeId, removed: Type.Boolean({ description: "Whether an edge was deleted." }) });

export const renameEdgeTypeInput = Type.Object({ fromType: Type.String({ pattern: "^[a-z_][a-z0-9_]*$", description: "Existing relationship type." }), toType: Type.String({ pattern: "^[a-z_][a-z0-9_]*$", description: "New relationship type." }) }, { additionalProperties: false });
export const renameEdgeTypeOutput = Type.Object({ renamed: Type.Integer({ description: "Edges renamed to the new type." }), merged: Type.Integer({ description: "Edges that collapsed onto existing edges after the rename." }) });
