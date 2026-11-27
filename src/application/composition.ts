import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Settings } from "../core/config";
import type { Embedder } from "../embeddings/embedder";
import type { ArticleDirectoryStorage, Storage } from "../storage/storage";
import type { NodeRecord, EdgeRecord, IntakeChunkRecord } from "../core/types";
import { createSdkAgentRuntime } from "../agent-runtime";
import { createEmbeddedStorage } from "../storage/embedded";
import { recordAccessBestEffort } from "../storage/access";
import { injectSecondBrainStorage } from "../../packages/pi-second-brain/lib/bridge.ts";
import { createIngestWorkflow, createRecallWorkflow, createDreamWorkflow } from "../workflows/workflows";
import { createIntakePipeline } from '../workflows/intake-pipeline';
import type { IntakePipeline, WorkflowClock } from '../workflows/intake-pipeline';
import { createDreamScheduler } from '../workflows/dream-scheduler';
import type { DreamScheduler } from '../workflows/dream-scheduler';
import { createRecallService, HttpApplicationError } from "../http/contracts";
import type { ChunkProjection, EdgeProjection, NodeProjection } from "../http/contracts";
import { searchMemory } from "../../packages/pi-second-brain/lib/graph";
import type { CompositionFactories } from "./runtime";

export const systemClock: WorkflowClock = {
  now: () => Date.now(),
  sleep(milliseconds, signal) {
    return new Promise(resolve => {
      if (signal?.aborted) { resolve(); return; }
      const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", finish); resolve(); };
      const timer = setTimeout(finish, milliseconds);
      signal?.addEventListener("abort", finish, { once: true });
    });
  },
};
function nodeWire(node: NodeRecord): NodeProjection {
  const { kind, dreamAge, createdAt, updatedAt, freshnessAt, citationCount, lastCitedAt, accessCount, lastAccessedAt, ...fields } = node;
  return {
    ...fields,
    ...(dreamAge !== undefined && { dream_age: dreamAge }),
    ...(createdAt !== undefined && { created_at: createdAt }),
    ...(updatedAt !== undefined && { updated_at: updatedAt }),
    ...(freshnessAt !== undefined && { freshness_at: freshnessAt }),
    ...(citationCount !== undefined && { citation_count: citationCount }),
    ...(lastCitedAt !== undefined && { last_cited_at: lastCitedAt }),
    ...(accessCount !== undefined && { access_count: accessCount }),
    ...(lastAccessedAt !== undefined && { last_accessed_at: lastAccessedAt }),
  };
}
function edgeWire(edge: EdgeRecord): EdgeProjection {
  const { edgeType, freshnessAt, citationCount, lastCitedAt, accessCount, lastAccessedAt, ...fields } = edge;
  return {
    ...fields,
    ...(freshnessAt !== undefined && { freshness_at: freshnessAt }),
    ...(citationCount !== undefined && { citation_count: citationCount }),
    ...(lastCitedAt !== undefined && { last_cited_at: lastCitedAt }),
    ...(accessCount !== undefined && { access_count: accessCount }),
    ...(lastAccessedAt !== undefined && { last_accessed_at: lastAccessedAt }),
    table: edge.id.split(":")[0],
  };
}
/** Raw evidence as recall reads it: stored chunk fields, without queue and lease state. */
function unprocessedWire(record: IntakeChunkRecord): ChunkProjection {
  const { id, intake_id, chunk_index, total_chunks, content, source, hints, created_at, captured_at, citation_count, last_cited_at, access_count, last_accessed_at } = record;
  return {
    id,
    intake_id,
    chunk_index,
    total_chunks,
    content,
    source,
    hints,
    ...(created_at && { created_at }),
    ...(captured_at && { captured_at }),
    ...(citation_count !== undefined && { citation_count }),
    ...(last_cited_at !== undefined && { last_cited_at }),
    ...(access_count !== undefined && { access_count }),
    ...(last_accessed_at !== undefined && { last_accessed_at }),
    unprocessed: true,
  };
}
function readWorkflowGuidance(cwd: string, packagePath: string, workflow: "ingest" | "recall" | "distill" | "deduplicate" | "connect"): string {
  const path = resolve(cwd, packagePath, `skills/memory/${workflow}.md`);
  const content = readFileSync(path, "utf8").trim();
  if (!content) {throw new Error(`Empty workflow guidance: ${path}`);}
  return content;
}
export function createProductionFactories(settings: Settings, modelRuntime: ModelRuntime, embedder: Embedder, cwd: string, agentDir: string): CompositionFactories<Embedder, Storage & ArticleDirectoryStorage, IntakePipeline, DreamScheduler, ModelRuntime> {
  const runtime = createSdkAgentRuntime({ modelRuntime, cwd, agentDir, sessionDir: settings.sessionDir, providerTrace: settings.providerTrace, extensionPaths: [resolve(cwd, settings.piToolsPackage)] });
  const ingestGuidance = readWorkflowGuidance(cwd, settings.piToolsPackage, "ingest");
  const recallGuidance = readWorkflowGuidance(cwd, settings.piToolsPackage, "recall");
  const dreamGuidance = {
    distill: readWorkflowGuidance(cwd, settings.piToolsPackage, "distill"),
    deduplicate: readWorkflowGuidance(cwd, settings.piToolsPackage, "deduplicate"),
    connect: readWorkflowGuidance(cwd, settings.piToolsPackage, "connect"),
  };
  const workflowDependencies = (model: Settings["ingestModel"]) => ({ runtime, model });
  return {
    createModelRuntime: () => modelRuntime,
    createEmbedder: () => embedder,
    createStorage: () => createEmbeddedStorage({ dbPath: settings.dbPath, embeddingDimensions: settings.embeddingDimensions, articleChunkChars: settings.articleChunkChars, embedder }),
    createPipeline({ storage }) {
      return createIntakePipeline({
        workflow: createIngestWorkflow(workflowDependencies(settings.ingestModel), ingestGuidance), clock: systemClock,
        settings: { chunkMaxChars: settings.intake.chunkChars, workers: settings.intake.workerConcurrency, pollMs: settings.intake.pollIntervalSeconds * 1000, leaseRenewMs: settings.intake.leaseSeconds * 1000 / 3, retryBaseMs: settings.intake.retryBaseDelaySeconds * 1000, retryCapMs: settings.intake.retryMaxDelaySeconds * 1000, shutdownGraceMs: settings.intake.shutdownGraceSeconds * 1000 },
        queue: {
          async stageIntake(request, chunks) { return { chunksStored: await storage.createIntakeChunks(crypto.randomUUID(), chunks.map(c => ({ content: c.content, chunk_index: c.chunkIndex, total_chunks: c.totalChunks, hints: c.hints, source: c.source, captured_at: c.capturedAt })), request.idempotencyKey) }; },
          async claimIntakeBatch() {
            const batch = await storage.claimIntakeBatch(`worker-${process.pid}`, settings.intake.processingBatchChars, settings.intake.leaseSeconds);
            return batch ? { intakeId: batch.intake_id, leaseToken: batch.lease_token, attemptCount: Math.max(...batch.chunks.map(c => c.attempt_count)), chunks: batch.chunks.map(c => ({ id: c.id, chunkIndex: c.chunk_index, content: c.content, hints: c.hints, source: c.source, capturedAt: c.captured_at ?? c.created_at ?? new Date(systemClock.now()).toISOString() })) } : undefined;
          },
          renewIntakeBatch: token => storage.renewIntakeBatch(token, settings.intake.leaseSeconds),
          completeIntakeBatch: (token, articleIds) => storage.completeIntakeBatch(token, articleIds),
          releaseIntakeBatch: (token, error, delay) => storage.releaseIntakeBatch(token, error ?? "Batch aborted", new Date(systemClock.now() + (delay ?? 0)).toISOString()),
          intakeQueueSnapshot: () => storage.intakeQueueSnapshot(),
          pauseIntake: id => storage.setIntakePaused(id, true), resumeIntake: id => storage.setIntakePaused(id, false), discardIntake: id => storage.deleteIntake(id),
        },
      });
    },
    createScheduler({ storage }) {
      const scheduler = createDreamScheduler({ workflow: createDreamWorkflow(workflowDependencies(settings.dreamModel), dreamGuidance), queue: { countNodes: () => storage.countNodes(), selectDreamBatch: async (kind, limit) => (await storage.selectDreamBatch(kind, limit)).map(node => ({ id: node.id, kind: node.kind, name: node.name, type: node.type, description: node.description, content: node.content, summary: node.summary, source: node.source, evidence: node.evidence, freshnessAt: node.freshnessAt, dreamAge: node.dreamAge ?? 0 })), incrementDreamAge: ids => storage.incrementDreamAge(ids) }, clock: systemClock, settings: { batchSize: settings.dream.batchSize, idleMs: settings.dream.idleTimeoutMinutes * 60_000, backoffFactor: settings.dream.delayMultiplier, maxDelayMs: settings.dream.maxDelayMinutes * 60_000, cycleTimeoutMs: settings.dream.cycleTimeoutMinutes * 60_000 } });
      return settings.dream.enabled ? scheduler : { ...scheduler, start() {} };
    },
    createApplication({ storage, pipeline, scheduler, dreamJobs }) {
      injectSecondBrainStorage(storage);
      const pendingDreamJobs = new Set<Promise<void>>();
      let shuttingDown = false;
      const recall = createRecallService(createRecallWorkflow(workflowDependencies(settings.recallModel), recallGuidance), {
        getNode: async id => { const node = await storage.getNode(id); return node ? nodeWire(node) : undefined; },
        getEdge: async id => { const edge = await storage.getEdge(id); return edge ? edgeWire(edge) : undefined; },
        getUnprocessed: async id => { const record = (await storage.getIntakeChunks([id]))[0]; return record ? unprocessedWire(record) : undefined; },
        recordCitations: (ids, at) => storage.recordCitations(ids, at),
      });
      const readGraph = async (id: string) => {
        const node = await storage.getNode(id);
        if (!node) {return undefined;}
        const edges = [...await storage.getIncomingEdges(id), ...await storage.getOutgoingEdges(id)];
        const connections = [];
        const accessIds = [node.id];
        for (const edge of edges) {
          const other = await storage.getNode(edge.from === id ? edge.to : edge.from);
          if (!other) {continue;}
          connections.push({ edge: edgeWire(edge), node: nodeWire(other) });
          accessIds.push(edge.id, other.id);
        }
        return { graph: { node: nodeWire(node), connections }, accessIds };
      };
      return {
        async enqueue(request) {
          if (!request.text.trim() || request.text.length > settings.intake.maxRequestChars) {throw new HttpApplicationError("invalid", "Invalid intake text length");}
          try {
            const result = await pipeline.enqueue({ text: request.text, hints: request.hints, source: request.source, capturedAt: request.captured_at, idempotencyKey: request.idempotency_key });
            scheduler.touchActivity(); return { chunks_stored: result.chunksStored };
          } catch (error) { throw new HttpApplicationError(String(error).toLowerCase().includes("idempotency") ? "conflict" : "unavailable", String(error)); }
        },
        pipelineSnapshot: async () => { const snapshot = await pipeline.snapshot(); return { ...snapshot, stuck_intakes: [...snapshot.stuck_intakes], recent_errors: [...snapshot.recent_errors] }; },
        pause: id => pipeline.pause(id), resume: id => pipeline.resume(id), discard: id => pipeline.discard(id),
        async startDream() {
          if (shuttingDown) {throw new HttpApplicationError("unavailable", "Application is shutting down");}
          const job = { job_id: crypto.randomUUID(), status: "pending" as const, error: null };
          dreamJobs.set(job.job_id, job);
          let settle!: () => void;
          const completion = new Promise<void>(resolve => { settle = resolve; });
          pendingDreamJobs.add(completion);
          void completion.then(() => pendingDreamJobs.delete(completion));
          queueMicrotask(() => {
            if (shuttingDown) {
              dreamJobs.set(job.job_id, { ...job, status: "failed", error: "Application is shutting down" });
              settle();
              return;
            }
            dreamJobs.set(job.job_id, { ...job, status: "running" });
            void Promise.resolve().then(() => scheduler.runCycle()).then(result => {
              const error = result.errors.length ? result.errors.join("\n") : result.aborted ? "Dream cycle cancelled" : null;
              dreamJobs.set(job.job_id, { ...job, status: error ? "failed" : "complete", error });
            }, (error: unknown) => {
              dreamJobs.set(job.job_id, { ...job, status: "failed", error: String(error) });
            }).finally(settle);
          });
          return job;
        },
        beginShutdown() { shuttingDown = true; },
        async waitForDreamJobs() {
          while (pendingDreamJobs.size) {await Promise.all(pendingDreamJobs);}
        },
        getDreamJob: async id => dreamJobs.get(id),
        recall: async request => { scheduler.touchActivity(); return recall.recall(request); },
        async getGraph(id) {
          const result = await readGraph(id);
          if (!result) {return undefined;}
          await recordAccessBestEffort(storage, result.accessIds, new Date().toISOString());
          return result.graph;
        },
        async search(request) {
          if (!request.query.trim()) {throw new HttpApplicationError("invalid", "Search query must not be blank");}
          const result = await searchMemory(storage, request);
          return {
            nodes: [...result.entities, ...result.articles].map(node => ({ ...node })),
            unprocessed: result.unprocessed.map(chunk => ({ ...chunk })),
          };
        },
        async listArticles({ query, after, limit = 30 }) {
          const { articles, nextCursor } = await storage.listArticles({ query, after, limit });
          return { articles: [...articles], ...(nextCursor !== undefined && { next_cursor: nextCursor }) };
        },
        async refreshGraph(ids) {
          const results = [];
          const accessIds: Array<string> = [];
          for (const id of ids) {
            const result = await readGraph(id);
            if (!result) {
              results.push({ id, status: "missing" as const });
              continue;
            }
            accessIds.push(...result.accessIds);
            results.push({ id, status: "found" as const, ...result.graph });
          }
          await recordAccessBestEffort(storage, accessIds, new Date().toISOString());
          return { results };
        },
      };
    },
  };
}
