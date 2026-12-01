import { describe, expect, test } from "bun:test";
import { splitIntoChunks, splitLongUnit, splitSource } from "../src/core/chunking.ts";

const sentence = (n: number, word = "alpha") => `Sentence ${n} studies ${word} behaviour across many trials. `;

const sentences = (count: number, word = "alpha") =>
  Array.from({ length: count }, (_, i) => sentence(i, word)).join("");

describe("splitSource", () => {
  test("keeps every chunk within the budget", () => {
    const chunks = splitSource(sentences(40), 300);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {expect(chunk.length).toBeLessThanOrEqual(300);}
  });

  test("packs fitting paragraphs together and preserves the text", () => {
    const text = "First paragraph stays intact.\n\nSecond paragraph follows it.";
    const chunks = splitSource(text, 300);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe(text);
  });

  test("splits long paragraphs at sentence boundaries", () => {
    const chunks = splitSource(sentences(10), 120);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(120);
      expect(chunk.trimEnd().endsWith(".")).toBe(true);
    }
  });

  test("cuts oversized sentences at whitespace and keeps the separator with the preceding piece", () => {
    const text = Array.from({ length: 60 }, (_, i) => `word${i} `).join("");
    const chunks = splitSource(text, 100);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("")).toBe(text);
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.length).toBeLessThanOrEqual(100);
      expect(/\s$/.test(chunk)).toBe(true);
    }
  });

  test("does not overlap: chunks concatenate back to the input", () => {
    const text = sentences(20);
    const chunks = splitSource(text, 200);
    expect(chunks.join("")).toBe(text);
  });

  test("preserves long whitespace runs between source text", () => {
    const text = `First.\n\n${" \t".repeat(20)}Second.`;
    const chunks = splitSource(text, 8);
    expect(chunks.join("")).toBe(text);
    expect(chunks.some(chunk => !chunk.trim())).toBe(true);
    expect(chunks.every(chunk => chunk.length <= 8)).toBe(true);
  });

  test("preserves leading and trailing whitespace", () => {
    const text = `\n\n \t\nStart${" ".repeat(20)}end\n\n \t`;
    const chunks = splitSource(text, 7);
    expect(chunks.join("")).toBe(text);
    expect(chunks.every(chunk => chunk.length <= 7)).toBe(true);
  });

  test("preserves a very long whitespace run with a one-unit budget", () => {
    const text = `a${" ".repeat(130_000)}b`;
    const chunks = splitSource(text, 1);
    expect(chunks.join("")).toBe(text);
    expect(chunks.every(chunk => chunk.length === 1)).toBe(true);
  });

  test("preserves text and surrogate pairs across small budgets", () => {
    const inputs = [
      `\r\n\r\n  first${" ".repeat(8)}last\n `,
      "😀ab😀cd😀",
      "\ud800\ud800\udc00\udc00",
      "x.\u00a0\n 😀.\r\n y",
    ];
    for (const text of inputs) {
      for (const max of [2, 3, 4, 5]) {
        const chunks = splitSource(text, max);
        expect(chunks.join("")).toBe(text);
        expect(chunks.every(chunk => chunk.length > 0 && chunk.length <= max)).toBe(true);
        expectNoSplitSurrogatePairs(chunks);
      }
    }
  });

  test("does not split a supplementary character at a hard cut", () => {
    const text = "abcd😀uvwxyz";
    for (const chunks of [splitSource(text, 5), splitIntoChunks(text, 5, 0.4)]) {
      expect(chunks.some(chunk => chunk.includes("😀"))).toBe(true);
      expect(chunks.every(chunk => chunk.length <= 5)).toBe(true);
      expectNoSplitSurrogatePairs(chunks);
    }
  });

  test("accepts a one-unit budget when there is no surrogate pair", () => {
    const text = "a \ud800b\udc00";
    const chunks = splitSource(text, 1);
    expect(chunks.join("")).toBe(text);
    expect(chunks.every(chunk => chunk.length === 1)).toBe(true);
  });

  test("accepts fractional budgets that fit the text", () => {
    for (const max of [1.5, 2.5, 3.5]) {
      const text = max < 2 ? "ab cd" : "a😀 bc";
      for (const chunks of [splitSource(text, max), splitIntoChunks(text, max), splitLongUnit(text, max)]) {
        expect(chunks.join("")).toBe(text);
        expect(chunks.every(chunk => chunk.length > 0 && chunk.length <= max)).toBe(true);
        expectNoSplitSurrogatePairs(chunks);
      }
    }
  });

  test("rejects budgets below two when the text contains a surrogate pair", () => {
    for (const text of ["😀", "a😀b"]) {
      for (const max of [1, 1.5]) {
        expect(() => splitSource(text, max)).toThrow(/surrogate pair/);
        expect(() => splitIntoChunks(text, max, 0.2)).toThrow(/surrogate pair/);
        expect(() => splitLongUnit(text, max)).toThrow(/surrogate pair/);
      }
    }
  });

  test("returns no chunks for blank text", () => {
    expect(splitSource(" \r\n\t\u00a0", 100)).toEqual([]);
  });

  test("rejects budgets below one and non-finite budgets", () => {
    for (const max of [0, -1, 0.5, NaN, Infinity, -Infinity]) {
      expect(() => splitSource("text", max)).toThrow(/at least 1/);
      expect(() => splitIntoChunks("text", max)).toThrow(/at least 1/);
      expect(() => splitLongUnit("text", max)).toThrow(/at least 1/);
    }
  });
});

