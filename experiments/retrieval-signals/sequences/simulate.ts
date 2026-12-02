import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { documents } from '../dataset';
import { captureHybrid } from '../capture';
import { policies, querySignal } from '../policies';
import type { Candidate } from '../types';
import { createEmbeddedStorage } from '../../../src/storage/embedded';
import type { Storage } from '../../../src/storage/storage';
import { EmbedderStub } from '../../../src/embeddings/embedder';

type Turn = { topic: string; step: number; question: string; gold: string[]; expected: string };
const turns: Turn[] = JSON.parse(await readFile(new URL('./turns.json', import.meta.url), 'utf8'));
const late = new Set(['d103','d102','d401','d403','d604','d605','d111','d113']);
const docs = documents.map(({ id, content, freshDays }) => ({ id, content, freshDays }));
const key = (t: Turn) => `${t.step}:${t.topic}`;
const day = (step: number) => [0, 1, 21, 24, 29][step - 1];
const date = (days: number) => new Date(Date.UTC(2026, 0, 1) + days * 86400000).toISOString();
const since = (at: string, then?: string) => then ? (Date.parse(at) - Date.parse(then)) / 86400000 : undefined;
type Pools = Record<string, string[]>;

async function prepare(file: string) {
  const pools: Pools = {};
  for (const released of [false, true]) {
    const requests = turns.filter(t => (t.step >= 3) === released).map(t => ({ id: key(t), text: `${t.topic}: ${t.question}` }));
    Object.assign(pools, await captureHybrid(docs.filter(d => released || !late.has(d.id)), requests));
  }
  await writeFile(file, JSON.stringify(pools, null, 2) + '\n', { flag: 'wx' });
}

type Lane = 'A' | 'B' | 'C';
async function createLane(storage: Storage, lane: Lane, pools: Pools, out: string) {
  const ids = new Map<string, string>();
  for (const d of docs) {
    const node = await storage.createNode({ kind: 'article', content: d.content }, { freshnessAt: date((late.has(d.id) ? day(3) : 0) - d.freshDays) });
    ids.set(d.id, node.id);
  }
  const nodeId = (id: string) => { const result = ids.get(id); if (!result) { throw new Error('Unknown article'); } return result; };
  async function buildRound(step: number) {
    const at = date(day(step));
    return Promise.all(turns.filter(t => t.step === step).map(async turn => {
      const baseline = pools[key(turn)];
      const history: Candidate[] = await Promise.all(baseline.map(async id => {
        const n = await storage.getNode(nodeId(id));
        if (!n?.freshnessAt) { throw new Error('Missing article'); }
        return { id, freshDays: since(at, n.freshnessAt)!, citations: n.citationCount, citedDays: since(at, n.lastCitedAt), accesses: n.accessCount, accessedDays: since(at, n.lastAccessedAt) };
      }));
      const gated = policies.gated(turn.question, history).map(c => c.id);
      const visible = (lane === 'B' ? gated : baseline).slice(0, 4);
      return { topic: turn.topic, question: turn.question, step, at, signal: querySignal(turn.question), history, baseline, gated, visible, opened: [] as string[] };
    }));
  }
  let step = 1;
  let round = await buildRound(step);
  function next() {
    return step > 5 ? { done: true } : { step, questions: round.map(r => ({ topic: r.topic, question: r.question,
      results: r.visible.map(id => ({ id, preview: docs.find(d => d.id === id)!.content.slice(0, 80) })) })) };
  }
  type Answer = { answer: string; citations: string[] };
  type Saved = (typeof round)[number] & Answer;
  const rows: Saved[] = [];
  return async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (req.method === 'GET' && path === '/next') { return next(); }
    const body = await req.json();
    if (step > 5 || req.method !== 'POST' || body.step !== step) { throw new Error('Wrong turn'); }
    const keyed = body.items;
    const limit = lane === 'C' ? 4 : 2;
    if (!keyed || Object.keys(keyed).length !== round.length) { throw new Error('Provide items keyed by all four topics'); }
    if (path === '/open') {
      for (const r of round) {
        const pick = keyed[r.topic];
        if (!Array.isArray(pick) || pick.some(id => !r.visible.includes(id)) || new Set([...r.opened,...pick]).size > limit) { throw new Error('Open IDs from visible results within budget'); }
      }
      const result: Record<string, {id: string; content: string}[]> = {};
      for (const r of round) {
        result[r.topic] = [];
        for (const id of new Set<string>(keyed[r.topic])) {
          const n = await storage.getNode(nodeId(id));
          if (!n?.content) { throw new Error('Missing article'); }
          if (!r.opened.includes(id)) {
            if (await storage.recordAccess([n.id], r.at) !== 1) { throw new Error('Access not recorded'); }
            r.opened.push(id);
          }
          result[r.topic].push({id, content:n.content});
        }
      }
      return result;
    }
    if (path !== '/answer') { throw new Error('Expected /answer or /open'); }
    for (const r of round) {
      const a: Answer = keyed[r.topic];
      if (!a || typeof a.answer !== 'string' || !a.answer.trim() || !Array.isArray(a.citations) || a.citations.some(id => !r.opened.includes(id))) { throw new Error('Cite only opened articles, or abstain'); }
    }
    for (const r of round) {
      const { answer, citations } = keyed[r.topic] as Answer;
      const cited = [...new Set(citations)];
      if (cited.length && await storage.recordCitations(cited.map(nodeId), r.at) !== cited.length) { throw new Error('Citation not recorded'); }
      rows.push({ ...r, answer, citations: cited });
    }
    await writeFile(out, JSON.stringify({lane,rows}, null, 2) + '\n', { flag: step === 1 ? 'wx' : 'w' });
    step++;
    round = step <= 5 ? await buildRound(step) : [];
    return next();
  };
}

const [command, file, lane, output] = process.argv.slice(2);
if (command === 'prepare' && file) { await prepare(file); }
else if (command === 'serve' && file && output && (lane === 'A' || lane === 'B' || lane === 'C')) {
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(tmpdir(), 'fictional-recall-'));
  // Search uses the shared Granite capture. This second store serves reads and counters only.
  const storage = createEmbeddedStorage({ dbPath: join(root,'index'), embeddingDimensions: 3, embedder: new EmbedderStub(() => [1,0,0]) });
  await storage.init();
  const handle = await createLane(storage, lane, JSON.parse(await readFile(file,'utf8')), join(output,`answers-${lane}.json`));
  const server = Bun.serve({ hostname:'127.0.0.1',port:0, async fetch(req) {
    try { return Response.json(await handle(req)); } catch (error) { return Response.json({error:String(error)}, {status:400}); }
  }});
  console.log(server.url.href);
  process.on('SIGTERM', async () => { await server.stop(); await storage.close(); await rm(root, { recursive: true, force: true }); process.exit(0); });
} else { throw new Error('prepare NEW_POOL | serve POOL A|B|C OUTPUT_DIR'); }
