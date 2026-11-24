import { maxTimestamp } from "../../../src/core/timestamps.ts";
import type { Schema } from "@earendil-works/pi-schema";
import { check, exploreGraphInput, findSimilarInput, findUnlinkedCooccurrencesInput, getEvidenceInput, getNodeInput, mergeEdgesInput, mergeNodesInput, recordCitationsInput, removeEdgeInput, renameEdgeTypeInput, searchMemoryInput, storeEdgeInput, storeNodeInput, updateNodeInput } from './schemas.ts';
import type { StoreNodeInput } from './schemas.ts';
import type { EdgeId, EdgeRecord, NewNode, NodeFields, NodeId, NodeRecord } from "../../../src/core/types.ts";
import type { MutationContext, Storage, StorageTransaction } from "../../../src/storage/storage.ts";
import { recordAccessBestEffort } from "../../../src/storage/access.ts";

export type EditableNodeField = "name" | "type" | "description" | "content" | "source" | "summary";
export type StoreEdgeInput = { fromId: NodeId; edgeType: string; toId: NodeId; context?: string };
export type EdgeWriteResult =
  | { status: "created"; edge: EdgeRecord }
  | { status: "skipped"; reason: "self-edge" | "duplicate"; edge?: EdgeRecord };
export type MergeNodesResult = { survivor: NodeView; removedIds: ReadonlyArray<NodeId> };
export type MergeEdgesResult = { survivor: EdgeRecord; removedIds: ReadonlyArray<EdgeId> };
export type RemovedEdgeResult = { id: EdgeId; removed: boolean };
export type RenameEdgeTypeResult = { renamed: number; merged: number };
/** One edge as a node sees it: the relationship, and the node at the far end. */
export type EmbeddedEdge = { id: EdgeId; other: NodeId; edgeType: string; accessCount?: number; lastAccessedAt?: string };
export type NodeView = NodeRecord & { inbound: ReadonlyArray<EmbeddedEdge>; outbound: ReadonlyArray<EmbeddedEdge> };
export type GraphResult = { entities: ReadonlyArray<NodeView>; notes: ReadonlyArray<NodeView>; edges: ReadonlyArray<EdgeRecord> };
export type UnprocessedView = { id: string; intake_id: string; chunk_index: number; total_chunks: number; content: string; source: string; hints: Array<string>; created_at?: string; captured_at?: string; citation_count?: number; last_cited_at?: string; access_count?: number; last_accessed_at?: string };
export type SearchResult = GraphResult & { unprocessed: ReadonlyArray<UnprocessedView> };
export type Cooccurrence = { fromId: NodeId; toId: NodeId; sharedNoteIds: ReadonlyArray<NodeId> };

export type KnowledgeContext = MutationContext;

export type KnowledgeFunctions = {
  storeNode(input: StoreNodeInput): Promise<NodeView>;
  storeEdge(input: StoreEdgeInput): Promise<EdgeWriteResult>;
  updateNode(input: { id: NodeId; field: EditableNodeField; oldText: string; newText: string }): Promise<NodeView>;
  searchMemory(input: { query: string; limit?: number }): Promise<SearchResult>;
  getEvidence(input: { ids: ReadonlyArray<string> }): Promise<{ chunks: ReadonlyArray<Record<string, unknown>> }>;
  getNode(input: { id: NodeId }): Promise<NodeView | undefined>;
  exploreGraph(input: { id: NodeId; depth?: number; limit?: number }): Promise<GraphResult>;
  findSimilar(input: { id: NodeId; limit?: number }): Promise<GraphResult>;
  findUnlinkedCooccurrences(input: { limit?: number }): Promise<ReadonlyArray<Cooccurrence>>;
  recordCitations(ids: ReadonlyArray<string>, at: string): Promise<number>;
  mergeNodes(input: { survivorId: NodeId; loserIds: ReadonlyArray<NodeId>; survivorFields?: NodeFields }): Promise<MergeNodesResult>;
  mergeEdges(input: { survivorId: EdgeId; loserIds: ReadonlyArray<EdgeId>; context?: string }): Promise<MergeEdgesResult>;
  removeEdge(input: { id: EdgeId }): Promise<RemovedEdgeResult>;
  renameEdgeType(input: { fromType: string; toType: string }): Promise<RenameEdgeTypeResult>;
};

