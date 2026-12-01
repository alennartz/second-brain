import type { Candidate } from './types';

export function campaignPolicy(_query: string, pool: readonly Candidate[]): readonly Candidate[] {
  return pool;
}
