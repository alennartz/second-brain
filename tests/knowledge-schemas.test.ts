import { expect, test } from "bun:test";
import { Value } from "@sinclair/typebox/value";
import type { TSchema } from "@sinclair/typebox";
import * as schemas from "../packages/pi-second-brain/lib/schemas";

const signatures: [string, TSchema, Record<string, unknown>][] = [
  ["store entity", schemas.storeNodeInput, { kind: "entity", name: "Ada", type: "person" }],
  ["store note", schemas.storeNodeInput, { kind: "note", content: "Evidence" }],
  ["store edge", schemas.storeEdgeInput, { fromId: "note:a", toId: "entity:a", edgeType: "references" }],
  ["update node", schemas.updateNodeInput, { id: "note:a", field: "content", oldText: "Old", newText: "New" }],
  ["search", schemas.searchMemoryInput, { query: "Ada" }],
  ["get node", schemas.getNodeInput, { id: "entity:a" }],
  ["explore", schemas.exploreGraphInput, { id: "entity:a" }],
  ["find similar", schemas.findSimilarInput, { id: "entity:a" }],
  ["record citations", schemas.recordCitationsInput, { ids: ["note:a", "references:edge", "intake_chunk:raw"] }],
  ["suggest edges", schemas.findUnlinkedCooccurrencesInput, {}],
  ["merge nodes", schemas.mergeNodesInput, { survivorId: "entity:a", loserIds: ["entity:b"] }],
  ["merge edges", schemas.mergeEdgesInput, { survivorId: "references:a", loserIds: ["references:b"] }],
  ["remove edge", schemas.removeEdgeInput, { id: "references:a" }],
  ["rename edge type", schemas.renameEdgeTypeInput, { fromType: "mentions", toType: "references" }],
];

test("citation output declares persistence availability and updated-record count", () => {
  expect(Value.Check(schemas.recordCitationsOutput, { available: true, recorded: 2 })).toBe(true);
  expect(Value.Check(schemas.recordCitationsOutput, { available: false, recorded: 0 })).toBe(true);
  expect(Value.Check(schemas.recordCitationsOutput, { status: "recorded", recorded: -1 })).toBe(false);
});

for (const [name, schema, args] of signatures) {
  test(`${name} accepts declared arguments and rejects additional parameters`, () => {
    expect(Value.Check(schema, args)).toBe(true);
    expect(Value.Check(schema, { ...args, unexpected: "ignored" })).toBe(false);
  });
}

test("suggest edges rejects an unsupported node scope", () => {
  expect(Value.Check(schemas.findUnlinkedCooccurrencesInput, { limit: 10 })).toBe(true);
  expect(Value.Check(schemas.findUnlinkedCooccurrencesInput, { id: "entity:a" })).toBe(false);
});

test("merge nodes rejects undeclared survivor fields", () => {
  const args = { survivorId: "entity:a", loserIds: ["entity:b"], survivorFields: { name: "Ada" } };
  expect(Value.Check(schemas.mergeNodesInput, args)).toBe(true);
  expect(Value.Check(schemas.mergeNodesInput, { ...args, survivorFields: { ...args.survivorFields, unexpected: "ignored" } })).toBe(false);
});

test("node records require embedded inbound and outbound edges", () => {
  const embedded = { id: "references:a", other: "note:b", edgeType: "references", accessCount: 2, lastAccessedAt: "2026-11-21T12:00:00.000Z" };
  expect(Value.Check(schemas.entityRecordSchema, { id: "entity:a", inbound: [], outbound: [embedded], citationCount: 1, lastCitedAt: "2026-11-21T12:00:00.000Z", accessCount: 2, lastAccessedAt: "2026-11-21T12:00:00.000Z" })).toBe(true);
  expect(Value.Check(schemas.noteRecordSchema, { id: "note:a", inbound: [], outbound: [], citationCount: 1, lastCitedAt: "2026-11-21T12:00:00.000Z", accessCount: 2, lastAccessedAt: "2026-11-21T12:00:00.000Z" })).toBe(true);
  expect(Value.Check(schemas.edgeSchema, { id: "references:a", from: "entity:a", to: "note:a", edgeType: "references", accessCount: 2, lastAccessedAt: "2026-11-21T12:00:00.000Z" })).toBe(true);
  expect(Value.Check(schemas.entityRecordSchema, { id: "entity:a" })).toBe(false);
  expect(Value.Check(schemas.entityRecordSchema, { id: "entity:a", inbound: [], outbound: [{ ...embedded, other: "nonsense" }] })).toBe(false);
});

test("document chunk schemas expose access metadata", () => {
  const chunk = { id: "intake_chunk:one", intake_id: "intake", chunk_index: 0, total_chunks: 1, content: "Source", source: "api", hints: [], state: "processed", access_count: 2, last_accessed_at: "2026-11-21T12:00:00.000Z" };
  expect(Value.Check(schemas.getEvidenceOutput, { chunks: [chunk] })).toBe(true);
});
