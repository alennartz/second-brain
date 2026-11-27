import { BoundExcluded, RecordId, RecordIdRange, StringRecordId, Surreal, Table, ValidationError } from "surrealdb";
import type { SurrealQueryable } from "surrealdb";
import { createNodeEngines } from "@surrealdb/node";
import { createHash, randomUUID } from "node:crypto";
import type { Embedder } from "../embeddings/embedder.ts";
import type { ArticleDirectoryEntry, ArticleDirectoryRequest, ArticleDirectoryStorage, EdgeUpdateFields, MutationContext, Storage, UnlinkedCooccurrenceCandidate } from "./storage.ts";
import { assertTimestamp, maxTimestamp } from "../core/timestamps.ts";
import { InvalidInputError } from '../core/types.ts';
import type { Json } from '../core/json.ts';
import type { NewNode, NodeFields, NewEdge, IntakeChunkDraft, EdgeRecord, NodeRecord, IntakeChunkRecord, NodeKind, NodeId, IntakeChunkState, UnprocessedEvidence, IntakeQueueError, StuckIntake, Timestamp } from '../core/types.ts';
import { schema, vectorSchema } from "./schema.ts";
import { migrateArticles } from "./article-migration.ts";
import { splitIntoChunks } from "../core/chunking.ts";
import { articlePlainText, assertExplicitEdgeType, assertExplicitRelationship, referenceType, replaceArticleLinkTargets, resolveArticleLinks } from "../core/article-links.ts";
export interface EmbeddedStorageOptions { dbPath: string; embeddingDimensions: number; embedder: Embedder; articleChunkChars?: number; clock?: () => Date }
/** A value the adapter sends to the driver: JSON plus the codec values SurrealDB encodes. */
type BindingValue = Json | Date | RecordId | RecordIdRange | StringRecordId | Table | undefined | ReadonlyArray<BindingValue> | { [key: string]: BindingValue };
type Vars = { [key: string]: BindingValue };
/** A driver value after normalization: codec values become JSON text, other values keep their shape. */
type Stored<T> = T extends Date ? string : T extends object ? { [K in keyof T]: Stored<T[K]> } : T;
/** A decoded record the normalizer maps: the codec vocabulary, keyed by column name. */
type CodecRecord = { [key: string]: BindingValue };
/** A driver record ID: a table, an ID part, and the text the normalizer renders from it. */
interface DriverRecordId { readonly table: { readonly name: string }; toString(): string }
/** One table `INFO FOR DB` defines; the adapter reads only the presence of its name. */
type TableDefinition = { readonly name?: string; readonly type?: string };
/** The database summary `INFO FOR DB` returns: the table definitions the adapter probes. */
type DatabaseInfo = { readonly tables?: Record<string, TableDefinition> };
/** One stored row: the columns this adapter reads, as the schema declares them per table. */
interface Row {
 id: string; in: string; out: string; context: string; freshness_at: string; created_at: string; updated_at: string;
 citation_count: number; last_cited_at: string; access_count: number; last_accessed_at: string; dream_age: number;
 embedding: ReadonlyArray<number>; evidence: ReadonlyArray<string>; content: string; summary: string; source: string;
 name: string; type: string; description: string; article_id: string; chunk_index: number; total_chunks: number;
 header: string; intake_id: string; hints: ReadonlyArray<string>; state: IntakeChunkState; attempt_count: number;
 next_attempt_at: string; lease_token: string; lease_expires_at: string; worker_id: string; last_error: string;
 idempotency_key: string; paused: boolean; captured_at: string; fingerprint: string; chunk_count: number;
 count?: number;
 legacy?: boolean;
 score?: number;
 preview?: string;
}
/** One edge field update; callers name the endpoints or the relation columns. */
type EdgeFieldUpdate = EdgeUpdateFields & { edgeType?: string; fromId?: NodeId; toId?: NodeId };

