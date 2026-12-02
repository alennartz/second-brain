import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Embedder } from "../../../src/embeddings/embedder.ts";
import type { Storage } from "../../../src/storage/storage.ts";
import { parseSecondBrainConfig, resolveSecret } from './config.ts';
import type { RawSecondBrainConfig, SecondBrainConfig } from './config.ts';
import { bindKnowledge, cancellableStorage } from './graph.ts';
import type { KnowledgeContext, KnowledgeFunctions } from './graph.ts';

type Resources = { storage: Storage; embedder: Embedder };
type SharedDatabase = {
  path: string;
  embedding: string;
  resources: Promise<Resources>;
  users: number;
  closing?: Promise<void>;
};
type BridgeState = {
  storage?: Storage;
  config?: RawSecondBrainConfig;
  databases?: Map<string, SharedDatabase>;
  loading?: ReturnType<typeof loadFactories>;
  context?: AsyncLocalStorage<KnowledgeContext>;
};

declare global {
  var __secondBrain: BridgeState | undefined;
}
/** Pi can load separate copies of this module for different extension files. */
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

export function withKnowledgeContext<T>(context: KnowledgeContext, operation: () => Promise<T>): Promise<T> {
  return contextStore().run(context, operation);
}

function loadFactories() {
  return Promise.all([
    import("../../../src/storage/embedded.ts"),
    import("../../../src/embeddings/factory.ts"),
  ]);
}

async function openDatabase(config: SecondBrainConfig): Promise<Resources> {
  // Concurrent jiti imports from different extensions can see partially loaded dependencies.
  const bridge = state();
  const loading = bridge.loading ??= loadFactories().finally(() => { bridge.loading = undefined; });
  const [{ createEmbeddedStorage }, { createConfiguredEmbedder }] = await loading;
  const apiKey = config.embedding.apiKey ? resolveSecret(config.embedding.apiKey) : undefined;
  const embedder = createConfiguredEmbedder({ ...config.embedding, apiKey });
  const storage = createEmbeddedStorage({ dbPath: config.dbPath, embeddingDimensions: config.embedding.dimensions, embedder });
  try {
    await storage.init();
  } catch (error) {
    await storage.close().catch(() => undefined);
    await embedder.close?.().catch(() => undefined);
    throw error;
  }
  return { storage, embedder };
}

function extensionConfig(pi: ExtensionAPI): SecondBrainConfig {
  const config = state().config;
  if (config) {return parseSecondBrainConfig(config);}
  const settings = pi.getSettings?.();
  if (settings && "secondBrain" in settings) {return parseSecondBrainConfig(settings.secondBrain);}
  throw new Error("Second Brain tools are not configured: inject a storage instance, inject configuration, or set the secondBrain key in Pi settings");
}

function acquireDatabase(config: SecondBrainConfig): SharedDatabase {
  const path = resolve(config.dbPath);
  const databases = state().databases ??= new Map<string, SharedDatabase>();
  const current = databases.get(path);
  const embedding = JSON.stringify(config.embedding);
  if (current && !current.closing) {
    if (current.embedding !== embedding) {throw new Error(`Conflicting secondBrain embedding settings for ${path}`);}
    current.users++;
    return current;
  }
  const resources = Promise.resolve(current?.closing).then(() => openDatabase({ ...config, dbPath: path }));
  const database = { path, embedding, resources, users: 1 };
  databases.set(path, database);
  return database;
}

async function releaseDatabase(database: SharedDatabase): Promise<void> {
  if (--database.users > 0) {return;}
  database.closing = database.resources.then(async ({ storage, embedder }) => {
    try {
      await storage.close();
    } finally {
      await embedder.close?.();
    }
  }, () => undefined); // A failed open already cleaned up its resources.
  try {
    await database.closing;
  } finally {
    const databases = state().databases;
    if (databases?.get(database.path) === database) {databases.delete(database.path);}
  }
}

export function bindExtensionKnowledge(pi: ExtensionAPI) {
  let lease: SharedDatabase | undefined;
  let closed = false;
  pi.on("session_shutdown", async () => {
    closed = true;
    if (lease) {
      const database = lease;
      lease = undefined;
      await releaseDatabase(database);
    }
  });

  return async (signal: AbortSignal | undefined): Promise<KnowledgeFunctions> => {
    const scope = signal ?? new AbortController().signal;
    scope.throwIfAborted();
    if (closed) {throw new Error("Second Brain extension has shut down");}
    let storage = state().storage;
    if (!storage) {
      const database = lease ??= acquireDatabase(extensionConfig(pi));
      try {
        storage = (await database.resources).storage;
      } catch (error) {
        if (lease === database) {
          lease = undefined;
          await releaseDatabase(database);
        }
        throw error;
      }
      if (closed) {throw new Error("Second Brain extension has shut down");}
    }
    scope.throwIfAborted();
    return bindKnowledge(cancellableStorage(storage, scope), contextStore().getStore());
  };
}
