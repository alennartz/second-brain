import { expect, test } from "bun:test";
import { createNodeEngines } from "@surrealdb/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Surreal } from "surrealdb";
import type { RecordId } from "surrealdb";
import { migrateArticles } from "../src/storage/article-migration.ts";
import { schema } from "../src/storage/schema.ts";
import { assertSettled } from "./support/assertions.ts";

async function connect(db: Surreal, path: string): Promise<void> {
  await db.connect(`surrealkv://${path}`);
  await db.use({ namespace: "brain", database: "brain" });
}

async function withDatabase(run: (db: Surreal, path: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "second-brain-article-migration-"));
  const path = join(root, "brain.surreal");
  const db = new Surreal({ engines: createNodeEngines() });
  try {
    await connect(db, path);
    await db.query(schema.replaceAll("SEARCH ANALYZER", "FULLTEXT ANALYZER"));
    await run(db, path);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
}

async function value<T>(db: Surreal, query: string): Promise<T> {
  const [result] = await db.query<[T]>(query);
  return result;
}

type Edge = { id: RecordId; in: RecordId; out: RecordId; context?: string };

function endpoints(edge: Edge): Array<string> {
  return [String(edge.in), String(edge.out)];
}

async function tableNames(db: Surreal): Promise<Array<string>> {
  const { tables } = await value<{ tables: Record<string, string> }>(db, "INFO FOR DB");
  return Object.keys(tables);
}

test("moves article data, vectors, provenance, and open edges without losing record keys", async () => {
  await withDatabase(async db => {
    await db.query(`
      DEFINE TABLE note SCHEMALESS;
      DEFINE TABLE note_chunk SCHEMALESS;
      DEFINE INDEX note_chunk_embedding_hnsw ON note_chunk FIELDS embedding HNSW DIMENSION 3 DIST COSINE;
      CREATE note:⟨project:alpha⟩ CONTENT {
        content: 'Alpha source text', summary: 'Alpha', source: 'archive', evidence: ['intake_chunk:raw'],
        embedding: [0.0, 0.0, 1.0], access_count: 4, citation_count: 2, dream_age: 5,
        created_at: d'2025-01-02T03:04:05.123456789Z', updated_at: d'2025-01-02T03:04:06Z',
        freshness_at: '2025-01-02T03:04:05+01:00'
      };
      CREATE note:42 SET content = 'Second article', source = 'archive';
      CREATE note_chunk:7 CONTENT {
        note_id: 'note:⟨project:alpha⟩', chunk_index: 0, total_chunks: 1, content: 'Alpha source text',
        header: 'summary: Alpha; source: archive', embedding: [0.0, 1.0, 0.0],
        created_at: d'2025-01-02T03:04:05.123456789Z', updated_at: d'2025-01-02T03:04:06Z'
      };
      CREATE intake_chunk:raw CONTENT {
        intake_id: 'raw', chunk_index: 0, total_chunks: 1, content: 'Original source',
        source: 'capture', hints: [], state: 'processed', access_count: 6,
        created_at: d'2025-01-01T00:00:00Z', updated_at: d'2025-01-02T03:04:06Z'
      };
      CREATE intake_key:raw SET intake_id = 'raw', fingerprint = 'receipt', chunk_count = 1;
      RELATE note:⟨project:alpha⟩->derived_from:provenance->intake_chunk:raw SET citation_count = 2;
      RELATE note:42->open_type:tie->note:⟨project:alpha⟩ SET context = 'An open edge';
      RELATE note:42->references:misclassified->note:⟨project:alpha⟩ SET context = 'Not an entity reference';
    `);

    await migrateArticles(db);

    const article = await value(db, "SELECT * FROM ONLY article:⟨project:alpha⟩");
    expect(article).toMatchObject({
      content: "Alpha source text", summary: "Alpha", source: "archive", evidence: ["intake_chunk:raw"],
      embedding: [0, 0, 1], access_count: 4, citation_count: 2, dream_age: 5,
      freshness_at: "2025-01-02T03:04:05+01:00",
    });
    expect(await value(db, `SELECT VALUE created_at = d'2025-01-02T03:04:05.123456789Z' AND updated_at = d'2025-01-02T03:04:06Z' FROM ONLY article:⟨project:alpha⟩`)).toBe(true);
    expect(await value(db, "SELECT VALUE content FROM ONLY article:42")).toBe("Second article");
    const chunk = await value(db, "SELECT * FROM ONLY article_chunk:7");
    expect(chunk).toMatchObject({
      article_id: "article:⟨project:alpha⟩", chunk_index: 0, total_chunks: 1, content: "Alpha source text",
      header: "summary: Alpha; source: archive", embedding: [0, 1, 0],
    });
    expect(chunk).not.toHaveProperty("note_id");
    expect(await value(db, `SELECT VALUE created_at = d'2025-01-02T03:04:05.123456789Z' AND updated_at = d'2025-01-02T03:04:06Z' FROM ONLY article_chunk:7`)).toBe(true);

    const provenance = await value<Edge>(db, "SELECT * FROM ONLY derived_from:provenance");
    expect(endpoints(provenance)).toEqual(["article:⟨project:alpha⟩", "intake_chunk:raw"]);
    expect(provenance).toMatchObject({ citation_count: 2 });
    const sources = await value<Array<RecordId>>(db, "SELECT VALUE ->derived_from->intake_chunk FROM ONLY article:⟨project:alpha⟩");
    expect(sources.map(String)).toEqual(["intake_chunk:raw"]);
    expect(await value(db, "SELECT state, access_count FROM ONLY intake_chunk:raw")).toEqual({ state: "processed", access_count: 6 });
    expect(await value(db, "SELECT fingerprint, chunk_count FROM ONLY intake_key:raw")).toEqual({ fingerprint: "receipt", chunk_count: 1 });
    const openEdge = await value<Edge>(db, "SELECT * FROM ONLY open_type:tie");
    expect(endpoints(openEdge)).toEqual(["article:42", "article:⟨project:alpha⟩"]);
    expect(openEdge.context).toBe("An open edge");
    const [reclassified] = await value<Array<Edge>>(db, "SELECT * FROM relates_to");
    expect(endpoints(reclassified)).toEqual(endpoints(openEdge));
    expect(reclassified.context).toBe("Not an entity reference");
    expect(await value(db, "SELECT * FROM references")).toHaveLength(0);
    expect(await tableNames(db)).not.toContain("note");
    expect(await tableNames(db)).not.toContain("note_chunk");
  });
});

