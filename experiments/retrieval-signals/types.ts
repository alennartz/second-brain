export type BenchDocument = {
  id: string; topic: string; content: string; freshDays: number;
  citations?: number; citedDays?: number; accesses?: number; accessedDays?: number;
};
export type Slice = 'current' | 'reuse' | 'resume' | 'control';
export type Probe = {
  id: string; topic: string; split: 'dev' | 'holdout'; slice: Slice;
  text: string; gold: string[]; trap: string[];
};
export type Signals = Pick<BenchDocument, 'freshDays' | 'citations' | 'citedDays' | 'accesses' | 'accessedDays'>;
export type Candidate = Signals & { id: string };
export type Pool = {
  version: 1; engine: string; corpusHash: string; depth: number;
  results: Record<string, string[]>;
};
