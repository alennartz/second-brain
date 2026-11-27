import { expect, test } from "bun:test";
import type { Schema } from "@earendil-works/pi-schema";
import { check } from "../packages/pi-second-brain/lib/schemas";
import type { JsonObject } from "../src/core/json";
import {
  edgeSchema,
  entityRecordSchema,
  exploreGraphInput,
  findSimilarInput,
  findUnlinkedCooccurrencesInput,
  getEvidenceOutput,
  getNodeInput,
  mergeEdgesInput,
  mergeNodesInput,
  articleRecordSchema,
  recordCitationsInput,
  recordCitationsOutput,
  removeEdgeInput,
  renameEdgeTypeInput,
  searchMemoryInput,
  storeEdgeInput,
  storeNodeInput,
  updateNodeInput,
} from "../packages/pi-second-brain/lib/schemas";

const signatures: Array<[string, Schema, JsonObject]> = [
  ["store entity", storeNodeInput, { kind: "entity", name: "Ada", type: "person" }],
  ["store article", storeNodeInput, { kind: "article", content: "Evidence" }],
  ["store edge", storeEdgeInput, { fromId: "article:a", toId: "article:b", edgeType: "relates_to" }],
  ["update node", updateNodeInput, { id: "article:a", field: "content", oldText: "Old", newText: "New" }],
  ["search", searchMemoryInput, { query: "Ada" }],
  ["get node", getNodeInput, { id: "entity:a" }],
  ["explore", exploreGraphInput, { id: "entity:a" }],
  ["find similar", findSimilarInput, { id: "entity:a" }],
  ["record citations", recordCitationsInput, { ids: ["article:a", "relates_to:edge", "intake_chunk:raw"] }],
  ["suggest edges", findUnlinkedCooccurrencesInput, {}],
  ["merge nodes", mergeNodesInput, { survivorId: "entity:a", loserIds: ["entity:b"] }],
  ["merge edges", mergeEdgesInput, { survivorId: "relates_to:a", loserIds: ["relates_to:b"] }],
  ["remove edge", removeEdgeInput, { id: "relates_to:a" }],
  ["rename edge type", renameEdgeTypeInput, { fromType: "mentions", toType: "relates_to" }],
];

test("citation output declares persistence availability and updated-record count", () => {
  expect(check(recordCitationsOutput, { available: true, recorded: 2 })).toBe(true);
  expect(check(recordCitationsOutput, { available: false, recorded: 0 })).toBe(true);
  expect(check(recordCitationsOutput, { status: "recorded", recorded: -1 })).toBe(false);
});

for (const [name, schema, args] of signatures) {
  test(`${name} accepts declared arguments and rejects additional parameters`, () => {
    expect(check(schema, args)).toBe(true);
    expect(check(schema, { ...args, unexpected: "ignored" })).toBe(false);
  });
}

test("suggest edges rejects an unsupported node scope", () => {
  expect(check(findUnlinkedCooccurrencesInput, { limit: 10 })).toBe(true);
  expect(check(findUnlinkedCooccurrencesInput, { id: "entity:a" })).toBe(false);
});

test("merge nodes rejects undeclared survivor fields", () => {
  const args = { survivorId: "entity:a", loserIds: ["entity:b"], survivorFields: { name: "Ada" } };
  expect(check(mergeNodesInput, args)).toBe(true);
  expect(check(mergeNodesInput, { ...args, survivorFields: { ...args.survivorFields, unexpected: "ignored" } })).toBe(false);
});

test("node records require embedded inbound and outbound edges", () => {
  const embedded = { id: "relates_to:a", other: "entity:b", edgeType: "relates_to", accessCount: 2, lastAccessedAt: "2026-11-21T12:00:00.000Z" };
  expect(check(entityRecordSchema, { id: "entity:a", inbound: [], outbound: [embedded], citationCount: 1, lastCitedAt: "2026-11-21T12:00:00.000Z", accessCount: 2, lastAccessedAt: "2026-11-21T12:00:00.000Z" })).toBe(true);
  expect(check(articleRecordSchema, { id: "article:a", inbound: [], outbound: [], citationCount: 1, lastCitedAt: "2026-11-21T12:00:00.000Z", accessCount: 2, lastAccessedAt: "2026-11-21T12:00:00.000Z" })).toBe(true);
  expect(check(edgeSchema, { id: "derived_from:a", from: "article:a", to: "intake_chunk:source", edgeType: "derived_from", accessCount: 2, lastAccessedAt: "2026-11-21T12:00:00.000Z" })).toBe(true);
  expect(check(entityRecordSchema, { id: "entity:a" })).toBe(false);
  expect(check(entityRecordSchema, { id: "entity:a", inbound: [], outbound: [{ ...embedded, other: "nonsense" }] })).toBe(false);
});

test("document chunk schemas expose access metadata", () => {
  const chunk = { id: "intake_chunk:one", intake_id: "intake", chunk_index: 0, total_chunks: 1, content: "Source", source: "api", hints: [], state: "processed", access_count: 2, last_accessed_at: "2026-11-21T12:00:00.000Z" };
  expect(check(getEvidenceOutput, { chunks: [chunk] })).toBe(true);
});