const ARTICLE_CHUNK_CHARS_DEFAULT = 2000;
const ARTICLE_CHUNK_OVERLAP_RATIO = 0.2;
const articlePreviewFields = "id, summary, string::slice(content ?? '', 0, 600) AS preview";
type ArticleSearchFields = "*" | typeof articlePreviewFields;
function table(value: string): string { if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {throw new InvalidInputError("Invalid table");} return value; }
function rid(value: string): StringRecordId { const split = value.indexOf(":"); if (split < 1 || !value.slice(split + 1)) {throw new InvalidInputError("Invalid record ID");} table(value.slice(0, split)); return new StringRecordId(value); }
function nullish<T>(value: T | null | undefined): value is null | undefined { return value === null || value === undefined; }
function isRecordId(value: unknown): value is DriverRecordId { if (!value || typeof value !== "object" || !("table" in value)) {return false;} const { table } = value; return typeof table === "object" && table !== null && "name" in table && typeof table.name === "string" && "id" in value; }
function isDate(value: unknown): value is Date { return Object.prototype.toString.call(value) === "[object Date]"; }
function isList(value: unknown): value is ReadonlyArray<unknown> { return Array.isArray(value); }
function isIsoStringable(value: unknown): value is { toISOString(): string } { return typeof value === "object" && value !== null && "toISOString" in value && typeof value.toISOString === "function"; }
function isCodecRecord(value: unknown): value is CodecRecord { return typeof value === "object" && value !== null; }
function isScalar(value: unknown): value is string | number | boolean { return typeof value === "string" || typeof value === "number" || typeof value === "boolean"; }
/** A list column as the row declares it: the driver omits the column on older records. */
function listColumn<T>(value: ReadonlyArray<T> | undefined): ReadonlyArray<T> { return value ?? []; }
/** Map the codec values a driver decodes to JSON: nullish becomes null, record IDs and dates become text, records and lists recurse. */
function normalize(value: unknown): BindingValue {
 if (nullish(value)) {return null;}
 if (isRecordId(value)) {return value.toString();}
 if (isDate(value)) {return value.toISOString();}
 if (isList(value)) {return value.map(normalize);}
 if (isIsoStringable(value)) {return value.toISOString();}
 if (isCodecRecord(value)) {return Object.fromEntries(Object.entries(value).map(([key,entry]) => [key,normalize(entry)]));}
 return isScalar(value) ? value : null;
}
function plain(value: null | undefined): null;
function plain<T>(value: T): Stored<T>;
function plain(value: unknown): BindingValue { return normalize(value); }
function isTransactionConflict(error: unknown): boolean {
 const details = error && typeof error === "object" && "details" in error ? error.details : undefined;
 return !!details && typeof details === "object" && "kind" in details && details.kind === "TransactionConflict";
}
async function retryTransactionConflict<T>(operation: () => Promise<T>): Promise<T> {
 for (let attempt = 0; attempt <= 8; attempt++) {
  try { return await operation(); }
  catch (error) {
   if (!isTransactionConflict(error) || attempt === 8) {throw error;}
   await new Promise<void>(resolve => { setTimeout(resolve, Math.min(2 ** attempt, 32)); });
  }
 }
 throw new Error("Transaction conflict retry exhausted");
}
/** The domain kind of a node row, absent for IDs that name another table. */
function nodeKind(id: string): NodeKind | undefined {
 const kind = id.split(":")[0];
 return kind === "article" || kind === "entity" ? kind : undefined;
}
function node(row: Row): NodeRecord {
 const { embedding, dream_age, id, created_at, updated_at, freshness_at, evidence, citation_count, last_cited_at, access_count, last_accessed_at, ...rest } = row;
 const kind = nodeKind(String(id));
 return {
  ...rest,
  id: String(id),
  ...(kind !== undefined && { table: kind, kind }),
  dreamAge: dream_age ?? 0,
  ...(Array.isArray(evidence) && { evidence: evidence.map(String) }),
  ...(created_at && { createdAt: created_at }),
  ...(updated_at && { updatedAt: updated_at }),
  ...(freshness_at && { freshnessAt: freshness_at }),
  ...(!nullish(citation_count) && { citationCount: citation_count }),
  ...(!nullish(last_cited_at) && { lastCitedAt: last_cited_at }),
  ...(!nullish(access_count) && { accessCount: access_count }),
  ...(!nullish(last_accessed_at) && { lastAccessedAt: last_accessed_at }),
 };
}
function articleDirectoryEntry({ id, summary, preview }: Row): ArticleDirectoryEntry {
 return { id, ...(typeof summary === "string" && { summary }), preview: preview ?? "" };
}
function edge(row: Row): EdgeRecord {
 return {
  id: row.id,
  from: row.in,
  to: row.out,
  edgeType: row.id.split(":")[0],
  ...(!nullish(row.count) && { count: row.count }),
  ...(!nullish(row.context) && { context: row.context }),
  ...(!nullish(row.freshness_at) && { freshnessAt: row.freshness_at }),
  ...(!nullish(row.citation_count) && { citationCount: row.citation_count }),
  ...(!nullish(row.last_cited_at) && { lastCitedAt: row.last_cited_at }),
  ...(!nullish(row.access_count) && { accessCount: row.access_count }),
  ...(!nullish(row.last_accessed_at) && { lastAccessedAt: row.last_accessed_at }),
 };
}
const nodeTables = new Set(["article", "entity", "article_chunk", "intake_chunk", "intake_key"]);
type EmbeddableNode = { kind?: string; id?: string; content?: string; description?: string; name?: string };
function embeddingText(value: EmbeddableNode): string {
 const kind = value.kind ?? value.id?.split(":")[0];
 return kind === "article" ? value.content ?? "" : value.description || value.name || "";
}