describe("splitIntoChunks", () => {
  test("keeps every chunk within the budget", () => {
    const chunks = splitIntoChunks(sentences(40), 300, 0.2);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {expect(chunk.length).toBeLessThanOrEqual(300);}
  });

  test("re-opens each chunk with trailing sentences of its predecessor", () => {
    const chunks = splitIntoChunks(sentences(20), 400, 0.2);
    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 1; i < chunks.length; i++) {
      const previous = chunks[i - 1];
      const current = chunks[i];
      const shared = overlapLength(previous, current);
      expect(shared).toBeGreaterThan(10);
      expect(current.includes(previous)).toBe(false);
    }
  });

  test("drops overlap when the next paragraph fills the budget", () => {
    const text = `${"a".repeat(79)}\n\nb\n\n${"c".repeat(100)}`;
    const chunks = splitIntoChunks(text, 100, 0.2);
    expect(chunks.every(chunk => chunk.length <= 100)).toBe(true);
    expect(chunks.join("")).toBe(text);
  });

  test("preserves whitespace when overlap is enabled", () => {
    const text = `\n\nOne. Two. ${" \t\n".repeat(10)}Three. Four. \t`;
    const chunks = splitIntoChunks(text, 8, 0.5);
    expect(chunks.every(chunk => chunk.length <= 8)).toBe(true);
    expect(chunks.some(chunk => !chunk.trim())).toBe(true);
    expect(coversSourceWithOverlap(text, chunks)).toBe(true);
  });

  test("without overlap it matches splitSource output", () => {
    const text = `\n ${sentences(20)}\n `;
    expect(splitIntoChunks(text, 200)).toEqual(splitSource(text, 200));
  });

  test("returns no chunks for blank text", () => {
    expect(splitIntoChunks("   ", 100, 0.2)).toEqual([]);
  });
});

describe("splitLongUnit", () => {
  test("preserves whitespace-only pieces", () => {
    const text = " \t".repeat(10);
    const pieces = splitLongUnit(text, 3);
    expect(pieces.join("")).toBe(text);
    expect(pieces.every(piece => piece.length > 0 && piece.length <= 3)).toBe(true);
  });
});

function expectNoSplitSurrogatePairs(chunks: ReadonlyArray<string>): void {
  for (let index = 1; index < chunks.length; index++) {
    const before = chunks[index - 1].charCodeAt(chunks[index - 1].length - 1);
    const after = chunks[index].charCodeAt(0);
    const splitsPair = before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
    expect(splitsPair).toBe(false);
  }
}

function coversSourceWithOverlap(text: string, chunks: ReadonlyArray<string>): boolean {
  let ends = new Set([0]);
  for (const chunk of chunks) {
    const next = new Set<number>();
    for (const end of ends) {
      for (let start = Math.max(0, end - chunk.length); start <= end; start++) {
        if (text.startsWith(chunk, start)) {next.add(start + chunk.length);}
      }
    }
    ends = next;
  }
  return ends.has(text.length);
}

/** Length of the longest suffix of `a` that is also a prefix of `b`. */
function overlapLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  for (let length = max; length > 0; length--) {
    if (a.endsWith(b.slice(0, length))) {return length;}
  }
  return 0;
}
