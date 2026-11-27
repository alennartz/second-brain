/**
 * Recursive structural text chunking shared by intake and article embeddings.
 *
 * Text splits by the largest boundary that fits the budget: paragraphs first,
 * then sentences, then whitespace. Units pack greedily into chunks up to the
 * character budget. `splitIntoChunks` additionally seeds each chunk with the
 * trailing units of its predecessor so thoughts are not cut cold at edges.
 */

export function paragraphUnits(text: string): Array<string> {
  // Keep blank-line separators attached to the paragraph before them.
  const boundary = /(?:\r?\n[ \t]*){2,}/g;
  const units: Array<string> = [];
  let start = 0;
  for (const match of text.matchAll(boundary)) {
    const end = match.index + match[0].length;
    const unit = text.slice(start, end);
    if (unit && unit.trim()) {units.push(unit);}
    start = end;
  }
  const last = text.slice(start);
  if (last && last.trim()) {units.push(last);}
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
      if (unit && unit.trim()) {units.push(unit);}
      start = next;
      index = next;
      continue;
    }
    index++;
  }
  const last = text.slice(start);
  if (last && last.trim()) {units.push(last);}
  return units;
}

export function splitLongUnit(unit: string, max: number): Array<string> {
  const pieces: Array<string> = [];
  let start = 0;
  while (start < unit.length) {
    const remaining = unit.slice(start);
    if (remaining.length <= max) {
      pieces.push(remaining);
      break;
    }
    const window = unit.slice(start, start + max);
    let splitAt = -1;
    for (let index = 0; index < window.length; index++) {
      if (/\s/.test(window[index])) {
        splitAt = index;
      }
    }
    // Keep the separator attached to the preceding piece.
    const cut = splitAt <= 0 ? max : splitAt + 1;
    pieces.push(unit.slice(start, start + cut));
    start += cut;
  }
  return pieces.filter(piece => piece && piece.trim());
}

function assertBudget(max: number): void {
  if (!Number.isFinite(max) || max <= 0) {throw new Error("chunk maximum must be positive");}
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
    if (!piece || !piece.trim()) {continue;}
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

/** Break stripped text into the largest units that respect the budget: paragraphs, then sentences, then hard cuts. */
function structuralUnits(stripped: string, max: number): Array<string> {
  const units: Array<string> = [];
  for (const paragraph of paragraphUnits(stripped)) {
    if (paragraph.length <= max) {
      units.push(paragraph);
      continue;
    }
    const sentences = sentenceUnits(paragraph);
    if (sentences.length === 1 && sentences[0] === paragraph) {
      units.push(...splitLongUnit(paragraph, max));
      continue;
    }
    for (const sentence of sentences) {
      if (sentence.length <= max) {units.push(sentence);}
      else {units.push(...splitLongUnit(sentence, max));}
    }
  }
  return units;
}

/** Split text into non-overlapping chunks of at most `max` characters. Intake queue semantics. */
export function splitSource(text: string, max: number): Array<string> {
  assertBudget(max);
  const stripped = text.trim();
  if (!stripped) {return [];}
  return packUnits(structuralUnits(stripped, max), max);
}

/**
 * Split text into chunks of at most `max` characters where each chunk after
 * the first re-opens with trailing units of its predecessor, up to roughly
 * `overlapRatio` of the budget, so chunk boundaries carry shared context.
 */
export function splitIntoChunks(text: string, max: number, overlapRatio = 0): Array<string> {
  assertBudget(max);
  const stripped = text.trim();
  if (!stripped) {return [];}
  return packUnits(structuralUnits(stripped, max), max, overlapRatio);
}
