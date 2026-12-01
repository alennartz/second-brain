import { AsyncLocalStorage } from "node:async_hooks";
import type { Embedder } from "../../../src/embeddings/embedder.ts";
import type { Storage } from "../../../src/storage/storage.ts";
import { parseSecondBrainConfig, resolveSecret } from './config.ts';
import type { RawSecondBrainConfig } from './config.ts';
import { bindKnowledge, cancellableStorage } from './graph.ts';
import type { KnowledgeContext, KnowledgeFunctions } from './graph.ts';
import type { JsonObject } from "../../../src/core/json.ts";

type BridgeState = {
  storage?: Storage;
  config?: RawSecondBrainConfig;
  settings?: () => JsonObject;
  selfCreated?: Storage;
  selfCreatedEmbedder?: Embedder;
  init?: Promise<Storage>;
  context?: AsyncLocalStorage<KnowledgeContext>;
};

declare global {
  var __secondBrain: BridgeState | undefined;
}
/** One bridge per process, shared by every loaded copy of this module. */
function state(): BridgeState {
  return globalThis.__secondBrain ??= {};
}
function contextStore(): AsyncLocalStorage<KnowledgeContext> {
  const bridge = state();
  return bridge.context ??= new AsyncLocalStorage<KnowledgeContext>();
}

export function injectSecondBrainStorage(storage: Storage): void {
  state().storage = storage;
}

export function injectSecondBrainConfig(config: RawSecondBrainConfig): void {
  state().config = config;
}

function settingsReader(source: unknown): () => JsonObject {
  if (!source || typeof source !== "object") {return () => ({});}
  const read = (source as { getSettings?: () => JsonObject }).getSettings;
  return typeof read === "function" ? () => read.call(source) : () => ({});
}

export function registerBridgeSettings(source: unknown): void {
  state().settings = settingsReader(source);
}

export function withKnowledgeContext<T>(context: KnowledgeContext, operation: () => Promise<T>): Promise<T> {
  return contextStore().run(context, operation);
}

async function initStorage(rawConfig: RawSecondBrainConfig): Promise<Storage> {
  const config = parseSecondBrainConfig(rawConfig);
  const [{ createEmbeddedStorage }, { createConfiguredEmbedder }] = await Promise.all([
    import("../../../src/storage/embedded.ts"),
    import("../../../src/embeddings/factory.ts"),
  ]);
  const apiKey = config.embedding.apiKey ? resolveSecret(config.embedding.apiKey) : undefined;
  const embedder = createConfiguredEmbedder({
    model: config.embedding.model,
    dimensions: config.embedding.dimensions,
    cacheDir: config.embedding.cacheDir,
    apiKey,
    baseUrl: config.embedding.baseUrl,
    endpointFile: config.embedding.endpointFile,
    apiKeyFile: config.embedding.apiKeyFile,
  });
  const storage = createEmbeddedStorage({ dbPath: config.dbPath, embeddingDimensions: config.embedding.dimensions, embedder });
  try {
    await storage.init();
  } catch (error) {
    await storage.close().catch(() => undefined);
    await embedder.close?.().catch(() => undefined);
    throw error;
  }
  state().selfCreatedEmbedder = embedder;
  return storage;
}

async function resolveStorage(): Promise<Storage> {
  const bridge = state();
  if (bridge.storage) {return bridge.storage;}
  if (bridge.config) {return bridge.init ??= initStorage(bridge.config).then(storage => bridge.selfCreated = storage);}
  const settings = bridge.settings?.();
  const raw = settings?.secondBrain;
  if (raw) {return bridge.init ??= initStorage(parseSecondBrainConfig(raw)).then(storage => bridge.selfCreated = storage);}
  throw new Error("Second Brain tools are not configured: inject a storage instance, inject configuration, or set the secondBrain key in Pi settings");
}

export async function scopedKnowledge(signal: AbortSignal | undefined): Promise<KnowledgeFunctions> {
  const scope = signal ?? new AbortController().signal;
  scope.throwIfAborted();
  const storage = await resolveStorage();
  scope.throwIfAborted();
  return bindKnowledge(cancellableStorage(storage, scope), contextStore().getStore());
}

export async function closeBridgedStorage(): Promise<void> {
  const bridge = state();
  const storage = bridge.selfCreated;
  const embedder = bridge.selfCreatedEmbedder;
  bridge.selfCreated = undefined;
  bridge.selfCreatedEmbedder = undefined;
  bridge.init = undefined;
  try {
    if (storage) {await storage.close();}
  } finally {
    await embedder?.close?.();
  }
}
