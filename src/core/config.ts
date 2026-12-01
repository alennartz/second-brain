import { homedir } from "node:os";
import { join } from "node:path";

export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export interface WorkflowModelRef {
  provider: string;
  model: string;
  thinkingLevel: ThinkingLevel;
}

export interface IntakeSettings {
  maxRequestChars: number;
  chunkChars: number;
  processingBatchChars: number;
  workerConcurrency: number;
  leaseSeconds: number;
  pollIntervalSeconds: number;
  retryBaseDelaySeconds: number;
  retryMaxDelaySeconds: number;
  shutdownGraceSeconds: number;
}

export interface DreamSettings {
  enabled: boolean;
  idleTimeoutMinutes: number;
  cycleTimeoutMinutes: number;
  delayMultiplier: number;
  maxDelayMinutes: number;
  batchSize: number;
}

export const DEFAULT_OPENAI_EMBEDDING_MODEL = "openai:text-embedding-3-small";
export const DEFAULT_OPENAI_EMBEDDING_DIMENSIONS = 1536;
export const LOCAL_DEFAULT_EMBEDDING_MODEL = "local:granite-embedding-small-english-r2";
export const LOCAL_DEFAULT_EMBEDDING_DIMENSIONS = 384;
export const LLAMA_GRANITE_MODEL = "llama:granite-embedding-small-english-r2";
export const LLAMA_GRANITE_DIMENSIONS = 384;

const LOCAL_MODEL_ALIASES = new Set([
  "local",
  LOCAL_DEFAULT_EMBEDDING_MODEL,
  "local:onnx-community/granite-embedding-small-english-r2-ONNX",
  "local:ibm-granite/granite-embedding-small-english-r2",
]);

export function defaultEmbeddingCacheDir(): string {
  return join(homedir(), ".cache", "second-brain", "models");
}

export function isLocalEmbeddingModel(model: string): boolean {
  const normalized = model.trim();
  return normalized === "local" || normalized.startsWith("local:");
}

export function normalizeLocalEmbeddingModel(model: string): string {
  const normalized = model.trim();
  if (LOCAL_MODEL_ALIASES.has(normalized)) {return LOCAL_DEFAULT_EMBEDDING_MODEL;}
  throw new Error(`Unsupported local embedding model: ${model}`);
}

export function isLlamaEmbeddingModel(model: string): boolean {
  return model === "llama" || model.startsWith("llama:");
}

export type EmbeddingSelection = { model: string; dimensions: number };

