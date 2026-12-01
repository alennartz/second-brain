/**
 * Recursive structural text chunking shared by intake and article embeddings.
 *
 * Text splits by the largest boundary that fits the budget: paragraphs first,
 * then sentences, then whitespace. Units pack greedily into chunks up to the
 * budget. Budgets count UTF-16 code units and must be finite and at least one.
 * A budget below two rejects text containing a surrogate pair. `splitIntoChunks`
 * also seeds each chunk with trailing units of its predecessor.
 */

export function paragraphUnits(text: string): Array<string> {
  // Keep blank-line separators attached to the paragraph before them.
  const boundary = /(?:\r?\n[ \t]*){2,}/g;
  const units: Array<string> = [];
  let start = 0;
  for (const match of text.matchAll(boundary)) {
    const end = match.index + match[0].length;
    const unit = text.slice(start, end);
    if (unit) {units.push(unit);}
    start = end;
  }
  const last = text.slice(start);
  if (last) {units.push(last);}
  return units;
}

export function sentenceUnits(text: string): Array<string> {
  // Split only when punctuation is followed by whitespace, and retain that whitespace.
  const units: Array<string> = [];
  let start = 0;
  let index = 0;
  while (index < text.length) {
    if (".!?".includes(text[index]) && index + 1 < text.length && /\s/.test(text[index + 1])) {
      let next = index + 1;
      while (next < text.length && /\s/.test(text[next])) {next++;}
      const unit = text.slice(start, next);
      if (unit) {units.push(unit);}
      start = next;
      index = next;
      continue;
    }
    index++;
  }
  const last = text.slice(start);
  if (last) {units.push(last);}
  return units;
}

function splitsSurrogatePair(text: string, index: number): boolean {
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

export function splitLongUnit(unit: string, max: number): Array<string> {
  assertBudget(max);
  const budget = Math.floor(max);
  const pieces: Array<string> = [];
  let start = 0;
  while (start < unit.length) {
    if (unit.length - start <= budget) {
      pieces.push(unit.slice(start));
      break;
    }
    const window = unit.slice(start, start + budget);
    let splitAt = -1;
    for (let index = 0; index < window.length; index++) {
      if (/\s/.test(window[index])) {
        splitAt = index;
      }
    }
    // Keep the separator attached to the preceding piece.
    let cut = splitAt <= 0 ? budget : splitAt + 1;
    if (splitsSurrogatePair(unit, start + cut)) {
      cut--;
      if (cut === 0) {throw new Error("chunk maximum is too small for a UTF-16 surrogate pair");}
    }
    pieces.push(unit.slice(start, start + cut));
    start += cut;
  }
  return pieces;
}

function assertBudget(max: number): void {
  if (!Number.isFinite(max) || max < 1) {throw new Error("chunk maximum must be finite and at least 1 UTF-16 code unit");}
}

/** Pack units into chunks of at most `max` characters, optionally seeding each chunk with trailing units of its predecessor. */
function packUnits(units: ReadonlyArray<string>, max: number, overlapRatio = 0): Array<string> {
  const pieces = units.flatMap(unit => (unit.length > max ? splitLongUnit(unit, max) : [unit]));
  const chunks: Array<string> = [];
  let current: Array<string> = [];
  let length = 0;
  let pending = false;
  const flush = () => {
    if (!pending) {return;}
    chunks.push(current.join(""));
    if (overlapRatio > 0) {
      const budget = Math.min(Math.floor(max * overlapRatio), Math.floor(length / 2));
      const seed: Array<string> = [];
      let seeded = 0;
      for (let index = current.length - 1; index >= 0 && seeded + current[index].length <= budget; index--) {
        seed.unshift(current[index]);
        seeded += current[index].length;
      }
      current = seed;
      length = seeded;
    } else {
      current = [];
      length = 0;
    }
    pending = false;
  };
  for (const piece of pieces) {
    if (!piece) {continue;}
    if (length && length + piece.length > max) {
      flush();
      while (length + piece.length > max && current.length) {length -= current.shift()?.length ?? 0;}
    }
    current.push(piece);
    length += piece.length;
    pending = true;
  }
  flush();
  return chunks;
}

/** Break text into the largest units that respect the budget: paragraphs, then sentences, then hard cuts. */
function structuralUnits(text: string, max: number): Array<string> {
  const units: Array<string> = [];
  for (const paragraph of paragraphUnits(text)) {
    if (paragraph.length <= max) {
      units.push(paragraph);
      continue;
    }
    for (const sentence of sentenceUnits(paragraph)) {
      if (sentence.length <= max) {units.push(sentence);}
      else {
        for (const piece of splitLongUnit(sentence, max)) {units.push(piece);}
      }
    }
  }
  return units;
}

/** Preserve nonblank source text in non-overlapping chunks. Blank text returns no chunks. */
export function splitSource(text: string, max: number): Array<string> {
  assertBudget(max);
  if (!text.trim()) {return [];}
  return packUnits(structuralUnits(text, max), max);
}

/**
 * Preserve nonblank text in chunks where each chunk after the first re-opens
 * with trailing units of its predecessor, up to roughly `overlapRatio` of the
 * budget. Blank text returns no chunks.
 */
export function splitIntoChunks(text: string, max: number, overlapRatio = 0): Array<string> {
  assertBudget(max);
  if (!text.trim()) {return [];}
  return packUnits(structuralUnits(text, max), max, overlapRatio);
}
