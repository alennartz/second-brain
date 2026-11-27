import { describe, expect, test } from "bun:test";
import { createNodeEngines } from "@surrealdb/node";
import { Surreal } from "surrealdb";
import type { Value } from "surrealdb";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EmbedderStub } from "../src/embeddings/embedder.ts";
import { createEmbeddedStorage } from "../src/storage/embedded.ts";
import type { Json } from "../src/core/json.ts";

/** A value the driver returns untouched: JSON plus the SurrealDB value classes. */
type DriverValue = Json | Value | undefined | ReadonlyArray<DriverValue> | RawRow;
/** One raw driver row: the stored columns, before the adapter normalizes them. */
type RawRow = { [key: string]: DriverValue };

async function openRaw(dbPath: string): Promise<Surreal> {
  const db = new Surreal({ engines: createNodeEngines() });
  await db.connect(`surrealkv://${dbPath}`);
  await db.use({ namespace: "brain", database: "brain" });
  return db;
}

function isRawRow(value: unknown): value is RawRow {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

async function rows(db: Surreal, query: string): Promise<Array<RawRow>> {
  const result = await db.query(query).collect();
  const value = result[0];
  if (Array.isArray(value)) {return value.filter(isRawRow);}
  return isRawRow(value) ? [value] : [];
}

describe("fresh SurrealKV storage", () => {
  test("initializes the latest schema, indexes, relations, and queue state", async () => {
    const root = await mkdtemp(join(tmpdir(), "second-brain-surreal-latest-"));
    const dbPath = join(root, "brain.surreal");
    const storage = createEmbeddedStorage({
      dbPath,
      embeddingDimensions: 3,
      embedder: new EmbedderStub(() => [1, 0, 0]),
    });
    try {
      await storage.init();
      const entity = await storage.createNode({
        kind: "entity",
        name: "Fresh entity",
        type: "concept",
        description: "Description",
      });
      const link = `[[Fresh entity|${entity.id}]]`;
      const content = `${link} is listed as ${link}.`;
      const article = await storage.createNode({ kind: "article", content, source: "test", summary: "Summary" });
      const [edge] = await storage.getOutgoingEdges(article.id);
      expect(edge).toMatchObject({ from: article.id, to: entity.id, count: 2 });
      await storage.createIntakeChunks("fresh-intake", [
        {
          chunk_index: 0,
          total_chunks: 1,
          content: "Queued fresh evidence",
          source: "test",
          hints: ["fresh"],
        },
      ], "fresh-key");
      await storage.close();

      const db = await openRaw(dbPath);
      try {
        const articles = await rows(db, "SELECT * FROM article");
        const entities = await rows(db, "SELECT * FROM entity");
        const relations = await rows(db, "SELECT * FROM references");
        const chunks = await rows(db, "SELECT * FROM intake_chunk");
        const keys = await rows(db, "SELECT * FROM intake_key");
        const articleChunks = await rows(db, "SELECT * FROM article_chunk");
        expect(articles).toHaveLength(1);
        expect(articles[0]).toMatchObject({ content, source: "test", dream_age: 0 });
        expect(String(articles[0]?.id)).toMatch(/^article:/);
        expect(articleChunks).toHaveLength(1);
        expect(articleChunks[0]).toMatchObject({
          article_id: article.id,
          chunk_index: 0,
          total_chunks: 1,
          content: "Fresh entity is listed as Fresh entity.",
          embedding: [1, 0, 0],
        });
        expect(String(articleChunks[0]?.header)).toContain("Summary");
        expect(entities[0]).toMatchObject({
          name: "Fresh entity",
          type: "concept",
          embedding: [1, 0, 0],
          dream_age: 0,
        });
        expect(String(entities[0]?.id)).toMatch(/^entity:/);
        expect(relations).toHaveLength(1);
        expect(String(relations[0]?.id)).toBe(edge.id);
        expect(String(relations[0]?.in)).toBe(article.id);
        expect(String(relations[0]?.out)).toBe(entity.id);
        expect(relations[0]?.count).toBe(2);
        expect(chunks[0]).toMatchObject({
          intake_id: "fresh-intake",
          chunk_index: 0,
          total_chunks: 1,
          content: "Queued fresh evidence",
          source: "test",
          hints: ["fresh"],
          embedding: [1, 0, 0],
          state: "ready",
          attempt_count: 0,
          paused: false,
          idempotency_key: "fresh-key",
        });
        expect(keys[0]).toMatchObject({
          intake_id: "fresh-intake",
          fingerprint: expect.any(String),
          chunk_count: 1,
        });

        const articleInfo = await rows(db, "INFO FOR TABLE article");
        const entityInfo = await rows(db, "INFO FOR TABLE entity");
        const articleChunkInfo = await rows(db, "INFO FOR TABLE article_chunk");
        const intakeInfo = await rows(db, "INFO FOR TABLE intake_chunk");
        const serialized = JSON.stringify({ articleInfo, entityInfo, articleChunkInfo, intakeInfo });
        expect(serialized).toContain("article_content_fts");
        expect(serialized).toContain("article_chunk_content_fts");
        expect(serialized).toContain("article_chunk_article_id");
        expect(serialized).toContain("article_chunk_embedding_hnsw");
        expect(serialized).toContain("entity_name_fts");
        expect(serialized).toContain("entity_embedding_hnsw");
        expect(serialized).toContain("intake_chunk_content_fts");
        expect(serialized).toContain("intake_chunk_embedding_hnsw");
        expect(serialized).toContain("intake_chunk_intake_id");
        expect(serialized).toContain("intake_chunk_state");
      } finally {
        await db.close();
      }
    } finally {
      await storage.close().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    }
  });

  test("migrates legacy notes at startup and reconciles references as inline links are written", async () => {
    const root = await mkdtemp(join(tmpdir(), "second-brain-surreal-backfill-"));
    const dbPath = join(root, "brain.surreal");
    const storage = createEmbeddedStorage({ dbPath, embeddingDimensions: 3, embedder: new EmbedderStub(() => [0, 1, 0]) });
    try {
      const raw = await openRaw(dbPath);
      try {
        await raw.query(`
          CREATE note:legacy SET content = 'Ada wrote programs', source = 'archive', embedding = [0.0, 1.0, 0.0];
          CREATE entity:ada SET name = 'Ada', type = 'person';
          RELATE note:legacy->references:legacy->entity:ada;
        `);
      } finally {
        await raw.close();
      }
      await storage.init();
      const id = "article:legacy";
      expect(await storage.getNode(id)).toMatchObject({ table: "article", content: "Ada wrote programs" });
      expect(await storage.getNode("note:legacy")).toBeUndefined();
      expect((await storage.searchCandidates("programs", 5)).nodes.map(node => node.id)).toContain(id);
      expect(await storage.getEdge("references:legacy")).toMatchObject({ from: id, to: "entity:ada", count: 1 });
      await storage.updateNodeFields(id, { content: "Ada wrote programs in London." });
      expect(await storage.getEdge("references:legacy")).toMatchObject({ count: 1 });
      await storage.updateNodeFields(id, { content: "[[Ada|entity:ada]] wrote programs. [[Ada|entity:ada]] lived in London." });
      expect(await storage.getEdge("references:legacy")).toMatchObject({ count: 2 });
      await storage.updateNodeFields(id, { content: "Ada wrote programs and lived in London." });
      expect(await storage.getEdge("references:legacy")).toBeUndefined();
    } finally {
      await storage.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("article directory cursors preserve legacy record keys after deletion", async () => {
    const root = await mkdtemp(join(tmpdir(), "second-brain-surreal-article-cursors-"));
    const dbPath = join(root, "brain.surreal");
    const storage = createEmbeddedStorage({ dbPath, embeddingDimensions: 3, embedder: new EmbedderStub(() => [1, 0, 0]) });
    try {
      const raw = await openRaw(dbPath);
      try {
        await raw.query(`
          CREATE note:2 SET content = 'First', source = 'archive';
          CREATE note:10 SET content = 'Second', source = 'archive';
          CREATE note:⟨garden:notes⟩ SET content = 'Third', source = 'archive';
          CREATE note:z SET content = 'Last', source = 'archive';
        `);
      } finally {
        await raw.close();
      }
      await storage.init();
      const first = await storage.listArticles({ limit: 2 });
      expect(first.articles.map(({ id }) => id)).toEqual(["article:2", "article:10"]);
      expect(first.nextCursor).toBe("article:10");
      await storage.deleteNode(first.nextCursor!);

      const second = await storage.listArticles({ after: first.nextCursor, limit: 1 });
      expect(second.articles.map(({ id }) => id)).toEqual(["article:⟨garden:notes⟩"]);
      expect(second.nextCursor).toBe("article:⟨garden:notes⟩");
      const last = await storage.listArticles({ after: second.nextCursor, limit: 1 });
      expect(last.articles.map(({ id }) => id)).toEqual(["article:z"]);
      expect(last).not.toHaveProperty("nextCursor");
      expect(await storage.listArticles({ after: last.articles[0].id, limit: 1 })).toEqual({ articles: [] });
    } finally {
      await storage.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reopens a fresh database without migration and preserves normalized records", async () => {
    const root = await mkdtemp(join(tmpdir(), "second-brain-surreal-reopen-"));
    const dbPath = join(root, "brain.surreal");
    const embedder = new EmbedderStub(() => [0, 1, 0]);
    const first = createEmbeddedStorage({ dbPath, embeddingDimensions: 3, embedder });
    let articleId: string;
    try {
      await first.init();
      const article = await first.createNode({ kind: "article", content: "Reopen me" });
      articleId = article.id;
      expect(JSON.stringify(article)).not.toMatch(/embedding|RecordID|datetime/);
    } finally {
      await first.close();
    }

    const second = createEmbeddedStorage({ dbPath, embeddingDimensions: 3, embedder });
    try {
      await second.init();
      const article = await second.getNode(articleId!);
      expect(article).toMatchObject({ id: articleId!, kind: "article", content: "Reopen me" });
      expect(JSON.stringify(article)).not.toMatch(/embedding|RecordID|datetime/);
      const result = await second.searchCandidates("Reopen", 10);
      expect(result.nodes.map((candidate) => candidate.id)).toContain(articleId!);
    } finally {
      await second.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
