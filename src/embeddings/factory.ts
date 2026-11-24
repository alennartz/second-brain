import OpenAI from "openai";
import {
  DEFAULT_OPENAI_EMBEDDING_DIMENSIONS,
  DEFAULT_OPENAI_EMBEDDING_MODEL,
  isLocalEmbeddingModel,
  LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
  LOCAL_DEFAULT_EMBEDDING_MODEL,
  resolveEmbeddingSelection,
} from "../core/config.ts";
import { createEmbedder } from './embedder.ts';
import type { Embedder } from './embedder.ts';
import { createLocalEmbeddingProvider, resolveLocalModelSpec } from "./local.ts";
import { createOpenAIEmbeddingProvider } from "./openai.ts";

export interface ConfiguredEmbedderOptions {
  model: string;
  dimensions: number;
  cacheDir?: string;
  apiKey?: string;
  baseUrl?: string;
  threads?: number;
}

export function createConfiguredEmbedder(options: ConfiguredEmbedderOptions): Embedder {
  if (isLocalEmbeddingModel(options.model)) {
    const spec = resolveLocalModelSpec(options.model);
    if (options.dimensions !== spec.dimensions) {
      throw new Error(
        `Invalid embedding dimensions: ${spec.canonicalName} requires ${spec.dimensions}, got ${options.dimensions}`,
      );
    }
    return createEmbedder({
      model: spec.canonicalName,
      dimensions: spec.dimensions,
      provider: createLocalEmbeddingProvider({
        cacheDir: options.cacheDir,
        threads: options.threads,
      }),
    });
  }

  const client = new OpenAI({
    ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
    ...(options.baseUrl !== undefined ? { baseURL: options.baseUrl } : {}),
  });
  return createEmbedder({
    model: options.model,
    dimensions: options.dimensions,
    provider: createOpenAIEmbeddingProvider(client),
  });
}

export {
  DEFAULT_OPENAI_EMBEDDING_DIMENSIONS,
  DEFAULT_OPENAI_EMBEDDING_MODEL,
  isLocalEmbeddingModel,
  LOCAL_DEFAULT_EMBEDDING_DIMENSIONS,
  LOCAL_DEFAULT_EMBEDDING_MODEL,
  resolveEmbeddingSelection,
};