function assertValid(schema: Schema, name: string, input: unknown): void {
  if (!check(schema, input)) {throw new Error(`Invalid ${name} input`);}
}
function bounded(value: number | undefined, fallback: number, max = 100): number {
  if (value === undefined) {return fallback;}
  if (!Number.isInteger(value) || value < 1 || value > max) {throw new Error("Invalid result limit");}
  return value;
}
/** Groups edges by endpoint so one storage read fills the lists of every returned node. */
function groupEdges(edges: ReadonlyArray<EdgeRecord>): Map<NodeId, Array<EdgeRecord>> {
  const byNode = new Map<NodeId, Array<EdgeRecord>>();
  const add = (id: NodeId, edge: EdgeRecord) => { const list = byNode.get(id); if (list) {list.push(edge);} else {byNode.set(id, [edge]);} };
  for (const edge of edges) { add(edge.from, edge); if (edge.to !== edge.from) {add(edge.to, edge);} }
  return byNode;
}
function embedEdges(id: NodeId, edges: ReadonlyArray<EdgeRecord>): Pick<NodeView, "inbound" | "outbound"> {
  const inbound: Array<EmbeddedEdge> = [];
  const outbound: Array<EmbeddedEdge> = [];
  for (const edge of edges) {
    const fields = { ...(edge.accessCount === undefined ? {} : { accessCount: edge.accessCount }), ...(edge.lastAccessedAt === undefined ? {} : { lastAccessedAt: edge.lastAccessedAt }) };
    if (edge.to === id) {inbound.push({ id: edge.id, other: edge.from, edgeType: edge.edgeType, ...fields });}
    if (edge.from === id) {outbound.push({ id: edge.id, other: edge.to, edgeType: edge.edgeType, ...fields });}
  }
  const order = (a: EmbeddedEdge, b: EmbeddedEdge) => a.edgeType.localeCompare(b.edgeType) || a.other.localeCompare(b.other);
  return { inbound: inbound.sort(order), outbound: outbound.sort(order) };
}
function projectNode(node: NodeRecord, edges: ReadonlyArray<EdgeRecord>): NodeView {
  // Source stays stored; evidence chunk IDs are surfaced for provenance and evidence retrieval.
  const { source, ...record } = node;
  const { id, content, summary, evidence, name, type, description, freshnessAt, citationCount, lastCitedAt, accessCount, lastAccessedAt } = record;
  return { ...Object.fromEntries(Object.entries({ id, content, summary, evidence, name, type, description, freshnessAt, citationCount, lastCitedAt, accessCount, lastAccessedAt }).filter(([, v]) => v !== undefined)), ...embedEdges(id, edges) } as unknown as NodeView;
}
/** Graph reads surface note summaries; full content arrives through getNode. */
function projectNoteSummary(node: NodeRecord, edges: ReadonlyArray<EdgeRecord>): NodeView {
  // Search results are summary-only: the note text stays in storage until an explicit read.
  const { id, summary, evidence, freshnessAt, citationCount, lastCitedAt, accessCount, lastAccessedAt } = node;
  return {
    ...Object.fromEntries(Object.entries({ id, summary, evidence, freshnessAt, citationCount, lastCitedAt, accessCount, lastAccessedAt }).filter(([, v]) => v !== undefined)),
    ...embedEdges(node.id, edges),
  } as unknown as NodeView;
}
const orderEdges = (a: EdgeRecord, b: EdgeRecord) => a.edgeType.localeCompare(b.edgeType) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.id.localeCompare(b.id);

