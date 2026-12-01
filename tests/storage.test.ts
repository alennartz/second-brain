import { describe, expect, test } from "bun:test";
import { assertSettled } from "./support/assertions";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EmbedderStub } from '../src/embeddings/embedder.ts';
import type { EmbedderResolver } from '../src/embeddings/embedder.ts';
import { createEmbeddedStorage } from '../src/storage/embedded.ts';
import { splitSource } from "../src/core/chunking.ts";
import type { EmbeddedStorageOptions } from '../src/storage/embedded.ts';
import type { Storage } from "../src/storage/storage.ts";

const article = (content: string, source = "api") => ({
  kind: "article" as const,
  content,
  source,
});

const entity = (name: string) => ({
  kind: "entity" as const,
  name,
  type: "person",
});

function vectorsFor(text: string): ReadonlyArray<number> {
  if (text === "alpha") {return [1, 0, 0];}
  if (text.includes("semantic")) {return [1, 0, 0];}
  if (text.includes("lexical")) {return [0, 1, 0];}
  if (text.includes("Ada")) {return [1, 0, 0];}
  if (text.includes("Grace")) {return [0.8, 0.6, 0];}
  return [0, 0, 1];
}

type StorageFixture = {
  storage: Storage;
  embedder: EmbedderStub;
  root: string;
};

async function withStorage<T>(
  body: (fixture: StorageFixture) => Promise<T>,
  resolve: EmbedderResolver = (text) => vectorsFor(text),
  clock?: () => Date,
  options?: Partial<EmbeddedStorageOptions>,
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "second-brain-storage-"));
  const embedder = new EmbedderStub(resolve);
  const resolved: EmbeddedStorageOptions = {
    dbPath: join(root, "brain.surreal"),
    embeddingDimensions: 3,
    embedder,
    ...(clock && { clock }),
    ...options,
  };
  let storage: Storage | undefined;
  try {
    storage = createEmbeddedStorage(resolved);
    await storage.init();
    return await body({ storage, embedder, root });
  } finally {
    if (storage) {await storage.close();}
    await rm(root, { recursive: true, force: true });
  }
}

const paragraph = (topic: string) =>
  Array.from({ length: 12 }, (_, i) => `The ${topic} pattern ${i} held steady through the period. `).join("");

