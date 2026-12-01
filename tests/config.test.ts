import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseSettings, parseWorkflowModelRef } from '../src/core/config.ts';
import type { Settings } from '../src/core/config.ts';

describe("configuration contracts", () => {
  test("provider tracing is opt-in and validates its setting", () => {
    const models = { BRAIN_INGEST_MODEL: "provider/model:off", BRAIN_RECALL_MODEL: "provider/model:off", BRAIN_DREAM_MODEL: "provider/model:off" };
    expect(parseSettings(models).providerTrace).toBe(false);
    expect(parseSettings({ ...models, BRAIN_PROVIDER_TRACE: "true" }).providerTrace).toBe(true);
    expect(parseSettings({ ...models, BRAIN_PROVIDER_TRACE: "0" }).providerTrace).toBe(false);
    expect(() => parseSettings({ ...models, BRAIN_PROVIDER_TRACE: "invalid" })).toThrow("Invalid BRAIN_PROVIDER_TRACE");
  });
  test("defaults workflow transcripts to server state and accepts an override", () => {
    const models = { BRAIN_INGEST_MODEL: "provider/model:off", BRAIN_RECALL_MODEL: "provider/model:off", BRAIN_DREAM_MODEL: "provider/model:off" };
    expect(parseSettings(models).sessionDir).toBe(join(homedir(), ".state", "second-brain"));
    expect(parseSettings({ ...models, BRAIN_SESSION_DIR: "/data/sessions" }).sessionDir).toBe("/data/sessions");
    expect(parseSettings({ ...models, BRAIN_SESSION_DIR: "~/transcripts" }).sessionDir).toBe(join(homedir(), "transcripts"));
    expect(() => parseSettings({ ...models, BRAIN_SESSION_DIR: "" })).toThrow();
  });
  test("parses a provider/model reference with a thinking level", () => {
    expect(parseWorkflowModelRef("openai/gpt-4o:high")).toEqual({
      provider: "openai",
      model: "gpt-4o",
      thinkingLevel: "high",
    });
  });

  test("splits at the first slash and final colon", () => {
    expect(parseWorkflowModelRef("provider/team/model:variant:high")).toEqual({ provider: "provider", model: "team/model:variant", thinkingLevel: "high" });
  });
  test.each(["/model:off", "provider/:off", "provider/model:", "provider/model", "provider/model:nope"])("rejects malformed reference %s", value => {
    expect(() => parseWorkflowModelRef(value)).toThrow();
  });
  test("requires a model reference for each workflow", () => {
    const models = { BRAIN_INGEST_MODEL: "provider/model:off", BRAIN_RECALL_MODEL: "provider/model:off", BRAIN_DREAM_MODEL: "provider/model:off" };
    for (const key of Object.keys(models)) {
      expect(() => parseSettings({ ...models, [key]: undefined })).toThrow();
    }
  });
  test("accepts the complete thinking-level range", () => {
    for (const level of ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const) {
      expect(parseWorkflowModelRef(`provider/model:${level}`).thinkingLevel).toBe(level);
    }
  });

  test("rejects a malformed model reference", () => {
    expect(() => parseWorkflowModelRef("gpt-4o")).toThrow();
  });

  test("rejects an unsupported thinking level", () => {
    expect(() => parseWorkflowModelRef("openai/gpt-4o:unsupported")).toThrow();
  });

  test("loads workflow, embedding, database, intake, and dream settings", () => {
    const environment = {
      BRAIN_INGEST_MODEL: "openai/gpt-4o:high",
      BRAIN_RECALL_MODEL: "openai/gpt-4o:medium",
      BRAIN_DREAM_MODEL: "openai/gpt-4o:low",
      BRAIN_EMBEDDING_MODEL: "openai:text-embedding-3-small",
      BRAIN_EMBEDDING_DIMENSIONS: "1536",
      BRAIN_DB_PATH: "data/brain.db",
      BRAIN_ARTICLE_CHUNK_CHARS: "1500",
      BRAIN_DREAM_CYCLE_TIMEOUT_MINUTES: "7",
    };
    const settings: Settings = parseSettings(environment);

    expect(settings).toMatchObject({
      ingestModel: { provider: "openai", model: "gpt-4o", thinkingLevel: "high" },
      recallModel: { provider: "openai", model: "gpt-4o", thinkingLevel: "medium" },
      dreamModel: { provider: "openai", model: "gpt-4o", thinkingLevel: "low" },
      embeddingModel: "openai:text-embedding-3-small",
      embeddingDimensions: 1536,
      dbPath: "data/brain.db",
      articleChunkChars: 1500,
      intake: expect.any(Object),
      dream: { cycleTimeoutMinutes: 7 },
    });
  });

  test("falls back to the local embedding model when no external embedding config is set", () => {
    const models = { BRAIN_INGEST_MODEL: "provider/model:off", BRAIN_RECALL_MODEL: "provider/model:off", BRAIN_DREAM_MODEL: "provider/model:off" };
    const localDefault = parseSettings(models);
    expect(localDefault.embeddingModel).toBe("local:granite-embedding-small-english-r2");
    expect(localDefault.embeddingDimensions).toBe(384);
    expect(localDefault.embeddingCacheDir).toBe(join(homedir(), ".cache", "second-brain", "models"));

    const withApiKey = parseSettings({ ...models, OPENAI_API_KEY: "sk-test" });
    expect(withApiKey.embeddingModel).toBe("openai:text-embedding-3-small");
    expect(withApiKey.embeddingDimensions).toBe(1536);

    const withBaseUrl = parseSettings({ ...models, OPENAI_BASE_URL: "http://localhost:8084/v1" });
    expect(withBaseUrl.embeddingModel).toBe("openai:text-embedding-3-small");
    expect(withBaseUrl.embeddingDimensions).toBe(1536);

    const explicitLocal = parseSettings({ ...models, OPENAI_API_KEY: "sk-test", BRAIN_EMBEDDING_MODEL: "local", BRAIN_EMBEDDING_CACHE_DIR: "~/models" });
    expect(explicitLocal.embeddingModel).toBe("local:granite-embedding-small-english-r2");
    expect(explicitLocal.embeddingDimensions).toBe(384);
    expect(explicitLocal.embeddingCacheDir).toBe(join(homedir(), "models"));
  });

  test("selects the shared llama.cpp Granite model with its dimensions", () => {
    const models = { BRAIN_INGEST_MODEL: "provider/model:off", BRAIN_RECALL_MODEL: "provider/model:off", BRAIN_DREAM_MODEL: "provider/model:off" };
    const settings = parseSettings({ ...models, BRAIN_EMBEDDING_MODEL: "llama" });
    expect(settings.embeddingModel).toBe("llama:granite-embedding-small-english-r2");
    expect(settings.embeddingDimensions).toBe(384);
    expect(() => parseSettings({ ...models, BRAIN_EMBEDDING_MODEL: "llama:other" })).toThrow("Unsupported llama.cpp");
    expect(() => parseSettings({ ...models, BRAIN_EMBEDDING_MODEL: "llama", BRAIN_EMBEDDING_DIMENSIONS: "1536" })).toThrow("384");
  });

  test("rejects unsupported local embedding models and mismatched local dimensions", () => {
    const models = { BRAIN_INGEST_MODEL: "provider/model:off", BRAIN_RECALL_MODEL: "provider/model:off", BRAIN_DREAM_MODEL: "provider/model:off" };
    expect(() => parseSettings({ ...models, BRAIN_EMBEDDING_MODEL: "local:unknown-model" })).toThrow("Unsupported local embedding model");
    expect(() => parseSettings({ ...models, BRAIN_EMBEDDING_MODEL: "local:granite-embedding-small-english-r2", BRAIN_EMBEDDING_DIMENSIONS: "768" })).toThrow("384");
  });
});
