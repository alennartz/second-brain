import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  defaultEmbeddingCacheDir,
  isLocalEmbeddingModel,
  LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
  LOCAL_DEFAULT_EMBEDDING_MODEL,
  normalizeLocalEmbeddingModel,
} from "../core/config.ts";
import type { EmbeddingProvider } from "./embedder.ts";
import type { Tensor } from "onnxruntime-node";

export {
  defaultEmbeddingCacheDir,
  isLocalEmbeddingModel,
  LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
  LOCAL_DEFAULT_EMBEDDING_MODEL,
};

const GRANITE_SMALL_ENGLISH_R2 = {
  canonicalName: LOCAL_DEFAULT_EMBEDDING_MODEL,
  repo: "onnx-community/granite-embedding-small-english-r2-ONNX",
  revision: "1dc7835ba0cb9c76a3618d0bf0c427c97671b3c8",
  cacheKey: "granite-embedding-small-english-r2-1dc7835ba0cb",
  dimensions: LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
  maxTokens: 8192,
  padTokenId: 50_283,
  sepTokenId: 50_282,
  modelFile: "onnx/model_quantized.onnx",
  files: [
    "tokenizer.json",
    "tokenizer_config.json",
    "onnx/model_quantized.onnx",
    "onnx/model_quantized.onnx_data",
  ],
} as const;

export type LocalEmbeddingModelSpec = typeof GRANITE_SMALL_ENGLISH_R2;

export function resolveLocalModelSpec(model: string): LocalEmbeddingModelSpec {
  normalizeLocalEmbeddingModel(model);
  return GRANITE_SMALL_ENGLISH_R2;
}

export interface TokenEncoding {
  readonly ids: ReadonlyArray<number>;
  readonly attention_mask: ReadonlyArray<number>;
}

export interface PreparedBatch {
  readonly batchSize: number;
  readonly seqLen: number;
  readonly inputIds: BigInt64Array;
  readonly attentionMask: BigInt64Array;
}

export function prepareBatchInputs(
  encodings: ReadonlyArray<TokenEncoding>,
  options: { maxTokens: number; padTokenId: number; sepTokenId: number },
): PreparedBatch {
  const truncated = encodings.map(encoding => {
    const ids = encoding.ids.length > options.maxTokens
      ? [
        ...encoding.ids.slice(0, options.maxTokens - 1),
        encoding.ids.at(-1) === options.sepTokenId ? options.sepTokenId : encoding.ids[options.maxTokens - 1],
      ]
      : [...encoding.ids];
    const mask = encoding.attention_mask.slice(0, ids.length);
    return { ids, mask };
  });
  const batchSize = truncated.length;
  const seqLen = Math.max(1, ...truncated.map(item => item.ids.length));
  const inputIds = new BigInt64Array(batchSize * seqLen);
  const attentionMask = new BigInt64Array(batchSize * seqLen);
  const pad = BigInt(options.padTokenId);

  for (let b = 0; b < batchSize; b++) {
    const row = truncated[b];
    const offset = b * seqLen;
    for (let t = 0; t < seqLen; t++) {
      if (t < row.ids.length) {
        inputIds[offset + t] = BigInt(row.ids[t]);
        attentionMask[offset + t] = BigInt(row.mask[t] ?? 1);
      } else {
        inputIds[offset + t] = pad;
        attentionMask[offset + t] = 0n;
      }
    }
  }
  return { batchSize, seqLen, inputIds, attentionMask };
}

export function poolClsAndNormalize(
  data: ArrayLike<number>,
  dims: ReadonlyArray<number>,
  expectedBatchSize: number,
  expectedDimensions: number,
): Array<Array<number>> {
  let stride: number;
  if (dims.length === 3) {
    const [batch, seqLen, hidden] = dims;
    if (batch !== expectedBatchSize || hidden !== expectedDimensions || !seqLen || seqLen < 1) {
      throw new Error(`Unexpected ONNX output shape [${dims.join(", ")}]`);
    }
    stride = seqLen * hidden;
  } else if (dims.length === 2) {
    const [batch, hidden] = dims;
    if (batch !== expectedBatchSize || hidden !== expectedDimensions) {
      throw new Error(`Unexpected ONNX output shape [${dims.join(", ")}]`);
    }
    stride = hidden;
  } else {
    throw new Error(`Unexpected ONNX output rank ${dims.length}`);
  }

  const vectors: Array<Array<number>> = [];
  for (let b = 0; b < expectedBatchSize; b++) {
    const start = b * stride;
    const vector = new Array<number>(expectedDimensions);
    let normSq = 0;
    for (let d = 0; d < expectedDimensions; d++) {
      const value = Number(data[start + d]);
      if (!Number.isFinite(value)) {throw new Error("Local embedding produced non-finite value");}
      vector[d] = value;
      normSq += value * value;
    }
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm) || norm === 0) {
      throw new Error("Local embedding produced zero-norm vector");
    }
    for (let d = 0; d < expectedDimensions; d++) {
      vector[d] = vector[d] / norm;
    }
    vectors.push(vector);
  }
  return vectors;
}

