import { execSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { int, obj, opt, str } from '@earendil-works/pi-schema';
import type { Static } from '@earendil-works/pi-schema';
import {
  isLocalEmbeddingModel,
  isLlamaEmbeddingModel,
  resolveEmbeddingSelection,
} from "../../../src/core/config.ts";
import { check } from "./schemas.ts";

export const embeddingConfigSchema = obj({
  baseUrl: opt(str({ minLength: 1 })),
  model: opt(str({ minLength: 1 })),
  dimensions: opt(int({ minimum: 1 })),
  apiKey: opt(str({ minLength: 1 })),
  endpointFile: opt(str({ minLength: 1 })),
  apiKeyFile: opt(str({ minLength: 1 })),
  cacheDir: opt(str({ minLength: 1 })),
});
export const secondBrainConfigSchema = obj({
  dbPath: str({ minLength: 1 }),
  embedding: opt(embeddingConfigSchema),
});
export type RawEmbeddingConfig = Static<typeof embeddingConfigSchema>;
export type RawSecondBrainConfig = Static<typeof secondBrainConfigSchema>;

export interface ResolvedEmbeddingConfig {
  baseUrl?: string;
  model: string;
  dimensions: number;
  apiKey?: string;
  endpointFile?: string;
  apiKeyFile?: string;
  cacheDir?: string;
}

export interface SecondBrainConfig {
  dbPath: string;
  embedding: ResolvedEmbeddingConfig;
}

function expandHome(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

export function parseSecondBrainConfig(value: unknown): SecondBrainConfig {
  if (!check(secondBrainConfigSchema, value)) {
    throw new Error("Invalid secondBrain configuration: expected dbPath and optional embedding settings");
  }
  const rawEmbedding = value.embedding;
  const hasExternalConfig = Boolean(rawEmbedding?.apiKey || rawEmbedding?.baseUrl);
  const selected = resolveEmbeddingSelection({
    model: rawEmbedding?.model,
    dimensions: rawEmbedding?.dimensions,
    hasExternalConfig,
  });
  if (isLlamaEmbeddingModel(selected.model)) {
    if (Boolean(rawEmbedding?.baseUrl) === Boolean(rawEmbedding?.endpointFile) || Boolean(rawEmbedding?.apiKey) === Boolean(rawEmbedding?.apiKeyFile)) {
      throw new Error("Invalid secondBrain configuration: llama.cpp requires one embedding endpoint and one API key");
    }
  } else if (!isLocalEmbeddingModel(selected.model) && !rawEmbedding?.apiKey) {
    throw new Error("Invalid secondBrain configuration: embedding.apiKey is required for non-local embedding models");
  }
  return {
    dbPath: value.dbPath,
    embedding: {
      ...(rawEmbedding?.baseUrl && { baseUrl: rawEmbedding.baseUrl }),
      model: selected.model,
      dimensions: selected.dimensions,
      ...(rawEmbedding?.apiKey && { apiKey: rawEmbedding.apiKey }),
      ...(rawEmbedding?.endpointFile && { endpointFile: expandHome(rawEmbedding.endpointFile) }),
      ...(rawEmbedding?.apiKeyFile && { apiKeyFile: expandHome(rawEmbedding.apiKeyFile) }),
      ...(rawEmbedding?.cacheDir && { cacheDir: expandHome(rawEmbedding.cacheDir) }),
    },
  };
}

export function resolveSecret(value: string, env: Record<string, string | undefined> = process.env): string {
  if (value.startsWith("$")) {
    const name = value.slice(1);
    const resolved = env[name];
    if (!resolved) {throw new Error(`Missing environment variable ${name}`);}
    return resolved;
  }
  if (value.startsWith("!")) {return execSync(value.slice(1), { encoding: "utf8", timeout: 10_000 }).trim();}
  return value;
}
