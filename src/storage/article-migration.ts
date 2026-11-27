import { RecordId, Table } from "surrealdb";
import type { Surreal, SurrealTransaction } from "surrealdb";
import { isTimestamp, maxTimestamp } from "../core/timestamps.ts";

const oldTables = ["note", "note_chunk"];
const recordTables = new Set([...oldTables, "article", "article_chunk", "entity", "intake_chunk", "intake_key"]);

type DatabaseInfo = { tables: Record<string, string> };
type ChunkOwner = { id: RecordId; note_id: string; parent: RecordId; native_parent: string };
type RelationFields = {
  context?: string;
  count?: number;
  legacy?: boolean;
  citation_count?: number;
  access_count?: number;
  freshness_at?: string;
  last_cited_at?: string;
  last_accessed_at?: string;
};
type Relation = RelationFields & { id: RecordId; in: RecordId; out: RecordId };
type Endpoints = { from: RecordId; to: RecordId };
type RelationWrite = Endpoints & { target: RecordId | Table; fields: RelationFields };
type RelationUpdate = { id: RecordId; fields: RelationFields };

function renameRecordId(id: RecordId): RecordId {
  if (id.table.name === "note") {return new RecordId("article", id.id);}
  if (id.table.name === "note_chunk") {return new RecordId("article_chunk", id.id);}
  return id;
}

function relationFields({ id, in: _from, out: _to, ...fields }: Relation): RelationFields {
  return fields;
}

function isCanonicalReference(edge: Relation): boolean {
  return edge.id.table.name === "references" && edge.in.table.name === "article" && edge.out.table.name === "entity";
}

function isAuthoredReference(edge: Relation): boolean {
  return isCanonicalReference(edge) && edge.legacy !== true && (edge.count ?? 0) > 0;
}

function articleEntityPair(from: RecordId, to: RecordId): Endpoints | undefined {
  if (from.table.name === "article" && to.table.name === "entity") {return { from, to };}
  if (to.table.name === "article" && from.table.name === "entity") {return { from: to, to: from };}
  return undefined;
}

function referenceFields(rows: ReadonlyArray<Relation>, retained: Relation): RelationFields {
  const ordered = [retained, ...rows.filter(row => row !== retained)];
  const fields = ordered.reduceRight<RelationFields>((merged, row) => Object.assign(merged, relationFields(row)), {});
  const contexts = new Set(ordered.flatMap(row => row.context ? [row.context] : []));
  if (contexts.size) {fields.context = [...contexts].join("\n");}
  for (const key of ["citation_count", "access_count"] as const) {
    const values = ordered.flatMap(row => {
      const value = row[key];
      return typeof value === "number" ? [value] : [];
    });
    if (values.length) {fields[key] = values.reduce((sum, value) => sum + value, 0);}
  }
  for (const key of ["freshness_at", "last_cited_at", "last_accessed_at"] as const) {
    const timestamps = ordered.flatMap(row => {
      const value = row[key];
      return isTimestamp(value) ? [value] : [];
    });
    const latest = maxTimestamp(timestamps);
    if (latest) {fields[key] = latest;}
  }
  if (isAuthoredReference(retained)) {
    fields.count = retained.count;
    fields.legacy = retained.legacy;
  } else {
    fields.count = 1;
    fields.legacy = true;
  }
  return fields;
}

function planRelations(relations: ReadonlyArray<Relation>) {
  const deletes: Array<RecordId> = [];
  const writes: Array<RelationWrite> = [];
  const updates: Array<RelationUpdate> = [];
  const pairs = new Map<string, Endpoints & { rows: Array<Relation> }>();
  for (const edge of relations) {
    const from = renameRecordId(edge.in);
    const to = renameRecordId(edge.out);
    const pair = articleEntityPair(from, to);
    if (pair) {
      const key = JSON.stringify([String(pair.from), String(pair.to)]);
      const group = pairs.get(key) ?? { ...pair, rows: [] };
      group.rows.push(edge);
      pairs.set(key, group);
      continue;
    }
    const renamed = from !== edge.in || to !== edge.out;
    const open = edge.id.table.name === "references";
    if (renamed || open) {
      deletes.push(edge.id);
      writes.push({ from, to, target: open ? new Table("relates_to") : edge.id, fields: relationFields(edge) });
    }
  }
  for (const { from, to, rows } of pairs.values()) {
    const retained = rows.find(isAuthoredReference) ?? rows.find(isCanonicalReference)
      ?? rows.find(row => row.id.table.name === "references") ?? rows[0];
    const canonical = isCanonicalReference(retained);
    if (rows.length === 1 && canonical && (isAuthoredReference(retained) || (retained.count === 1 && retained.legacy === true))) {
      continue;
    }
    const fields = referenceFields(rows, retained);
    for (const edge of rows) {
      if (edge !== retained || !canonical) {deletes.push(edge.id);}
    }
    if (canonical) {
      updates.push({ id: retained.id, fields });
    } else {
      const target = retained.id.table.name === "references" ? retained.id : new Table("references");
      writes.push({ from, to, target, fields });
    }
  }
  return { deletes, writes, updates };
}