/** One frame for every graph read: nodes carry their edges, and the edge table carries their attributes. */
function graphView(nodes: ReadonlyArray<NodeRecord>, edges: ReadonlyArray<EdgeRecord>): GraphResult {
  const byNode = groupEdges(edges);
  return {
    entities: nodes.flatMap(n => n.kind === "entity" ? [projectNode(n, byNode.get(n.id) ?? [])] : []),
    notes: nodes.flatMap(n => n.kind === "note" ? [projectNoteSummary(n, byNode.get(n.id) ?? [])] : []),
    edges: [...edges].sort(orderEdges),
  };
}
function validateFields(node: NodeRecord, fields: NodeFields): void {
  const kind = node.id.split(":")[0];
  const allowed = kind === "note" ? ["content", "source", "summary"] : ["name", "type", "description"];
  if (Object.keys(fields).some(key => !allowed.includes(key))) {throw new Error(`Field does not belong to node kind: ${kind} nodes accept ${allowed.join(", ")}`);}
  const result = { ...node, ...fields };
  for (const field of kind === "note" ? ["content"] : ["name", "type"]) {
    if (typeof result[field as keyof NodeRecord] !== "string" || !(result[field as keyof NodeRecord] as string).trim()) {throw new Error("Required node field is blank");}
  }
}
function requiredText(value: string | undefined): string {
  if (typeof value !== "string" || !value.trim()) {throw new Error("Required node field is blank");}
  return value;
}
function requireWritten<T>(record: T | undefined, label: string): T {
  if (!record) {throw new Error(`Missing ${label}`);}
  return record;
}
async function requireNode(tx: StorageTransaction, id: NodeId): Promise<NodeRecord> {
  assertValid(getNodeInput, "getNode", { id });
  const node = await tx.getNode(id);
  if (!node) {throw new Error(`Missing node ${id}`);}
  return node;
}
async function requireEdge(tx: StorageTransaction, id: EdgeId): Promise<EdgeRecord> {
  assertValid(removeEdgeInput, "removeEdge", { id });
  if (/^(note|entity|intake_chunk):/.test(id)) {throw new Error("Not an edge ID");}
  const edge = await tx.getEdge(id);
  if (!edge) {throw new Error(`Missing edge ${id}`);}
  return edge;
}

export async function storeNode(storage: Storage, input: StoreNodeInput, context?: KnowledgeContext): Promise<NodeView> {
  assertValid(storeNodeInput, "storeNode", input);
  const { kind, ...fields } = input;
  validateFields({ id: kind + ":new" }, fields);
  const node: NewNode = kind === "entity"
    ? { kind, name: requiredText(fields.name), type: requiredText(fields.type), ...(fields.description === undefined ? {} : { description: fields.description }) }
    : { kind, content: requiredText(fields.content), ...(fields.source === undefined ? {} : { source: fields.source }), ...(fields.summary === undefined ? {} : { summary: fields.summary }) };
  return projectNode(await storage.withTransaction(tx => tx.createNode(node, context)), []);
}

export async function storeEdge(storage: Storage, input: StoreEdgeInput, context?: KnowledgeContext): Promise<EdgeWriteResult> {
  assertValid(storeEdgeInput, "storeEdge", input);
  return storage.withTransaction(async tx => {
    await requireNode(tx, input.fromId);
    await requireNode(tx, input.toId);
    if (input.fromId === input.toId) {return { status: "skipped", reason: "self-edge" };}
    const existing = await tx.findEdges(input.fromId, input.edgeType, input.toId);
    if (existing.length) {return { status: "skipped", reason: "duplicate", edge: existing[0] };}
    return { status: "created", edge: await tx.createEdge(input, context) };
  });
}

export async function updateNode(storage: Storage, input: { id: NodeId; field: EditableNodeField; oldText: string; newText: string }, context?: KnowledgeContext): Promise<NodeView> {
  assertValid(updateNodeInput, "updateNode", input);
  return storage.withTransaction(async tx => {
    const node = await requireNode(tx, input.id);
    const text = node[input.field];
    if (typeof text !== "string" || text.split(input.oldText).length !== 2) {throw new Error("Exact edit requires one match");}
    const fields = { [input.field]: text.replace(input.oldText, () => input.newText) };
    validateFields(node, fields);
    const updated = requireWritten(await tx.updateNodeFields(input.id, fields, context), input.id);
    return projectNode(updated, await tx.getEdgesForNodes([input.id]));
  });
}

export async function getNode(storage: Storage, input: { id: NodeId }): Promise<NodeView | undefined> {
  assertValid(getNodeInput, "getNode", input);
  const node = await storage.getNode(input.id);
  if (!node) {return undefined;}
  const edges = await storage.getEdgesForNodes([node.id]);
  await recordAccessBestEffort(storage, [node.id, ...edges.map(edge => edge.id)], new Date().toISOString());
  return projectNode(node, edges);
}

