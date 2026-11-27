import { describe, expect, test } from "bun:test";
import { splitIntoChunks, splitSource } from "../src/core/chunking.ts";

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
    expect(chunks.join("")).toBe(text.trimEnd());
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.length).toBeLessThanOrEqual(100);
      expect(/\s$/.test(chunk)).toBe(true);
    }
  });

  test("does not overlap: chunks concatenate back to the input", () => {
    const text = sentences(20);
    const chunks = splitSource(text, 200);
    expect(chunks.join("")).toBe(text.trimEnd());
  });

  test("returns no chunks for blank text", () => {
    expect(splitSource("   ", 100)).toEqual([]);
  });

  test("rejects a non-positive budget", () => {
    expect(() => splitSource("text", 0)).toThrow();
    expect(() => splitIntoChunks("text", -1)).toThrow();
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

  test("without overlap it matches splitSource output", () => {
    const text = sentences(20);
    expect(splitIntoChunks(text, 200)).toEqual(splitSource(text, 200));
  });

  test("returns no chunks for blank text", () => {
    expect(splitIntoChunks("   ", 100, 0.2)).toEqual([]);
  });
});

/** Length of the longest suffix of `a` that is also a prefix of `b`. */
function overlapLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  for (let length = max; length > 0; length--) {
    if (a.endsWith(b.slice(0, length))) {return length;}
  }
  return 0;
}
