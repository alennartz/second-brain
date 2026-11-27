import { expect, test } from "bun:test";
import { recordAccessBestEffort } from "../src/storage/access";

test("records unique IDs in one access write", async () => {
  const calls: Array<{ ids: ReadonlyArray<string>; at: string }> = [];
  const at = "2026-11-21T12:00:00.000Z";
  const recorded = await recordAccessBestEffort({
    async recordAccess(ids, timestamp) {
      calls.push({ ids, at: timestamp });
      return ids.length;
    },
  }, ["article:a", "article:a", "references:edge"], at);

  expect(calls).toEqual([{ ids: ["article:a", "references:edge"], at }]);
  expect(recorded).toBe(2);
});

test("keeps a fetch successful when access persistence fails", async () => {
  const failure = new Error("storage unavailable");
  let reported: unknown;
  const recorded = await recordAccessBestEffort({
    async recordAccess() { throw failure; },
  }, ["entity:a"], "2026-11-21T12:00:00.000Z", { onError: error => { reported = error; } });

  expect(recorded).toBe(0);
  expect(reported).toBe(failure);
});
