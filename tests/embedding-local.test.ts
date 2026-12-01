import { describe, expect, test } from "bun:test";
import { assertSettled } from "./support/assertions";
import { createEmbedder } from "../src/embeddings/embedder.ts";
import { createLocalEmbeddingProvider, LOCAL_DEFAULT_EMBEDDING_DIMENSIONS, LOCAL_DEFAULT_EMBEDDING_MODEL, prepareBatchInputs } from '../src/embeddings/local.ts';
import type { LocalLoadedModel, PreparedBatch } from '../src/embeddings/local.ts';
import { parseSecondBrainConfig } from "../packages/pi-second-brain/lib/config.ts";

function fakeLoadedModel(options?: {
  onRun?: (batch: PreparedBatch) => void;
  onDispose?: () => void;
  onRelease?: () => void;
}): LocalLoadedModel {
  return {
    padTokenId: 50_283,
    sepTokenId: 50_282,
    tokenizer: {
      encode(text: string) {
        const tokens = text.split(/\s+/).filter(Boolean).map((_, index) => 100 + index);
        const ids = [50_281, ...tokens, 50_282];
        return { ids, attention_mask: ids.map(() => 1) };
      },
    },
    session: {
      async run(batch) {
        options?.onRun?.(batch);
        const hidden = LOCAL_DEFAULT_EMBEDDING_DIMENSIONS;
        const data = new Float32Array(batch.batchSize * batch.seqLen * hidden);
        for (let b = 0; b < batch.batchSize; b++) {
          // Set CLS token (token 0) to a distinct unnormalized direction [3, 4, 0, ...] or [0, 3, 4, ...].
          const clsOffset = b * batch.seqLen * hidden;
          data[clsOffset + (b % 2)] = 3;
          data[clsOffset + (b % 2) + 1] = 4;
          // Fill non-CLS tokens with large noise to prove CLS pooling ignores them.
          for (let t = 1; t < batch.seqLen; t++) {
            data[clsOffset + t * hidden] = 999;
          }
        }
        return {
          data,
          dims: [batch.batchSize, batch.seqLen, hidden],
          dispose: options?.onDispose,
        };
      },
      async release() {
        options?.onRelease?.();
      },
    },
  };
}

