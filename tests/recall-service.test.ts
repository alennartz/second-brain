import { describe, expect, test } from "bun:test";
import { assertSettled } from "./support/assertions";
import { createRecallService } from '../src/http/contracts';
import type { RecallEvidenceStore } from '../src/http/contracts';

const evidence: RecallEvidenceStore = {
  getNode: async id => id === "article:a" ? { id, content: "live content" } : undefined,
  getEdge: async id => id === "edge:a" ? { id, table: "edge", from: "article:a", to: "entity:a", context: "live edge" } : undefined,
  getUnprocessed: async id => id === "intake_chunk:a" ? { id, intake_id: "intake-a", chunk_index: 0, total_chunks: 1, content: "live raw", source: "api", hints: [], unprocessed: true } : undefined,
  recordCitations: async () => 0,
};
describe("live recall evidence", () => {
  test("forwards hints and resolves each evidence layer against current storage", async () => {
    const service = createRecallService({ run: async (question, _signal, hints) => {
      expect(question).toBe("topic");
      expect(hints).toEqual(["work"]);
      return { answer: "Found", nodeIds: ["article:a"], edgeIds: ["edge:a"], unprocessedIds: ["intake_chunk:a"] };
    } }, evidence);
    expect(await service.recall({ question: "topic", hints: ["work"] })).toEqual({
      answer: "Found", context: {
        nodes: [{ id: "article:a", content: "live content" }],
        edges: [{ id: "edge:a", table: "edge", from: "article:a", to: "entity:a", context: "live edge" }],
        unprocessed: [{ id: "intake_chunk:a", intake_id: "intake-a", chunk_index: 0, total_chunks: 1, content: "live raw", source: "api", hints: [], unprocessed: true }],
      },
    });
  });
  test("records unique structured citations with one completion timestamp", async () => {
    const writes: Array<{ ids: ReadonlyArray<string>; at: string }> = [];
    const service = createRecallService({ run: async () => ({ answer: "Found", nodeIds: ["article:a", "article:a"], edgeIds: ["edge:a"], unprocessedIds: ["intake_chunk:a"] }) }, {
      ...evidence,
      recordCitations: async (ids, at) => { writes.push({ ids, at }); return ids.length; },
    }, { clock: () => new Date("2026-11-21T12:00:00.000Z") });

    await service.recall({ question: "topic" });
    expect(writes).toEqual([{ ids: ["article:a", "edge:a", "intake_chunk:a"], at: "2026-11-21T12:00:00.000Z" }]);
  });
  test("keeps evidence-free context null", async () => {
    const service = createRecallService({ run: async () => ({ answer: "None" }) }, evidence);
    expect(await service.recall({ question: "topic" })).toEqual({ answer: "None", context: null });
  });
  test("returns null context when a citation no longer resolves to live evidence", async () => {
    const service = createRecallService({ run: async () => ({ answer: "Found", nodeIds: ["article:deleted"] }) }, evidence);
    await assertSettled(expect(service.recall({ question: "topic" })).resolves.toEqual({ answer: "Found", context: null }));
  });
  test("returns the answer when citation counter persistence fails", async () => {
    const errors: Array<unknown> = [];
    const service = createRecallService({ run: async () => ({ answer: "Found", nodeIds: ["article:a"] }) }, {
      ...evidence,
      recordCitations: async () => { throw new Error("storage unavailable"); },
    }, { onCitationError: error => errors.push(error) });
    await assertSettled(expect(service.recall({ question: "topic" })).resolves.toMatchObject({ answer: "Found" }));
    expect(errors).toHaveLength(1);
  });
  test("propagates failed live reads instead of returning stale evidence", async () => {
    const service = createRecallService({ run: async () => ({ answer: "Found", nodeIds: ["article:a"] }) }, { ...evidence, getNode: async () => { throw new Error("storage unavailable"); } });
    await assertSettled(expect(service.recall({ question: "topic" })).rejects.toThrow());
  });
});
