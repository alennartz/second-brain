import type { DreamJob, HttpApplication } from "../http/contracts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}
/** Whether `value` exposes an async close, which embedders use to release model resources. */
function isClosable(value: unknown): value is { close: () => Promise<void> } {
  return isRecord(value) && typeof value.close === "function";
}

export interface ManagedStorage {
  init(): Promise<void>;
  close(): Promise<void>;
}
export interface ManagedPipeline {
  start(): Promise<void>;
  stop(): Promise<void>;
}
export interface ManagedScheduler {
  start(): void;
  stop(): Promise<void>;
}
export interface CompositionFactories<
  TEmbedder = unknown,
  TStorage extends ManagedStorage = ManagedStorage,
  TPipeline extends ManagedPipeline = ManagedPipeline,
  TScheduler extends ManagedScheduler = ManagedScheduler,
  TModelRuntime extends object = object,
> {
  createModelRuntime(): TModelRuntime;
  createEmbedder(): TEmbedder;
  createStorage(embedder: TEmbedder): TStorage;
  createPipeline(dependencies: { storage: TStorage; modelRuntime: TModelRuntime }): TPipeline;
  createScheduler(dependencies: { storage: TStorage; modelRuntime: TModelRuntime }): TScheduler;
  createApplication(dependencies: {
    storage: TStorage;
    modelRuntime: TModelRuntime;
    pipeline: TPipeline;
    scheduler: TScheduler;
    dreamJobs: Map<string, DreamJob>;
  }): HttpApplication;
}
export interface ApplicationRuntime {
  application: HttpApplication;
  shutdown(): Promise<void>;
}
type RuntimeResources = { pipeline?: ManagedPipeline; scheduler?: ManagedScheduler; application?: HttpApplication; shutdown?: Promise<void> };
export async function startApplication<
  TEmbedder,
  TStorage extends ManagedStorage,
  TPipeline extends ManagedPipeline,
  TScheduler extends ManagedScheduler,
  TModelRuntime extends object,
>(factories: CompositionFactories<TEmbedder, TStorage, TPipeline, TScheduler, TModelRuntime>): Promise<ApplicationRuntime> {
  const modelRuntime = factories.createModelRuntime();
  const embedder = factories.createEmbedder();
  const storage = factories.createStorage(embedder);
  const state: RuntimeResources = {};
  async function cleanup() {
    const errors: Array<unknown> = [];
    state.application?.beginShutdown?.();
    for (const resource of [state.pipeline, state.scheduler]) {
      if (!resource) {continue;}
      try { await resource.stop(); }
      catch (error) { errors.push(error); }
    }
    try { await state.application?.waitForDreamJobs?.(); }
    catch (error) { errors.push(error); }
    try { await storage.close(); }
    catch (error) { errors.push(error); }
    try { if (isClosable(embedder)) {await embedder.close();} }
    catch (error) { errors.push(error); }
    if (errors.length) {throw new AggregateError(errors, "Application shutdown failed");}
  }
  try {
    await storage.init();
    const dependencies = { storage, modelRuntime };
    const pipeline = factories.createPipeline(dependencies);
    state.pipeline = pipeline;
    const scheduler = factories.createScheduler(dependencies);
    state.scheduler = scheduler;
    const application = factories.createApplication({ ...dependencies, pipeline, scheduler, dreamJobs: new Map() });
    state.application = application;
    await pipeline.start();
    scheduler.start();
    return { application, shutdown() { return state.shutdown ??= cleanup(); } };
  } catch (error) {
    await cleanup().catch(() => undefined);
    throw error;
  }
}