describe("Storage graph boundary", () => {
  test("retains exact intake text across chunk storage and processing", async () => {
    await withStorage(async ({ storage }) => {
      const text = `  ${"x".repeat(3997)}😀${" ".repeat(8000)}end\n`;
      const contents = splitSource(text, 4000);
      await storage.createIntakeChunks("lossless", contents.map((content, chunk_index) => ({
        content, chunk_index, total_chunks: contents.length,
      })));
      const batch = await storage.claimIntakeBatch("worker", 100_000, 60);
      expect(batch).toBeDefined();
      expect(batch!.chunks.map(chunk => chunk.content).join("")).toBe(text);
      const ids = batch!.chunks.map(chunk => chunk.id);
      await storage.completeIntakeBatch(batch!.lease_token);
      const retained = await storage.getIntakeChunks(ids);
      expect(retained.map(chunk => chunk.content).join("")).toBe(text);
    });
  });

  test("opens and closes an isolated database without leaking its driver", async () => {
    await withStorage(async ({ storage }) => {
      expect(storage).toHaveProperty("createNode");
      expect(storage).not.toHaveProperty("query");
    });
  });

  test("persists independent article and entity records with canonical IDs", async () => {
    await withStorage(async ({ storage }) => {
      const createdArticle = await storage.createNode(article("Ada writes programs"));
      const createdEntity = await storage.createNode(entity("Ada"));

      expect(createdArticle.id).toMatch(/^article:/);
      expect(createdEntity.id).toMatch(/^entity:/);
      expect(createdArticle.id).not.toBe(createdEntity.id);
      expect(createdArticle).toMatchObject({
        kind: "article",
        content: "Ada writes programs",
        source: "api",
      });
      expect(createdEntity).toMatchObject({
        kind: "entity",
        name: "Ada",
        type: "person",
      });
      expect(await storage.getNode(createdArticle.id)).toEqual(createdArticle);
      expect(await storage.getNode(createdEntity.id)).toEqual(createdEntity);
      expect(JSON.stringify(createdArticle)).not.toMatch(/embedding|RecordID|datetime/);
    });
  });

  test("records unique citations on nodes, edges, and processed document chunks", async () => {
    await withStorage(async ({ storage }) => {
      const entityRecord = await storage.createNode(entity("Ada"));
      const articleRecord = await storage.createNode(article(`Citation target [[Ada|${entityRecord.id}]]`));
      const [edgeRecord] = await storage.getOutgoingEdges(articleRecord.id);
      await storage.createIntakeChunks("citation-source", [{ chunk_index: 0, total_chunks: 1, content: "Raw source evidence" }]);
      const batch = await storage.claimIntakeBatch("worker", 1000, 60);
      const chunkId = batch!.chunks[0].id;
      await storage.completeIntakeBatch(batch!.lease_token);
      const firstAt = "2026-11-21T12:00:00.000Z";

      expect(await storage.recordCitations([articleRecord.id, articleRecord.id, entityRecord.id, edgeRecord.id, chunkId, "article:missing"], firstAt)).toBe(4);
      expect(await storage.getNode(articleRecord.id)).toMatchObject({ citationCount: 1, lastCitedAt: firstAt });
      expect(await storage.getNode(entityRecord.id)).toMatchObject({ citationCount: 1, lastCitedAt: firstAt });
      expect(await storage.getEdge(edgeRecord.id)).toMatchObject({ citationCount: 1, lastCitedAt: firstAt });
      expect((await storage.getIntakeChunks([chunkId]))[0]).toMatchObject({ state: "processed", citation_count: 1, last_cited_at: firstAt });

      const secondAt = "2026-11-21T13:00:00.000Z";
      expect(await storage.recordCitations([articleRecord.id, edgeRecord.id], secondAt)).toBe(2);
      expect(await storage.getNode(articleRecord.id)).toMatchObject({ citationCount: 2, lastCitedAt: secondAt });
      expect(await storage.getEdge(edgeRecord.id)).toMatchObject({ citationCount: 2, lastCitedAt: secondAt });
      expect(await storage.recordCitations([articleRecord.id], firstAt)).toBe(1);
      expect(await storage.getNode(articleRecord.id)).toMatchObject({ citationCount: 3, lastCitedAt: secondAt });
    });
  });

  test("preserves concurrent citation increments", async () => {
    await withStorage(async ({ storage }) => {
      const target = await storage.createNode(article("Concurrent citation target"));
      const at = "2026-11-21T12:00:00.000Z";
      await Promise.all(Array.from({ length: 8 }, () => storage.recordCitations([target.id], at)));
      expect(await storage.getNode(target.id)).toMatchObject({ citationCount: 8, lastCitedAt: at });
    });
  });

  test("records unique access counts on nodes, edges, and document chunks", async () => {
    await withStorage(async ({ storage }) => {
      const entityRecord = await storage.createNode(entity("Ada"));
      const articleRecord = await storage.createNode(article(`Access target [[Ada|${entityRecord.id}]]`));
      const [edgeRecord] = await storage.getOutgoingEdges(articleRecord.id);
      await storage.createIntakeChunks("access-source", [{ chunk_index: 0, total_chunks: 1, content: "Raw access evidence" }]);
      const batch = await storage.claimIntakeBatch("worker", 1000, 60);
      const chunkId = batch!.chunks[0].id;
      const firstAt = "2026-11-21T12:00:00.000Z";

      expect(await storage.recordAccess([articleRecord.id, articleRecord.id, entityRecord.id, edgeRecord.id, chunkId, "article:missing"], firstAt)).toBe(4);
      expect(await storage.getNode(articleRecord.id)).toMatchObject({ accessCount: 1, lastAccessedAt: firstAt });
      expect(await storage.getNode(entityRecord.id)).toMatchObject({ accessCount: 1, lastAccessedAt: firstAt });
      expect(await storage.getEdge(edgeRecord.id)).toMatchObject({ accessCount: 1, lastAccessedAt: firstAt });
      expect((await storage.getIntakeChunks([chunkId]))[0]).toMatchObject({ access_count: 1, last_accessed_at: firstAt });

      const secondAt = "2026-11-21T13:00:00.000Z";
      await storage.recordAccess([articleRecord.id, edgeRecord.id], secondAt);
      await storage.recordAccess([articleRecord.id], "2026-11-21T15:00:00+03:00");
      expect(await storage.getNode(articleRecord.id)).toMatchObject({ accessCount: 3, lastAccessedAt: secondAt });
      expect(await storage.getEdge(edgeRecord.id)).toMatchObject({ accessCount: 2, lastAccessedAt: secondAt });
    });
  });

  test("preserves concurrent access increments", async () => {
    await withStorage(async ({ storage }) => {
      const target = await storage.createNode(article("Concurrent access target"));
      const at = "2026-11-21T12:00:00.000Z";
      await Promise.all(Array.from({ length: 8 }, () => storage.recordAccess([target.id], at)));
      expect(await storage.getNode(target.id)).toMatchObject({ accessCount: 8, lastAccessedAt: at });
    });
  });

  test("updates fields without replacing unrelated state and re-embeds searchable text", async () => {
    await withStorage(async ({ storage, embedder }) => {
      const created = await storage.createNode(article("Original text", "cli"));
      const callsBeforeSummary = embedder.calls.length;

      const withSummary = await storage.updateNodeFields(created.id, {
        summary: "Short summary",
      });
      expect(withSummary).toMatchObject({
        id: created.id,
        content: "Original text",
        source: "cli",
        summary: "Short summary",
      });
      // Chunk headers embed the summary, so the context header changes and re-embedding runs.
      expect(embedder.calls.length).toBe(callsBeforeSummary + 1);
      expect(embedder.calls.at(-1)?.text).toContain("Short summary");
      expect(embedder.calls.at(-1)?.text).toContain("Original text");

      const callsBeforeContent = embedder.calls.length;
      const updated = await storage.updateNodeFields(created.id, {
        content: "Updated text",
      });
      expect(updated).toMatchObject({
        id: created.id,
        content: "Updated text",
        summary: "Short summary",
      });
      expect(embedder.calls.length).toBe(callsBeforeContent + 1);
      expect(embedder.calls.at(-1)?.text).toContain("Updated text");
      expect(embedder.calls.at(-1)?.text).toContain("Short summary");
    });
  });

  test("embeds a short article as a single chunk and finds it by search", async () => {
    await withStorage(async ({ storage, embedder }) => {
      const created = await storage.createNode(article("Compact thought", "cli"));
      expect(embedder.calls).toHaveLength(1);
      expect(embedder.calls[0]?.text).toBe("source: cli\nCompact thought");
      const found = await storage.searchCandidates("Compact", 5);
      expect(found.nodes.map((node) => node.id)).toContain(created.id);
      // Storage returns full records; the tool surface strips article content.
      const hit = found.nodes.find((node) => node.id === created.id)!;
      expect(hit.content).toBe("Compact thought");
      expect((await storage.getNode(created.id))?.content).toBe("Compact thought");
    });
  });

  test("ranks articles matching both lexical and vector signals above single-signal articles", async () => {
    await withStorage(
      async ({ storage }) => {
        const both = await storage.createNode(article("alpha alpha north evidence"));
        const lexicalOnly = await storage.createNode(article("alpha glossary unrelated", "south"));
        const vectorOnly = await storage.createNode(article("plain filler words", "north"));
        const found = await storage.searchCandidates("alpha", 5);
        const ids = found.nodes.map((node) => node.id);
        expect(ids.indexOf(both.id)).toBe(0);
        expect(ids).toContain(lexicalOnly.id);
        expect(ids).toContain(vectorOnly.id);
      },
      (text) => {
        if (text === "alpha" || text.includes("alpha alpha")) {return [1, 0, 0];}
        if (text.includes("plain filler words")) {return [0.6, 0.8, 0];}
        if (text.includes("alpha glossary")) {return [0, 1, 0];}
        if (text.includes("beta")) {return [0, 0, 1];}
        return [0.4, 0.4, 0.2];
      },
      undefined,
      { articleChunkChars: 200 },
    );
  });

  test("surfaces an article whose later chunk carries the only matching topic", async () => {
    const content = `${paragraph("revenue")}\n\n${paragraph("churn")}`;
    await withStorage(
      async ({ storage }) => {
        const created = await storage.createNode(article(content));
        const found = await storage.searchCandidates("churn", 5);
        expect(found.nodes.map((node) => node.id)).toContain(created.id);
      },
      (text) => {
        if (text.includes("revenue")) {return [1, 0, 0];}
        if (text.includes("churn")) {return [0, 1, 0];}
        return [0.5, 0.5, 0.5];
      },
      undefined,
      { articleChunkChars: 200 },
    );
  });

  test("finds similar articles through the candidate's most related chunk", async () => {
    const mixed = `${paragraph("revenue")}\n\n${paragraph("churn")}`;
    await withStorage(
      async ({ storage }) => {
        const source = await storage.createNode(article(mixed));
        const churnArticle = await storage.createNode(article(paragraph("churn")));
        const uptimeArticle = await storage.createNode(article(paragraph("uptime")));
        const similar = await storage.findSimilarCandidates(source.id, 5);
        const ids = similar.map((node) => node.id);
        expect(ids).toContain(churnArticle.id);
        expect(ids).not.toContain(uptimeArticle.id);
      },
      (text) => {
        if (text.includes("revenue")) {return [1, 0, 0];}
        if (text.includes("churn")) {return [0, 1, 0];}
        if (text.includes("uptime")) {return [0, 0, 1];}
        return [0.5, 0.5, 0.5];
      },
      undefined,
      { articleChunkChars: 200 },
    );
  });

  test("drops stale chunks when article content changes", async () => {
    await withStorage(
      async ({ storage }) => {
        const created = await storage.createNode(article(`${paragraph("revenue")}\n\n${paragraph("churn")}`));
        await storage.updateNodeFields(created.id, { content: paragraph("revenue") });
        const found = await storage.searchCandidates("churn", 5);
        expect(found.nodes.map((node) => node.id)).not.toContain(created.id);
        const stillFound = await storage.searchCandidates("revenue", 5);
        expect(stillFound.nodes.map((node) => node.id)).toContain(created.id);
      },
      (text) => {
        if (text.includes("revenue")) {return [1, 0, 0];}
        if (text.includes("churn")) {return [0, 1, 0];}
        return [0.5, 0.5, 0.5];
      },
      undefined,
      { articleChunkChars: 200 },
    );
  });

  test("re-embeds entity name or description changes", async () => {
    await withStorage(async ({ storage, embedder }) => {
      const created = await storage.createNode({
        kind: "entity",
        name: "Ada",
        type: "person",
      });
      const afterCreate = embedder.calls.length;
      await storage.updateNodeFields(created.id, { name: "Grace" });
      await storage.updateNodeFields(created.id, { description: "New description" });
      expect(embedder.calls.slice(afterCreate).map((call) => call.text)).toEqual([
        "Grace",
        "New description",
      ]);
    });
  });

  test("rolls back a failed re-embedding call and preserves the prior record", async () => {
    let fail = false;
    await withStorage(
      async ({ storage }) => {
        const created = await storage.createNode(article("Stable text"));
        fail = true;

        await assertSettled(expect(
          storage.updateNodeFields(created.id, { content: "Rejected text" }),
        ).rejects.toThrow("embedding unavailable"));
        expect(await storage.getNode(created.id)).toEqual(created);
      },
      (text) => {
        if (fail && text.includes("Rejected text")) {throw new Error("embedding unavailable");}
        return vectorsFor(text);
      },
    );
  });

  test("deletes one node without fabricating a missing record", async () => {
    await withStorage(async ({ storage }) => {
      const created = await storage.createNode(article("To remove"));
      await storage.deleteNode(created.id);
      expect(await storage.getNode(created.id)).toBeUndefined();
      await assertSettled(expect(storage.deleteNode(created.id)).resolves.toBeUndefined());
    });
  });

  test("keeps the label but removes the reference when an entity is deleted", async () => {
    await withStorage(async ({ storage }) => {
      const ada = await storage.createNode(entity("Ada"));
      const source = await storage.createNode(article(`About [[Ada|${ada.id}]].`));
      await storage.deleteNode(ada.id);
      expect(await storage.getNode(source.id)).toMatchObject({ content: "About Ada." });
      expect(await storage.getOutgoingEdges(source.id)).toEqual([]);
    });
  });

  test("persists directed relations and exposes both traversal directions", async () => {
    await withStorage(async ({ storage }) => {
      const from = await storage.createNode(article("Source"));
      const to = await storage.createNode(article("Target"));
      const edge = await storage.createEdge({
        fromId: from.id,
        edgeType: "relates_to",
        toId: to.id,
        context: "Both articles describe the same event",
      });

      expect(edge.id).toMatch(/^relates_to:/);
      expect(edge).toMatchObject({
        from: from.id,
        to: to.id,
        edgeType: "relates_to",
        context: "Both articles describe the same event",
      });
      expect(await storage.getEdge(edge.id)).toEqual(edge);
      expect(await storage.getOutgoingEdges(from.id)).toContainEqual(edge);
      expect(await storage.getIncomingEdges(to.id)).toContainEqual(edge);
      expect(await storage.findEdges(from.id, "relates_to", to.id)).toContainEqual(edge);

      await storage.deleteEdge(edge.id);
      expect(await storage.getEdge(edge.id)).toBeUndefined();
      expect(await storage.getNode(from.id)).toEqual(from);
      expect(await storage.getNode(to.id)).toEqual(to);
    });
  });

  test("fuses lexical and vector candidates into bounded public search results", async () => {
    await withStorage(async ({ storage, embedder }) => {
      const lexical = await storage.createNode(article("alpha lexical evidence"));
      const semantic = await storage.createNode(article("semantic only evidence"));
      await storage.createNode(article("unrelated evidence"));

      const callsBeforeSearch = embedder.calls.length;
      const result = await storage.searchCandidates("alpha", 2);
      const ids = result.nodes.map((candidate) => candidate.id);
      expect(ids).toEqual(expect.arrayContaining([lexical.id, semantic.id]));
      expect(result.nodes.length).toBeLessThanOrEqual(2);
      expect(embedder.calls.slice(callsBeforeSearch).map((call) => call.text)).toEqual(["alpha"]);
      expect(result.unprocessed).toEqual([]);
      expect(JSON.stringify(result)).not.toMatch(/embedding|lease_token|lease_expires/);
    });
  });

  test("returns queued evidence separately from graph candidates", async () => {
    await withStorage(async ({ storage }) => {
      const graphNode = await storage.createNode(article("Ada graph evidence"));
      await storage.createIntakeChunks("capture-search", [
        {
          chunk_index: 0,
          total_chunks: 1,
          content: "Ada queued evidence",
          source: "api",
          hints: ["queued"],
        },
      ]);

      const result = await storage.searchCandidates("Ada", 10);
      expect(result.nodes.map((candidate) => candidate.id)).toContain(graphNode.id);
      expect(result.unprocessed).toContainEqual(
        expect.objectContaining({
          intake_id: "capture-search",
          content: "Ada queued evidence",
          captured_at: expect.any(String),
        }),
      );
      expect(JSON.stringify(result.unprocessed)).not.toMatch(
        /embedding|lease_token|lease_expires|attempt_count/,
      );
    });
  });

  test("returns similar candidates without returning the source or vectors", async () => {
    await withStorage(async ({ storage }) => {
      const source = await storage.createNode(entity("Ada"));
      const nearest = await storage.createNode(entity("Grace"));
      await storage.createNode(article("unrelated evidence"));

      const result = await storage.findSimilarCandidates(source.id, 2);
      expect(result.map((candidate) => candidate.id)).not.toContain(source.id);
      expect(result.map((candidate) => candidate.id)).toContain(nearest.id);
      expect(JSON.stringify(result)).not.toMatch(/embedding/);
    });
  });

  test("uses lexical and vector evidence within the source node kind", async () => {
    await withStorage(
      async ({ storage }) => {
        const source = await storage.createNode({
          kind: "entity",
          name: "Astra",
          type: "model",
          description: "A model with an older description",
        });
        const exactName = await storage.createNode({
          kind: "entity",
          name: "Astra",
          type: "model",
          description: "A completely different description",
        });
        const misleadingArticle = await storage.createNode(
          article("Astra is mentioned in unrelated evidence"),
        );

        const result = await storage.findSimilarCandidates(source.id, 1);
        expect(result.map((candidate) => candidate.id)).toEqual([exactName.id]);
        expect(result.map((candidate) => candidate.id)).not.toContain(
          misleadingArticle.id,
        );
      },
      (text) => {
        if (text.includes("older description")) {return [1, 0, 0];}
        if (text.includes("completely different")) {return [0, 1, 0];}
        return [0, 0, 1];
      },
    );
  });
});

