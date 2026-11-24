import { describe, expect, test } from "bun:test";
import { assertSettled } from "./support/assertions";
import { bindKnowledge, cancellableStorage } from '../packages/pi-second-brain/lib/graph.ts';
import type { Cooccurrence, KnowledgeFunctions, NodeView } from '../packages/pi-second-brain/lib/graph.ts';
import citeExtension from "../packages/pi-second-brain/extensions/memory-cite.ts";
import exploreExtension from "../packages/pi-second-brain/extensions/memory-explore.ts";
import findSimilarExtension from "../packages/pi-second-brain/extensions/memory-find-similar.ts";
import getNodeExtension from "../packages/pi-second-brain/extensions/memory-get-node.ts";
import mergeEdgesExtension from "../packages/pi-second-brain/extensions/memory-merge-edges.ts";
import mergeNodesExtension from "../packages/pi-second-brain/extensions/memory-merge-nodes.ts";
import removeEdgeExtension from "../packages/pi-second-brain/extensions/memory-remove-edge.ts";
import renameEdgeTypeExtension from "../packages/pi-second-brain/extensions/memory-rename-edge-type.ts";
import searchExtension from "../packages/pi-second-brain/extensions/memory-search.ts";
import storeEdgeExtension from "../packages/pi-second-brain/extensions/memory-store-edge.ts";
import storeNodeExtension from "../packages/pi-second-brain/extensions/memory-store-node.ts";
import suggestEdgesExtension from "../packages/pi-second-brain/extensions/memory-suggest-edges.ts";
import updateNodeExtension from "../packages/pi-second-brain/extensions/memory-update-node.ts";
import type { Storage } from "../src/storage/storage.ts";
import { check, exploreGraphOutput, findSimilarOutput, searchMemoryOutput, storeNodeOutput } from "../packages/pi-second-brain/lib/schemas.ts";
import { createEmbeddedStorage } from "../src/storage/embedded.ts";
import { EmbedderStub } from "../src/embeddings/embedder.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "second-brain-knowledge-"));
  const storage = createEmbeddedStorage({ dbPath: join(root, "brain.surreal"), embeddingDimensions: 3, embedder: new EmbedderStub(() => [1, 0, 0]) });
  try { await storage.init(); } catch (error) { await storage.close(); await rm(root, { recursive: true, force: true }); throw error; }
  const graph = bindKnowledge(storage);
  const close = async () => { try { await storage.close(); } finally { await rm(root, { recursive: true, force: true }); } };
  return { graph, storage, close };
}
async function run(body: (graph: KnowledgeFunctions, storage: Storage) => Promise<void>) {
  const { graph, storage, close } = await fixture();
  try { await body(graph, storage); } finally { await close(); }
}
const entity = (name: string) => ({ kind: "entity" as const, name, type: "person" });
/** The runtime guards validate payloads, so these calls pass shapes the compiler cannot check. Method parameters are bivariant, so the library satisfies this view. */
type UncheckedPayloads = {
  storeNode(input: unknown): Promise<NodeView>;
  findUnlinkedCooccurrences(input: unknown): Promise<ReadonlyArray<Cooccurrence>>;
};
/** Extension factories read only the Pi hooks they register, so tests supply a partial API. */
type ToolExtension = { register(pi: unknown): void };
const toolExtensions = new Map<string, ToolExtension>([
  ["memory_search", { register: searchExtension }],
  ["memory_get_node", { register: getNodeExtension }],
  ["memory_explore", { register: exploreExtension }],
  ["memory_store_node", { register: storeNodeExtension }],
  ["memory_store_edge", { register: storeEdgeExtension }],
  ["memory_update_node", { register: updateNodeExtension }],
  ["memory_find_similar", { register: findSimilarExtension }],
  ["memory_suggest_edges", { register: suggestEdgesExtension }],
  ["memory_merge_nodes", { register: mergeNodesExtension }],
  ["memory_merge_edges", { register: mergeEdgesExtension }],
  ["memory_remove_edge", { register: removeEdgeExtension }],
  ["memory_rename_edge_type", { register: renameEdgeTypeExtension }],
  ["memory_cite", { register: citeExtension }],
]);
describe("KnowledgeGraph", () => {
  test("stores one node and returns a canonical ID before the next call", () => run(async g => {
    const a = await g.storeNode(entity("Ada"));
    expect(a.id).toMatch(/^entity:/);
    expect(await g.getNode({ id: a.id })).toEqual(a);
  }));
  test("stores notes independently instead of updating or merging", () => run(async g => {
    const a = await g.storeNode({ kind: "note", content: "same evidence" });
    const b = await g.storeNode({ kind: "note", content: "same evidence" });
    expect(a.id).not.toBe(b.id);
    expect(await g.getNode({ id: a.id })).toEqual(a);
  }));
  test("propagates scoped freshness to graph writes without allowing older updates to lower it", () => run(async (_g, storage) => {
    const recent = bindKnowledge(storage, { freshnessAt: "2026-01-02T03:00:00+02:00" });
    const older = bindKnowledge(storage, { freshnessAt: "2026-01-01T03:00:00+02:00" });
    const from = await recent.storeNode({ kind: "note", content: "Captured source" });
    const to = await recent.storeNode({ kind: "entity", name: "Ada", type: "person" });
    const edge = await recent.storeEdge({ fromId: from.id, edgeType: "references", toId: to.id });
    expect(from.freshnessAt).toBe("2026-01-02T03:00:00+02:00");
    expect(edge.edge?.freshnessAt).toBe("2026-01-02T03:00:00+02:00");
    const updated = await older.updateNode({ id: from.id, field: "content", oldText: "Captured", newText: "Updated" });
    expect(updated.content).toBe("Updated source");
    expect(updated.freshnessAt).toBe("2026-01-02T03:00:00+02:00");
  }));
  test("creates edges between existing canonical nodes", () => run(async g => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const result = await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    expect(result.status).toBe("created");
    expect(result.edge?.id).toMatch(/^[^:]+:.+$/);
  }));
  test("skips self edges with a structured reason", () => run(async g => {
    const a = await g.storeNode(entity("Ada"));
    expect(await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: a.id })).toMatchObject({ status: "skipped", reason: "self-edge" });
  }));
  test("skips duplicate ordered relationships", () => run(async g => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const input = { fromId: a.id, edgeType: "knows", toId: b.id };
    await g.storeEdge(input);
    expect(await g.storeEdge(input)).toMatchObject({ status: "skipped", reason: "duplicate" });
  }));
  for (const id of ["Ada", "note:missing", "intake_chunk:raw"]) {
    test(`rejects edge endpoint ${id} without creating nodes`, () => run(async g => {
      const a = await g.storeNode(entity("Ada"));
      await assertSettled(expect(g.storeEdge({ fromId: a.id, edgeType: "knows", toId: id })).rejects.toThrow());
      expect(await g.getNode({ id: a.id })).toEqual(a);
    }));
  }
  test("edits exactly one occurrence in a selected field", () => run(async g => {
    const n = await g.storeNode({ kind: "note", content: "Ada wrote notes" });
    const edited = await g.updateNode({ id: n.id, field: "content", oldText: "notes", newText: "programs" });
    expect(edited.content).toBe("Ada wrote programs");
    expect((await g.searchMemory({ query: "programs" })).notes.map(n => n.id)).toContain(n.id);
  }));
  for (const oldText of ["missing", "Ada"]) {
    test(`does not write when exact edit '${oldText}' has zero or multiple matches`, () => run(async g => {
      const n = await g.storeNode({ kind: "note", content: "Ada and Ada" });
      await assertSettled(expect(g.updateNode({ id: n.id, field: "content", oldText, newText: "Grace" })).rejects.toThrow());
      expect(await g.getNode({ id: n.id })).toEqual(n);
    }));
  }
  test("rejects an edit that produces invalid node content", () => run(async g => {
    const n = await g.storeNode({ kind: "note", content: "evidence" });
    await assertSettled(expect(g.updateNode({ id: n.id, field: "content", oldText: "evidence", newText: "" })).rejects.toThrow());
    expect(await g.getNode({ id: n.id })).toEqual(n);
  }));
  test("rejects fields from the other node kind before storage", () => run(async g => {
    const input = { kind: "note" as const, content: "evidence", name: "Ada" };
    await assertSettled(expect(g.storeNode(input)).rejects.toThrow("Field does not belong to node kind"));
  }));
  test("retains earlier committed writes after a later mutation fails", () => run(async g => {
    const n = await g.storeNode(entity("Ada"));
    await assertSettled(expect(g.storeEdge({ fromId: n.id, edgeType: "knows", toId: "entity:missing" })).rejects.toThrow());
    expect(await g.getNode({ id: n.id })).toEqual(n);
  }));
  test("returns absent nodes without fabricating graph records", () => run(async g => {
    expect(await g.getNode({ id: "note:missing" })).toBeUndefined();
  }));
  test("searches memory with bounded public projections", () => run(async g => {
    const n = await g.storeNode({ kind: "note", content: "Ada programs" });
    const result = await g.searchMemory({ query: "Ada", limit: 1 });
    expect(result.notes.map(n => n.id)).toContain(n.id);
    expect(result.notes.length).toBeLessThanOrEqual(1);
    expect(JSON.stringify(result)).not.toMatch(/embedding|lease_token|lease_expires/);
    expect(result.unprocessed).toBeArray();
  }));
  test("graph reads return note summaries without full content", () => run(async g => {
    const n = await g.storeNode({ kind: "note", content: "Ada programs computers", summary: "Ada programs" });
    await g.storeNode({ kind: "note", content: "Ada programs computers too", summary: "Ada programs" });
    const searched = await g.searchMemory({ query: "Ada", limit: 5 });
    const explored = await g.exploreGraph({ id: n.id, depth: 1 });
    const similar = await g.findSimilar({ id: n.id, limit: 5 });
    for (const [surface, note] of [["search", searched.notes.find(x => x.id === n.id)], ["explore", explored.notes.find(x => x.id === n.id)]] as const) {
      expect(note, surface).toBeDefined();
      expect(note!.content, surface).toBeUndefined();
      expect(note!.source, surface).toBeUndefined();
      expect(note!.summary, surface).toBe("Ada programs");
    }
    const similarNote = similar.notes[0];
    expect(similarNote).toBeDefined();
    expect(similarNote.content).toBeUndefined();
    expect(similarNote.source).toBeUndefined();
    expect(similarNote.summary).toBe("Ada programs");
    const full = await g.getNode({ id: n.id });
    expect(full?.content).toBe("Ada programs computers");
    expect(full?.source).toBeUndefined();
  }));
  test("searches queued evidence without exposing queue lease metadata", async () => {
    const { graph, storage, close } = await fixture();
    try {
      await storage.createIntakeChunks("intake-one", [{ chunk_index: 0, total_chunks: 1, content: "Ada wrote programs", source: "api", hints: [] }]);
      const result = await graph.searchMemory({ query: "Ada" });
      expect(result.unprocessed).toContainEqual(expect.objectContaining({ intake_id: "intake-one", content: "Ada wrote programs" }));
      expect(JSON.stringify(result.unprocessed)).not.toMatch(/lease_token|lease_expires|attempt_count|next_attempt/);
    } finally { await close(); }
  });
  test("fetches evidence chunks by ID in input order and omits unknown IDs", () => run(async (g, storage) => {
    await storage.createIntakeChunks("intake-one", [
      { chunk_index: 0, total_chunks: 2, content: "Ada wrote programs", source: "api", hints: [] },
      { chunk_index: 1, total_chunks: 2, content: "Grace reviewed them", source: "api", hints: [] },
    ]);
    const batch = await storage.claimIntakeBatch("worker", 10_000, 60);
    await storage.completeIntakeBatch(batch!.lease_token);
    const ids = batch!.chunks.map(chunk => chunk.id);
    const result = await g.getEvidence({ ids: [ids[1], "intake_chunk:missing", ids[0]] });
    expect(result.chunks.map(chunk => chunk.id)).toEqual([ids[1], ids[0]]);
    expect(result.chunks.map(chunk => chunk.state)).toEqual(["processed", "processed"]);
    expect(result.chunks[0]).toEqual(expect.objectContaining({ content: "Grace reviewed them", source: "api" }));
    expect(JSON.stringify(result)).not.toMatch(/lease_token|lease_expires|attempt_count|next_attempt/);
    await assertSettled(expect(g.getEvidence({ ids: ["note:nope"] })).rejects.toThrow("Invalid getEvidence input"));
  }));
  test("records citations and exposes counts on graph and raw evidence results", () => run(async (g, storage) => {
    const note = await g.storeNode({ kind: "note", content: "Citation evidence" });
    const entity = await g.storeNode({ kind: "entity", name: "Ada", type: "person" });
    const edge = await g.storeEdge({ fromId: note.id, edgeType: "references", toId: entity.id });
    await storage.createIntakeChunks("citation-source", [{ chunk_index: 0, total_chunks: 1, content: "Raw source evidence" }]);
    const batch = await storage.claimIntakeBatch("worker", 1000, 60);
    const chunkId = batch!.chunks[0].id;
    await storage.completeIntakeBatch(batch!.lease_token);
    const at = "2026-11-21T12:00:00.000Z";

    expect(await g.recordCitations([note.id, edge.edge!.id, chunkId], at)).toBe(3);
    expect(await g.getNode({ id: note.id })).toMatchObject({ citationCount: 1, lastCitedAt: at });
    const search = await g.searchMemory({ query: "Citation" });
    expect(search.notes.find(record => record.id === note.id)).toMatchObject({ citationCount: 1, lastCitedAt: at });
    expect(check(searchMemoryOutput, search)).toBe(true);
    expect((await g.exploreGraph({ id: note.id })).edges).toContainEqual(expect.objectContaining({ id: edge.edge!.id, citationCount: 1, lastCitedAt: at }));
    expect((await g.getEvidence({ ids: [chunkId] })).chunks[0]).toMatchObject({ id: chunkId, citation_count: 1, last_cited_at: at });
  }));
  test("counts explicit node and evidence fetches but not search or graph discovery", () => run(async (g, storage) => {
    const note = await g.storeNode({ kind: "note", content: "Access evidence about Ada" });
    const entity = await g.storeNode({ kind: "entity", name: "Ada", type: "person" });
    const edge = await g.storeEdge({ fromId: note.id, edgeType: "references", toId: entity.id });
    await storage.createIntakeChunks("access-source", [{ chunk_index: 0, total_chunks: 1, content: "Explicit source evidence" }]);
    const batch = await storage.claimIntakeBatch("worker", 1000, 60);
    const chunkId = batch!.chunks[0].id;

    expect(await g.getNode({ id: note.id })).toMatchObject({ id: note.id });
    expect(await storage.getNode(note.id)).toMatchObject({ accessCount: 1, lastAccessedAt: expect.any(String) });
    expect(await storage.getEdge(edge.edge!.id)).toMatchObject({ accessCount: 1, lastAccessedAt: expect.any(String) });
    expect(await storage.getNode(entity.id)).not.toHaveProperty("accessCount");

    expect((await g.getEvidence({ ids: [chunkId, "intake_chunk:missing"] })).chunks).toHaveLength(1);
    expect((await storage.getIntakeChunks([chunkId]))[0]).toMatchObject({ access_count: 1, last_accessed_at: expect.any(String) });
    await g.searchMemory({ query: "Ada" });
    await g.exploreGraph({ id: note.id });
    await g.findSimilar({ id: note.id });
    expect(await storage.getNode(note.id)).toMatchObject({ accessCount: 1 });
    expect(await storage.getEdge(edge.edge!.id)).toMatchObject({ accessCount: 1 });
    expect(await storage.getNode(entity.id)).not.toHaveProperty("accessCount");
  }));
  test("explores graph neighbors and includes canonical edge IDs", () => run(async g => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const e = await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    const result = await g.exploreGraph({ id: a.id, depth: 1 });
    expect(result.entities.map(n => n.id)).toContain(b.id);
    expect(result.edges.map(e => e.id)).toContain(e.edge!.id);
  }));
  test("finds similar nodes but excludes the source node", () => run(async g => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const knows = await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    const result = await g.findSimilar({ id: a.id, limit: 1 });
    expect(result.entities.map(n => n.id)).toEqual([b.id]);
    expect(result.edges).toContainEqual(expect.objectContaining({ id: knows.edge!.id, edgeType: "knows" }));
    expect(JSON.stringify(result)).not.toContain("embedding");
  }));
  test("rejects unsupported suggestion scope instead of ignoring it", () => run(async g => {
    const unchecked: UncheckedPayloads = g;
    await assertSettled(expect(unchecked.findUnlinkedCooccurrences({ id: "entity:a" })).rejects.toThrow("Invalid findUnlinkedCooccurrences input"));
  }));
  test("discovers cooccurring nodes and excludes already linked pairs", () => run(async g => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const note = await g.storeNode({ kind: "note", content: "Ada met Grace" });
    await g.storeEdge({ fromId: note.id, edgeType: "references", toId: a.id });
    await g.storeEdge({ fromId: note.id, edgeType: "references", toId: b.id });
    expect(await g.findUnlinkedCooccurrences({})).toContainEqual(expect.objectContaining({ sharedNoteIds: [note.id] }));
    await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    expect(await g.findUnlinkedCooccurrences({})).toEqual([]);
  }));
  test("merges identities and preserves usage counters on surviving records", () => run(async (g, storage) => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("A. Lovelace")), c = await g.storeNode(entity("Grace"));
    await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    const edgeAC = await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: c.id });
    const edgeBC = await g.storeEdge({ fromId: b.id, edgeType: "knows", toId: c.id });
    const firstAt = "2026-11-21T12:00:00.000Z", secondAt = "2026-11-21T13:00:00.000Z";
    await g.recordCitations([a.id, edgeAC.edge!.id], firstAt);
    await g.recordCitations([b.id, edgeBC.edge!.id], secondAt);
    await storage.recordAccess([a.id, edgeAC.edge!.id], firstAt);
    await storage.recordAccess([b.id, edgeBC.edge!.id], secondAt);
    const result = await g.mergeNodes({ survivorId: a.id, loserIds: [b.id], survivorFields: { name: "Ada Lovelace" } });
    expect(result.survivor).toMatchObject({ id: a.id, name: "Ada Lovelace", citationCount: 2, lastCitedAt: secondAt, accessCount: 2, lastAccessedAt: secondAt });
    expect(await g.getNode({ id: b.id })).toBeUndefined();
    expect((await g.exploreGraph({ id: a.id })).edges).toContainEqual(expect.objectContaining({ id: edgeAC.edge!.id, citationCount: 2, lastCitedAt: secondAt, accessCount: 2, lastAccessedAt: secondAt }));
  }));
  test("rejects an invalid identity merge atomically", () => run(async g => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    await assertSettled(expect(g.mergeNodes({ survivorId: a.id, loserIds: [b.id, "entity:missing"] })).rejects.toThrow());
    expect(await g.getNode({ id: b.id })).toEqual(b);
  }));
  test("merges edges for one ordered pair and preserves usage counters", () => run(async (g, storage) => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const first = await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    const second = await g.storeEdge({ fromId: a.id, edgeType: "met", toId: b.id });
    const at = "2026-11-21T12:00:00.000Z";
    await g.recordCitations([first.edge!.id, second.edge!.id], at);
    await storage.recordAccess([first.edge!.id, second.edge!.id], at);
    const merged = await g.mergeEdges({ survivorId: first.edge!.id, loserIds: [second.edge!.id], context: "reconciled" });
    expect(merged.survivor).toMatchObject({ id: first.edge!.id, citationCount: 2, lastCitedAt: at, accessCount: 2, lastAccessedAt: at });
    expect((await g.exploreGraph({ id: a.id })).edges).toHaveLength(1);
  }));
  test("rejects edge merges with a different ordered pair without deleting edges", () => run(async g => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const first = await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    const second = await g.storeEdge({ fromId: b.id, edgeType: "knows", toId: a.id });
    await assertSettled(expect(g.mergeEdges({ survivorId: first.edge!.id, loserIds: [second.edge!.id] })).rejects.toThrow());
    expect((await g.exploreGraph({ id: a.id })).edges).toHaveLength(2);
  }));
  test("removes one edge without deleting endpoint nodes", () => run(async g => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const e = await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    expect(await g.removeEdge({ id: e.edge!.id })).toMatchObject({ id: e.edge!.id, removed: true });
    expect((await g.exploreGraph({ id: a.id })).edges).toHaveLength(0);
    expect(await g.getNode({ id: b.id })).toEqual(b);
  }));
  test("globally renames edge types and preserves usage counters on collisions", () => run(async (g, storage) => {
    const a = await g.storeNode(entity("Ada")), b = await g.storeNode(entity("Grace"));
    const renamedEdge = await g.storeEdge({ fromId: a.id, edgeType: "met", toId: b.id });
    const survivor = await g.storeEdge({ fromId: a.id, edgeType: "knows", toId: b.id });
    const at = "2026-11-21T12:00:00.000Z";
    await g.recordCitations([renamedEdge.edge!.id, survivor.edge!.id], at);
    await storage.recordAccess([renamedEdge.edge!.id, survivor.edge!.id], at);
    expect(await g.renameEdgeType({ fromType: "met", toType: "knows" })).toMatchObject({ renamed: 1, merged: 1 });
    expect((await g.exploreGraph({ id: a.id })).edges).toContainEqual(expect.objectContaining({ id: survivor.edge!.id, citationCount: 2, lastCitedAt: at, accessCount: 2, lastAccessedAt: at }));
  }));
  test("bound knowledge functions return schema-valid structured results", () => run(async g => {
    const result = await g.storeNode(entity("Ada"));
    expect(check(storeNodeOutput, result)).toBe(true);
    expect(result).toMatchObject({ id: expect.stringMatching(/^entity:/) });
  }));
  test("embeds each node's edges with the far endpoint and edge type", () => run(async g => {
    const ada = await g.storeNode(entity("Ada")), grace = await g.storeNode(entity("Grace"));
    const note = await g.storeNode({ kind: "note", content: "Grace mentors Ada" });
    const knows = await g.storeEdge({ fromId: ada.id, edgeType: "knows", toId: grace.id });
    const references = await g.storeEdge({ fromId: note.id, edgeType: "references", toId: ada.id });
    const view = await g.getNode({ id: ada.id });
    expect(view?.outbound).toEqual([{ id: knows.edge!.id, other: grace.id, edgeType: "knows" }]);
    expect(view?.inbound).toEqual([{ id: references.edge!.id, other: note.id, edgeType: "references" }]);
    expect(await g.getNode({ id: grace.id })).toMatchObject({ inbound: [{ id: knows.edge!.id, other: ada.id, edgeType: "knows" }], outbound: [] });
  }));
  test("search returns the full edges that touch a returned node", () => run(async g => {
    const ada = await g.storeNode(entity("Ada")), grace = await g.storeNode(entity("Grace"));
    const note = await g.storeNode({ kind: "note", content: "Journal entry about a visitor" });
    const knows = await g.storeEdge({ fromId: ada.id, edgeType: "knows", toId: grace.id, context: "met at the fair" });
    const boundary = await g.storeEdge({ fromId: note.id, edgeType: "references", toId: ada.id });
    const result = await g.searchMemory({ query: "Ada", limit: 1 });
    expect(result.entities.map(n => n.id)).toEqual([ada.id]);
    expect(result.edges).toContainEqual(expect.objectContaining({ id: knows.edge!.id, from: ada.id, to: grace.id, edgeType: "knows", context: "met at the fair" }));
    expect(result.edges.map(e => e.id)).toContain(boundary.edge!.id);
    const listed = new Set(result.edges.map(e => e.id));
    for (const node of [...result.entities, ...result.notes]) {
      for (const edge of [...node.inbound, ...node.outbound]) {
        expect(listed.has(edge.id)).toBe(true);
      }
    }
  }));
  test("graph reads match their declared output schemas", () => run(async g => {
    const ada = await g.storeNode(entity("Ada")), grace = await g.storeNode(entity("Grace"));
    await g.storeEdge({ fromId: ada.id, edgeType: "knows", toId: grace.id, context: "met at the fair" });
    expect(check(searchMemoryOutput, await g.searchMemory({ query: "Ada" }))).toBe(true);
    expect(check(exploreGraphOutput, await g.exploreGraph({ id: ada.id }))).toBe(true);
    expect(check(findSimilarOutput, await g.findSimilar({ id: ada.id }))).toBe(true);
  }));
  test("every node read surface embeds the same edges", () => run(async g => {
    const ada = await g.storeNode(entity("Ada")), grace = await g.storeNode(entity("Grace"));
    await g.storeEdge({ fromId: ada.id, edgeType: "knows", toId: grace.id });
    const node = async (surface: string) => {
      const found = surface === "search" ? (await g.searchMemory({ query: "Grace", limit: 5 })).entities.find(n => n.id === grace.id)
        : surface === "similar" ? (await g.findSimilar({ id: ada.id, limit: 5 })).entities.find(n => n.id === grace.id)
          : (await g.exploreGraph({ id: ada.id })).entities.find(n => n.id === grace.id);
      expect(found, surface).toBeDefined();
      return found!;
    };
    for (const surface of ["search", "similar", "explore"]) {
      expect(await node(surface), surface).toMatchObject({ inbound: [{ other: ada.id, edgeType: "knows" }] });
    }
  }));
  test("validates arguments at the library boundary", () => run(async g => {
    const unchecked: UncheckedPayloads = g;
    await assertSettled(expect(unchecked.storeNode({ kind: "entity", name: 12, type: "person" })).rejects.toThrow());
    const result = await g.storeNode(entity("Ada"));
    expect(check(storeNodeOutput, result)).toBe(true);
  }));
  test("registers one extension file per knowledge tool for pi discovery", () => {
    const names = ["memory_search", "memory_get_node", "memory_explore", "memory_store_node", "memory_store_edge", "memory_update_node", "memory_find_similar", "memory_suggest_edges", "memory_merge_nodes", "memory_merge_edges", "memory_remove_edge", "memory_rename_edge_type", "memory_cite"];
    for (const name of names) {
      const kebab = name.replaceAll('_', "-");
      const file = join(import.meta.dir, "..", "packages", "pi-second-brain", "extensions", `${kebab}.ts`);
      expect(existsSync(file)).toBe(true);
    }
  });
  test("mutation tools declare sequential execution; read tools stay parallel", async () => {
    const readTools = ["memory_search", "memory_get_node", "memory_explore", "memory_find_similar", "memory_suggest_edges"];
    const mutationTools = ["memory_store_node", "memory_store_edge", "memory_update_node", "memory_merge_nodes", "memory_merge_edges", "memory_remove_edge", "memory_rename_edge_type", "memory_cite"];
    for (const name of [...mutationTools, ...readTools]) {
      const captured: Array<{ name: string; executionMode?: string }> = [];
      const pi = { registerTool: (definition: { name: string; executionMode?: string }) => captured.push(definition), getSettings: () => ({}), on: () => {} };
      const extension = toolExtensions.get(name);
      if (!extension) {throw new Error(`Unknown tool: ${name}`);}
      extension.register(pi);
      const definition = captured[0];
      expect(definition?.name).toBe(name);
      if (mutationTools.includes(name)) {expect(definition.executionMode).toBe("sequential");}
      else {expect(definition.executionMode).not.toBe("sequential");}
    }
  });
  test("rejects names and non-node IDs in graph reads", () => run(async g => {
    await assertSettled(expect(g.getNode({ id: "Ada" })).rejects.toThrow());
    await assertSettled(expect(g.exploreGraph({ id: "edge:one" })).rejects.toThrow());
    await assertSettled(expect(g.findSimilar({ id: "intake_chunk:one" })).rejects.toThrow());
  }));
  test("rejects record IDs with unbalanced escape brackets", () => run(async g => {
    await assertSettled(expect(g.getNode({ id: "entity:⟨8ge5kqx3rr03btneyw5b" })).rejects.toThrow("Invalid getNode input"));
    await assertSettled(expect(g.getEvidence({ ids: ["intake_chunk:⟨abc"] })).rejects.toThrow("Invalid getEvidence input"));
    const node = await g.storeNode(entity("Grace"));
    expect((await g.getNode({ id: node.id }))?.id).toBe(node.id);
  }));
  test("node reads omit private storage fields", () => run(async g => {
    const n = await g.storeNode(entity("Ada"));
    expect(JSON.stringify(await g.getNode({ id: n.id }))).not.toMatch(/embedding|lease_token|lease_expires/);
  }));
  test("library calls stop when the session signal is cancelled", () => run(async (_g, storage) => {
    const controller = new AbortController(); controller.abort();
    const cancelled = bindKnowledge(cancellableStorage(storage, controller.signal));
    await assertSettled(expect(cancelled.storeNode(entity("Ada"))).rejects.toThrow());
    const result = await bindKnowledge(storage).searchMemory({ query: "Ada" });
    expect(result.entities).toEqual([]);
    expect(result.notes).toEqual([]);
  }));
});
