import { describe, expect, test } from "bun:test";
import { assertSettled } from "./support/assertions";
import { createCitationTurnRecorder } from "../packages/pi-second-brain/lib/citation-turn.ts";

describe("citation turn recorder", () => {
  test("counts each submitted record once per assistant turn", async () => {
    const recorder = createCitationTurnRecorder();
    const counts = new Map<string, number>();
    const write = async (ids: ReadonlyArray<string>) => {
      for (const id of ids) {counts.set(id, (counts.get(id) ?? 0) + 1);}
      return ids.length;
    };
    const at = "2026-11-21T12:00:00.000Z";
    recorder.startTurn(4);

    expect(await recorder.record(["article:a", "article:a"], at, write)).toBe(1);
    expect(await recorder.record(["article:a", "edge:a"], at, write)).toBe(1);
    expect(counts).toEqual(new Map([["article:a", 1], ["edge:a", 1]]));

    recorder.startTurn(5);
    expect(await recorder.record(["article:a"], at, write)).toBe(1);
    expect(counts.get("article:a")).toBe(2);
  });

  test("allows a retry after the citation write fails", async () => {
    const recorder = createCitationTurnRecorder();
    recorder.startTurn(1);
    await assertSettled(expect(recorder.record(["article:a"], "2026-11-21T12:00:00.000Z", async () => { throw new Error("write failed"); })).rejects.toThrow("write failed"));
    expect(await recorder.record(["article:a"], "2026-11-21T12:00:01.000Z", async ids => ids.length)).toBe(1);
  });
});
