import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import * as original from './dataset';
import { campaignPolicy } from './campaign-policy';
import { scorePool, summarize, validateFixture } from './evaluate';
import { policies } from './policies';
import type { BenchDocument, Pool, Probe } from './types';

type Fixture = { documents: BenchDocument[]; queries: Probe[] };
type Scores = { panel: string; pool: string; policy: string; digest: string; rows: ReturnType<typeof scorePool> };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const slices = ['target', 'reuse', 'resume', 'current', 'control'] as const;

export function compare(a: Scores, b: Scores) {
  if (a.panel !== b.panel || a.pool !== b.pool || !same(a.rows.map(r => r.query), b.rows.map(r => r.query))) {
    throw new Error('Comparison needs identical judgments, queries and candidate pool');
  }
  const paired = b.rows.map((r, i) => {
    const prev = a.rows[i];
    if (!same([...r.ranking].sort(), [...prev.ranking].sort())) { throw new Error(`Candidate membership changed: ${r.query}`); }
    return { ...r, delta: r.rr5 - prev.rr5, newTrap: r.trap1 && !prev.trap1, lostFirst: prev.rank === 1 && r.rank !== 1,
      changed: !same(prev.ranking, r.ranking) };
  });
  const summary = slices.map(slice => ({ slice, ...summarize(paired.filter(r => slice === 'target' ? r.slice !== 'control' : r.slice === slice)) }));
  return { reference: a.digest, trial: b.digest, summary, changed: paired.filter(r => r.changed).length,
    newTraps: paired.filter(r => r.newTrap).map(r => r.query), controlLosses: paired.filter(r => r.slice === 'control' && r.delta < 0).map(r => r.query) };
}

async function main([command, fixturePath, path, arg, ...extra]: string[]) {
  if (extra.length || !fixturePath || !path) { throw new Error('Expected compare A B | score FIXTURE POOL [baseline|gated] | capture FIXTURE ENGINE NEW_POOL'); }
  if (command === 'compare' && !arg) { console.log(JSON.stringify(compare(await json(fixturePath), await json(path)))); return; }
  const f: Fixture = fixturePath === 'original' ? original : await json(fixturePath);
  validateFixture(f.documents, f.queries);
  const requests = f.queries.map(({ id, text }) => ({ id, text }));
  const corpusHash = hash(JSON.stringify([f.documents, requests]));
  if (command === 'capture' && (path === 'hybrid' || path === 'lex') && arg) {
    const { captureHybrid, captureLexical, depth } = await import('./capture');
    const results = path === 'hybrid' ? await captureHybrid(f.documents, requests) : captureLexical(f.documents, requests);
    const pool: Pool = { version: 1, engine: path, depth, corpusHash, results };
    await writeFile(arg, JSON.stringify(pool) + '\n', { flag: 'wx' });
    return;
  }
  if (command !== 'score' || (arg && arg !== 'gated' && arg !== 'baseline')) { throw new Error('Invalid score request'); }
  const pool: Pool = await json(path);
  if (pool.version !== 1 || pool.depth !== 12 || pool.corpusHash !== corpusHash) { throw new Error('Wrong candidate capture'); }
  const ranker = arg === 'gated' ? policies.gated : arg === 'baseline' ? policies.baseline : campaignPolicy;
  const rows = scorePool(f.documents, f.queries, pool, { [arg ?? 'campaign']: ranker });
  for (const r of rows) {
    if (!same([...r.ranking].sort(), [...pool.results[r.query]].sort())) { throw new Error(`Ranker changed candidate membership: ${r.query}`); }
  }
  const policySource = await readFile(new URL('./campaign-policy.ts', import.meta.url), 'utf8');
  const routerSource = await readFile(new URL('./policies.ts', import.meta.url), 'utf8');
  const scores: Scores = { panel: hash(JSON.stringify(f.queries)), pool: hash(JSON.stringify(pool)), policy: arg ?? 'campaign',
    digest: hash((arg ?? policySource) + routerSource).slice(0, 12), rows };
  console.log(JSON.stringify(scores));
}

if (import.meta.main) { await main(process.argv.slice(2)); }
