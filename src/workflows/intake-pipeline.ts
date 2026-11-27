import type { IngestBatch, IngestWorkflow } from "./workflows";
import { consoleLogger } from "../core/logger";
import type { Logger } from "../core/logger";
import type { IntakeQueueSnapshot } from "../core/types";
import { assertTimestamp } from "../core/timestamps";
import { splitSource } from "../core/chunking";

export type IntakeRequest = {
  text: string;
  hints?: ReadonlyArray<string>;
  source?: string;
  capturedAt: string;
  idempotencyKey?: string;
};
export type EnqueueResult = { chunksStored: number };
export type IntakeDraft = {
  content: string;
  chunkIndex: number;
  totalChunks: number;
  hints: ReadonlyArray<string>;
  source: string;
  capturedAt: string;
};
export type PipelineSnapshot = IntakeQueueSnapshot;
export interface IntakeQueue {
  stageIntake(request: IntakeRequest, chunks: ReadonlyArray<IntakeDraft>): Promise<EnqueueResult>;
  claimIntakeBatch(): Promise<IngestBatch | undefined>;
  renewIntakeBatch(leaseToken: string): Promise<number>;
  completeIntakeBatch(leaseToken: string, articleIds?: ReadonlyArray<string>): Promise<number>;
  releaseIntakeBatch(leaseToken: string, error?: string, retryDelayMs?: number): Promise<void>;
  intakeQueueSnapshot(): Promise<PipelineSnapshot>;
  pauseIntake(intakeId: string): Promise<number>;
  resumeIntake(intakeId: string): Promise<number>;
  discardIntake(intakeId: string): Promise<number>;
}
export interface WorkflowClock {
  now(): number;
  sleep(milliseconds: number, signal?: AbortSignal): Promise<void>;
}
export type IntakePipelineDependencies = {
  queue: IntakeQueue;
  workflow: IngestWorkflow;
  clock: WorkflowClock;
  settings: {
    chunkMaxChars: number;
    workers: number;
    pollMs: number;
    leaseRenewMs: number;
    retryBaseMs: number;
    retryCapMs: number;
    shutdownGraceMs: number;
  };
  logger?: Logger;
  onActivity?: () => void;
};
export interface IntakePipeline {
  enqueue(request: IntakeRequest): Promise<EnqueueResult>;
  start(): Promise<void>;
  stop(): Promise<void>;
  snapshot(): Promise<PipelineSnapshot>;
  pause(intakeId: string): Promise<number>;
  resume(intakeId: string): Promise<number>;
  discard(intakeId: string): Promise<number>;
}
export function createIntakePipeline(d: IntakePipelineDependencies): IntakePipeline {
  const logger = d.logger ?? consoleLogger;
  const state = { running: false, workers: [] as Array<Promise<void>>, poll: new AbortController(), shutdown: new AbortController(), active: new Set<AbortController>() };
  async function runBatch(batch: IngestBatch, shutdownSignal: AbortSignal) {
    const controller = new AbortController(), heartbeat = new AbortController();
    const ownership = { valid: true, error: "" };
    const abortOnShutdown = () => controller.abort();
    if (shutdownSignal.aborted) {controller.abort();}
    else {shutdownSignal.addEventListener("abort", abortOnShutdown, { once: true });}
    state.active.add(controller);
    const renew = (async () => {
      while (!heartbeat.signal.aborted) {
        try { await d.clock.sleep(d.settings.leaseRenewMs, heartbeat.signal); }
        catch (error) { if (!heartbeat.signal.aborted) { ownership.valid = false; ownership.error = String(error); controller.abort(); } break; }
        if (heartbeat.signal.aborted) {break;}
        try { if (await d.queue.renewIntakeBatch(batch.leaseToken) <= 0) {throw new Error("Lease ownership lost");} }
        catch (error) { ownership.valid = false; ownership.error = String(error); controller.abort(); break; }
      }
    })();
    try {
      let outcome;
      try { outcome = await d.workflow.run(batch, controller.signal); }
      catch (error) { outcome = { clean: false, aborted: controller.signal.aborted, errors: [String(error)] }; }
      heartbeat.abort(); await renew;
      if (outcome.clean && !outcome.aborted && !controller.signal.aborted && ownership.valid) {
        await d.queue.completeIntakeBatch(batch.leaseToken, outcome.touchedArticleIds);
      } else {
        const errors = [...outcome.errors];
        let paused = false;
        if (outcome.retryable === false) {
          try {
            await d.queue.pauseIntake(batch.intakeId);
            paused = true;
          } catch (error) {
            errors.push(`Could not pause intake after a permanent workflow error: ${String(error)}`);
          }
        }
        const retryDelay = Math.min(d.settings.retryCapMs, d.settings.retryBaseMs * 2 ** Math.min(30, batch.attemptCount ?? 0));
        await d.queue.releaseIntakeBatch(batch.leaseToken, ownership.error || errors.join("; ") || "Batch aborted", paused ? 0 : retryDelay);
      }
    } finally { heartbeat.abort(); await renew; shutdownSignal.removeEventListener("abort", abortOnShutdown); state.active.delete(controller); }
  }
  async function worker(signal: AbortSignal) {
    while (state.running && !signal.aborted) {
      try {
        const batch = await d.queue.claimIntakeBatch();
        if (batch) {
          if (signal.aborted || state.shutdown.signal.aborted || !state.running) {
            await d.queue.releaseIntakeBatch(batch.leaseToken, "Pipeline stopping", 0);
          } else {
            await runBatch(batch, state.shutdown.signal);
          }
          continue;
        }
      } catch (error) {
        logger.error("Intake pipeline worker failed", error);
      }
      try { await d.clock.sleep(d.settings.pollMs, signal); }
      catch { if (signal.aborted) {break;} }
    }
  }
  return {
    async enqueue(request) {
      if (!request.text.trim()) {throw new Error("Intake text must not be blank");}
      assertTimestamp(request.capturedAt);
      const contents = splitSource(request.text, d.settings.chunkMaxChars);
      const drafts = contents.map((content, chunkIndex) => ({ content, chunkIndex, totalChunks: contents.length, hints: request.hints ?? [], source: request.source ?? "api", capturedAt: request.capturedAt }));
      const result = await d.queue.stageIntake(request, drafts); d.onActivity?.(); return result;
    },
    async start() {
      if (state.running) {return;}
      state.running = true;
      state.poll = new AbortController();
      state.shutdown = new AbortController();
      state.workers = Array.from({ length: d.settings.workers }, () => worker(state.poll.signal));
    },
    async stop() {
      if (!state.running && !state.workers.length) {return;}
      state.running = false;
      state.poll.abort();
      const workers = Promise.all(state.workers);
      const grace = new AbortController();
      try { await Promise.race([workers, d.clock.sleep(d.settings.shutdownGraceMs, grace.signal)]); }
      finally { grace.abort(); }
      state.shutdown.abort();
      for (const controller of state.active) {controller.abort();}
      await workers; state.workers = [];
    },
    async snapshot() { return { ...await d.queue.intakeQueueSnapshot(), worker_count: state.running ? state.workers.length : 0, active_leases: state.active.size }; },
    pause: id => d.queue.pauseIntake(id), resume: id => d.queue.resumeIntake(id), discard: id => d.queue.discardIntake(id),
  };
}