test("folds legacy references and reverse edges without replacing authored references", async () => {
  await withDatabase(async (db, path) => {
    await db.query(`
      CREATE note:legacy SET content = 'Old text', source = 'archive';
      CREATE article:existing SET content = 'Stored text', source = 'already migrated';
      CREATE entity:target SET name = 'Target', type = 'concept';
      CREATE entity:other SET name = 'Other', type = 'concept';
      CREATE entity:new_target SET name = 'New target', type = 'concept';
      RELATE note:legacy->references:first->entity:target SET
        context = 'Forward', access_count = 2, citation_count = 3, last_cited_at = '2025-01-01T10:00:00Z';
      RELATE entity:target->references:second->note:legacy SET
        context = 'Reverse', citation_count = 1, freshness_at = '2025-01-01T11:00:00Z';
      RELATE entity:target->custom_type:reverse->note:legacy SET
        context = 'Reverse', access_count = 4, freshness_at = '2025-01-01T12:00:00+02:00',
        last_cited_at = '2025-01-01T12:30:00+02:00', observed_at = d'2025-01-01T09:00:00.987654321Z';
      RELATE article:existing->references:authored->entity:other SET count = 3, legacy = false;
      RELATE entity:other->custom_type:absorbed->article:existing SET context = 'Legacy context';
      RELATE entity:new_target->custom_type:standalone->article:existing;
      RELATE entity:target->custom_type:unrelated->entity:other SET context = 'Leave it alone';
      RELATE entity:target->references:open->entity:other SET context = 'Explicit entity relationship';
    `);

    await migrateArticles(db);

    const references = await value<Array<Edge>>(db, "SELECT * FROM references");
    expect(references).toHaveLength(3);
    const legacy = references.find(edge => String(edge.in) === "article:legacy");
    if (!legacy) {throw new Error("Missing legacy reference");}
    expect(["references:first", "references:second"]).toContain(String(legacy.id));
    expect(endpoints(legacy)).toEqual(["article:legacy", "entity:target"]);
    expect(legacy.context?.split("\n").sort((a, b) => a.localeCompare(b))).toEqual(["Forward", "Reverse"]);
    expect(legacy).toMatchObject({
      count: 1, legacy: true, citation_count: 4, access_count: 6,
      freshness_at: "2025-01-01T11:00:00Z", last_cited_at: "2025-01-01T12:30:00+02:00",
    });
    expect(await value(db, `SELECT VALUE observed_at = d'2025-01-01T09:00:00.987654321Z' FROM references WHERE in = article:legacy`)).toEqual([true]);
    const authored = references.find(edge => String(edge.id) === "references:authored");
    expect(authored).toMatchObject({ count: 3, legacy: false, context: "Legacy context" });
    const converted = references.find(edge => String(edge.out) === "entity:new_target");
    expect(String(converted?.in)).toBe("article:existing");
    expect(converted).toMatchObject({ count: 1, legacy: true });
    const [unrelated] = await value<Array<Edge>>(db, "SELECT * FROM custom_type");
    expect(String(unrelated.id)).toBe("custom_type:unrelated");
    expect(unrelated.context).toBe("Leave it alone");
    const [open] = await value<Array<Edge>>(db, "SELECT * FROM relates_to");
    expect(endpoints(open)).toEqual(["entity:target", "entity:other"]);
    expect(open.context).toBe("Explicit entity relationship");
    expect(await value(db, "SELECT VALUE content FROM ONLY article:existing")).toBe("Stored text");

    await db.close();
    await connect(db, path);
    await migrateArticles(db);

    const reopened = await value<Array<Edge>>(db, "SELECT * FROM references");
    expect(reopened).toHaveLength(3);
    expect(reopened.find(edge => String(edge.id) === String(legacy.id))).toMatchObject({ count: 1, legacy: true, citation_count: 4 });
    expect(reopened.find(edge => String(edge.id) === "references:authored")).toMatchObject({ count: 3, legacy: false });
  });
});