describe("local ONNX embedding provider", () => {
  test("extracts CLS vectors, L2-normalizes them, disposes tensors, and releases session on close", async () => {
    let loadCount = 0;
    let disposed = 0;
    let released = 0;
    const batches: Array<PreparedBatch> = [];
    const provider = createLocalEmbeddingProvider({
      maxBatchSize: 2,
      loader: async () => {
        loadCount++;
        return fakeLoadedModel({
          onRun: batch => batches.push(batch),
          onDispose: () => { disposed++; },
          onRelease: () => { released++; },
        });
      },
    });
    const embedder = createEmbedder({
      model: LOCAL_DEFAULT_EMBEDDING_MODEL,
      dimensions: LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
      provider,
    });

    const vectors = await embedder.embedBatch(["alpha", "beta gamma delta", "epsilon"]);
    expect(loadCount).toBe(1);
    expect(batches.map(batch => batch.batchSize)).toEqual([2, 1]);
    expect(batches[0].seqLen).toBe(5);
    expect(Array.from(batches[0].attentionMask.slice(0, 5))).toEqual([1n, 1n, 1n, 0n, 0n]);
    expect(disposed).toBe(2);
    expect(vectors).toHaveLength(3);
    for (const vector of vectors) {
      expect(vector).toHaveLength(LOCAL_DEFAULT_EMBEDDING_DIMENSIONS);
      const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
      expect(norm).toBeCloseTo(1, 5);
    }
    expect(vectors[0][0]).toBeCloseTo(0.6, 5);
    expect(vectors[0][1]).toBeCloseTo(0.8, 5);
    expect(vectors[1][1]).toBeCloseTo(0.6, 5);
    expect(vectors[1][2]).toBeCloseTo(0.8, 5);

    await embedder.close?.();
    expect(released).toBe(1);
  });

  test("rejects over-length sequences instead of omitting their tail", () => {
    expect(() => prepareBatchInputs(
      [{ ids: [50_281, 10, 11, 12, 13, 50_282], attention_mask: [1, 1, 1, 1, 1, 1] }],
      { maxTokens: 4, padTokenId: 50_283, sepTokenId: 50_282 },
    )).toThrow("token limit");
  });

  test("retries model loading after a transient initialization failure", async () => {
    let attempts = 0;
    const provider = createLocalEmbeddingProvider({
      loader: async () => {
        attempts++;
        if (attempts === 1) {throw new Error("network unavailable");}
        return fakeLoadedModel();
      },
    });
    const embedder = createEmbedder({
      model: LOCAL_DEFAULT_EMBEDDING_MODEL,
      dimensions: LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
      provider,
    });

    await assertSettled(expect(embedder.embed("first attempt")).rejects.toThrow("network unavailable"));
    const vector = await embedder.embed("second attempt");
    expect(vector).toHaveLength(LOCAL_DEFAULT_EMBEDDING_DIMENSIONS);
    expect(attempts).toBe(2);
    await embedder.close?.();
  });

  test("rejects mismatched dimensions and unsupported local models", async () => {
    const provider = createLocalEmbeddingProvider({ loader: async () => fakeLoadedModel() });
    await assertSettled(expect(provider.embed({
      model: LOCAL_DEFAULT_EMBEDDING_MODEL,
      dimensions: 768,
      texts: ["hello"],
    })).rejects.toThrow("384"));
    await assertSettled(expect(provider.embed({
      model: "local:nonexistent",
      dimensions: 384,
      texts: ["hello"],
    })).rejects.toThrow("Unsupported local embedding model"));
  });

  test("stops between micro-batches when aborted", async () => {
    const controller = new AbortController();
    let runs = 0;
    const provider = createLocalEmbeddingProvider({
      maxBatchSize: 1,
      loader: async () => fakeLoadedModel({
        onRun: () => {
          runs++;
          controller.abort(new Error("cancelled"));
        },
      }),
    });
    await assertSettled(expect(provider.embed({
      model: LOCAL_DEFAULT_EMBEDDING_MODEL,
      dimensions: LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
      texts: ["one", "two"],
      signal: controller.signal,
    })).rejects.toThrow("cancelled"));
    expect(runs).toBe(1);
    await provider.close();
  });
});

describe("Pi package local embedding configuration", () => {
  test("defaults to the local embedding model when embedding is omitted", () => {
    expect(parseSecondBrainConfig({ dbPath: "/tmp/brain.surreal" })).toEqual({
      dbPath: "/tmp/brain.surreal",
      embedding: {
        model: LOCAL_DEFAULT_EMBEDDING_MODEL,
        dimensions: LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
      },
    });
  });

  test("accepts shared llama.cpp endpoint and key files", () => {
    expect(parseSecondBrainConfig({
      dbPath: "/tmp/brain.surreal",
      embedding: { model: "llama", endpointFile: "/tmp/endpoint", apiKeyFile: "/tmp/key" },
    })).toEqual({
      dbPath: "/tmp/brain.surreal",
      embedding: {
        model: "llama:granite-embedding-small-english-r2",
        dimensions: 384,
        endpointFile: "/tmp/endpoint",
        apiKeyFile: "/tmp/key",
      },
    });
    expect(() => parseSecondBrainConfig({ dbPath: "/tmp/brain.surreal", embedding: { model: "llama" } })).toThrow("endpoint");
  });

  test("allows explicit local embedding without apiKey and requires apiKey for external models", () => {
    expect(parseSecondBrainConfig({
      dbPath: "/tmp/brain.surreal",
      embedding: { model: "local", cacheDir: "/tmp/models" },
    })).toEqual({
      dbPath: "/tmp/brain.surreal",
      embedding: {
        model: LOCAL_DEFAULT_EMBEDDING_MODEL,
        dimensions: LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
        cacheDir: "/tmp/models",
      },
    });

    expect(() => parseSecondBrainConfig({
      dbPath: "/tmp/brain.surreal",
      embedding: { model: "openai:text-embedding-3-small", dimensions: 1536 },
    })).toThrow("embedding.apiKey is required");
  });
});