export async function recordCitations(storage: Storage, ids: ReadonlyArray<string>, at: string): Promise<number> {
  assertValid(recordCitationsInput, "recordCitations", { ids });
  return storage.recordCitations([...new Set(ids)], at);
}

export async function getEvidence(storage: Storage, input: { ids: ReadonlyArray<string> }): Promise<{ chunks: ReadonlyArray<Record<string, unknown>> }> {
  assertValid(getEvidenceInput, "getEvidence", input);
  const records = await storage.getIntakeChunks(input.ids);
  const order = new Map(input.ids.map((id, index) => [id, index]));
  await recordAccessBestEffort(storage, records.map(record => record.id), new Date().toISOString());
  const chunks = records
    .map(record => ({
      id: record.id,
      intake_id: record.intake_id,
      chunk_index: record.chunk_index,
      total_chunks: record.total_chunks,
      content: record.content,
      source: record.source,
      hints: [...record.hints],
      state: record.state,
      ...(record.captured_at ? { captured_at: record.captured_at } : {}),
      ...(record.citation_count === undefined ? {} : { citation_count: record.citation_count }),
      ...(record.last_cited_at === undefined ? {} : { last_cited_at: record.last_cited_at }),
      ...(record.access_count === undefined ? {} : { access_count: record.access_count }),
      ...(record.last_accessed_at === undefined ? {} : { last_accessed_at: record.last_accessed_at }),
    }))
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { chunks };
}

export async function searchMemory(storage: Storage, input: { query: string; limit?: number }): Promise<SearchResult> {
  assertValid(searchMemoryInput, "searchMemory", input);
  if (!input.query.trim()) {throw new Error("Search query must not be blank");}
  const limit = bounded(input.limit, 10);
  const result = await storage.searchCandidates(input.query.trim(), limit);
  const found = result.nodes.slice(0, limit);
  return {
    ...graphView(found, await storage.getEdgesForNodes(found.map(node => node.id))),
    unprocessed: result.unprocessed.slice(0, limit).map(({ id, intake_id, chunk_index, total_chunks, content, source, hints, created_at, captured_at, citation_count, last_cited_at, access_count, last_accessed_at }) => ({ id, intake_id, chunk_index, total_chunks, content, source, hints, ...(created_at ? { created_at } : {}), ...(captured_at ? { captured_at } : {}), ...(citation_count === undefined ? {} : { citation_count }), ...(last_cited_at === undefined ? {} : { last_cited_at }), ...(access_count === undefined ? {} : { access_count }), ...(last_accessed_at === undefined ? {} : { last_accessed_at }) }) as UnprocessedView),
  };
}

export async function exploreGraph(storage: Storage, input: { id: NodeId; depth?: number; limit?: number }): Promise<GraphResult> {
  assertValid(exploreGraphInput, "exploreGraph", input);
  const limit = bounded(input.limit, 50);
  const depth = input.depth ?? 1;
  const root = await storage.getNode(input.id);
  if (!root) {return { entities: [], notes: [], edges: [] };}
  const nodes = new Map([[root.id, root]]);
  const edges = new Map<string, EdgeRecord>();
  let frontier = [root.id];
  for (let step = 0; step < depth && frontier.length; step++) {
    const next: Array<string> = [];
    for (const id of frontier) {
      for (const edge of [...await storage.getIncomingEdges(id), ...await storage.getOutgoingEdges(id)]) {
        if (edges.size >= limit) {break;}
        const otherId = edge.from === id ? edge.to : edge.from;
        const other = await storage.getNode(otherId);
        if (!other || (!nodes.has(otherId) && nodes.size >= limit)) {continue;}
        edges.set(edge.id, edge);
        if (!nodes.has(otherId)) { nodes.set(otherId, other); next.push(otherId); }
      }
    }
    frontier = next;
  }
  return graphView([...nodes.values()], [...edges.values()]);
}

