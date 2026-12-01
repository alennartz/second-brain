import { querySignal } from './policies';
import type { Candidate } from './types';

export function campaignPolicy(query: string, pool: readonly Candidate[]): readonly Candidate[] {
  if (querySignal(query) !== 'citations') { return pool; }
  return pool.map((candidate, rank) => ({ candidate, score: -rank + ((candidate.citations ?? 0) > 0 ? 1.5 : 0) }))
    .sort((a, b) => b.score - a.score).map(r => r.candidate);
}