describe("Storage intake boundary", () => {
  const chunks = [
    {
      chunk_index: 0,
      total_chunks: 2,
      content: "Ada wrote the first program.",
      source: "api",
      hints: ["history"],
      captured_at: "2026-01-01T00:00:00+02:00",
    },
    {
      chunk_index: 1,
      total_chunks: 2,
      content: "Grace reviewed the second program.",
      source: "api",
      hints: ["history"],
      captured_at: "2026-01-01T00:00:00+02:00",
    },
  ] as const;

  test("stages searchable chunks, leases them contiguously, then acknowledges them", async () => {
    await withStorage(async ({ storage }) => {
      expect(await storage.createIntakeChunks("capture-1", chunks, "retry-1")).toBe(2);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(2);

      const batch = await storage.claimIntakeBatch("worker-1", 10_000, 300);
      expect(batch).toBeDefined();
      expect(batch?.intake_id).toBe("capture-1");
      expect(batch?.chunks.map((chunk) => chunk.chunk_index)).toEqual([0, 1]);
      expect(batch?.chunks.every((chunk) => chunk.state === "leased")).toBe(true);
      expect(batch?.chunks.every((chunk) => chunk.lease_token === batch.lease_token)).toBe(true);
      expect(batch?.chunks.map(chunk => chunk.captured_at)).toEqual(["2026-01-01T00:00:00+02:00", "2026-01-01T00:00:00+02:00"]);

      expect(await storage.renewIntakeBatch(batch!.lease_token, 300)).toBe(2);
      expect((await storage.intakeQueueSnapshot()).leased).toBe(2);
      await storage.releaseIntakeBatch(
        batch!.lease_token,
        "temporary failure",
        "1970-01-01T00:00:00.000Z",
      );
      expect((await storage.intakeQueueSnapshot()).retry_wait).toBe(2);
      expect((await storage.intakeQueueSnapshot()).recent_errors).toEqual([
        expect.objectContaining({ intake_id: "capture-1", error: "temporary failure" }),
      ]);

      const retry = await storage.claimIntakeBatch("worker-1", 10_000, 300);
      expect(retry?.chunks.map((chunk) => chunk.chunk_index)).toEqual([0, 1]);
      expect(await storage.completeIntakeBatch(retry!.lease_token)).toBe(2);
      const retained = await storage.getIntakeChunks([batch!.chunks[0].id, batch!.chunks[1].id]);
      expect(retained).toHaveLength(2);
      expect(retained.every((chunk) => chunk.state === "processed")).toBe(true);
      const snapshot = await storage.intakeQueueSnapshot();
      expect(snapshot.ready).toBe(0);
      expect(snapshot.leased).toBe(0);
      expect(snapshot.retry_wait).toBe(0);
      expect(snapshot.processed).toBe(2);
      expect(await storage.createIntakeChunks("capture-replay", chunks, "retry-1")).toBe(2);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(0);
      expect(await storage.searchIntakeChunks("program", 10)).toEqual([]);
      expect((await storage.searchCandidates("program", 10)).unprocessed).toEqual([]);
    });
  });

  test("records batch chunk IDs as evidence on the articles a clean batch touched", async () => {
    await withStorage(async ({ storage }) => {
      await storage.createIntakeChunks("capture-evidence", chunks, "evidence-key");
      const batch = await storage.claimIntakeBatch("worker-1", 10_000, 300);
      expect(batch).toBeDefined();
      const article = await storage.createNode({ kind: "article", content: "Ada wrote the program articles.", summary: "Program history" });
      expect(await storage.completeIntakeBatch(batch!.lease_token, [article.id])).toBe(2);
      const updated = await storage.getNode(article.id);
      expect([...updated?.evidence ?? []].sort()).toEqual(batch!.chunks.map(chunk => chunk.id).sort());
      const evidence = await storage.getIntakeChunks(updated!.evidence!);
      expect(evidence.map(chunk => chunk.content).sort()).toEqual(["Ada wrote the first program.", "Grace reviewed the second program."]);
      expect(evidence.every(chunk => chunk.state === "processed")).toBe(true);
    });
  });

  test("processed chunks never block later chunks of the same document", async () => {
    await withStorage(async ({ storage }) => {
      await storage.createIntakeChunks("capture-split", chunks);
      const first = await storage.claimIntakeBatch("worker-1", 11, 300);
      expect(first?.chunks.map(chunk => chunk.chunk_index)).toEqual([0]);
      expect(await storage.completeIntakeBatch(first!.lease_token)).toBe(1);
      const second = await storage.claimIntakeBatch("worker-2", 11, 300);
      expect(second?.chunks.map(chunk => chunk.chunk_index)).toEqual([1]);
      expect(await storage.completeIntakeBatch(second!.lease_token)).toBe(1);
      expect((await storage.intakeQueueSnapshot()).processed).toBe(2);
    });
  });

  test("reclaims expired leases and rejects stale ownership operations", async () => {
    let now = new Date("2026-01-01T00:00:00.000Z");
    await withStorage(
      async ({ storage }) => {
        await storage.createIntakeChunks("capture-expiry", [chunks[0]]);
        const first = await storage.claimIntakeBatch("worker-old", 10_000, 60);
        expect(first).toBeDefined();

        now = new Date("2026-01-01T00:01:01.000Z");
        const reclaimed = await storage.claimIntakeBatch("worker-new", 10_000, 60);
        expect(reclaimed).toBeDefined();
        expect(reclaimed?.lease_token).not.toBe(first?.lease_token);
        expect(reclaimed?.chunks[0]?.lease_token).toBe(reclaimed?.lease_token);

        expect(await storage.renewIntakeBatch(first!.lease_token, 60)).toBe(0);
        expect(await storage.completeIntakeBatch(first!.lease_token)).toBe(0);
        await storage.releaseIntakeBatch(
          first!.lease_token,
          "stale worker failure",
          "2026-01-01T00:00:00.000Z",
        );
        expect((await storage.intakeQueueSnapshot()).leased).toBe(1);
        expect((await storage.intakeQueueSnapshot()).retry_wait).toBe(0);
        expect((await storage.intakeQueueSnapshot()).recent_errors).toEqual([]);

        expect(await storage.completeIntakeBatch(reclaimed!.lease_token)).toBe(1);
        expect((await storage.intakeQueueSnapshot()).leased).toBe(0);
      },
      (text) => vectorsFor(text),
      () => now,
    );
  });

  test("enforces idempotent replay by content fingerprint", async () => {
    await withStorage(async ({ storage, embedder }) => {
      const first = await storage.createIntakeChunks("capture-2", [chunks[0]], "mobile-retry");
      const callsAfterFirst = embedder.calls.length;
      const replay = await storage.createIntakeChunks("capture-2", [chunks[0]], "mobile-retry");
      expect(first).toBe(1);
      expect(replay).toBe(1);
      expect(embedder.calls.length).toBe(callsAfterFirst);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(1);

      const changed = { ...chunks[0], content: "Different source content." };
      await assertSettled(expect(
        storage.createIntakeChunks("capture-2", [changed], "mobile-retry"),
      ).rejects.toThrow());
      const changedCapture = { ...chunks[0], captured_at: "2026-01-02T00:00:00Z" };
      await assertSettled(expect(
        storage.createIntakeChunks("capture-2", [changedCapture], "mobile-retry"),
      ).rejects.toThrow());
      expect(await storage.searchIntakeChunks("Ada", 10)).toHaveLength(1);
    });
  });

  test("does not leave partial queue rows when batch embedding fails", async () => {
    await withStorage(
      async ({ storage }) => {
        await assertSettled(expect(
          storage.createIntakeChunks("capture-3", chunks, "failed-batch"),
        ).rejects.toThrow("batch embedding failed"));
        expect(await storage.searchIntakeChunks("program", 10)).toEqual([]);
        expect((await storage.intakeQueueSnapshot()).ready).toBe(0);
        expect(await storage.createIntakeChunks("capture-recovery", [{ chunk_index: 0, total_chunks: 1, content: "Recovery", source: "api", hints: [], captured_at: "2026-01-01T00:00:00Z" }], "failed-batch")).toBe(1);
      },
      (text) => {
        if (text.includes("Grace")) {throw new Error("batch embedding failed");}
        return vectorsFor(text);
      },
    );
  });

  test("pauses, resumes, and discards only the selected intake", async () => {
    await withStorage(async ({ storage }) => {
      await storage.createIntakeChunks("capture-a", [chunks[0]]);
      await storage.createIntakeChunks("capture-b", [chunks[1]]);

      expect(await storage.setIntakePaused("capture-a", true)).toBe(1);
      expect((await storage.intakeQueueSnapshot()).paused).toBe(1);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(1);
      expect(await storage.setIntakePaused("capture-a", false)).toBe(1);
      expect((await storage.intakeQueueSnapshot()).paused).toBe(0);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(2);

      expect(await storage.deleteIntake("capture-a")).toBe(1);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(1);
      expect(await storage.deleteIntake("capture-b")).toBe(1);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(0);
    });
  });
});

