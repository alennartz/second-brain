import { Database } from 'bun:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmbeddedStorage } from '../../src/storage/embedded';
import type { BenchDocument, Probe, Pool } from './types';

export const depth = 12;
const clock = () => new Date('2026-01-01T12:00:00.000Z');
const stamp = (days: number) => new Date(clock().getTime() - 86_400_000 * days).toISOString();
type Corpus = ReadonlyArray<Omit<BenchDocument, 'topic'>>;
type Requests = ReadonlyArray<Pick<Probe, 'id' | 'text'>>;

export async function captureHybrid(docs: Corpus, probes: Requests): Promise<Pool['results']> {
  const { createConfiguredEmbedder, LOCAL_DEFAULT_EMBEDDING_MODEL: model, LOCAL_DEFAULT_EMBEDDING_DIMENSIONS: dimensions } = await import('../../src/embeddings/factory');
  const embedder = createConfiguredEmbedder({ model, dimensions, threads: 1 });
  const root = await mkdtemp(join(tmpdir(), 'brain-retrieval-'));
  const storage = createEmbeddedStorage({ dbPath: join(root, 'index'), embeddingDimensions: dimensions, embedder, clock });
  try {
    await storage.init();
    const ids = new Map<string, string>();
    for (const doc of docs) {
      const node = await storage.createNode({ kind: 'article', content: doc.content }, { freshnessAt: stamp(doc.freshDays) });
      if (doc.accesses !== undefined || doc.citations !== undefined) {
        await storage.updateNodeFields(node.id, {
          ...(doc.citations !== undefined && { citationCount: doc.citations }),
          ...(doc.citedDays !== undefined && { lastCitedAt: stamp(doc.citedDays) }),
          ...(doc.accesses !== undefined && { accessCount: doc.accesses }),
          ...(doc.accessedDays !== undefined && { lastAccessedAt: stamp(doc.accessedDays) }),
        });
      }
      ids.set(node.id, doc.id);
    }
    const results: Pool['results'] = {};
    for (const probe of probes) {
      const { nodes } = await storage.searchCandidates(probe.text, depth);
      results[probe.id] = nodes.map(node => {
        const id = ids.get(node.id);
        if (!id) { throw new Error(`Unknown search result: ${node.id}`); }
        return id;
      });
    }
    return results;
  } finally {
    try { await storage.close(); } finally {
      try { await embedder.close?.(); } finally { await rm(root, { recursive: true, force: true }); }
    }
  }
}

export function captureLexical(docs: Corpus, probes: Requests): Pool['results'] {
  const db = new Database(':memory:');
  try {
    db.run("CREATE VIRTUAL TABLE corpus USING fts5(id UNINDEXED, content, tokenize='porter unicode61')");
    const insert = db.prepare('INSERT INTO corpus(id, content) VALUES (?, ?)');
    for (const doc of docs) { insert.run(doc.id, doc.content); }
    const search = db.query<{ id: string }, [string, number]>('SELECT id FROM corpus WHERE corpus MATCH ? ORDER BY rank, id LIMIT ?');
    return Object.fromEntries(probes.map(({ id, text }) => {
      const terms = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
      const query = [...new Set(terms)].map(word => `"${word}"`).join(' OR ');
      return [id, query ? search.all(query, depth).map(row => row.id) : []];
    }));
  } finally { db.close(); }
}
