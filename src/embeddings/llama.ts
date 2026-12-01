import { readFile } from "node:fs/promises";
import type { EmbeddingProvider } from "./embedder.ts";

export const LLAMA_GRANITE_MAX_TOKENS = 8192;
const CLS = 50_281;
const SEP = 50_282;
const RESPONSE_LIMIT = 16 * 1024 * 1024;

export interface LlamaEmbeddingOptions {
  baseUrl?: string;
  endpointFile?: string;
  apiKey?: string;
  apiKeyFile?: string;
  maxTokens?: number;
}

function serviceUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error("Invalid llama.cpp embedding endpoint"); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error("Invalid llama.cpp embedding endpoint");
  }
  return url.toString().replace(/\/+$/, "");
}

function validKey(value: string): string {
  const key = value.trim();
  if (!key || !/^[!-~]+$/.test(key)) { throw new Error("Invalid llama.cpp embedding API key"); }
  return key;
}

async function request(baseUrl: string, apiKey: string, path: string, body: object | undefined, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(120_000);
  const response = await fetch(`${baseUrl}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    ...(body && { body: JSON.stringify(body) }),
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) { throw new Error(`llama.cpp embedding service returned HTTP ${response.status}`); }
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > RESPONSE_LIMIT) { throw new Error("llama.cpp embedding response is too large"); }
  const text = await response.text();
  if (text.length > RESPONSE_LIMIT) { throw new Error("llama.cpp embedding response is too large"); }
  return JSON.parse(text);
}

function validateModel(value: unknown, model: string, dimensions: number, maxTokens: number): void {
  if (!value || typeof value !== "object" || !("data" in value) || !Array.isArray(value.data) || value.data.length !== 1) {
    throw new Error("Invalid llama.cpp model metadata");
  }
  const entry = value.data[0];
  if (entry?.id !== model.replace(/^llama:/, "") || entry?.meta?.n_embd !== dimensions ||
      typeof entry?.meta?.n_ctx_train !== "number" || entry.meta.n_ctx_train < maxTokens) {
    throw new Error("llama.cpp model metadata does not match the configured embedding model");
  }
}

function tokenIds(value: unknown): Array<number> {
  if (!value || typeof value !== "object" || !("tokens" in value) || !Array.isArray(value.tokens) ||
      value.tokens.some(token => !Number.isSafeInteger(token) || token < 0) ||
      value.tokens[0] !== CLS || value.tokens.at(-1) !== SEP) {
    throw new Error("Invalid llama.cpp Granite tokenizer response");
  }
  return value.tokens;
}

function normalized(values: ReadonlyArray<number>, dimensions: number): Array<number> {
  if (values.length !== dimensions || values.some(value => !Number.isFinite(value))) {
    throw new Error("Invalid llama.cpp embedding vector");
  }
  const norm = Math.hypot(...values);
  if (!Number.isFinite(norm) || norm === 0) { throw new Error("Invalid llama.cpp embedding norm"); }
  return values.map(value => value / norm);
}

function embeddingVector(value: unknown, tokenCount: number, dimensions: number): Array<number> {
  if (!value || typeof value !== "object" || !("usage" in value) || !value.usage || typeof value.usage !== "object" ||
      !("prompt_tokens" in value.usage) || value.usage.prompt_tokens !== tokenCount) {
    throw new Error("llama.cpp embedding token count does not match tokenization");
  }
  if (!("data" in value) || !Array.isArray(value.data) || value.data.length !== 1 || value.data[0]?.index !== 0 ||
      !Array.isArray(value.data[0]?.embedding) || value.data[0].embedding.some((item: unknown) => typeof item !== "number")) {
    throw new Error("Invalid llama.cpp embedding response");
  }
  return normalized(value.data[0].embedding, dimensions);
}

export function createLlamaEmbeddingProvider(options: LlamaEmbeddingOptions): EmbeddingProvider {
  const maxTokens = options.maxTokens ?? LLAMA_GRANITE_MAX_TOKENS;
  if (!Number.isInteger(maxTokens) || maxTokens <= 2 || maxTokens > LLAMA_GRANITE_MAX_TOKENS) {
    throw new Error("Invalid llama.cpp embedding token limit");
  }
  if (Boolean(options.baseUrl) === Boolean(options.endpointFile) || Boolean(options.apiKey) === Boolean(options.apiKeyFile)) {
    throw new Error("Configure one llama.cpp endpoint and one API key");
  }
  return {
    async embed({ model, dimensions, texts, signal }) {
      signal?.throwIfAborted();
      const baseUrl = serviceUrl(options.endpointFile ? await readFile(options.endpointFile, "utf8") : options.baseUrl ?? "");
      const apiKey = validKey(options.apiKeyFile ? await readFile(options.apiKeyFile, "utf8") : options.apiKey ?? "");
      validateModel(await request(baseUrl, apiKey, "v1/models", undefined, signal), model, dimensions, maxTokens);
      const vectors: Array<Array<number>> = [];
      for (const text of texts) {
        signal?.throwIfAborted();
        const tokens = tokenIds(await request(baseUrl, apiKey, "tokenize", { content: text, add_special: true, parse_special: true }, signal));
        const content = tokens.slice(1, -1);
        const sum = new Array<number>(dimensions).fill(0);
        for (let start = 0; start < Math.max(content.length, 1); start += maxTokens - 2) {
          const slice = content.slice(start, start + maxTokens - 2);
          const input = [CLS, ...slice, SEP];
          const result = await request(baseUrl, apiKey, "v1/embeddings", { input, encoding_format: "float" }, signal);
          const vector = embeddingVector(result, input.length, dimensions);
          const weight = Math.max(slice.length, 1);
          vector.forEach((value, index) => { sum[index] += value * weight; });
        }
        vectors.push(normalized(sum, dimensions));
      }
      return vectors;
    },
  };
}