export interface LocalTokenizer {
  encode(text: string): TokenEncoding;
  token_to_id?(token: string): number | undefined;
}

export interface LocalInferenceResult {
  readonly data: ArrayLike<number>;
  readonly dims: ReadonlyArray<number>;
  dispose?(): void;
}

export interface LocalInferenceSession {
  run(batch: PreparedBatch): Promise<LocalInferenceResult>;
  release(): Promise<void>;
}

export interface LocalLoadedModel {
  readonly tokenizer: LocalTokenizer;
  readonly session: LocalInferenceSession;
  readonly padTokenId: number;
  readonly sepTokenId: number;
}

export type LocalModelLoader = (
  spec: LocalEmbeddingModelSpec,
  options: { cacheDir: string; threads?: number; signal?: AbortSignal },
) => Promise<LocalLoadedModel>;

export interface LocalEmbeddingProviderOptions {
  cacheDir?: string;
  threads?: number;
  maxBatchSize?: number;
  loader?: LocalModelLoader;
}

async function fileExistsNonEmpty(path: string): Promise<boolean> {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}

async function ensureCachedModelFiles(
  spec: LocalEmbeddingModelSpec,
  cacheDir: string,
  signal?: AbortSignal,
): Promise<string> {
  const modelDir = join(cacheDir, spec.cacheKey);
  for (const relativePath of spec.files) {
    signal?.throwIfAborted();
    const targetPath = join(modelDir, relativePath);
    if (await fileExistsNonEmpty(targetPath)) {continue;}
    await mkdir(dirname(targetPath), { recursive: true });
    const url = `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${relativePath}`;
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new Error(`Failed to download ${url}: HTTP ${response.status} ${response.statusText}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    signal?.throwIfAborted();
    const tempPath = `${targetPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, bytes);
      await rename(tempPath, targetPath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }
  return modelDir;
}

/** Parses a JSON document whose schema the tokenizer library owns. */
function parseJsonObject(text: string): object {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object") {throw new Error("Invalid tokenizer file");}
  return value;
}

const numericTensorTags: ReadonlySet<string> = new Set([
  "Float32Array",
  "Float64Array",
  "Int8Array",
  "Int16Array",
  "Int32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Uint16Array",
  "Uint32Array",
]);
/** Whether an ONNX output tensor carries numbers rather than strings or big integers. */
function isNumericData(value: unknown): value is ArrayLike<number> {
  const tag = Object.prototype.toString.call(value);
  return numericTensorTags.has(tag.slice("[object ".length, tag.length - 1));
}

const defaultLocalModelLoader: LocalModelLoader = async (spec, { cacheDir, threads, signal }) => {
  const modelDir = await ensureCachedModelFiles(spec, cacheDir, signal);
  signal?.throwIfAborted();
  const [ort, { Tokenizer }, tokenizerRaw, tokenizerConfigRaw] = await Promise.all([
    import("onnxruntime-node"),
    import("@huggingface/tokenizers"),
    readFile(join(modelDir, "tokenizer.json"), "utf8"),
    readFile(join(modelDir, "tokenizer_config.json"), "utf8"),
  ]);
  signal?.throwIfAborted();

  const tokenizer = new Tokenizer(parseJsonObject(tokenizerRaw), parseJsonObject(tokenizerConfigRaw));
  const session = await ort.InferenceSession.create(join(modelDir, spec.modelFile), {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
    ...(threads ? { intraOpNumThreads: threads } : {}),
  });
  const outputName = session.outputNames.includes("last_hidden_state")
    ? "last_hidden_state"
    : session.outputNames[0];
  if (!outputName) {
    await session.release();
    throw new Error("ONNX embedding model exposes no outputs");
  }

  return {
    tokenizer,
    padTokenId: tokenizer.token_to_id("[PAD]") ?? spec.padTokenId,
    sepTokenId: tokenizer.token_to_id("[SEP]") ?? spec.sepTokenId,
    session: {
      async run(batch) {
        const shape = [batch.batchSize, batch.seqLen];
        const inputIds = new ort.Tensor("int64", batch.inputIds, shape);
        const attentionMask = new ort.Tensor("int64", batch.attentionMask, shape);
        let outputs: Record<string, Tensor> | undefined;
        try {
          outputs = await session.run({ input_ids: inputIds, attention_mask: attentionMask });
        } finally {
          inputIds.dispose();
          attentionMask.dispose();
        }
        const tensor = outputs[outputName];
        if (!tensor) {
          for (const out of Object.values(outputs)) {out.dispose();}
          throw new Error(`Missing ONNX output tensor "${outputName}"`);
        }
        const data = tensor.data;
        if (!isNumericData(data)) {
          for (const out of Object.values(outputs)) {out.dispose();}
          throw new Error(`ONNX output tensor "${outputName}" is not numeric`);
        }
        return {
          data,
          dims: tensor.dims,
          dispose() {
            for (const out of Object.values(outputs)) {out.dispose();}
          },
        };
      },
      async release() {
        await session.release();
      },
    },
  };
};

export function createLocalEmbeddingProvider(
  options: LocalEmbeddingProviderOptions = {},
): EmbeddingProvider & { close(): Promise<void> } {
  const cacheDir = options.cacheDir ?? defaultEmbeddingCacheDir();
  const maxBatchSize = options.maxBatchSize ?? 1;
  const loader = options.loader ?? defaultLocalModelLoader;
  let loaded: { key: string; model: LocalLoadedModel } | undefined;
  let initPromise: Promise<LocalLoadedModel> | undefined;
  let initKey: string | undefined;
  let queue: Promise<void> = Promise.resolve();

  const enqueue = async <T>(signal: AbortSignal | undefined, task: () => Promise<T>): Promise<T> => {
    signal?.throwIfAborted();
    let release!: () => void;
    const previous = queue;
    queue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
      signal?.throwIfAborted();
      return await task();
    } finally {
      release();
    }
  };

  const loadModel = async (spec: LocalEmbeddingModelSpec, signal?: AbortSignal): Promise<LocalLoadedModel> => {
    if (loaded?.key === spec.canonicalName) {return loaded.model;}
    if (!initPromise || initKey !== spec.canonicalName) {
      initKey = spec.canonicalName;
      const pending = loader(spec, { cacheDir, threads: options.threads, signal })
        .then(model => {
          loaded = { key: spec.canonicalName, model };
          return model;
        })
        .catch((error: unknown) => {
          if (initPromise === pending) {
            initPromise = undefined;
            initKey = undefined;
          }
          throw error;
        });
      initPromise = pending;
    }
    const model = await initPromise;
    signal?.throwIfAborted();
    return model;
  };

  return {
    async embed({ model, dimensions, texts, signal }) {
      signal?.throwIfAborted();
      const spec = resolveLocalModelSpec(model);
      if (dimensions !== spec.dimensions) {
        throw new Error(`Local embedding model ${spec.canonicalName} produces ${spec.dimensions} dimensions, got ${dimensions}`);
      }
      if (!texts.length) {return [];}

      const results: Array<Array<number>> = [];
      for (let start = 0; start < texts.length; start += maxBatchSize) {
        signal?.throwIfAborted();
        const slice = texts.slice(start, start + maxBatchSize);
        const vectors = await enqueue(signal, async () => {
          const active = await loadModel(spec, signal);
          const encodings = slice.map(text => active.tokenizer.encode(text));
          const prepared = prepareBatchInputs(encodings, {
            maxTokens: spec.maxTokens,
            padTokenId: active.padTokenId,
            sepTokenId: active.sepTokenId,
          });
          const output = await active.session.run(prepared);
          try {
            signal?.throwIfAborted();
            return poolClsAndNormalize(output.data, output.dims, prepared.batchSize, spec.dimensions);
          } finally {
            output.dispose?.();
          }
        });
        results.push(...vectors);
      }
      return results;
    },

    async close() {
      await queue;
      const pending = initPromise;
      initPromise = undefined;
      initKey = undefined;
      let active = loaded?.model;
      loaded = undefined;
      if (!active && pending) {
        active = await pending.catch(() => undefined);
      }
      if (active) {await active.session.release();}
    },
  };
}
