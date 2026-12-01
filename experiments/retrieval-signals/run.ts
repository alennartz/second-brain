import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { documents, queries } from './dataset';
import { scorePool, summarize, validateFixture } from './evaluate';
import { policies } from './policies';
import type { Pool } from './types';

const usage = `bun experiments/retrieval-signals/run.ts capture <hybrid|lexical> <new-pool.json>
bun experiments/retrieval-signals/run.ts score <pool.json> <dev|holdout> [--json]`;
const slices = ['target', 'current', 'reuse', 'resume', 'control'] as const;

async function main([command, arg, dest, format, ...extra]: string[]) {
  validateFixture(documents, queries);
  const requests = queries.map(({ id, text }) => ({ id, text }));
  const corpusHash = createHash('sha256').update(JSON.stringify([documents, requests])).digest('hex');
  if (command === 'capture' && (arg === 'hybrid' || arg === 'lexical') && dest && !format && !extra.length) {
    const { captureHybrid, captureLexical, depth } = await import('./capture');
    const results = arg === 'hybrid' ? await captureHybrid(documents, requests) : captureLexical(documents, requests);
    const engine = arg === 'hybrid' ? 'storage.searchCandidates / local:granite-embedding-small-english-r2' : 'SQLite FTS5 / Porter BM25';
    const pool: Pool = { version: 1, engine, depth, corpusHash, results };
    await writeFile(dest, JSON.stringify(pool) + '\n', { flag: 'wx' });
    console.log(`Saved ${requests.length} ${engine} pools to ${dest}`);
    return;
  }
  if (command !== 'score' || !arg || !['dev', 'holdout'].includes(dest) || (format && format !== '--json') || extra.length) { throw new Error(usage); }
  const pool: Pool = JSON.parse(await readFile(arg, 'utf8'));
  if (pool.version !== 1 || pool.corpusHash !== corpusHash || !Number.isInteger(pool.depth) || pool.depth < 5) { throw new Error('Incompatible capture. Generate a new pool.'); }
  const rows = scorePool(documents, queries.filter(q => q.split === dest), pool);
  const summary = Object.keys(policies).flatMap(policy => slices.map(slice => {
    const subset = rows.filter(r => r.policy === policy && (slice === 'target' ? r.slice !== 'control' : r.slice === slice));
    return { policy, slice, ...summarize(subset) };
  }));
  const primary = summary.find(s => s.policy === 'gated' && s.slice === 'target')!;
  const gated = rows.filter(r => r.policy === 'gated');
  const gate = { positiveTargetInterval: primary.low > 0, noNewTopTraps: !gated.some(r => r.newTrap),
    noControlRegression: !gated.some(r => r.slice === 'control' && r.delta < 0) };
  const verdict = Object.values(gate).every(Boolean) ? 'PASS' : 'NOT MET';
  if (format === '--json') { console.log(JSON.stringify({ engine: pool.engine, split: dest, depth: pool.depth, verdict, gate, summary, rows }, null, 2)); return; }
  console.log(`${pool.engine} | ${dest} | pool ${pool.depth} | primary gated vs baseline: ${verdict}`);
  console.log('Policy,Slice,N,MRR@5,PoolRecall,Top1,Trap1,Wins,Losses,PairedDelta,TopicCI95');
  for (const s of summary) {
    const f = (value: number) => value.toFixed(3);
    console.log([s.policy, s.slice, s.queries, f(s.mrr5), f(s.recallPool), s.top1, s.trap1, s.wins, s.losses, f(s.delta), `[${f(s.low)} ${f(s.high)}]`].join(','));
  }
  console.log(gate);
}

await main(process.argv.slice(2));
