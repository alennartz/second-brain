import { describe, expect, test } from "bun:test";
import { assertSettled } from "./support/assertions";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHttpServer } from "../src/http/server";
import { HttpApplicationError } from '../src/http/contracts';
import type { ArticlesResponse, HttpApplication } from '../src/http/contracts';
import { EmbedderStub } from "../src/embeddings/embedder";
import { createEmbeddedStorage } from "../src/storage/embedded";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { parseSettings } from "../src/core/config";
import { createProductionFactories } from "../src/application/composition";
import { searchMemory } from "../packages/pi-second-brain/lib/graph";

const chunks = [
  {
    chunk_index: 0,
    total_chunks: 1,
    content: "An offline capture that was already accepted.",
    source: "mobile",
    hints: ["offline"],
    captured_at: "2026-01-01T00:00:00Z",
  },
] as const;

type EmbeddedStorage = ReturnType<typeof createEmbeddedStorage>;

async function withStorage<T>(
  body: (storage: EmbeddedStorage, reopen: () => Promise<EmbeddedStorage>) => Promise<T>,
  embedder = new EmbedderStub(() => [1, 0, 0]),
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "second-brain-android-workflows-"));
  let storage = createEmbeddedStorage({
    dbPath: join(root, "brain.surreal"),
    embeddingDimensions: 3,
    embedder,
  });
  try {
    await storage.init();
    return await body(storage, async () => {
      await storage.close();
      storage = createEmbeddedStorage({ dbPath: join(root, "brain.surreal"), embeddingDimensions: 3, embedder });
      await storage.init();
      return storage;
    });
  } finally {
    await storage.close();
    await rm(root, { recursive: true, force: true });
  }
}

function application(overrides: Partial<HttpApplication> = {}): HttpApplication {
  return {
    enqueue: async () => ({ chunks_stored: 1 }),
    pipelineSnapshot: async () => ({
      ready: 0,
      leased: 0,
      retry_wait: 0,
      paused: 0,
      processed: 0,
      oldest_ready_at: null,
      oldest_retry_at: null,
      worker_count: 0,
      active_leases: 0,
      stuck_intakes: [],
      recent_errors: [],
    }),
    pause: async () => 0,
    resume: async () => 0,
    discard: async () => 0,
    startDream: async () => ({ job_id: "job", status: "pending", error: null }),
    getDreamJob: async () => undefined,
    recall: async () => ({ answer: "", context: null }),
    getGraph: async () => undefined,
    search: async () => ({ nodes: [{ id: "entity:garden", name: "Garden", inbound: [], outbound: [] }], unprocessed: [{ id: "intake_chunk:1", intake_id: "intake-1", chunk_index: 0, total_chunks: 1, content: "Raw garden thought", source: "mobile", hints: [] }] }),
    listArticles: async () => ({ articles: [] }),
    refreshGraph: async () => ({ results: [{ id: "entity:garden", status: "found", node: { id: "entity:garden", name: "Garden" }, connections: [] }, { id: "entity:deleted", status: "missing" }] }),
    ...overrides,
  };
}

/** Graph operations must not generate an answer, so any model lookup fails. */
const modelRuntime = await ModelRuntime.create({ authPath: join(tmpdir(), "second-brain-android-auth.json"), modelsPath: join(tmpdir(), "second-brain-android-models.json"), allowModelNetwork: false, refreshOnCreate: false });
modelRuntime.getModel = () => { throw new Error("Graph operations must not generate an answer"); };

function productionApplication(storage: EmbeddedStorage): HttpApplication {
  const embedder = new EmbedderStub(() => [1, 0, 0]);
  const settings = parseSettings({ BRAIN_INGEST_MODEL: "openai/gpt-4o:off", BRAIN_RECALL_MODEL: "openai/gpt-4o:off", BRAIN_DREAM_MODEL: "openai/gpt-4o:off", BRAIN_DREAM_ENABLED: "false" });
  const factories = createProductionFactories(settings, modelRuntime, embedder, process.cwd(), process.cwd());
  const dependencies = { storage, modelRuntime };
  return factories.createApplication({ ...dependencies, pipeline: factories.createPipeline(dependencies), scheduler: factories.createScheduler(dependencies), dreamJobs: new Map() });
}

