import { expect, test } from 'bun:test';
import { compare } from '../experiments/retrieval-signals/campaign';
import { scorePool } from '../experiments/retrieval-signals/evaluate';
import type { BenchDocument, Probe, Pool } from '../experiments/retrieval-signals/types';

test('a policy that undoes an earlier win loses against the active reference', () => {
  const docs: BenchDocument[] = ['answer', 'trap'].map(id => ({ id, topic: 'one', content: id, freshDays: 3 }));
  const slices = ['current', 'resume', 'reuse', 'control'] as const;
  const probes: Probe[] = slices.map(slice => ({ slice, id: slice, text: slice, topic: 'one', split: 'dev', gold: ['answer'], trap: ['trap'] }));
  const pool: Pool = { version: 1, engine: 'example', depth: 12, corpusHash: '', results: Object.fromEntries(slices.map(s => [s, ['trap', 'answer']])) };
  const meta = { panel: 'one', pool: 'fixed', policy: 'example', digest: 'example' };
  const kept = { ...meta, rows: scorePool(docs, probes, pool, { kept: (_q, candidates) => [...candidates].reverse() }) };
  const trial = { ...meta, rows: scorePool(docs, probes, pool, { trial: (_q, candidates) => candidates }) };
  const report = compare(kept, trial);
  expect(report.summary.find(r => r.slice === 'target')?.delta).toBe(-0.5);
  expect(report.newTraps).toHaveLength(4);
  expect(report.controlLosses).toEqual(['control']);
  expect(() => compare(kept, { ...trial, pool: 'different' })).toThrow();
});
