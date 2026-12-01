import { expect, test } from 'bun:test';
import { judge, pairedInterval, scorePool, validateFixture } from '../experiments/retrieval-signals/evaluate';
import { documents, queries } from '../experiments/retrieval-signals/dataset';
import type { BenchDocument, Pool, Probe } from '../experiments/retrieval-signals/types';

test('both splits have independent topics, answer keys and tempting wrong answers for every use case', () => {
  validateFixture(documents, queries);
  for (const split of ['dev', 'holdout']) {
    const probes = queries.filter(q => q.split === split);
    expect(new Set(probes.map(q => q.slice))).toEqual(new Set(['current', 'resume', 'reuse', 'control']));
    expect(new Set(probes.map(q => q.topic)).size).toBeGreaterThanOrEqual(split === 'holdout' ? 8 : 3);
  }
});

test('a retrieved answer outside the reading budget counts for pool recall but not MRR@5', () => {
  const key = { gold: ['answer', 'other'], trap: ['draft'] };
  const ids = ['draft', 'a', 'b', 'c', 'd', 'answer'];
  expect(judge(key, ids)).toEqual({ rank: 6, rr5: 0, trap1: true, recall: 0.5 });
  expect(judge(key, ['c', 'answer']).rr5).toBe(0.5);
  expect(judge(key, []).rr5).toBe(0);
});

test('changing evaluation labels does not change the predicted ranking', () => {
  const docs: BenchDocument[] = [{ id: 'a', topic: 'mint', content: 'First plan', freshDays: 120 }, { id: 'b', topic: 'mint', content: 'Revised plan', freshDays: 1 }];
  const probe: Probe = { id: 'q', topic: 'mint', split: 'holdout', slice: 'current', text: 'What is the current mint plan?', gold: ['b'], trap: ['a'] };
  const pool: Pool = { version: 1, depth: 12, engine: 'example', corpusHash: '', results: { q: ['a', 'b'] } };
  const first = scorePool(docs, [probe], pool);
  const relabeled = scorePool(docs, [{ ...probe, slice: 'control', gold: ['a'], trap: ['b'] }], pool);
  for (const result of first) {
    expect(relabeled.find(row => row.policy === result.policy)?.ranking).toEqual(result.ranking);
    expect([...result.ranking].sort()).toEqual(['a', 'b']);
  }
  expect(first.find(row => row.policy === 'baseline')?.rank).toBe(2);
});

test('paired effect gives equal weight to independent topics rather than query count', () => {
  const result = pairedInterval([{ topic: 'a', delta: 1 }, { topic: 'a', delta: 1 }, { topic: 'b', delta: -1 }]);
  expect(result.delta).toBe(0);
  expect(result.low).toBeLessThan(0);
  expect(result.high).toBeGreaterThan(0);
});
