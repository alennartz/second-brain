import { arr, bool, compile, int, lit, nullable, obj, oneOf, opt, str, union } from '@earendil-works/pi-schema';
import type { Schema, Static, Validator } from '@earendil-works/pi-schema';
import { recordKeyPattern } from "../../../src/core/article-links.ts";

const nodeIdPattern = `^(article|entity):${recordKeyPattern}$`;
const edgeIdPattern = `^[a-z_][a-z0-9_]*:${recordKeyPattern}$`;
const edgeTypePattern = "^[a-z_][a-z0-9_]*$";

const nodeId = str({ pattern: nodeIdPattern, description: "Canonical node ID with an article: or entity: prefix. Record keys with special characters wrap in balanced angle brackets." });
const endpointId = str({ pattern: `^(article|entity|intake_chunk):${recordKeyPattern}$`, description: "Canonical ID of a node or document chunk." });
const edgeId = str({ pattern: edgeIdPattern, description: "Canonical edge ID with a type prefix." });
const edgeType = str({ pattern: edgeTypePattern, description: "Relationship type: lowercase letters and underscores." });
const limit = opt(int({ minimum: 1, maximum: 100, description: "Maximum results to return." }));

const validators = new WeakMap<object, Validator>();
/** Whether `value` matches `schema`, with one compiled validator per schema. */
export function check<S extends Schema>(schema: S, value: unknown): value is Static<S> {
  let validator = validators.get(schema);
  if (!validator) {
    validator = compile(schema);
    validators.set(schema, validator);
  }
  return validator.check(value);
}

export const nodeFieldsSchema = obj({
  name: opt(str({ description: "Survivor entity name." })),
  type: opt(str({ description: "Survivor entity category." })),
  description: opt(str({ description: "Survivor entity description." })),
  content: opt(str({ description: "Survivor article text with inline entity links in [[Name|entity:id]] form." })),
  source: opt(str({ description: "Survivor article origin." })),
  summary: opt(str({ description: "Survivor article digest." })),
}, { description: "Optional field updates applied to the surviving node." });

const embeddedEdgeSchema = obj({
  id: edgeId,
  other: endpointId,
  edgeType,
  accessCount: opt(int({ minimum: 0, description: "Number of explicit record fetches recorded for this edge." })),
  lastAccessedAt: opt(str({ description: "Time when the edge was last fetched (RFC 3339)." })),
}, { description: "One edge of the node, reduced to the relationship and the far endpoint." });