function request(path: string, body?: unknown, key?: string): Request {
  return new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(key && { "idempotency-key": key }) },
    body: JSON.stringify(body),
  });
}

describe("Android workflow server boundary", () => {
  test("search returns graph nodes separately from unprocessed chunks", async () => {
    const server = createHttpServer(application());

    const response = await server.handle(request("/search", { query: "garden", limit: 20 }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      nodes: [{ id: "entity:garden", name: "Garden", inbound: [], outbound: [] }],
      unprocessed: [{ id: "intake_chunk:1", intake_id: "intake-1", chunk_index: 0, total_chunks: 1, content: "Raw garden thought", source: "mobile", hints: [] }],
    });
  });

  test("search accepts a bounded query and forwards the optional limit", async () => {
    const seen: Array<unknown> = [];
    const server = createHttpServer(application({
      search: async requestBody => {
        seen.push(requestBody);
        return { nodes: [], unprocessed: [] };
      },
    }));

    const response = await server.handle(request("/search", { query: "garden", limit: 3 }));

    expect(response.status).toBe(200);
    expect(seen).toEqual([{ query: "garden", limit: 3 }]);
  });

  test("graph refresh returns found details and confirmed missing records in input order", async () => {
    const server = createHttpServer(application());

    const response = await server.handle(request("/graph/refresh", {
      ids: ["entity:garden", "entity:deleted"],
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      results: [
        {
          id: "entity:garden",
          status: "found",
          node: { id: "entity:garden", name: "Garden" },
          connections: [],
        },
        { id: "entity:deleted", status: "missing" },
      ],
    });
  });

  test("ingest returns 200 for a replay and 409 for a changed payload", async () => {
    const accepted = new Map<string, string>();
    const server = createHttpServer(application({ enqueue: async body => {
      const key = body.idempotency_key!;
      const original = accepted.get(key);
      if (original !== undefined && original !== body.text) {throw new HttpApplicationError("conflict", "Idempotency content conflict");}
      accepted.set(key, body.text);
      return { chunks_stored: 1 };
    } }));
    const body = {
      text: "same capture",
      source: "mobile",
      hints: [],
      captured_at: "2026-01-01T00:00:00Z",
    };

    const first = await server.handle(request("/ingest", body, "mobile-key"));
    const replay = await server.handle(request("/ingest", body, "mobile-key"));
    const changed = await server.handle(request("/ingest", { ...body, text: "edited capture" }, "mobile-key"));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ chunks_stored: 1 });

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ chunks_stored: 1 });
    expect(changed.status).toBe(409);
    expect((await changed.json()).detail).toEqual(expect.any(String));
  });
});

