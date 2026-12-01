import type { BenchDocument, Candidate, Pool, Probe } from './types';
import { policies, querySignal } from './policies';

export function validateFixture(docs: readonly BenchDocument[], probes: readonly Probe[]) {
  const ids = new Map(docs.map(doc => [doc.id, doc]));
  if (ids.size !== docs.length || new Set(probes.map(p => p.id)).size !== probes.length) { throw new Error('Duplicate fixture ID'); }
  for (const d of docs) {
    const numbers = [d.freshDays, d.citations, d.citedDays, d.accesses, d.accessedDays];
    if (numbers.some(n => n !== undefined && (!Number.isInteger(n) || n < 0)) ||
        (!!d.citations !== (d.citedDays !== undefined)) || (!!d.accesses !== (d.accessedDays !== undefined))) {
      throw new Error(`Invalid activity history: ${d.id}`);
    }
  }
  const topics = new Map<string, string>();
  for (const p of probes) {
    if (!p.gold.length || !p.trap.length || [...p.gold, ...p.trap].some(id => !ids.has(id)) || p.trap.some(id => p.gold.includes(id))) {
      throw new Error(`Invalid judgments: ${p.id}`);
    }
    if (topics.has(p.topic) && topics.get(p.topic) !== p.split) { throw new Error(`Split leaks topic: ${p.topic}`); }
    topics.set(p.topic, p.split);
  }
}

export function judge(probe: Pick<Probe, 'gold' | 'trap'>, ids: readonly string[]) {
  const rank = ids.findIndex(id => probe.gold.includes(id)) + 1;
  return { rank, rr5: rank && rank <= 5 ? 1 / rank : 0, trap1: probe.trap.includes(ids[0]),
    recall: probe.gold.filter(id => ids.includes(id)).length / probe.gold.length };
}

type Rankers = Readonly<Record<string, (query: string, pool: readonly Candidate[]) => readonly Candidate[]>>;
export function scorePool(docs: readonly BenchDocument[], probes: readonly Probe[], pool: Pool, rankers: Rankers = policies) {
  const candidates = new Map(docs.map(({ id, freshDays, citations, citedDays, accesses, accessedDays }): [string, Candidate] =>
    [id, { id, freshDays, citations, citedDays, accesses, accessedDays }]));
  return probes.flatMap(p => {
    const ids = pool.results[p.id];
    if (!Array.isArray(ids) || ids.length > pool.depth || new Set(ids).size !== ids.length) { throw new Error(`Invalid pool: ${p.id}`); }
    const found = ids.map(id => {
      const doc = candidates.get(id);
      if (!doc) { throw new Error(`Unknown candidate: ${id}`); }
      return doc;
    });
    const baseline = judge(p, ids);
    return Object.entries(rankers).map(([policy, rerank]) => {
      const ranking = rerank(p.text, found).map(d => d.id);
      const result = judge(p, ranking);
      return { query: p.id, text: p.text, topic: p.topic, slice: p.slice, gatedSignal: querySignal(p.text), policy, gold: p.gold, trap: p.trap,
        ranking, ...result, baseRank: baseline.rank, delta: result.rr5 - baseline.rr5,
        newTrap: result.trap1 && !baseline.trap1, lostFirst: baseline.rank === 1 && result.rank !== 1 };
    });
  });
}

type Outcome = ReturnType<typeof scorePool>[number];
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

// Sample whole topics: four paraphrases about one world are not four independent experiments.
export function pairedInterval(rows: ReadonlyArray<Pick<Outcome, 'topic' | 'delta'>>) {
  if (!rows.length) { throw new Error('Cannot summarize an empty slice'); }
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    const group = groups.get(r.topic) ?? [];
    group.push(r.delta);
    groups.set(r.topic, group);
  }
  const paired = [...groups.values()].map(mean);
  let seed = 20260101;
  const samples = Array.from({ length: 3000 }, () => mean(paired.map(() => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return paired[Math.floor(seed / 2 ** 32 * paired.length)];
  }))).sort((a, b) => a - b);
  return { delta: mean(paired), low: samples[74], high: samples[2924], topics: paired.length };
}

export function summarize(rows: readonly Outcome[]) {
  return { queries: rows.length, mrr5: mean(rows.map(r => r.rr5)), recallPool: mean(rows.map(r => r.recall)),
    top1: rows.filter(r => r.rank === 1).length, trap1: rows.filter(r => r.trap1).length,
    newTrap: rows.filter(r => r.newTrap).length, lostFirst: rows.filter(r => r.lostFirst).length,
    wins: rows.filter(r => r.delta > 0).length, losses: rows.filter(r => r.delta < 0).length, ...pairedInterval(rows) };
}