export async function findSimilar(storage: Storage, input: { id: NodeId; limit?: number }): Promise<GraphResult> {
  assertValid(findSimilarInput, "findSimilar", input);
  const limit = bounded(input.limit, 10);
  const found = (await storage.findSimilarCandidates(input.id, limit)).filter(n => n.id !== input.id).slice(0, limit);
  return graphView(found, await storage.getEdgesForNodes(found.map(node => node.id)));
}

export async function findUnlinkedCooccurrences(storage: Storage, input: { limit?: number }): Promise<ReadonlyArray<Cooccurrence>> {
  assertValid(findUnlinkedCooccurrencesInput, "findUnlinkedCooccurrences", input);
  return storage.findUnlinkedCooccurrenceCandidates(bounded(input.limit, 10));
}

export async function mergeNodes(storage: Storage, input: { survivorId: NodeId; loserIds: ReadonlyArray<NodeId>; survivorFields?: NodeFields }): Promise<MergeNodesResult> {
  assertValid(mergeNodesInput, "mergeNodes", input);
  if (input.loserIds.includes(input.survivorId)) {throw new Error("Survivor cannot be a loser");}
  return storage.withTransaction(async tx => {
    const survivor = await requireNode(tx, input.survivorId);
    const losers = await Promise.all(input.loserIds.map(id => requireNode(tx, id)));
    for (const loser of losers) {
      if (loser.id.split(":")[0] !== survivor.id.split(":")[0]) {
        throw new Error("Cannot merge different node kinds");
      }
    }
    validateFields(survivor, input.survivorFields ?? {});
    const freshnessAt = maxTimestamp([survivor.freshnessAt, ...losers.map(node => node.freshnessAt)]);
    const citationCount = [survivor, ...losers].reduce((total, node) => total + (node.citationCount ?? 0), 0);
    const lastCitedAt = maxTimestamp([survivor.lastCitedAt, ...losers.map(node => node.lastCitedAt)]);
    const accessCount = [survivor, ...losers].reduce((total, node) => total + (node.accessCount ?? 0), 0);
    const lastAccessedAt = maxTimestamp([survivor.lastAccessedAt, ...losers.map(node => node.lastAccessedAt)]);
    const allEdges = new Map<string, EdgeRecord>();
    for (const id of [input.survivorId, ...input.loserIds]) {
      for (const edge of [...await tx.getIncomingEdges(id), ...await tx.getOutgoingEdges(id)]) {
        allEdges.set(edge.id, edge);
      }
    }
    const loserIds = new Set(input.loserIds);
    const relationships = new Map<string, EdgeRecord>();
    for (const edge of allEdges.values()) {
      const from = loserIds.has(edge.from) ? input.survivorId : edge.from;
      const to = loserIds.has(edge.to) ? input.survivorId : edge.to;
      if (from === to) { await tx.deleteEdge(edge.id); continue; }
      const key = JSON.stringify([from, edge.edgeType, to]);
      const previous = relationships.get(key);
      if (previous) {
        const context = [...new Set([previous.context, edge.context].filter(Boolean))].join("\n");
        const edgeFreshness = maxTimestamp([previous.freshnessAt, edge.freshnessAt]);
        const edgeCitationCount = (previous.citationCount ?? 0) + (edge.citationCount ?? 0);
        const edgeLastCitedAt = maxTimestamp([previous.lastCitedAt, edge.lastCitedAt]);
        const edgeAccessCount = (previous.accessCount ?? 0) + (edge.accessCount ?? 0);
        const edgeLastAccessedAt = maxTimestamp([previous.lastAccessedAt, edge.lastAccessedAt]);
        const fields = { ...(context ? { context } : {}), ...(edgeFreshness ? { freshnessAt: edgeFreshness } : {}), ...(edgeCitationCount ? { citationCount: edgeCitationCount } : {}), ...(edgeLastCitedAt ? { lastCitedAt: edgeLastCitedAt } : {}), ...(edgeAccessCount ? { accessCount: edgeAccessCount } : {}), ...(edgeLastAccessedAt ? { lastAccessedAt: edgeLastAccessedAt } : {}) };
        if (Object.keys(fields).length) { await tx.updateEdgeFields(previous.id, fields); relationships.set(key, { ...previous, ...fields }); }
        await tx.deleteEdge(edge.id);
        continue;
      }
      let retained = edge;
      if (from !== edge.from || to !== edge.to) {retained = requireWritten(await tx.updateEdgeFields(edge.id, { in: from, out: to }), edge.id);}
      relationships.set(key, retained);
    }
    const survivorFields = { ...(input.survivorFields ?? {}), ...(citationCount ? { citationCount } : {}), ...(lastCitedAt ? { lastCitedAt } : {}), ...(accessCount ? { accessCount } : {}), ...(lastAccessedAt ? { lastAccessedAt } : {}) };
    const updated = Object.keys(survivorFields).length || freshnessAt !== survivor.freshnessAt ? requireWritten(await tx.updateNodeFields(survivor.id, survivorFields, freshnessAt ? { freshnessAt } : undefined), survivor.id) : survivor;
    for (const id of input.loserIds) {await tx.deleteNode(id);}
    return { survivor: projectNode(updated, await tx.getEdgesForNodes([survivor.id])), removedIds: input.loserIds };
  });
}