describe("Storage transaction boundary", () => {
  test("enumerates edge types inside and outside an atomic graph transaction", async () => {
    await withStorage(async ({ storage }) => {
      const a = await storage.createNode(entity("Ada"));
      const b = await storage.createNode(entity("Grace"));
      const edge = await storage.createEdge({ fromId: a.id, edgeType: "mentored", toId: b.id });
      await storage.createEdge({ fromId: a.id, edgeType: "relates_to", toId: b.id });
      expect(await storage.getEdgesByType("mentored")).toEqual([edge]);
      expect(await storage.getEdgesByType("missing_type")).toEqual([]);
      await storage.withTransaction(async tx => {
        expect(await tx.getEdgesByType("mentored")).toEqual([edge]);
        await tx.deleteEdge(edge.id);
      });
      expect(await storage.getEdgesByType("mentored")).toEqual([]);
    });
  });
  test("returns normalized unlinked cooccurrence candidates and excludes linked pairs", async () => {
    await withStorage(async ({ storage }) => {
      const a = await storage.createNode(entity("Ada"));
      const b = await storage.createNode(entity("Grace"));
      const source = await storage.createNode(article(`[[Ada|${a.id}]] met [[Grace|${b.id}]].`));
      const candidates = await storage.findUnlinkedCooccurrenceCandidates(1);
      expect(candidates).toHaveLength(1);
      expect([candidates[0].fromId, candidates[0].toId].sort()).toEqual([a.id, b.id].sort());
      expect(candidates[0].sharedArticleIds).toEqual([source.id]);
      expect(JSON.stringify(candidates)).not.toMatch(/embedding|lease_token|RecordId/);
      await storage.createEdge({ fromId: a.id, edgeType: "relates_to", toId: b.id });
      expect(await storage.findUnlinkedCooccurrenceCandidates(1)).toEqual([]);
    });
  });
  test("commits a composite graph mutation as one domain transaction", async () => {
    await withStorage(async ({ storage }) => {
      const result = await storage.withTransaction(async (transaction) => {
        const to = await transaction.createNode(entity("Transaction target"));
        const from = await transaction.createNode(article(`Transaction source mentions [[target|${to.id}]].`));
        return { from, to };
      });

      expect(await storage.getNode(result.from.id)).toEqual(result.from);
      expect(await storage.getNode(result.to.id)).toEqual(result.to);
      expect(await storage.findEdges(result.from.id, "references", result.to.id)).toMatchObject([{ count: 1 }]);
    });
  });

  test("rolls back staged intake rows when a composite callback rejects", async () => {
    await withStorage(async ({ storage }) => {
      await assertSettled(expect(
        storage.withTransaction(async (transaction) => {
          await transaction.createIntakeChunks("transaction-intake", [
            {
              chunk_index: 0,
              total_chunks: 1,
              content: "Transaction evidence",
              source: "api",
              hints: [],
            },
          ]);
          throw new Error("intake transaction failed");
        }),
      ).rejects.toThrow("intake transaction failed"));
      expect(await storage.searchIntakeChunks("Transaction", 10)).toEqual([]);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(0);
    });
  });

  test("rolls back every graph mutation when a composite callback rejects", async () => {
    let attemptedNodeId: string | undefined;
    await withStorage(async ({ storage }) => {
      await assertSettled(expect(
        storage.withTransaction(async (transaction) => {
          const to = await transaction.createNode(entity("Rolled back target"));
          const from = await transaction.createNode(article(`Rolled back source mentions [[target|${to.id}]].`));
          attemptedNodeId = from.id;
          throw new Error("composite mutation failed");
        }),
      ).rejects.toThrow("composite mutation failed"));

      expect(attemptedNodeId).toBeDefined();
      expect(await storage.getNode(attemptedNodeId!)).toBeUndefined();
      expect(await storage.getEdgesByType("references")).toEqual([]);
      expect((await storage.searchCandidates("Rolled back", 10)).nodes).toEqual([]);
    });
  });

  test("keeps an earlier committed call after a later transaction failure", async () => {
    await withStorage(async ({ storage }) => {
      const committed = await storage.createNode(article("Already committed"));
      await assertSettled(expect(
        storage.withTransaction(async (transaction) => {
          await transaction.createNode(article("Transient write"));
          throw new Error("later failure");
        }),
      ).rejects.toThrow("later failure"));
      expect(await storage.getNode(committed.id)).toEqual(committed);
      expect((await storage.searchCandidates("Transient write", 10)).nodes.some(node => node.content === "Transient write")).toBe(false);
    });
  });
});