async function readRelations(tx: SurrealTransaction, names: ReadonlyArray<string>): Promise<Array<Relation>> {
  const relations: Array<Relation> = [];
  for (const name of names) {
    if (recordTables.has(name)) {continue;}
    const [rows] = await tx.query<[Array<Relation>]>(`
      SELECT * FROM $table
      WHERE type::is_record(in) AND type::is_record(out)
        AND ($is_reference_table OR record::tb(in) IN $types OR record::tb(out) IN $types)
        AND record::is_edge(id)
      ORDER BY id;
    `, { table: new Table(name), types: [...oldTables, "article"], is_reference_table: name === "references" });
    for (const row of rows) {relations.push(row);}
  }
  return relations;
}

async function checkDanglingIds(tx: SurrealTransaction, ids: ReadonlyArray<RecordId>): Promise<void> {
  const renamed = new Map<string, Endpoints>();
  for (const from of ids) {
    const to = renameRecordId(from);
    if (from !== to) {renamed.set(String(from), { from, to });}
  }
  await tx.query(`
    FOR $record IN $renamed {
      IF !record::exists($record.from) AND record::exists($record.to) {
        THROW string::concat('Dangling record ', <string>$record.from, ' would resolve to ', <string>$record.to);
      };
    };
  `, { renamed: [...renamed.values()] });
}

/** Move legacy graph data after the article schema is installed. The old tables mark pending work. */
export async function migrateArticles(db: Surreal): Promise<void> {
  const tx = await db.beginTransaction();
  try {
    const [{ tables }] = await tx.query<[DatabaseInfo]>("INFO FOR DB");
    const hasNotes = Object.hasOwn(tables, "note");
    const hasChunks = Object.hasOwn(tables, "note_chunk");
    if (!hasNotes && !hasChunks) {
      await tx.cancel();
      return;
    }

    const [owners] = hasChunks ? await tx.query<[Array<ChunkOwner>]>(`
      SELECT id, note_id, type::record(note_id) AS parent, <string>type::record(note_id) AS native_parent
      FROM note_chunk;
    `) : [[]];
    const chunks = owners.map(row => {
      if (row.parent.table.name !== "note" || (row.note_id !== String(row.parent) && row.note_id !== row.native_parent)) {
        throw new Error(`Invalid legacy parent ${row.note_id} on ${row.id}`);
      }
      return { id: row.id, article_id: String(renameRecordId(row.parent)) };
    });
    const relations = await readRelations(tx, Object.keys(tables));
    await checkDanglingIds(tx, [...owners.map(row => row.parent), ...relations.flatMap(row => [row.in, row.out])]);
    const plan = planRelations(relations);

    if (hasNotes) {
      await tx.query(`
        FOR $old IN (SELECT * FROM note) {
          LET $target = type::record('article', record::id($old.id));
          CREATE $target CONTENT object::extend($old, { id: $target }) RETURN NONE;
        };
      `);
    }
    await tx.query(`
      FOR $chunk IN $chunks {
        LET $old = SELECT * FROM ONLY $chunk.id;
        LET $target = type::record('article_chunk', record::id($chunk.id));
        CREATE $target CONTENT object::extend($old, { id: $target, note_id: NONE, article_id: $chunk.article_id }) RETURN NONE;
      };

      FOR $id IN $deletes {
        LET $neighbors = SELECT VALUE array::concat(<-?, ->?) FROM ONLY $id;
        IF array::any($neighbors, |$neighbor| record::is_edge($neighbor)) {
          THROW string::concat('Cannot move relation used as an endpoint: ', <string>$id);
        };
        DELETE $id RETURN NONE;
      };
      FOR $edge IN $writes {
        LET $from = $edge.from;
        LET $target = $edge.target;
        LET $to = $edge.to;
        RELATE $from->$target->$to CONTENT $edge.fields RETURN NONE;
      };
      FOR $edge IN $updates {
        UPDATE $edge.id MERGE $edge.fields RETURN NONE;
      };
      REMOVE TABLE IF EXISTS note_chunk;
      REMOVE TABLE IF EXISTS note;
    `, { chunks, ...plan });
    await tx.commit();
  } catch (error) {
    await tx.cancel().catch(() => undefined);
    throw error;
  }
}