export async function mergeEdges(storage: Storage, input: { survivorId: EdgeId; loserIds: ReadonlyArray<EdgeId>; context?: string }): Promise<MergeEdgesResult> {
  assertValid(mergeEdgesInput, "mergeEdges", input);
  if (input.loserIds.includes(input.survivorId)) {throw new Error("Survivor cannot be a loser");}
  return storage.withTransaction(async tx => {
    const survivor = await requireEdge(tx, input.survivorId);
    const losers = await Promise.all(input.loserIds.map(id => requireEdge(tx, id)));
    if (losers.some(edge => edge.from !== survivor.from || edge.to !== survivor.to)) {throw new Error("Edges require the same ordered pair");}
    const context = input.context ?? [...new Set([survivor.context, ...losers.map(e => e.context)].filter(Boolean))].join("\n");
    const freshnessAt = maxTimestamp([survivor.freshnessAt, ...losers.map(edge => edge.freshnessAt)]);
    const citationCount = [survivor, ...losers].reduce((total, edge) => total + (edge.citationCount ?? 0), 0);
    const lastCitedAt = maxTimestamp([survivor.lastCitedAt, ...losers.map(edge => edge.lastCitedAt)]);
    const accessCount = [survivor, ...losers].reduce((total, edge) => total + (edge.accessCount ?? 0), 0);
    const lastAccessedAt = maxTimestamp([survivor.lastAccessedAt, ...losers.map(edge => edge.lastAccessedAt)]);
    const fields = { ...(context ? { context } : {}), ...(freshnessAt ? { freshnessAt } : {}), ...(citationCount ? { citationCount } : {}), ...(lastCitedAt ? { lastCitedAt } : {}), ...(accessCount ? { accessCount } : {}), ...(lastAccessedAt ? { lastAccessedAt } : {}) };
    const updated = Object.keys(fields).length ? requireWritten(await tx.updateEdgeFields(survivor.id, fields), survivor.id) : survivor;
    for (const edge of losers) {await tx.deleteEdge(edge.id);}
    return { survivor: updated, removedIds: input.loserIds };
  });
}

export async function removeEdge(storage: Storage, input: { id: EdgeId }): Promise<RemovedEdgeResult> {
  assertValid(removeEdgeInput, "removeEdge", input);
  if (/^(note|entity|intake_chunk):/.test(input.id)) {throw new Error("Not an edge ID");}
  return storage.withTransaction(async tx => {
    const edge = await tx.getEdge(input.id);
    if (edge) {await tx.deleteEdge(input.id);}
    return { id: input.id, removed: !!edge };
  });
}

