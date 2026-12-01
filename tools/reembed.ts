import { Surreal, StringRecordId } from "surrealdb";
import { createNodeEngines } from "@surrealdb/node";
import {
  defaultEmbeddingCacheDir,
  LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
  LOCAL_DEFAULT_EMBEDDING_MODEL,
  isLlamaEmbeddingModel,
  resolveEmbeddingSelection,
} from "../src/core/config.ts";
import { createConfiguredEmbedder } from "../src/embeddings/factory.ts";
import { vectorSchema } from "../src/storage/schema.ts";

interface EntityRow {
  readonly id: unknown;
  readonly name?: unknown;
  readonly description?: unknown;
}

interface ArticleChunkRow {
  readonly id: unknown;
  readonly header?: unknown;
  readonly content?: unknown;
}

interface IntakeChunkRow {
  readonly id: unknown;
  readonly content?: unknown;
}

interface CountRow {
  readonly count?: number;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function entityEmbedText(row: EntityRow): string {
  const description = asString(row.description);
  return description || asString(row.name);
}

function articleChunkEmbedText(row: ArticleChunkRow): string {
  const header = asString(row.header);
  const content = asString(row.content);
  return header ? `${header}\n${content}` : content;
}

export interface ReembedOptions {
  readonly dbPath: string;
  readonly model: string;
  readonly dimensions: number;
  readonly cacheDir?: string;
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly endpointFile?: string;
  readonly apiKeyFile?: string;
}

export interface ReembedSummary {
  readonly dbPath: string;
  readonly model: string;
  readonly dimensions: number;
  readonly entities: number;
  readonly articleChunks: number;
  readonly intakeChunks: number;
  readonly legacyArticleEmbeddingsCleared: number;
}

export async function reembedDatabase(options: ReembedOptions): Promise<ReembedSummary> {
  const embedder = createConfiguredEmbedder({
    model: options.model,
    dimensions: options.dimensions,
    cacheDir: options.cacheDir,
    apiKey: options.apiKey,
    baseUrl: options.baseUrl,
    endpointFile: options.endpointFile,
    apiKeyFile: options.apiKeyFile,
  });
  const db = new Surreal({ engines: createNodeEngines() });

  try {
    await db.connect(`surrealkv://${options.dbPath}`);
    await db.use({ namespace: "brain", database: "brain" });

    await db.query(`
      REMOVE INDEX IF EXISTS entity_embedding_hnsw ON entity;
      REMOVE INDEX IF EXISTS article_chunk_embedding_hnsw ON article_chunk;
      REMOVE INDEX IF EXISTS intake_chunk_embedding_hnsw ON intake_chunk;
      REMOVE INDEX IF EXISTS article_embedding_hnsw ON article;
    `);

    const [clearedNotes] = await db.query<[Array<{ id: unknown }>]>(
      "UPDATE article SET embedding = NONE WHERE embedding != NONE RETURN id",
    );

    const [entities] = await db.query<[Array<EntityRow>]>("SELECT id, name, description FROM entity");
    for (const row of entities ?? []) {
      const id = String(row.id);
      const vector = await embedder.embed(entityEmbedText(row));
      await db.query("UPDATE $id MERGE { embedding: $embedding }", {
        id: new StringRecordId(id),
        embedding: [...vector],
      });
    }

    const [articleChunks] = await db.query<[Array<ArticleChunkRow>]>("SELECT id, header, content FROM article_chunk");
    for (const row of articleChunks ?? []) {
      const id = String(row.id);
      const vector = await embedder.embed(articleChunkEmbedText(row));
      await db.query("UPDATE $id MERGE { embedding: $embedding }", {
        id: new StringRecordId(id),
        embedding: [...vector],
      });
    }

    const [intakeChunks] = await db.query<[Array<IntakeChunkRow>]>("SELECT id, content FROM intake_chunk");
    for (const row of intakeChunks ?? []) {
      const id = String(row.id);
      const vector = await embedder.embed(asString(row.content));
      await db.query("UPDATE $id MERGE { embedding: $embedding }", {
        id: new StringRecordId(id),
        embedding: [...vector],
      });
    }

    await db.query(vectorSchema(options.dimensions));

    for (const tableName of ["entity", "article_chunk", "intake_chunk"] as const) {
      const [badRows] = await db.query<[Array<CountRow>]>(
        `SELECT count() AS count FROM ${tableName} WHERE embedding == NONE OR array::len(embedding) != $dimensions GROUP ALL`,
        { dimensions: options.dimensions },
      );
      const mismatched = badRows?.[0]?.count ?? 0;
      if (mismatched > 0) {
        throw new Error(`Verification failed: ${mismatched} rows in ${tableName} do not have ${options.dimensions}-dimensional embeddings`);
      }
    }

    return {
      dbPath: options.dbPath,
      model: options.model,
      dimensions: options.dimensions,
      entities: entities?.length ?? 0,
      articleChunks: articleChunks?.length ?? 0,
      intakeChunks: intakeChunks?.length ?? 0,
      legacyArticleEmbeddingsCleared: clearedNotes?.length ?? 0,
    };
  } finally {
    try {
      await db.close();
    } finally {
      await embedder.close?.();
    }
  }
}

function parseArg(args: ReadonlyArray<string>, flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const dbPath = parseArg(args, "--db");
  if (!dbPath) {
    process.stderr.write("Usage: bun run tools/reembed.ts --db <path> [--model <model>] [--dimensions <n>] [--cache-dir <dir>]\n");
    process.exit(1);
  }
  const rawModel = parseArg(args, "--model") ?? process.env.BRAIN_EMBEDDING_MODEL ?? LOCAL_DEFAULT_EMBEDDING_MODEL;
  const rawDimensions = parseArg(args, "--dimensions") ?? process.env.BRAIN_EMBEDDING_DIMENSIONS;
  const dimensionsArg = rawDimensions !== undefined ? Number(rawDimensions) : undefined;
  const selected = resolveEmbeddingSelection({
    model: rawModel,
    dimensions: dimensionsArg ?? (rawModel === LOCAL_DEFAULT_EMBEDDING_MODEL ? LOCAL_DEFAULT_EMBEDDING_DIMENSIONS : undefined),
    hasExternalConfig: false,
  });
  const cacheDir = parseArg(args, "--cache-dir") ?? process.env.BRAIN_EMBEDDING_CACHE_DIR ?? defaultEmbeddingCacheDir();

  const summary = await reembedDatabase({
    dbPath,
    model: selected.model,
    dimensions: selected.dimensions,
    cacheDir,
    ...(isLlamaEmbeddingModel(selected.model) && {
      baseUrl: process.env.BRAIN_LLAMA_BASE_URL,
      endpointFile: process.env.BRAIN_LLAMA_ENDPOINT_FILE,
      apiKey: process.env.BRAIN_LLAMA_API_KEY,
      apiKeyFile: process.env.BRAIN_LLAMA_API_KEY_FILE,
    }),
  });
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}