describe("Android workflow application graph operations", () => {
  test("production search rejects whitespace-only queries as invalid input", async () => {
    await withStorage(async storage => {
      const server = createHttpServer(productionApplication(storage));
      for (const query of ["   ", "\t\n", "\u00a0"]) {
        const response = await server.handle(request("/search", { query }));
        expect(response.status).toBe(400);
      }
    });
  });
  test("direct HTTP search matches agent-facing hybrid search without a model", async () => {
    await withStorage(async storage => {
      const garden = await storage.createNode({ kind: "entity", name: "Garden", type: "place", description: "Garden behind shed" });
      await storage.createIntakeChunks("raw", chunks);
      const app = productionApplication(storage);
      const expected = await searchMemory(storage, { query: "garden", limit: 20 });
      const wire = { nodes: [...expected.entities, ...expected.articles], unprocessed: expected.unprocessed };
      expect(wire.nodes.length).toBeGreaterThan(0);
      const response = await createHttpServer(app).handle(request("/search", { query: "garden", limit: 20 }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(wire);
      expect(await storage.getNode(garden.id)).not.toHaveProperty("accessCount");
    });
  });
  test("HTTP graph lookup returns article text and counted entity references", async () => {
    await withStorage(async storage => {
      const entity = await storage.createNode({ kind: "entity", name: "Garden", type: "place" });
      const link = `[[Garden|${entity.id}]]`;
      const content = `${link} contains native plants. Water ${link} in summer.`;
      const article = await storage.createNode({ kind: "article", content });
      const server = createHttpServer(productionApplication(storage));
      const response = await server.handle(new Request(`http://localhost/graph/${encodeURIComponent(article.id)}`));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        node: { id: article.id, table: "article", content },
        connections: [{ edge: { table: "references", count: 2, from: article.id, to: entity.id }, node: { id: entity.id } }],
      });
    });
  });
  test("graph lookup and refresh record explicit access for returned graph records", async () => {
    await withStorage(async storage => {
      const node = await storage.createNode({ kind: "entity", name: "Garden", type: "place" });
      const other = await storage.createNode({ kind: "entity", name: "Shed", type: "place" });
      const edge = await storage.createEdge({ fromId: node.id, edgeType: "near", toId: other.id });
      const firstAt = "2026-11-21T12:00:00.000Z";
      await storage.recordAccess([node.id, other.id, edge.id], firstAt);
      const app = productionApplication(storage);
      const graph = await app.getGraph(node.id);
      if (!graph) {throw new Error("Fixture node is missing");}
      expect(graph).toMatchObject({
        node: { access_count: 1, last_accessed_at: firstAt },
        connections: [{ edge: { access_count: 1 }, node: { access_count: 1 } }],
      });
      expect(await storage.getNode(node.id)).toMatchObject({ accessCount: 2 });
      const refreshed = await app.refreshGraph([node.id, "entity:absent"]);
      expect(refreshed.results).toMatchObject([
        { id: node.id, status: "found", node: { access_count: 2 }, connections: [{ edge: { access_count: 2 }, node: { access_count: 2 } }] },
        { id: "entity:absent", status: "missing" },
      ]);
      expect(await storage.getNode(node.id)).toMatchObject({ accessCount: 3 });
    });
  });
});

describe("Android article directory", () => {
  test("browses bounded article previews without embeddings or explicit record access", async () => {
    let embeddingsAvailable = true;
    const embedder = new EmbedderStub(() => {
      if (!embeddingsAvailable) {throw new Error("Embeddings are offline");}
      return [1, 0, 0];
    });
    await withStorage(async storage => {
      const heading = "# Garden log\n\n";
      const content = `${heading}${"🌱".repeat(625)}`;
      const summary = "Garden notes";
      const article = await storage.createNode({ kind: "article", content, summary });
      const articleIds = [article.id];
      for (let i = 0; i < 30; i++) {
        articleIds.push((await storage.createNode({ kind: "article", content: `Garden entry ${i}` })).id);
      }
      await storage.createNode({ kind: "entity", name: "Garden", type: "place" });
      await storage.createIntakeChunks("raw", chunks);
      const at = "2026-11-21T12:00:00.000Z";
      await storage.recordAccess([article.id], at);
      await storage.recordCitations([article.id], at);
      embeddingsAvailable = false;

      const server = createHttpServer(productionApplication(storage));
      const response = await server.handle(request("/articles"));
      expect(response.status).toBe(200);
      const first: ArticlesResponse = await response.json();
      expect(first.articles).toHaveLength(30);
      expect(first.next_cursor).toBe(first.articles.at(-1)?.id);

      const params = new URLSearchParams({ after: first.next_cursor!, query: " \t ", limit: "1" });
      const next = await server.handle(request(`/articles?${params}`));
      expect(next.status).toBe(200);
      const last: ArticlesResponse = await next.json();
      expect(last.articles).toHaveLength(1);
      expect(last).not.toHaveProperty("next_cursor");

      const entries = [...first.articles, ...last.articles];
      expect(entries.map(entry => entry.id).sort()).toEqual(articleIds.sort());
      expect(entries.find(entry => entry.id === article.id)).toEqual({
        id: article.id, summary, preview: `${heading}${"🌱".repeat(600 - heading.length)}`,
      });
      expect(entries.find(entry => entry.id !== article.id)).not.toHaveProperty("summary");
      expect(await storage.getNode(article.id)).toMatchObject({ accessCount: 1, citationCount: 1 });
      const graph = await server.handle(request(`/graph/${encodeURIComponent(article.id)}`));
      expect(graph.status).toBe(200);
      expect(await graph.json()).toMatchObject({ node: { id: article.id, content } });
    }, embedder);
  });

  test("searches article content beyond the preview and excludes entity and evidence matches", async () => {
    const embedder = new EmbedderStub(text => text === "hellebore" ? [1, 0, 0] : [0, 1, 0]);
    await withStorage(async storage => {
      const prefix = `# Garden log\n\n${"The winter beds were quiet. ".repeat(90)}`;
      const article = await storage.createNode({ kind: "article", content: `${prefix}\n\nWhite hellebore flowered.` });
      await storage.createNode({ kind: "entity", name: "hellebore", type: "plant" });
      await storage.createIntakeChunks("raw", [{ ...chunks[0], content: "hellebore" }]);
      const server = createHttpServer(productionApplication(storage));

      const response = await server.handle(request("/articles?query=+hellebore+&limit=100"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ articles: [{ id: article.id, preview: prefix.slice(0, 600) }] });
      expect(await storage.getNode(article.id)).not.toHaveProperty("accessCount");
    }, embedder);
  });

  test("rejects malformed cursors and limits and rejects a cursor with search", async () => {
    await withStorage(async storage => {
      const server = createHttpServer(productionApplication(storage));
      const invalidQueries: Array<Record<string, string>> = [
        { after: "entity:a" }, { after: "" }, { after: "article:" }, { after: "article:a trailing" },
        { after: "article:a", query: " hellebore " },
        { limit: "0" }, { limit: "101" }, { limit: "2.5" }, { limit: "unknown" },
      ];
      for (const params of invalidQueries) {
        const response = await server.handle(request(`/articles?${new URLSearchParams(params)}`));
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ detail: expect.any(String) });
      }
    });
  });
});