export async function renameEdgeType(storage: Storage, input: { fromType: string; toType: string }): Promise<RenameEdgeTypeResult> {
  assertValid(renameEdgeTypeInput, "renameEdgeType", input);
  if (input.fromType === input.toType) {return { renamed: 0, merged: 0 };}
  return storage.withTransaction(async tx => {
    const edges = await tx.getEdgesByType(input.fromType);
    let merged = 0;
    for (const edge of edges) {
      const collisions = await tx.findEdges(edge.from, input.toType, edge.to);
      if (collisions.length) {
        const survivor = collisions[0];
        const context = [...new Set([survivor.context, edge.context].filter(Boolean))].join("\n");
        const freshnessAt = maxTimestamp([survivor.freshnessAt, edge.freshnessAt]);
        const citationCount = (survivor.citationCount ?? 0) + (edge.citationCount ?? 0);
        const lastCitedAt = maxTimestamp([survivor.lastCitedAt, edge.lastCitedAt]);
        const accessCount = (survivor.accessCount ?? 0) + (edge.accessCount ?? 0);
        const lastAccessedAt = maxTimestamp([survivor.lastAccessedAt, edge.lastAccessedAt]);
        const fields = { ...(context ? { context } : {}), ...(freshnessAt ? { freshnessAt } : {}), ...(citationCount ? { citationCount } : {}), ...(lastCitedAt ? { lastCitedAt } : {}), ...(accessCount ? { accessCount } : {}), ...(lastAccessedAt ? { lastAccessedAt } : {}) };
        if (Object.keys(fields).length) {await tx.updateEdgeFields(survivor.id, fields);}
        await tx.deleteEdge(edge.id);
        merged++;
      } else {await tx.updateEdgeFields(edge.id, { edge_type: input.toType });}
    }
    return { renamed: edges.length, merged };
  });
}

export function normalizeArguments<T>(input: T): T {
  if (!input || typeof input !== "object" || Array.isArray(input)) {return input;}
  const result: Record<string, unknown> = {};
  Object.assign(result, input);
  for (const key of ["id", "fromId", "toId", "survivorId", "edgeType", "fromType", "toType", "query"]) {
    if (typeof result[key] === "string") {
      result[key] = (result[key]).trim();
    }
  }
  for (const key of ["limit", "depth"]) {
    if (typeof result[key] === "string" && /^\d+$/.test(result[key])) {
      result[key] = Number(result[key]);
    }
  }
  return result as T;
}

export function prepareToolArguments<T>(args: unknown): T {
  return normalizeArguments(args) as T;
}

type MethodResult<T> = T extends (...args: never) => infer R ? R : never;

function readProperty<T extends object>(target: T, key: PropertyKey): T[keyof T] {
  return target[key as keyof T];
}

export function cancellableStorage(storage: Storage, signal: AbortSignal): Storage {
  function scope<T extends object>(target: T): T {
    return new Proxy(target, {
      get(object, key) {
        const value = readProperty(object, key);
        if (typeof value !== "function") {return value;}
        const call = value as (...args: Array<unknown>) => MethodResult<T[keyof T]>;
        return (...args: Array<unknown>) => { signal.throwIfAborted(); return call.apply(object, args); };
      },
    });
  }
  return new Proxy(storage, {
    get(target, key) {
      if (key === "withTransaction") {return <T>(operation: (tx: StorageTransaction) => Promise<T>) => storage.withTransaction(async tx => {
        signal.throwIfAborted();
        const result = await operation(scope(tx));
        signal.throwIfAborted();
        return result;
      });}
      const value = readProperty(target, key);
      if (typeof value !== "function") {return value;}
      const call = value as (...args: Array<unknown>) => MethodResult<Storage[keyof Storage]>;
      return (...args: Array<unknown>) => { signal.throwIfAborted(); return call.apply(target, args); };
    },
  });
}

export function bindKnowledge(storage: Storage, context?: KnowledgeContext): KnowledgeFunctions {
  return {
    storeNode: input => storeNode(storage, input, context),
    storeEdge: input => storeEdge(storage, input, context),
    updateNode: input => updateNode(storage, input, context),
    searchMemory: input => searchMemory(storage, input),
    getEvidence: input => getEvidence(storage, input),
    getNode: input => getNode(storage, input),
    exploreGraph: input => exploreGraph(storage, input),
    findSimilar: input => findSimilar(storage, input),
    findUnlinkedCooccurrences: input => findUnlinkedCooccurrences(storage, input),
    recordCitations: (ids, at) => recordCitations(storage, ids, at),
    mergeNodes: input => mergeNodes(storage, input),
    mergeEdges: input => mergeEdges(storage, input),
    removeEdge: input => removeEdge(storage, input),
    renameEdgeType: input => renameEdgeType(storage, input),
  };
}