test("preserves dangling legacy edges and chunks without inventing missing endpoints", async () => {
  await withDatabase(async db => {
    await db.query(`
      CREATE note_chunk:orphan CONTENT {
        note_id: 'note:missing', chunk_index: 0, total_chunks: 1, content: 'Orphaned text', header: ''
      };
      RELATE entity:missing->references:dangling->note:missing SET context = 'Preserve the historical edge';
    `);
    await migrateArticles(db);
    const dangling = await value<Edge>(db, "SELECT * FROM ONLY references:dangling");
    expect(endpoints(dangling)).toEqual(["article:missing", "entity:missing"]);
    expect(dangling).toMatchObject({ context: "Preserve the historical edge", count: 1, legacy: true });
    expect(await value(db, "SELECT * FROM ONLY article_chunk:orphan")).toMatchObject({
      article_id: "article:missing", content: "Orphaned text",
    });
    expect(await value(db, "SELECT * FROM [article:missing, entity:missing]")).toHaveLength(0);
  });
});

test("rolls back the move if a legacy record would overwrite an article", async () => {
  await withDatabase(async db => {
    await db.query(`
      CREATE note:first SET content = 'Legacy first', source = 'archive';
      CREATE note:second SET content = 'Legacy second', source = 'archive';
      CREATE article:second SET content = 'Existing article', source = 'new';
    `);
    await assertSettled(expect(migrateArticles(db)).rejects.toThrow("article:second"));
    expect(await value(db, "SELECT VALUE content FROM ONLY article:second")).toBe("Existing article");
    expect(await value(db, "SELECT * FROM article:first")).toHaveLength(0);
    expect(await value(db, "SELECT VALUE content FROM note ORDER BY content")).toEqual(["Legacy first", "Legacy second"]);
  });
});

test("does not attach dangling legacy links to an unrelated existing article", async () => {
  await withDatabase(async db => {
    await db.query(`
      DEFINE TABLE note SCHEMALESS;
      CREATE article:same_key SET content = 'Existing article', source = 'new';
      CREATE entity:target SET name = 'Target', type = 'concept';
      RELATE note:same_key->references:dangling->entity:target;
    `);
    await assertSettled(expect(migrateArticles(db)).rejects.toThrow("Dangling record note:same_key would resolve to article:same_key"));
    const dangling = await value<Edge>(db, "SELECT * FROM ONLY references:dangling");
    expect(endpoints(dangling)).toEqual(["note:same_key", "entity:target"]);
    expect(await tableNames(db)).toContain("note");
  });
});

test("refuses to cascade-delete a relationship that uses a moving edge", async () => {
  await withDatabase(async db => {
    await db.query(`
      CREATE note:old SET content = 'Old text', source = 'archive';
      CREATE entity:target SET name = 'Target', type = 'concept';
      RELATE note:old->references:legacy->entity:target;
      RELATE references:legacy->annotates:dependent->entity:target;
    `);
    await assertSettled(expect(migrateArticles(db)).rejects.toThrow("references:legacy"));
    expect(await value(db, "SELECT * FROM article:old")).toHaveLength(0);
    expect(await value(db, "SELECT VALUE content FROM ONLY note:old")).toBe("Old text");
    const legacy = await value<Edge>(db, "SELECT * FROM ONLY references:legacy");
    expect(endpoints(legacy)).toEqual(["note:old", "entity:target"]);
    const dependent = await value<Edge>(db, "SELECT * FROM ONLY annotates:dependent");
    expect(endpoints(dependent)).toEqual(["references:legacy", "entity:target"]);
  });
});