export function resolveEmbeddingSelection(options: {
  model?: string;
  dimensions?: number;
  hasExternalConfig: boolean;
}): EmbeddingSelection {
  const rawModel = options.model?.trim();
  const selectedModel = rawModel
    ? rawModel
    : options.hasExternalConfig
      ? DEFAULT_OPENAI_EMBEDDING_MODEL
      : LOCAL_DEFAULT_EMBEDDING_MODEL;

  if (isLocalEmbeddingModel(selectedModel)) {
    const canonical = normalizeLocalEmbeddingModel(selectedModel);
    const dimensions = options.dimensions ?? LOCAL_DEFAULT_EMBEDDING_DIMENSIONS;
    if (dimensions !== LOCAL_DEFAULT_EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Invalid BRAIN_EMBEDDING_DIMENSIONS: ${canonical} requires ${LOCAL_DEFAULT_EMBEDDING_DIMENSIONS}, got ${dimensions}`,
      );
    }
    return { model: canonical, dimensions };
  }

  if (isLlamaEmbeddingModel(selectedModel)) {
    if (selectedModel !== "llama" && selectedModel !== LLAMA_GRANITE_MODEL) {
      throw new Error(`Unsupported llama.cpp embedding model: ${selectedModel}`);
    }
    const dimensions = options.dimensions ?? LLAMA_GRANITE_DIMENSIONS;
    if (dimensions !== LLAMA_GRANITE_DIMENSIONS) {
      throw new Error(`Invalid BRAIN_EMBEDDING_DIMENSIONS: ${LLAMA_GRANITE_MODEL} requires ${LLAMA_GRANITE_DIMENSIONS}, got ${dimensions}`);
    }
    return { model: LLAMA_GRANITE_MODEL, dimensions };
  }

  const dimensions = options.dimensions ?? DEFAULT_OPENAI_EMBEDDING_DIMENSIONS;
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new Error("Invalid BRAIN_EMBEDDING_DIMENSIONS");
  }
  return { model: selectedModel, dimensions };
}

export interface Settings {
  ingestModel: WorkflowModelRef;
  recallModel: WorkflowModelRef;
  dreamModel: WorkflowModelRef;
  embeddingModel: string;
  embeddingDimensions: number;
  embeddingCacheDir: string;
  articleChunkChars: number;
  dbPath: string;
  piToolsPackage: string;
  sessionDir: string;
  providerTrace: boolean;
  intake: IntakeSettings;
  dream: DreamSettings;
}

export type SettingsEnvironment = Readonly<Record<string, string | undefined>>;

const thinkingLevels: ReadonlySet<string> = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
function isThinkingLevel(value: string): value is ThinkingLevel {
  return thinkingLevels.has(value);
}

export function parseWorkflowModelRef(value: string): WorkflowModelRef {
  const slash = value.indexOf("/");
  const colon = value.lastIndexOf(":");
  const thinkingLevel = value.slice(colon + 1);
  if (slash <= 0 || colon <= slash + 1 || !isThinkingLevel(thinkingLevel) || /\s/.test(value)) {
    throw new Error(`Invalid workflow model reference: ${value}`);
  }
  return { provider: value.slice(0, slash), model: value.slice(slash + 1, colon), thinkingLevel };
}

export function parseSettings(environment: SettingsEnvironment): Settings {
  const number = (key: string, fallback: number, integer = false): number => {
    const value = Number(environment[`BRAIN_${key}`] ?? fallback);
    if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {throw new Error(`Invalid BRAIN_${key}`);}
    return value;
  };
  const path = (key: string, fallback: string): string => {
    const value = environment[`BRAIN_${key}`] ?? fallback;
    if (!value.trim() || /\s/.test(value)) {throw new Error(`Invalid BRAIN_${key}`);}
    return value;
  };
  const model = (key: string) => parseWorkflowModelRef(environment[`BRAIN_${key}_MODEL`] ?? "");
  const sessionDir = path("SESSION_DIR", join(homedir(), ".state", "second-brain"));
  const embeddingCacheDir = path("EMBEDDING_CACHE_DIR", defaultEmbeddingCacheDir());
  const rawEmbeddingModel = environment.BRAIN_EMBEDDING_MODEL;
  if (rawEmbeddingModel !== undefined && (!rawEmbeddingModel.trim() || /\s/.test(rawEmbeddingModel))) {
    throw new Error("Invalid BRAIN_EMBEDDING_MODEL");
  }
  const explicitEmbeddingDimensions = environment.BRAIN_EMBEDDING_DIMENSIONS !== undefined
    ? number("EMBEDDING_DIMENSIONS", DEFAULT_OPENAI_EMBEDDING_DIMENSIONS, true)
    : undefined;
  const hasExternalEmbeddingConfig = Boolean(environment.OPENAI_API_KEY?.trim() || environment.OPENAI_BASE_URL?.trim());
  const embedding = resolveEmbeddingSelection({
    model: rawEmbeddingModel,
    dimensions: explicitEmbeddingDimensions,
    hasExternalConfig: hasExternalEmbeddingConfig,
  });
  const enabled = environment.BRAIN_DREAM_ENABLED ?? "true";
  if (!["true", "false", "1", "0"].includes(enabled.toLowerCase())) {throw new Error("Invalid BRAIN_DREAM_ENABLED");}
  const providerTrace = environment.BRAIN_PROVIDER_TRACE ?? "false";
  if (!["true", "false", "1", "0"].includes(providerTrace.toLowerCase())) {throw new Error("Invalid BRAIN_PROVIDER_TRACE");}
  return {
    ingestModel: model("INGEST"), recallModel: model("RECALL"), dreamModel: model("DREAM"),
    embeddingModel: embedding.model,
    embeddingDimensions: embedding.dimensions,
    embeddingCacheDir: embeddingCacheDir.startsWith("~/") ? join(homedir(), embeddingCacheDir.slice(2)) : embeddingCacheDir,
    articleChunkChars: number("ARTICLE_CHUNK_CHARS", 2000, true), dbPath: environment.BRAIN_DB_PATH ?? "data/brain.db",
    piToolsPackage: path("PI_TOOLS_PACKAGE", "packages/pi-second-brain"),
    sessionDir: sessionDir.startsWith("~/") ? join(homedir(), sessionDir.slice(2)) : sessionDir,
    providerTrace: ["true", "1"].includes(providerTrace.toLowerCase()),
    intake: {
      maxRequestChars: number("INTAKE_MAX_REQUEST_CHARS", 100_000, true), chunkChars: number("INTAKE_CHUNK_CHARS", 4000, true),
      processingBatchChars: number("INTAKE_PROCESSING_BATCH_CHARS", 12_000, true), workerConcurrency: number("INTAKE_WORKER_CONCURRENCY", 1, true),
      leaseSeconds: number("INTAKE_LEASE_SECONDS", 300), pollIntervalSeconds: number("INTAKE_POLL_INTERVAL_SECONDS", 1),
      retryBaseDelaySeconds: number("INTAKE_RETRY_BASE_DELAY_SECONDS", 5), retryMaxDelaySeconds: number("INTAKE_RETRY_MAX_DELAY_SECONDS", 3600),
      shutdownGraceSeconds: number("INTAKE_SHUTDOWN_GRACE_SECONDS", 60),
    },
    dream: { enabled: ["true", "1"].includes(enabled.toLowerCase()), idleTimeoutMinutes: number("DREAM_IDLE_TIMEOUT_MINUTES", 10),
      cycleTimeoutMinutes: number("DREAM_CYCLE_TIMEOUT_MINUTES", 10), delayMultiplier: number("DREAM_DELAY_MULTIPLIER", 1.5), maxDelayMinutes: number("DREAM_MAX_DELAY_MINUTES", 720), batchSize: number("DREAM_BATCH_SIZE", 25, true) },
  };
}
