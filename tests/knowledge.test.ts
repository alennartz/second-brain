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
const link = (label: string, id: string) => `[[${label}|${id}]]`;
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
  test("stores articles independently instead of updating or merging", () => run(async g => {
    const a = await g.storeNode({ kind: "article", content: "same evidence" });
    const b = await g.storeNode({ kind: "article", content: "same evidence" });
    expect(a.id).not.toBe(b.id);
    expect(await g.getNode({ id: a.id })).toEqual(a);
  }));
  test("resolves exact unique names, preserves namesakes by ID, and counts inline occurrences", () => run(async (g, storage) => {
    const first = await g.storeNode(entity("Alex Lee"));
    const second = await g.storeNode(entity("Alex Lee"));
    const grace = await g.storeNode(entity("Grace Hopper"));
    const intro = `${link("Alex Lee", first.id)} met ${link("Alex Lee", second.id)}.`;
    const article = await g.storeNode({
      kind: "article",
      content: `${intro} [[Grace Hopper]] and ${link("Hopper", grace.id)}. [[Alex Lee]], [[grace hopper]], [[Unknown]].`,
    });
    expect(article.content).toBe(`${intro} ${link("Grace Hopper", grace.id)} and ${link("Hopper", grace.id)}. Alex Lee, grace hopper, Unknown.`);
    const references = new Map((await storage.getOutgoingEdges(article.id)).map(edge => [edge.to, edge.count]));
    expect(references).toEqual(new Map([[first.id, 1], [second.id, 1], [grace.id, 2]]));

    await g.updateNode({ id: article.id, field: "content", oldText: article.content!, newText: link("Hopper", grace.id) });
    expect(await storage.getOutgoingEdges(article.id)).toMatchObject([{ to: grace.id, count: 1 }]);
    await g.updateNode({ id: article.id, field: "content", oldText: link("Hopper", grace.id), newText: "Hopper" });
    expect(await storage.getOutgoingEdges(article.id)).toEqual([]);
  }));
  test("reports invalid explicit link IDs and leaves failed article writes unchanged", () => run(async (g, storage) => {
    const ada = await g.storeNode(entity("Ada"));
    const original = `About ${link("Ada", ada.id)}`;
    const article = await g.storeNode({ kind: "article", content: original });
    for (const invalidId of ["entity:imagined", article.id]) {
      await assertSettled(expect(g.storeNode({ kind: "article", content: link("Wrong target", invalidId) })).rejects.toThrow(invalidId));
      await assertSettled(expect(g.updateNode({ id: article.id, field: "content", oldText: original, newText: link("Wrong target", invalidId) })).rejects.toThrow(invalidId));
    }
    expect(await storage.countNodes()).toBe(2);
    expect(await g.getNode({ id: article.id })).toMatchObject({ content: original });
    expect(await storage.getOutgoingEdges(article.id)).toMatchObject([{ to: ada.id, count: 1 }]);
  }));
  test("requires text edits for article-to-entity relationships", () => run(async (g, storage) => {
    const ada = await g.storeNode(entity("Ada"));
    const article = await g.storeNode({ kind: "article", content: link("Ada", ada.id) });
    const [ref] = await storage.getOutgoingEdges(article.id);
    await assertSettled(expect(g.storeEdge({ fromId: article.id, edgeType: "mentions", toId: ada.id })).rejects.toThrow("article text"));
    await assertSettled(expect(g.storeEdge({ fromId: ada.id, edgeType: "featured_in", toId: article.id })).rejects.toThrow("article text"));
    await assertSettled(expect(g.removeEdge({ id: ref.id })).rejects.toThrow("inline"));
    await assertSettled(expect(g.renameEdgeType({ fromType: "references", toType: "mentions" })).rejects.toThrow("inline"));
    expect(await storage.getOutgoingEdges(article.id)).toMatchObject([{ to: ada.id, count: 1 }]);
  }));
  test("propagates scoped freshness to graph writes without allowing older updates to lower it", () => run(async (_g, storage) => {
    const recent = bindKnowledge(storage, { freshnessAt: "2026-01-02T03:00:00+02:00" });
    const older = bindKnowledge(storage, { freshnessAt: "2026-01-01T03:00:00+02:00" });
    const to = await recent.storeNode(entity("Ada"));
    const target = link("Ada", to.id);
    const from = await recent.storeNode({ kind: "article", content: `Captured source about ${target}` });
    const [edge] = await storage.findEdges(from.id, "references", to.id);
    expect(from.freshnessAt).toBe("2026-01-02T03:00:00+02:00");
    expect(edge?.freshnessAt).toBe("2026-01-02T03:00:00+02:00");
    const updated = await older.updateNode({ id: from.id, field: "content", oldText: "Captured", newText: "Updated" });
    expect(updated.content).toBe(`Updated source about ${target}`);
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
  for (const id of ["Ada", "article:missing", "intake_chunk:raw"]) {
    test(`rejects edge endpoint ${id} without creating nodes`, () => run(async g => {
      const a = await g.storeNode(entity("Ada"));
      await assertSettled(expect(g.storeEdge({ fromId: a.id, edgeType: "knows", toId: id })).rejects.toThrow());
      expect(await g.getNode({ id: a.id })).toEqual(a);
    }));
  }
  test("edits exactly one occurrence in a selected field", () => run(async g => {
    const n = await g.storeNode({ kind: "article", content: "Ada wrote articles" });
    const edited = await g.updateNode({ id: n.id, field: "content", oldText: "articles", newText: "programs" });
    expect(edited.content).toBe("Ada wrote programs");
    expect((await g.searchMemory({ query: "programs" })).articles.map(n => n.id)).toContain(n.id);
  }));
  for (const oldText of ["missing", "Ada"]) {
    test(`does not write when exact edit '${oldText}' has zero or multiple matches`, () => run(async g => {
      const n = await g.storeNode({ kind: "article", content: "Ada and Ada" });
      await assertSettled(expect(g.updateNode({ id: n.id, field: "content", oldText, newText: "Grace" })).rejects.toThrow());
      expect(await g.getNode({ id: n.id })).toEqual(n);
    }));
  }
  test("rejects an edit that produces invalid node content", () => run(async g => {
    const n = await g.storeNode({ kind: "article", content: "evidence" });
    await assertSettled(expect(g.updateNode({ id: n.id, field: "content", oldText: "evidence", newText: "" })).rejects.toThrow());
    expect(await g.getNode({ id: n.id })).toEqual(n);
  }));
  test("rejects fields from the other node kind before storage", () => run(async g => {
    const input = { kind: "article" as const, content: "evidence", name: "Ada" };
    await assertSettled(expect(g.storeNode(input)).rejects.toThrow("Field does not belong to node kind"));
  }));
  test("retains earlier committed writes after a later mutation fails", () => run(async g => {
    const n = await g.storeNode(entity("Ada"));
    await assertSettled(expect(g.storeEdge({ fromId: n.id, edgeType: "knows", toId: "entity:missing" })).rejects.toThrow());
    expect(await g.getNode({ id: n.id })).toEqual(n);
  }));
  test("returns absent nodes without fabricating graph records", () => run(async g => {
    expect(await g.getNode({ id: "article:missing" })).toBeUndefined();
  }));
  test("searches memory with bounded public projections", () => run(async g => {
    const n = await g.storeNode({ kind: "article", content: "Ada programs" });
    const result = await g.searchMemory({ query: "Ada", limit: 1 });
    expect(result.articles.map(n => n.id)).toContain(n.id);
    expect(result.articles.length).toBeLessThanOrEqual(1);
    expect(JSON.stringify(result)).not.toMatch(/embedding|lease_token|lease_expires/);
    expect(result.unprocessed).toBeArray();
  }));
  test("graph reads return article summaries without full content", () => run(async g => {
    const n = await g.storeNode({ kind: "article", content: "Ada programs computers", summary: "Ada programs" });
    await g.storeNode({ kind: "article", content: "Ada programs computers too", summary: "Ada programs" });
    const searched = await g.searchMemory({ query: "Ada", limit: 5 });
    const explored = await g.exploreGraph({ id: n.id, depth: 1 });
    const similar = await g.findSimilar({ id: n.id, limit: 5 });
    for (const [surface, article] of [["search", searched.articles.find(x => x.id === n.id)], ["explore", explored.articles.find(x => x.id === n.id)]] as const) {
      expect(article, surface).toBeDefined();
      expect(article!.content, surface).toBeUndefined();
      expect(article!.source, surface).toBeUndefined();
      expect(article!.summary, surface).toBe("Ada programs");
    }
    const similarArticle = similar.articles[0];
    expect(similarArticle).toBeDefined();
    expect(similarArticle.content).toBeUndefined();
    expect(similarArticle.source).toBeUndefined();
    expect(similarArticle.summary).toBe("Ada programs");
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
    await assertSettled(expect(g.getEvidence({ ids: ["article:nope"] })).rejects.toThrow("Invalid getEvidence input"));
  }));
  test("records citations and exposes counts on graph and raw evidence results", () => run(async (g, storage) => {
    const article = await g.storeNode({ kind: "article", content: "Citation evidence" });
    const related = await g.storeNode({ kind: "article", content: "Further facts" });
    const edge = await g.storeEdge({ fromId: article.id, edgeType: "relates_to", toId: related.id });
    await storage.createIntakeChunks("citation-source", [{ chunk_index: 0, total_chunks: 1, content: "Raw source evidence" }]);
    const batch = await storage.claimIntakeBatch("worker", 1000, 60);
    const chunkId = batch!.chunks[0].id;
    await storage.completeIntakeBatch(batch!.lease_token);
    const at = "2026-11-21T12:00:00.000Z";

    expect(await g.recordCitations([article.id, edge.edge!.id, chunkId], at)).toBe(3);
    expect(await g.getNode({ id: article.id })).toMatchObject({ citationCount: 1, lastCitedAt: at });
    const search = await g.searchMemory({ query: "Citation" });
    expect(search.articles.find(record => record.id === article.id)).toMatchObject({ citationCount: 1, lastCitedAt: at });
    expect(check(searchMemoryOutput, search)).toBe(true);
    expect((await g.exploreGraph({ id: article.id })).edges).toContainEqual(expect.objectContaining({ id: edge.edge!.id, citationCount: 1, lastCitedAt: at }));
    expect((await g.getEvidence({ ids: [chunkId] })).chunks[0]).toMatchObject({ id: chunkId, citation_count: 1, last_cited_at: at });
  }));
  test("counts explicit node and evidence fetches but not search or graph discovery", () => run(async (g, storage) => {
    const article = await g.storeNode({ kind: "article", content: "Access evidence about Ada" });
    const related = await g.storeNode({ kind: "article", content: "Other evidence about Ada" });
    const edge = await g.storeEdge({ fromId: article.id, edgeType: "relates_to", toId: related.id });
    await storage.createIntakeChunks("access-source", [{ chunk_index: 0, total_chunks: 1, content: "Explicit source evidence" }]);
    const batch = await storage.claimIntakeBatch("worker", 1000, 60);
    const chunkId = batch!.chunks[0].id;

    expect(await g.getNode({ id: article.id })).toMatchObject({ id: article.id });
    expect(await storage.getNode(article.id)).toMatchObject({ accessCount: 1, lastAccessedAt: expect.any(String) });
    expect(await storage.getEdge(edge.edge!.id)).toMatchObject({ accessCount: 1, lastAccessedAt: expect.any(String) });
    expect(await storage.getNode(related.id)).not.toHaveProperty("accessCount");

    expect((await g.getEvidence({ ids: [chunkId, "intake_chunk:missing"] })).chunks).toHaveLength(1);
    expect((await storage.getIntakeChunks([chunkId]))[0]).toMatchObject({ access_count: 1, last_accessed_at: expect.any(String) });
    await g.searchMemory({ query: "Ada" });
    await g.exploreGraph({ id: article.id });
    await g.findSimilar({ id: article.id });
    expect(await storage.getNode(article.id)).toMatchObject({ accessCount: 1 });
    expect(await storage.getEdge(edge.edge!.id)).toMatchObject({ accessCount: 1 });
    expect(await storage.getNode(related.id)).not.toHaveProperty("accessCount");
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
    const article = await g.storeNode({ kind: "article", content: `${link("Ada", a.id)} met ${link("Grace", b.id)}.` });
    expect(await g.findUnlinkedCooccurrences({})).toContainEqual(expect.objectContaining({ sharedArticleIds: [article.id] }));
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
  test("retargets links in every affected article during an entity merge", () => run(async (g, storage) => {
    const ada = await g.storeNode(entity("Ada Lovelace"));
    const alias = await g.storeNode(entity("A. Lovelace"));
    const first = await g.storeNode({ kind: "article", content: `${link("Ada", ada.id)} and ${link("A. Lovelace", alias.id)}` });
    const second = await g.storeNode({ kind: "article", content: link("A. Lovelace", alias.id) });
    await g.mergeNodes({ survivorId: ada.id, loserIds: [alias.id] });
    expect(await g.getNode({ id: first.id })).toMatchObject({ content: `${link("Ada", ada.id)} and ${link("A. Lovelace", ada.id)}` });
    expect(await g.getNode({ id: second.id })).toMatchObject({ content: link("A. Lovelace", ada.id) });
    expect(await storage.getOutgoingEdges(first.id)).toMatchObject([{ to: ada.id, count: 2 }]);
    expect(await storage.getOutgoingEdges(second.id)).toMatchObject([{ to: ada.id, count: 1 }]);
    expect(await g.getNode({ id: alias.id })).toBeUndefined();
  }));
  test("keeps the evidence from both articles when they merge", () => run(async (g, storage) => {
    const survivor = await g.storeNode({ kind: "article", content: "First claim" });
    const loser = await g.storeNode({ kind: "article", content: "Second claim" });
    const evidence = [];
    for (const node of [survivor, loser]) {
      await storage.createIntakeChunks(node.id, [{ chunk_index: 0, total_chunks: 1, content: node.content! }]);
      const batch = await storage.claimIntakeBatch("worker", 1000, 60);
      evidence.push(batch!.chunks[0].id);
      await storage.completeIntakeBatch(batch!.lease_token, [node.id]);
    }
    await g.mergeNodes({ survivorId: survivor.id, loserIds: [loser.id], survivorFields: { content: "First claim. Second claim." } });
    expect(await g.getNode({ id: survivor.id })).toMatchObject({ evidence });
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
  test("shows article references only in body text, with explicit edges kept separate", () => run(async (g, storage) => {
    const ada = await g.storeNode(entity("Ada")), grace = await g.storeNode(entity("Grace"));
    const content = `Mentorship with ${link("Ada", ada.id)}`;
    const article = await g.storeNode({ kind: "article", content });
    const related = await g.storeNode({ kind: "article", content: "Mentoring outcomes" });
    const knows = await g.storeEdge({ fromId: ada.id, edgeType: "knows", toId: grace.id });
    const relates = await g.storeEdge({ fromId: article.id, edgeType: "relates_to", toId: related.id });
    expect(await g.getNode({ id: article.id })).toMatchObject({
      content,
      outbound: [{ id: relates.edge!.id, other: related.id, edgeType: "relates_to" }],
    });
    expect(await g.getNode({ id: ada.id })).toMatchObject({ inbound: [], outbound: [{ id: knows.edge!.id, other: grace.id, edgeType: "knows" }] });
    expect(await g.getNode({ id: grace.id })).toMatchObject({ inbound: [{ id: knows.edge!.id, other: ada.id, edgeType: "knows" }] });
    const neighborhood = await g.exploreGraph({ id: ada.id });
    expect(neighborhood.articles.map(node => node.id)).toContain(article.id);
    expect(neighborhood.edges.some(edge => edge.edgeType === "references")).toBe(false);
    expect(await storage.findEdges(article.id, "references", ada.id)).toMatchObject([{ count: 1 }]);
  }));
  test("search returns full explicit edges for returned nodes", () => run(async g => {
    const ada = await g.storeNode(entity("Ada")), grace = await g.storeNode(entity("Grace"));
    await g.storeNode({ kind: "article", content: `Journal entry about ${link("a visitor", ada.id)}` });
    const knows = await g.storeEdge({ fromId: ada.id, edgeType: "knows", toId: grace.id, context: "met at the fair" });
    const result = await g.searchMemory({ query: "Ada", limit: 1 });
    expect(result.entities.map(n => n.id)).toEqual([ada.id]);
    expect(result.edges).toContainEqual(expect.objectContaining({ id: knows.edge!.id, from: ada.id, to: grace.id, edgeType: "knows", context: "met at the fair" }));
    expect(result.edges.some(edge => edge.edgeType === "references")).toBe(false);
    const listed = new Set(result.edges.map(e => e.id));
    for (const node of [...result.entities, ...result.articles]) {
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
    expect(result.articles).toEqual([]);
  }));
});