export const entityRecordSchema = obj({
  id: nodeId,
  name: opt(str({ description: "Entity name." })),
  type: opt(str({ description: "Entity category." })),
  description: opt(str({ description: "Entity description." })),
  inbound: arr(embeddedEdgeSchema, { description: "Edges pointing at this node; other is the source node." }),
  outbound: arr(embeddedEdgeSchema, { description: "Edges this node points at; other is the target node." }),
  freshnessAt: opt(str({ description: "Recency signal for the information carried by the node: latest capture time where known, creation time as fallback (RFC 3339)." })),
  citationCount: opt(int({ minimum: 0, description: "Number of citation declarations recorded for this node." })),
  lastCitedAt: opt(str({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  accessCount: opt(int({ minimum: 0, description: "Number of explicit record fetches recorded for this node." })),
  lastAccessedAt: opt(str({ description: "Time when the node was last fetched (RFC 3339)." })),
});

export const articleRecordSchema = obj({
  id: nodeId,
  content: opt(str({ description: "Article text with inline entity links in [[Name|entity:id]] form." })),
  summary: opt(str({ description: "Agent-written digest of the article's topic and facts." })),
  evidence: opt(arr(str({ pattern: "^intake_chunk:", description: "Document chunk ID this article was organized from." }), { description: "Document chunks the pipeline recorded as this article's raw source." })),
  inbound: arr(embeddedEdgeSchema, { description: "Edges pointing at this node; other is the source node." }),
  outbound: arr(embeddedEdgeSchema, { description: "Edges this node points at; other is the target node." }),
  freshnessAt: opt(str({ description: "Recency signal for the information carried by the node: latest capture time where known, creation time as fallback (RFC 3339)." })),
  citationCount: opt(int({ minimum: 0, description: "Number of citation declarations recorded for this node." })),
  lastCitedAt: opt(str({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  accessCount: opt(int({ minimum: 0, description: "Number of explicit record fetches recorded for this node." })),
  lastAccessedAt: opt(str({ description: "Time when the node was last fetched (RFC 3339)." })),
});

export const nodeSchema = union([entityRecordSchema, articleRecordSchema]);
export const edgeSchema = obj({
  id: edgeId,
  from: endpointId,
  to: endpointId,
  edgeType,
  context: opt(str({ description: "Optional context recorded on the relationship." })),
  freshnessAt: opt(str({ description: "Recency signal for the relationship: latest capture time where known, creation time as fallback (RFC 3339)." })),
  citationCount: opt(int({ minimum: 0, description: "Number of citation declarations recorded for this edge." })),
  lastCitedAt: opt(str({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  accessCount: opt(int({ minimum: 0, description: "Number of explicit record fetches recorded for this edge." })),
  lastAccessedAt: opt(str({ description: "Time when the edge was last fetched (RFC 3339)." })),
});

const graph = obj({ entities: arr(entityRecordSchema), articles: arr(articleRecordSchema), edges: arr(edgeSchema, { description: "Full records for explicit edges, including edges whose other endpoint lies outside the result." }) });
const raw = obj({
  id: str({ description: "Document chunk ID with an intake_chunk: prefix." }),
  intake_id: str({ description: "Intake document this chunk belongs to." }),
  chunk_index: int({ description: "Zero-based position of the chunk within its intake document." }),
  total_chunks: int({ description: "Number of chunks in the intake document." }),
  content: str({ description: "Chunk source text." }),
  source: str({ description: "Chunk origin label from capture." }),
  hints: arr(str(), { description: "Optional hints supplied at capture." }),
  created_at: opt(str({ description: "Chunk staging time (RFC 3339)." })),
  captured_at: opt(str({ description: "Client-supplied capture time with UTC offset; describes recording time, not event time (RFC 3339)." })),
  citation_count: opt(int({ minimum: 0, description: "Number of citation declarations recorded for this document chunk." })),
  last_cited_at: opt(str({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  access_count: opt(int({ minimum: 0, description: "Number of explicit record fetches recorded for this document chunk." })),
  last_accessed_at: opt(str({ description: "Time when the document chunk was last fetched (RFC 3339)." })),
});

export const storeNodeInput = obj({
  kind: oneOf(["entity", "article"], { description: "Node kind." }),
  name: opt(str({ minLength: 1, description: "Entity name. Required for entities." })),
  type: opt(str({ minLength: 1, description: "Entity category. Required for entities." })),
  description: opt(str({ description: "Optional entity description." })),
  content: opt(str({ minLength: 1, description: "Full text with inline entity links in [[Name|entity:id]] form. Required for articles." })),
  source: opt(str({ description: "Optional article origin." })),
  summary: opt(str({ description: "Optional article digest." })),
});
export type StoreNodeInput = Static<typeof storeNodeInput>;
export const storeNodeOutput = nodeSchema;

export const storeEdgeInput = obj({ fromId: nodeId, toId: nodeId, edgeType, context: opt(str({ description: "Optional context recorded on the relationship." })) });
export const storeEdgeOutput = union([
  obj({ status: lit("created", { description: "The edge was stored." }), edge: edgeSchema }),
  obj({ status: lit("skipped", { description: "No edge was stored; see reason." }), reason: oneOf(["self-edge", "duplicate"], { description: "Why the edge was skipped." }), edge: opt(edgeSchema) }),
]);

export const updateNodeInput = obj({
  id: nodeId,
  field: oneOf(["name", "type", "description", "content", "source", "summary"], { description: "Node field to edit: name, type, or description for entity nodes; content, source, or summary for article nodes. Read the node first and choose a field allowed by its kind." }),
  oldText: str({ minLength: 1, description: "Existing text to replace; must match exactly once." }),
  newText: str({ description: "Replacement text." }),
});
export const updateNodeOutput = nodeSchema;

export const searchMemoryInput = obj({ query: str({ minLength: 1, description: "Text to search for." }), limit });
export const searchMemoryOutput = obj({ entities: arr(entityRecordSchema), articles: arr(articleRecordSchema), unprocessed: arr(raw), edges: arr(edgeSchema, { description: "Full records for explicit edges touching the returned nodes." }) });

export const getNodeInput = obj({ id: nodeId });
export const getNodeOutput = nullable(nodeSchema);

export const chunkId = str({ pattern: "^intake_chunk:([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Document chunk ID with an intake_chunk: prefix. Record keys with special characters wrap in balanced angle brackets." });
export const getEvidenceInput = obj({ ids: arr(chunkId, { minItems: 1, maxItems: 50, description: "Document chunk IDs to fetch." }) });
const citationId = str({ pattern: "^(article|entity|intake_chunk|[a-z_][a-z0-9_]*):([a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩)$", description: "Canonical article, entity, edge, or document chunk ID." });
export const recordCitationsInput = obj({ ids: arr(citationId, { minItems: 1, maxItems: 100, description: "Up to 100 memory record IDs that support the answer." }) });
export const recordCitationsOutput = obj({
  available: bool({ description: "Whether citation counter persistence was available." }),
  recorded: int({ minimum: 0, description: "Number of existing records whose citation counters were updated." }),
});
export const getEvidenceOutput = obj({ chunks: arr(obj({
  id: chunkId,
  intake_id: str({ description: "Intake document this chunk belongs to." }),
  chunk_index: int({ description: "Zero-based position of the chunk within its intake document." }),
  total_chunks: int({ description: "Number of chunks in the intake document." }),
  content: str({ description: "Chunk source text." }),
  source: str({ description: "Chunk origin label from capture." }),
  hints: arr(str(), { description: "Optional hints supplied at capture." }),
  state: str({ description: "Chunk lifecycle state; processed chunks passed through the ingestion pipeline." }),
  captured_at: opt(str({ description: "Client-supplied capture time with UTC offset; describes recording time, not event time (RFC 3339)." })),
  citation_count: opt(int({ minimum: 0, description: "Number of citation declarations recorded for this document chunk." })),
  last_cited_at: opt(str({ description: "Time when a citation declaration was recorded (RFC 3339)." })),
  access_count: opt(int({ minimum: 0, description: "Number of explicit record fetches recorded for this document chunk." })),
  last_accessed_at: opt(str({ description: "Time when the document chunk was last fetched (RFC 3339)." })),
}), { description: "Found chunks in input order; unknown IDs are omitted." }) });

export const exploreGraphInput = obj({ id: nodeId, depth: opt(int({ minimum: 0, maximum: 3, description: "Edge hops to follow." })), limit });
export const exploreGraphOutput = graph;

export const findSimilarInput = obj({ id: nodeId, limit });
export const findSimilarOutput = graph;

export const findUnlinkedCooccurrencesInput = obj({ limit });
export const findUnlinkedCooccurrencesOutput = arr(obj({ fromId: nodeId, toId: nodeId, sharedArticleIds: arr(nodeId) }));

export const mergeNodesInput = obj({
  survivorId: str({ pattern: nodeIdPattern, description: "Node kept after the merge." }),
  loserIds: arr(str({ pattern: nodeIdPattern, description: "Node ID removed by the merge." }), { minItems: 1, uniqueItems: true, description: "Nodes folded into the survivor." }),
  survivorFields: opt(nodeFieldsSchema),
});
export const mergeNodesOutput = obj({ survivor: nodeSchema, removedIds: arr(nodeId, { description: "IDs removed by the merge." }) });

export const mergeEdgesInput = obj({
  survivorId: str({ pattern: edgeIdPattern, description: "Edge kept after the merge." }),
  loserIds: arr(str({ pattern: edgeIdPattern, description: "Edge ID removed by the merge." }), { minItems: 1, uniqueItems: true, description: "Edges folded into the survivor." }),
  context: opt(str({ description: "Optional context recorded on the surviving edge." })),
});
export const mergeEdgesOutput = obj({ survivor: edgeSchema, removedIds: arr(edgeId, { description: "Edge IDs removed by the merge." }) });

export const removeEdgeInput = obj({ id: edgeId });
export const removeEdgeOutput = obj({ id: edgeId, removed: bool({ description: "Whether an edge was deleted." }) });

export const renameEdgeTypeInput = obj({ fromType: str({ pattern: edgeTypePattern, description: "Existing relationship type." }), toType: str({ pattern: edgeTypePattern, description: "New relationship type." }) });
export const renameEdgeTypeOutput = obj({ renamed: int({ description: "Edges renamed to the new type." }), merged: int({ description: "Edges that collapsed onto existing edges after the rename." }) });
