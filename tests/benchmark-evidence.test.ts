import { describe, expect, test } from "bun:test";
import { chooseEntityCandidate, formatAssertionEvidence, targetsForAssertion } from "../experiments/benchmark-evidence.ts";

const corpus = await Bun.file(new URL("../experiments/data/16-muse-glimmer-xhigh/corpus.json", import.meta.url)).json() as {
  SPACE_ASSERTIONS: Array<string>;
  RENAISSANCE_ASSERTIONS: Array<string>;
  CROSS_DOMAIN_ASSERTIONS: Array<string>;
};

describe("benchmark assertion evidence", () => {
  test("maps every corpus assertion to explicit entity targets", () => {
    const assertions = [...corpus.SPACE_ASSERTIONS, ...corpus.RENAISSANCE_ASSERTIONS, ...corpus.CROSS_DOMAIN_ASSERTIONS];
    for (const assertion of assertions) {
      const targets = targetsForAssertion(assertion);
      expect(targets.length).toBeGreaterThan(0);
      expect(targets.every(target => target.queries.length > 0)).toBe(true);
    }
  });

  test("chooses the strongest entity result and excludes notes", () => {
    expect(chooseEntityCandidate("von Braun", [
      { id: "note:source", name: "Wernher von Braun source" },
      { id: "entity:weak", name: "Braun" },
      { id: "entity:exact", name: "Wernher von Braun" },
    ])).toEqual({ id: "entity:exact", name: "Wernher von Braun" });
  });

  test("formats edge context in targeted evidence", () => {
    const text = formatAssertionEvidence({
      assertion: "A influenced B",
      domain: "space",
      targets: ["A", "B"],
      rows: [{
        name: "A",
        domain: "space",
        id: "entity:a",
        node: { name: "A", type: "person", description: "A person" },
        connections: [{
          edge: { from: "entity:a", to: "entity:b", table: "influenced", context: "A inspired B." },
          node: { id: "entity:b", name: "B", table: "entity" },
        }],
      }],
      missing: [],
      errors: [],
    });
    expect(text).toContain("[influenced] B");
    expect(text).toContain("A inspired B.");
  });
});
