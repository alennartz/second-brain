import type { Candidate, Signals } from './types';

type Feature = (candidate: Signals) => number;
const decay = (days: number | undefined, halfLife: number) => days === undefined ? 0 : 2 ** (-days / halfLife);
const frequency = (count: number | undefined) => Math.min(1, Math.log2(1 + (count ?? 0)) / 4);
const fresh: Feature = c => decay(c.freshDays, 45);
const cited: Feature = c => frequency(c.citations);
const lastCited: Feature = c => decay(c.citedDays, 30);
const accessed: Feature = c => frequency(c.accesses);
const lastRead: Feature = c => decay(c.accessedDays, 7);
const neutral: Feature = () => 0;

const signals = { neutral, 'last-read': lastRead, citations: cited, freshness: fresh };
export function querySignal(text: string): keyof typeof signals {
  if (/\b(original(?:ly)?|historical|previous policy|at launch|used to|as of)\b/i.test(text)) { return 'neutral'; }
  if (/\b(opened|read|reading|looking at|reopen|resume|consulted|viewed)\b/i.test(text)) { return 'last-read'; }
  if (/\b(cit(?:e|ed|ation|ing)|relied on|referenced|bibliography|sourced)\b/i.test(text)) { return 'citations'; }
  if (/\b(current(?:ly)?|latest|today|now|in force|in effect|still use)\b/i.test(text)) { return 'freshness'; }
  return 'neutral';
}

// Strength is in baseline rank positions. At 2.5, no result can pass a result three places ahead.
function mix(pool: readonly Candidate[], feature: Feature, strength: number): Candidate[] {
  return pool.map((candidate, rank) => ({ candidate, score: strength * feature(candidate) - rank }))
    .sort((a, b) => b.score - a.score).map(row => row.candidate);
}

type Policy = (query: string, pool: readonly Candidate[]) => readonly Candidate[];
export const policies = {
  baseline: (_q, pool) => pool,
  freshness: (_q, pool) => mix(pool, fresh, 2.5),
  citations: (_q, pool) => mix(pool, cited, 2.5),
  'last-cited': (_q, pool) => mix(pool, lastCited, 2.5),
  accesses: (_q, pool) => mix(pool, accessed, 2.5),
  'last-read': (_q, pool) => mix(pool, lastRead, 2.5),
  gated: (q, pool) => mix(pool, signals[querySignal(q)], 2.5),
  'gated-signal-first': (q, pool) => {
    const feature = signals[querySignal(q)];
    return [...pool].sort((a, b) => feature(b) - feature(a));
  },
} satisfies Record<string, Policy>;