/** Context header prepended to each article chunk at embed time so isolated chunks carry who and what they belong to. */
function articleHeader(input: { summary?: string; source?: string }): string {
 const parts = [input.summary?.trim() ? `summary: ${input.summary.trim()}` : "", input.source?.trim() ? `source: ${input.source.trim()}` : ""].filter(Boolean);
 return parts.join("; ");
}
function articleEmbedText(header: string, content: string): string { return header ? `${header}\n${content}` : content; }
function planArticleChunks(input: { content: string; summary?: string; source?: string }, maxChars: number): Array<{ content: string; header: string; embedText: string }> {
 const header = articleHeader(input);
 const prose = articlePlainText(input.content);
 const chunks = splitIntoChunks(prose, maxChars, ARTICLE_CHUNK_OVERLAP_RATIO);
 const contents = chunks.length ? chunks : [prose];
 return contents.map(content => ({ content, header, embedText: articleEmbedText(header, content) }));
}
function chunk(row: Row): IntakeChunkRecord {
 const { embedding, worker_id, paused, citation_count, last_cited_at, access_count, last_accessed_at, id, intake_id, chunk_index, total_chunks, content, source, hints, attempt_count, created_at, updated_at, state, next_attempt_at, lease_token, lease_expires_at, last_error, idempotency_key, captured_at, ...rest } = row;
 return {
  ...rest,
  id,
  intake_id,
  chunk_index,
  total_chunks,
  content,
  source,
  hints,
  attempt_count,
  created_at,
  updated_at,
  ...(!nullish(citation_count) && { citation_count }),
  ...(!nullish(last_cited_at) && { last_cited_at }),
  ...(!nullish(access_count) && { access_count }),
  ...(!nullish(last_accessed_at) && { last_accessed_at }),
  state: paused ? "paused" : state,
  next_attempt_at: next_attempt_at ?? null,
  lease_token: lease_token ?? null,
  lease_expires_at: lease_expires_at ?? null,
  last_error: last_error ?? null,
  idempotency_key: idempotency_key ?? null,
  captured_at: captured_at ?? created_at ?? null,
 };
}
/** An evidence chunk view: stored fields a reader needs, without queue and lease state. */
const evidence = (r: Row): UnprocessedEvidence => ({
 id: r.id,
 intake_id: r.intake_id,
 chunk_index: r.chunk_index,
 total_chunks: r.total_chunks,
 content: r.content,
 source: r.source,
 hints: r.hints,
 ...(!nullish(r.created_at) && { created_at: r.created_at }),
 ...(!nullish(r.captured_at) && { captured_at: r.captured_at }),
 ...(!nullish(r.citation_count) && { citation_count: r.citation_count }),
 ...(!nullish(r.last_cited_at) && { last_cited_at: r.last_cited_at }),
 ...(!nullish(r.access_count) && { access_count: r.access_count }),
 ...(!nullish(r.last_accessed_at) && { last_accessed_at: r.last_accessed_at }),
});
function undirectedPairKey(a: string, b: string): string {
 return JSON.stringify(a < b ? [a, b] : [b, a]);
}
function rankCandidates(lists: ReadonlyArray<ReadonlyArray<Row>>, limit: number): Array<Row> {
 const records = new Map<string,Row>(); const scores = new Map<string,number>();
 for (const list of lists) {list.forEach((r,i) => { const { score, ...record } = r; records.set(r.id,record); scores.set(r.id,(scores.get(r.id) ?? 0)+1/(60+i+1)); });}
 return [...records.values()].sort((a,b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0)).slice(0,limit);
}
export function createEmbeddedStorage(options: EmbeddedStorageOptions): Storage & ArticleDirectoryStorage {
 const db = new Surreal({ engines: createNodeEngines() });
 const clock = options.clock ?? (() => new Date());
 const now = () => clock().toISOString();
 const articleChunkChars = options.articleChunkChars ?? ARTICLE_CHUNK_CHARS_DEFAULT;
 if (!Number.isInteger(articleChunkChars) || articleChunkChars <= 0) {throw new Error("Invalid article chunk chars");}
 const scope = (driver: SurrealQueryable) => {
  const query = async (sql: string, vars: Vars = {}): Promise<Array<Row>> => plain((await driver.query<[Array<Row>]>(sql, vars))[0] ?? []);
  const info = async (): Promise<DatabaseInfo> => plain((await driver.query<[DatabaseInfo]>("INFO FOR DB"))[0]);
  const rows = async (name: string): Promise<Array<Row>> => {
   table(name);
   if (!(name in ((await info()).tables ?? {}))) {return [];}
   return query(`SELECT * FROM ${name}`);
  };
  const readRecord = async (id: string, fields: ArticleSearchFields) => (await query(`SELECT ${fields} FROM $id`, { id: rid(id) }))[0];
  const get = (id: string) => readRecord(id, "*");
  const articleDirectorySource = async (after?: NodeId): Promise<Table | RecordIdRange> => {
   if (after === undefined) {return new Table("article");}
   if (!after.startsWith("article:")) {throw new InvalidInputError("Invalid article cursor");}
   try {
    const [cursor] = await driver.query<[RecordId]>("RETURN type::record($after)", { after });
    if (String(cursor) !== after) {throw new InvalidInputError("Invalid article cursor");}
    return new RecordIdRange("article", new BoundExcluded(cursor.id), undefined);
   } catch (error) {
    if (error instanceof ValidationError) {throw new InvalidInputError("Invalid article cursor");}
    throw error;
   }
  };
  const relationTables = async (): Promise<Array<string>> => Object.keys((await info()).tables ?? {}).filter(name => !nodeTables.has(name));
  const merge = async (id: string, fields: Vars) => (await query("UPDATE $id MERGE $fields RETURN AFTER", { id: rid(id), fields }))[0];
  const remove = async (id: string) => { await query("DELETE $id", { id: rid(id) }); };
  const allEdges = async () => (await Promise.all((await relationTables()).map(rows))).flat().filter(r => r.in && r.out);
 const edgesTouching = async (ids: ReadonlyArray<string>): Promise<Array<Row>> => {
  if (!ids.length) {return [];}
  const targets = ids.map(rid);
  const found: Array<Row> = [];
  for (const name of await relationTables()) {found.push(...await query(`SELECT * FROM ${table(name)} WHERE in INSIDE $ids OR out INSIDE $ids`, { ids: targets }));}
  return found.filter(row => row.in && row.out);
 };
  const create = async (name: string, fields: Vars) => (await query(`CREATE ${table(name)} CONTENT $fields RETURN AFTER`, { fields }))[0];
  const writeArticleChunks = async (articleId: string, input: { content: string; summary?: string; source?: string }, timestamp: Date) => {
   const planned = planArticleChunks(input, articleChunkChars);
   const vectors = await options.embedder.embedBatch(planned.map(part => part.embedText));
   for (const [index, part] of planned.entries()) {await create("article_chunk", { article_id: articleId, chunk_index: index, total_chunks: planned.length, content: part.content, header: part.header, embedding: [...vectors[index]], created_at: timestamp, updated_at: timestamp });}
  };
  const deleteArticleChunks = async (articleId: string) => { await query("DELETE article_chunk WHERE article_id = $id", { id: articleId }); };
  const relate = async (type: string, from: string, to: string, fields: Vars) => (
   await query(`RELATE $from->${table(type)}->$to CONTENT $fields RETURN AFTER`, { from: rid(from), to: rid(to), fields })
  )[0];
  const resolveLinks = (content: string) => resolveArticleLinks(content, {
   byId: async id => (await get(id))?.id,
   byExactName: async name => (await query("SELECT id FROM entity WHERE name = $name LIMIT 2", { name })).map(row => row.id),
  });
  const syncReferences = async (article: NodeRecord, occurrences: ReadonlyMap<string, number>) => {
   const pending = new Map(occurrences);
   const previous = await query("SELECT * FROM references WHERE in = $id", { id: rid(article.id) });
   for (const ref of previous) {
    const count = pending.get(ref.out);
    if (count === undefined) {
     if (!ref.legacy) {await remove(ref.id);}
     continue;
    }
    const freshness_at = maxTimestamp([article.freshnessAt, ref.freshness_at]);
    if (ref.count !== count || ref.legacy || freshness_at !== ref.freshness_at) {await merge(ref.id, { count, legacy: false, freshness_at });}
    pending.delete(ref.out);
   }
   for (const [to, count] of pending) {await relate(referenceType, article.id, to, { count, freshness_at: article.freshnessAt });}
  };
  const createNode = async (input: NewNode, context?: MutationContext) => {
   const { kind, ...fields } = input;
   const timestamp = new Date(now());
   const metadata = { dream_age: 0, created_at: timestamp, updated_at: timestamp, freshness_at: context?.freshnessAt ?? timestamp.toISOString() };
   if (kind === "entity") {
    const embedding = [...await options.embedder.embed(embeddingText(input))];
    return node(await create(kind, { ...fields, ...metadata, embedding }));
   }
   const { content, occurrences } = await resolveLinks(input.content);
   const article = { content, summary: input.summary, source: input.source ?? "api" };
   const record = node(await create(kind, { ...article, ...metadata }));
   await writeArticleChunks(record.id, article, timestamp);
   await syncReferences(record, occurrences);
   return record;
  };
  const updateNodeFields = async (id: string, fields: NodeFields, context?: MutationContext) => {
   const kind = nodeKind(id);
   const old = kind && await get(id);
   if (!old) {return undefined;}
   const links = kind === "article" && fields.content !== undefined ? await resolveLinks(fields.content) : undefined;
   const data: Vars = {};
   Object.assign(data, fields);
   if (fields.dreamAge !== undefined) { data.dream_age = fields.dreamAge; delete data.dreamAge; }
   if (fields.citationCount !== undefined) { data.citation_count = fields.citationCount; delete data.citationCount; }
   if (fields.lastCitedAt !== undefined) { data.last_cited_at = fields.lastCitedAt; delete data.lastCitedAt; }
   if (fields.accessCount !== undefined) { data.access_count = fields.accessCount; delete data.accessCount; }
   if (fields.lastAccessedAt !== undefined) { data.last_accessed_at = fields.lastAccessedAt; delete data.lastAccessedAt; }
   const rechunkArticle = kind === "article" && (fields.content !== undefined || fields.summary !== undefined || fields.source !== undefined);
   if (kind !== "article" && (fields.content !== undefined || fields.description !== undefined || fields.name !== undefined)) {data.embedding = [...await options.embedder.embed(embeddingText({ ...old, ...fields }))];}
   const freshness = maxTimestamp([old.freshness_at, context?.freshnessAt]);
   if (freshness) {data.freshness_at = freshness;}
   if (links) {data.content = links.content;}
   const timestamp = new Date(now());
   data.updated_at = timestamp;
   const updated = node(await merge(id, data));
   if (rechunkArticle) {
    await deleteArticleChunks(id);
    await writeArticleChunks(id, { content: updated.content ?? "", summary: updated.summary, source: updated.source }, timestamp);
   }
   if (links) {await syncReferences(updated, links.occurrences);}
   return updated;
  };
  const rewriteArticleLinks = async (refs: ReadonlyArray<Row>, targets: ReadonlyMap<string, string | undefined>) => {
   for (const id of new Set(refs.map(row => row.in))) {
    const article = await get(id);
    if (!article) {continue;}
    const content = replaceArticleLinkTargets(article.content, targets);
    if (content !== article.content) {await updateNodeFields(id, { content });}
   }
  };
  const redirectArticleReferences = async (survivorId: string, loserIds: ReadonlyArray<string>) => {
   const fromArticles = survivorId.startsWith("article:");
   const column = fromArticles ? "in" : "out";
   const refs = await query(`SELECT * FROM references WHERE ${column} INSIDE $ids`, { ids: loserIds.map(rid) });
   if (!fromArticles) {
    await rewriteArticleLinks(refs, new Map(loserIds.map(id => [id, survivorId])));
   }
   for (const ref of refs.filter(row => row.legacy)) {
    const from = fromArticles ? survivorId : ref.in;
    const to = fromArticles ? ref.out : survivorId;
    const [retained] = await query("SELECT id FROM references WHERE in = $from AND out = $to LIMIT 1", { from: rid(from), to: rid(to) });
    if (retained) {continue;}
    const { context, freshness_at, citation_count, last_cited_at, access_count, last_accessed_at } = ref;
    await relate(referenceType, from, to, { count: 1, legacy: true, context, freshness_at, citation_count, last_cited_at, access_count, last_accessed_at });
   }
  };
  const createIntakeChunks = async (intakeId: string, drafts: ReadonlyArray<IntakeChunkDraft>, key?: string) => {
   const fallbackCapture = now();
   const normalized = drafts.map(d => ({ ...d, captured_at: d.captured_at ?? fallbackCapture }));
   normalized.forEach(d => assertTimestamp(d.captured_at));
   const fingerprint = createHash("sha256").update(JSON.stringify(normalized.map(d => ({ content: d.content, source: d.source ?? "api", hints: d.hints ?? [], captured_at: d.captured_at })))).digest("hex");
   if (key) { const prior = (await query("SELECT * FROM $id", { id: new RecordId("intake_key", key) }))[0]; if (prior) { if (prior.fingerprint !== fingerprint) {throw new Error("Idempotency content conflict");} return prior.chunk_count; } }
   const vectors = await options.embedder.embedBatch(normalized.map(d => d.content));
   for (const [i,d] of normalized.entries()) {await create("intake_chunk", { ...d, source: d.source ?? "api", hints: [...(d.hints ?? [])], intake_id: intakeId, embedding: [...vectors[i]], state: "ready", attempt_count: 0, paused: false, idempotency_key: key, created_at: new Date(now()), updated_at: new Date(now()) });}
   if (key) {await query("CREATE $id CONTENT $fields", { id: new RecordId("intake_key", key), fields: { intake_id: intakeId, fingerprint, chunk_count: normalized.length } });}
   return normalized.length;
  };
  const owned = async (token: string) => (await rows("intake_chunk")).filter(r => r.lease_token === token && r.state === "leased" && r.lease_expires_at > now());
  const search = async (names: ReadonlyArray<string>, text: string, vector: ReadonlyArray<number>, limit: number): Promise<Array<Row>> => {
   if (!Number.isInteger(limit) || limit < 0) {throw new Error("Invalid search limit");}
   if (limit === 0) {return [];}
   const candidates = await Promise.all(names.map(async name => {
    const field = name === "entity" ? "name" : "content";
    // Processed chunks stay stored as provenance and leave hybrid search; only unprocessed evidence is searchable.
    const stateFilter = name === "intake_chunk" ? " AND state != 'processed'" : "";
    const lexical = await query(`SELECT *, search::score(1) AS score FROM ${table(name)} WHERE ${field} @1@ $text${stateFilter} ORDER BY score DESC LIMIT $limit`, { text, limit: limit * 3 });
    const semantic = await query(`SELECT *, vector::similarity::cosine(embedding, $vector) AS score FROM ${table(name)} WHERE embedding != NONE${stateFilter} ORDER BY score DESC LIMIT $limit`, { vector: [...vector], limit: limit * 3 });
    return [lexical, semantic.filter(r => (r.score ?? 0) > 0)];
   }));
   return rankCandidates(candidates.flat(), limit);
  };
  // Articles embed small: one vector per child chunk. The database fuses chunk BM25 and chunk cosine
  // with reciprocal rank fusion in one query, then surfaces one row per article scored by its best chunk.
  const searchArticleHybrid = async (text: string, vector: ReadonlyArray<number>, limit: number, fields: ArticleSearchFields): Promise<Array<Row>> => {
   const candidates = Math.max(limit * 3, 12);
   const results = plain(await driver.query<[unknown, unknown, unknown, Array<Row>]>(
    `LET $vs = SELECT id, article_id FROM article_chunk WHERE embedding <|${candidates},150|> $vector AND vector::similarity::cosine(embedding, $vector) > 0;
     LET $ft = SELECT id, article_id, search::score(1) AS score FROM article_chunk WHERE content @1@ $text ORDER BY score DESC LIMIT ${candidates};
     LET $fused = search::rrf([$vs, $ft], ${candidates}, 60);
     SELECT article_id, math::max(rrf_score) AS score FROM $fused GROUP BY article_id ORDER BY score DESC LIMIT ${limit};`,
    { vector: [...vector], text },
   ));
   const fused = results[3];
   const fusedRows: Array<Row> = Array.isArray(fused) ? fused : [];
   const articles: Array<Row> = [];
   for (const row of fusedRows) { const parent = await readRecord(String(row.article_id), fields); if (parent) {articles.push({ ...parent, score: row.score });} }
   return articles;
  };
  const searchArticleLegacy = async (text: string, vector: ReadonlyArray<number>, limit: number, fields: ArticleSearchFields): Promise<Array<Row>> => {
   const lexical = await query(`SELECT ${fields}, search::score(1) AS score FROM article WHERE content @1@ $text ORDER BY score DESC LIMIT $limit`, { text, limit: limit * 3 });
   const hits = await query(`SELECT *, vector::similarity::cosine(embedding, $vector) AS score FROM article_chunk WHERE embedding != NONE ORDER BY score DESC LIMIT $limit`, { vector: [...vector], limit: limit * 6 });
   const best = new Map<string, number>();
   for (const hit of hits) { const id = String(hit.article_id); const score = hit.score ?? 0; const current = best.get(id); if (score > 0 && (current === undefined || current < score)) {best.set(id, score);} }
   const semantic: Array<Row> = [];
   for (const [articleId, score] of best.entries()) { const parent = await readRecord(articleId, fields); if (parent) {semantic.push({ ...parent, score });} }
   return [...lexical, ...semantic];
  };
  const searchArticle = async (text: string, vector: ReadonlyArray<number>, limit: number, fields: ArticleSearchFields = "*"): Promise<Array<Row>> => {
   try { return await searchArticleHybrid(text, vector, limit, fields); }
   catch (error) { if (!(error instanceof Error) || !error.message.includes("rrf")) {throw error;} return searchArticleLegacy(text, vector, limit, fields); }
  };
  const searchEntity = async (text: string, vector: ReadonlyArray<number>, limit: number): Promise<Array<Row>> => {
   const lexical = await query(`SELECT *, search::score(1) AS score FROM entity WHERE name @1@ $text ORDER BY score DESC LIMIT $limit`, { text, limit: limit * 3 });
   const semantic = await query(`SELECT *, vector::similarity::cosine(embedding, $vector) AS score FROM entity WHERE embedding != NONE ORDER BY score DESC LIMIT $limit`, { vector: [...vector], limit: limit * 3 });
   return [...lexical, ...semantic.filter(r => (r.score ?? 0) > 0)];
  };
  return {
   createNode, updateNodeFields, createIntakeChunks, redirectArticleReferences,
   async getNode(id: string) {
    if (!nodeKind(id) && !id.startsWith("intake_chunk:")) {return undefined;}
    const row = await get(id);
    return row ? node(row) : undefined;
   },
   async deleteNode(id: string) {
    const kind = nodeKind(id);
    if (!kind) {throw new InvalidInputError("Not a node ID");}
    if (kind === "article") {await deleteArticleChunks(id);}
    else {
     const refs = await query("SELECT * FROM references WHERE out = $id", { id: rid(id) });
     await rewriteArticleLinks(refs, new Map([[id, undefined]]));
    }
    await remove(id);
   },
   async createEdge(input: NewEdge, context?: MutationContext) {
    assertExplicitRelationship(input.edgeType, input.fromId, input.toId);
    const endpoints = await Promise.all([get(input.fromId), get(input.toId)]);
    const freshness = context?.freshnessAt ?? maxTimestamp(endpoints.map(endpoint => endpoint?.freshness_at)) ?? now();
    const fields = { ...(input.context !== undefined && { context: input.context }), freshness_at: freshness };
    return edge(await relate(input.edgeType, input.fromId, input.toId, fields));
   },
   async getEdge(id: string) { const r = await get(id); return r ? edge(r) : undefined; },
   async deleteEdge(id: string) { assertExplicitEdgeType(id.split(":")[0]); await remove(id); },
   async updateEdgeFields(id: string, fields: EdgeFieldUpdate) {
    const oldType = id.split(":")[0];
    assertExplicitEdgeType(oldType);
    const old = await get(id); if (!old) {return undefined;}
    const targetType = fields.edgeType ?? fields.edge_type ?? oldType;
    const from = fields.fromId ?? fields.in ?? old.in;
    const to = fields.toId ?? fields.out ?? old.out;
    assertExplicitRelationship(targetType, from, to);
    const endpoints = await Promise.all([get(from), get(to)]);
    const freshness = maxTimestamp([old.freshness_at, fields.freshnessAt, ...endpoints.map(endpoint => endpoint?.freshness_at)]) ?? now();
    const citationCount = fields.citationCount ?? old.citation_count;
    const lastCitedAt = maxTimestamp([old.last_cited_at, fields.lastCitedAt]);
    const accessCount = fields.accessCount ?? old.access_count;
    const lastAccessedAt = maxTimestamp([old.last_accessed_at, fields.lastAccessedAt]);
    const content = { ...(fields.context !== undefined ? { context: fields.context } : old.context !== undefined && { context: old.context }), freshness_at: freshness, ...(!nullish(citationCount) && { citation_count: citationCount }), ...(lastCitedAt && { last_cited_at: lastCitedAt }), ...(!nullish(accessCount) && { access_count: accessCount }), ...(lastAccessedAt && { last_accessed_at: lastAccessedAt }) };
    if (targetType !== oldType || from !== old.in || to !== old.out) {
     const created = await relate(targetType, from, to, content);
     await remove(id); return edge(created);
    }
    return edge(await merge(id, content));
   },
   async getIncomingEdges(id: string) { rid(id); return (await allEdges()).filter(r => r.out === id).map(edge); },
   async getOutgoingEdges(id: string) { rid(id); return (await allEdges()).filter(r => r.in === id).map(edge); },
   async getEdgesForNodes(ids: ReadonlyArray<string>) { for (const id of ids) {rid(id);} return (await edgesTouching(ids)).map(edge); },
   async getEdgesByType(type: string) { return (await rows(type)).filter(r => r.in && r.out).map(edge); },
   async findEdges(from: string, type: string, to: string) { rid(from); rid(to); return (await rows(type)).filter(r => r.in === from && r.out === to).map(edge); },
   async listArticles({ query: text, after, limit }: ArticleDirectoryRequest) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {throw new InvalidInputError("Invalid article directory limit");}
    const searchText = text?.trim();
    if (searchText) {
     if (after !== undefined) {throw new InvalidInputError("Article search does not accept an after cursor");}
     const vector = await options.embedder.embed(searchText);
     const matches = await searchArticle(searchText, vector, limit, articlePreviewFields);
     return { articles: rankCandidates([matches], limit).map(articleDirectoryEntry) };
    }
    const source = await articleDirectorySource(after);
    const matches = await query(`SELECT ${articlePreviewFields} FROM $source ORDER BY id ASC LIMIT $limit`, { source, limit: limit + 1 });
    const articles = matches.slice(0, limit).map(articleDirectoryEntry);
    return { articles, ...(matches.length > limit && { nextCursor: articles[limit - 1].id }) };
   },
   async searchCandidates(text: string, limit: number) {
    if (!Number.isInteger(limit) || limit < 0) {throw new Error("Invalid search limit");}
    if (limit === 0) {return { nodes: [], unprocessed: [] };}
    const vector = await options.embedder.embed(text);
    const unprocessed = (await search(["intake_chunk"], text, vector, limit)).map(evidence);
    return { nodes: rankCandidates([await searchArticle(text, vector, limit), await searchEntity(text, vector, limit)], limit).map(node), unprocessed };
   },
   async searchIntakeChunks(text: string, limit: number) { return (await search(["intake_chunk"],text,await options.embedder.embed(text),limit)).map(chunk); },
   async findSimilarCandidates(id: string, limit: number) {
    if (!Number.isInteger(limit) || limit < 0) {throw new Error("Invalid search limit");}
    if (limit === 0) {return [];}
    const source = await get(id); if (!source) {return [];}
    const kind = id.split(":")[0];
    if (kind !== "article" && kind !== "entity") {return [];}
    const field = kind === "entity" ? "name" : "content";
    const lexicalTexts = [kind === "entity" ? source.name : articlePlainText(source.content), kind === "entity" ? source.description : undefined]
      .filter((text): text is string => typeof text === "string" && !!text.trim());
    const lexical = await Promise.all(lexicalTexts.map(text => query(
      `SELECT *, search::score(1) AS score FROM ${table(kind)} WHERE ${field} @1@ $text ORDER BY score DESC LIMIT $limit`,
      { text, limit: limit * 3 },
    )));
    let semantic: Array<Row>;
    if (kind === "entity") {
     semantic = !source.embedding ? [] : (await query(
      `SELECT *, vector::similarity::cosine(embedding, $vector) AS score FROM entity WHERE embedding != NONE ORDER BY score DESC LIMIT $limit`,
      { vector: [...source.embedding], limit: limit * 3 },
     )).filter(row => (row.score ?? 0) > 0);
    } else {
     // Best matching child chunk per candidate article, excluding the source article's own chunks.
     const chunks = await query("SELECT embedding FROM article_chunk WHERE article_id = $id AND embedding != NONE", { id });
     const lists = await Promise.all(chunks.map(chunk => query(
      `SELECT *, vector::similarity::cosine(embedding, $vector) AS score FROM article_chunk WHERE article_id != $id ORDER BY score DESC LIMIT $limit`,
      { vector: [...chunk.embedding], id, limit: limit * 6 },
     )));
     const best = new Map<string, number>();
     for (const list of lists) { for (const hit of list) { const id = String(hit.article_id); const score = hit.score ?? 0; const current = best.get(id); if (score > 0 && (current === undefined || current < score)) { best.set(id, score); } } }
     semantic = [];
     for (const [articleId, score] of best.entries()) { const parent = await get(articleId); if (parent) {semantic.push({ ...parent, score });} }
    }
    return rankCandidates(
      [...lexical, semantic].map(list => list.filter(row => row.id !== id)),
      limit,
    ).map(node);
   },
   async findUnlinkedCooccurrenceCandidates(limit: number) {
    const byArticle = new Map<string, Array<Row>>();
    const linked = new Set<string>();
    for (const row of await allEdges()) {
     if (row.id.startsWith("references:") && row.in.startsWith("article:") && row.out.startsWith("entity:")) {
      const refs = byArticle.get(row.in);
      if (refs) {refs.push(row);} else {byArticle.set(row.in, [row]);}
     } else if (row.in.startsWith("entity:") && row.out.startsWith("entity:")) {
      linked.add(undirectedPairKey(row.in, row.out));
     }
    }
    const pairs = new Map<string, { score: number; pair: UnlinkedCooccurrenceCandidate }>();
    for (const [articleId, refs] of byArticle) {
     for (const a of refs) {
      for (const b of refs) {
       if (a.out >= b.out) {continue;}
       const key = undirectedPairKey(a.out, b.out);
       if (linked.has(key)) {continue;}
       const old = pairs.get(key);
       pairs.set(key, {
        score: (old?.score ?? 0) + Math.min(a.count ?? 1, b.count ?? 1),
        pair: { fromId: a.out, toId: b.out, sharedArticleIds: [...(old?.pair.sharedArticleIds ?? []), articleId] },
       });
      }
     }
    }
    return [...pairs.values()].sort((a, b) => b.score - a.score || b.pair.sharedArticleIds.length - a.pair.sharedArticleIds.length).slice(0, limit).map(item => item.pair);
   },
   async getIntakeChunks(ids: ReadonlyArray<string>) { return (await Promise.all(ids.map(get))).filter(Boolean).map(r => chunk(r)); },
   async claimIntakeBatch(worker: string, maxChars: number, leaseSeconds: number) { const records = (await rows("intake_chunk")).sort((a,b) => String(a.created_at).localeCompare(String(b.created_at)) || a.chunk_index-b.chunk_index); if (maxChars < 0) {return undefined;} const current = now(); const eligible = (r: Row) => !r.paused && (r.state === "ready" || (r.state === "retry_wait" && (!r.next_attempt_at || r.next_attempt_at <= current)) || (r.state === "leased" && r.lease_expires_at <= current)); const pending = (r: Row) => r.state !== "processed"; const intakeBlocked = (intakeId: string) => records.some(row => row.intake_id === intakeId && (row.paused === true || (row.state === "leased" && row.lease_expires_at > current))); const head = records.find(r => !intakeBlocked(r.intake_id) && eligible(r) && !records.some(p => p.intake_id === r.intake_id && p.chunk_index < r.chunk_index && pending(p) && !eligible(p))); if (!head) {return undefined;} const chosen: Array<Row> = []; let size = 0; for (const r of records.filter(r => r.intake_id === head.intake_id).sort((a,b) => a.chunk_index-b.chunk_index)) { if (!pending(r)) {continue;} if (!eligible(r) || (chosen.length && size+r.content.length > maxChars)) {break;} chosen.push(r); size += r.content.length; } const token = randomUUID(); const updated = []; for (const r of chosen) { const row = await merge(r.id, { state: "leased", worker_id: worker, lease_token: token, lease_expires_at: new Date(clock().getTime()+leaseSeconds*1000), updated_at: new Date(now()) }); if (row) {updated.push(chunk(row));} } return updated.length ? { lease_token: token, intake_id: head.intake_id, chunks: updated } : undefined; },
   async renewIntakeBatch(token: string, seconds: number) { const list = await owned(token); for (const r of list) {await merge(r.id,{ lease_expires_at: new Date(clock().getTime()+seconds*1000) });} return list.length; },
   async completeIntakeBatch(token: string, articleIds?: ReadonlyArray<string>) { const list = await owned(token); for (const r of list) {await merge(r.id,{ state: "processed", updated_at: new Date(now()), last_error: undefined, next_attempt_at: undefined, lease_token: undefined, lease_expires_at: undefined, worker_id: undefined });} for (const id of articleIds ?? []) { const article = id.startsWith("article:") ? await get(id) : undefined; if (!article) {continue;} const evidence = new Set([...listColumn(article.evidence), ...list.map(r => String(r.id))]); await merge(id, { evidence: [...evidence], updated_at: new Date(now()) }); } return list.length; },
   async releaseIntakeBatch(token: string, error: string, next?: string) { for (const r of await owned(token)) { const paused = r.paused === true; await merge(r.id,{ state: paused ? "paused" : "retry_wait", updated_at: new Date(now()), last_error: error, next_attempt_at: paused ? undefined : (next ? new Date(next) : new Date(now())), attempt_count: (r.attempt_count ?? 0) + 1, lease_token: undefined, lease_expires_at: undefined, worker_id: undefined }); } },
   async setIntakePaused(id: string, paused: boolean) { const list = (await rows("intake_chunk")).filter(r => r.intake_id === id); for (const r of list) { const fields: Vars = {}; Object.assign(fields, { paused, updated_at: new Date(now()) }); if (paused && r.state !== "leased") {fields.state = "paused";} if (!paused && r.state === "paused") { fields.state = "ready"; fields.next_attempt_at = undefined; } await merge(r.id, fields); } return list.length; },
   async deleteIntake(id: string) { const list = (await rows("intake_chunk")).filter(r => r.intake_id === id); for (const r of list) {await remove(r.id);} return list.length; },
   async intakeQueueSnapshot() { const list = (await rows("intake_chunk")).map(chunk); const count = (state: string) => list.filter(r => r.state === state).length; const errors = new Map<string, IntakeQueueError>(); const stuck = new Map<string, StuckIntake>();
    for (const r of list) {
     const previousError = errors.get(r.intake_id);
     if (r.last_error && (!previousError || (r.updated_at ?? now()) >= previousError.at)) {errors.set(r.intake_id,{ intake_id: r.intake_id, error: r.last_error, at: r.updated_at ?? now() });}
     if (["retry_wait", "paused"].includes(r.state)) { const previous = stuck.get(r.intake_id); stuck.set(r.intake_id,{ intake_id: r.intake_id, state: r.state, attempt_count: Math.max(previous?.attempt_count ?? 0,r.attempt_count), last_error: r.last_error, since: [previous?.since, r.updated_at ?? now()].filter((value): value is Timestamp => !!value).sort((a, b) => String(a).localeCompare(String(b)))[0] }); }
    }
    const oldest = (state: string, field: "created_at" | "next_attempt_at") => list.filter(r => r.state === state).map(r => r[field]).filter((v): v is string => !!v).sort((a, b) => String(a).localeCompare(String(b)))[0] ?? null;
    return { ready: count("ready"), leased: count("leased"), retry_wait: count("retry_wait"), paused: count("paused"), processed: count("processed"), oldest_ready_at: oldest("ready","created_at"), oldest_retry_at: oldest("retry_wait","next_attempt_at"), worker_count: 0, active_leases: new Set(list.filter(r => r.state === "leased" && r.lease_expires_at && r.lease_expires_at > now()).map(r => r.lease_token)).size, stuck_intakes: [...stuck.values()].sort((a,b) => a.since.localeCompare(b.since)), recent_errors: [...errors.values()].sort((a,b) => a.at.localeCompare(b.at)).slice(-20) }; },
   async countNodes() { return (await rows("article")).length+(await rows("entity")).length; },
   async selectDreamBatch(kind: "entity" | "all" | "article", limit: number) { const entities = kind === "article" ? [] : await rows("entity"); const articles = kind === "entity" ? [] : await rows("article"); return [...entities, ...articles].sort((a,b) => (a.dream_age ?? 0)-(b.dream_age ?? 0)).slice(0,limit).map(node); },
   async incrementDreamAge(ids: ReadonlyArray<string>) { for (const id of ids) { const r = await get(id); if (r) {await merge(id,{dream_age: (r.dream_age ?? 0)+1});} } },
   async recordCitations(ids: ReadonlyArray<string>, at: string) {
    assertTimestamp(at);
    const citableNodeTables = new Set(["article", "entity", "intake_chunk"]);
    const records = [...new Set(ids)].map(id => {
     const split = id.indexOf(":");
     if (split < 1) {throw new InvalidInputError("Invalid citation ID");}
     return { id, kind: table(id.slice(0, split)) };
    });
    const edgeTables = records.some(({ kind }) => !nodeTables.has(kind)) ? new Set(await relationTables()) : new Set<string>();
    const targets = records.flatMap(({ id, kind }) => citableNodeTables.has(kind) || edgeTables.has(kind) ? [rid(id)] : []);
    if (!targets.length) {return 0;}
    return (await retryTransactionConflict(() => query("UPDATE $ids SET citation_count = (citation_count ?? 0) + 1, last_cited_at = IF (last_cited_at ?? \"\") < $at THEN $at ELSE last_cited_at END RETURN AFTER", { ids: targets, at }))).length;
   },
   async recordAccess(ids: ReadonlyArray<string>, at: string) {
    assertTimestamp(at);
    const occurredAt = new Date(at).toISOString();
    const trackedNodeTables = new Set(["article", "entity", "intake_chunk"]);
    const records = [...new Set(ids)].map(id => {
     const split = id.indexOf(":");
     if (split < 1) {throw new InvalidInputError("Invalid access ID");}
     return { id, kind: table(id.slice(0, split)) };
    });
    const edgeTables = records.some(({ kind }) => !nodeTables.has(kind)) ? new Set(await relationTables()) : new Set<string>();
    const targets = records.flatMap(({ id, kind }) => trackedNodeTables.has(kind) || edgeTables.has(kind) ? [rid(id)] : []);
    if (!targets.length) {return 0;}
    return (await retryTransactionConflict(() => query("UPDATE $ids SET access_count = (access_count ?? 0) + 1, last_accessed_at = IF (last_accessed_at ?? \"\") < $at THEN $at ELSE last_accessed_at END RETURN AFTER", { ids: targets, at: occurredAt }))).length;
   },
  };
 };
 const base = scope(db);
 type TransactionScope = typeof base;
 // Queue and dream writes run inside a transaction, so the scope carries more methods than StorageTransaction.
 const transact = async <T>(callback: (tx: TransactionScope) => Promise<T>): Promise<T> => { const tx = await db.beginTransaction(); try { const result = await callback(scope(tx)); await tx.commit(); return result; } catch (error) { await tx.cancel(); throw error; } };
 const queryDb = async (sql: string, vars: Vars = {}): Promise<Array<Row>> => plain((await db.query<[Array<Row>]>(sql, vars))[0] ?? []);
 const rowsDb = async (name: string): Promise<Array<Row>> => queryDb(`SELECT * FROM ${table(name)}`);
 const mergeDb = async (id: string, fields: Vars) => queryDb("UPDATE $id MERGE $fields RETURN AFTER", { id: rid(id), fields });
 const backfillLegacy = async () => {
  for (const name of ["article", "entity"]) { for (const row of await rowsDb(name)) { if (!row.freshness_at && row.created_at) { await mergeDb(row.id, { freshness_at: row.created_at }); } } }
  for (const row of await rowsDb("intake_chunk")) { if (!row.captured_at && row.created_at) { await mergeDb(row.id, { captured_at: row.created_at }); } }
  for (const name of ["references", "relates_to", "derived_from"]) { for (const row of await rowsDb(name)) { if (row.in && row.out && !row.freshness_at) {
   const endpoints = await Promise.all([queryDb("SELECT * FROM $id", { id: rid(row.in) }), queryDb("SELECT * FROM $id", { id: rid(row.out) })]);
   await mergeDb(row.id, { freshness_at: maxTimestamp(endpoints.map(rows => rows[0]?.freshness_at)) ?? now() });
  }}}
 };
 // Pre-upgrade articles carry only a whole-content vector. Give them child chunks so search reaches them.
 const backfillArticleChunks = async () => {
  for (const row of await rowsDb("article")) {
   const articleId = String(row.id);
   const owned = await queryDb("SELECT id FROM article_chunk WHERE article_id = $id", { id: articleId });
   if (owned.length) {continue;}
   const planned = planArticleChunks({ content: String(row.content ?? ""), summary: row.summary, source: row.source }, articleChunkChars);
   const vectors = await options.embedder.embedBatch(planned.map(part => part.embedText));
   const timestamp = new Date(now());
   for (const [index, part] of planned.entries()) {await queryDb("CREATE article_chunk CONTENT $fields RETURN AFTER", { fields: { article_id: articleId, chunk_index: index, total_chunks: planned.length, content: part.content, header: part.header, embedding: [...vectors[index]], created_at: timestamp, updated_at: timestamp } });}
  }
 };
 // Writes run inside one transaction; reads use the shared connection.
 return {
  ...base,
  withTransaction: transact,
  createNode: (input, context) => transact(tx => tx.createNode(input, context)),
  updateNodeFields: (id, fields, context) => transact(tx => tx.updateNodeFields(id, fields, context)),
  deleteNode: id => transact(tx => tx.deleteNode(id)),
  createEdge: (input, context) => transact(tx => tx.createEdge(input, context)),
  updateEdgeFields: (id, fields) => transact(tx => tx.updateEdgeFields(id, fields)),
  deleteEdge: id => transact(tx => tx.deleteEdge(id)),
  createIntakeChunks: (intakeId, chunks, idempotencyKey) => transact(tx => tx.createIntakeChunks(intakeId, chunks, idempotencyKey)),
  claimIntakeBatch: (workerId, maxChars, leaseSeconds) => transact(tx => tx.claimIntakeBatch(workerId, maxChars, leaseSeconds)),
  renewIntakeBatch: (leaseToken, leaseSeconds) => transact(tx => tx.renewIntakeBatch(leaseToken, leaseSeconds)),
  completeIntakeBatch: (leaseToken, articleIds) => transact(tx => tx.completeIntakeBatch(leaseToken, articleIds)),
  releaseIntakeBatch: (leaseToken, error, nextAttemptAt) => transact(tx => tx.releaseIntakeBatch(leaseToken, error, nextAttemptAt)),
  setIntakePaused: (intakeId, paused) => transact(tx => tx.setIntakePaused(intakeId, paused)),
  deleteIntake: intakeId => transact(tx => tx.deleteIntake(intakeId)),
  incrementDreamAge: nodeIds => transact(tx => tx.incrementDreamAge(nodeIds)),
  async init() {
   await db.connect(`surrealkv://${options.dbPath}`);
   await db.use({ namespace: "brain", database: "brain" });
   try { await db.query(schema); }
   catch (error) {
    if (!(error instanceof Error) || !error.message.includes("SEARCH")) {throw error;}
    await db.query(schema.replaceAll("SEARCH ANALYZER", "FULLTEXT ANALYZER"));
   }
   await migrateArticles(db);
   await db.query("DEFINE INDEX IF NOT EXISTS references_pair ON references FIELDS in, out UNIQUE");
   await db.query(vectorSchema(options.embeddingDimensions));
   await backfillLegacy();
   await backfillArticleChunks();
  },
  close: async () => { await db.close(); },
 } satisfies Storage & ArticleDirectoryStorage;
}