const fail = async (): Promise<never> => { throw new Error("offline"); };

describe("Android workflow validation and failures", () => {
  for (const body of [{ query: "" }, { query: "x", limit: 0 }, { query: "x", limit: 101 }, { query: "x", limit: 1.5 }]) {
    test(`rejects invalid search ${JSON.stringify(body)}`, async () => {
      const response = await createHttpServer(application()).handle(request("/search", body));
      expect(response.status).toBe(400);
    });
  }
  test("accepts search limits at both bounds and omitted limit", async () => {
    for (const body of [{ query: "x", limit: 1 }, { query: "x", limit: 100 }, { query: "x" }]) {
      expect((await createHttpServer(application()).handle(request("/search", body))).status).toBe(200);
    }
  });
  test("bounds expanded node refresh to 200 IDs", async () => {
    const server = createHttpServer(application({ refreshGraph: async ids => ({ results: ids.map(id => ({ id, status: "missing" as const })) }) }));
    expect((await server.handle(request("/graph/refresh", { ids: Array.from({ length: 200 }, (_, i) => `entity:${i}`) }))).status).toBe(200);
    expect((await server.handle(request("/graph/refresh", { ids: Array.from({ length: 201 }, (_, i) => `entity:${i}`) }))).status).toBe(400);
  });
  for (const path of ["/search", "/graph/refresh"]) {
    test(`${path} transport failure never fabricates missing results`, async () => {
      const response = await createHttpServer(application({ search: fail, refreshGraph: fail })).handle(request(path, path === "/search" ? { query: "x" } : { ids: ["entity:x"] }));
      expect(response.status).toBe(503);
      expect((await response.json()).detail).toEqual(expect.any(String));
    });
  }
});

describe("Android workflow intake-key persistence", () => {
  test("keeps an accepted key after cleanup and rejects changed replays", async () => {
    await withStorage(async (initial, reopen) => {
      let storage = initial;
      expect(await storage.createIntakeChunks("capture-1", chunks, "mobile-key")).toBe(1);
      const batch = await storage.claimIntakeBatch("worker", 1000, 60);
      expect(batch).toBeDefined();
      expect(await storage.completeIntakeBatch(batch!.lease_token)).toBe(1);
      storage = await reopen();

      expect(await storage.createIntakeChunks("capture-replay", chunks, "mobile-key")).toBe(1);
      expect((await storage.intakeQueueSnapshot()).ready).toBe(0);
      await assertSettled(expect(
        storage.createIntakeChunks(
          "capture-edited",
          [{ ...chunks[0], content: "An edited capture." }],
          "mobile-key",
        ),
      ).rejects.toThrow(/idempotency/i));
    });
  });
});
