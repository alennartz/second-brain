# Second Brain Glossary

Second Brain stores, retrieves, and refines knowledge for humans and agents.

## Language

### Mobile client

**Brain profile**:
A named server connection with its own address, optional Access credentials, and locally stored captures, answers, and workspace.
_Avoid_: server config, server settings, connection

**Capture outbox**:
The per-profile local queue of captures the server has not accepted yet.
_Avoid_: pending draft, failed draft

**Answer snapshot**:
A stored copy of one question, its answer, and the evidence shown with it. Repeatable without the server.
_Avoid_: answer cache, consultation record

**Graph workspace**:
The per-profile set of loaded graph nodes and connections that survives app restarts until cleared.
_Avoid_: exploration graph, map cache

**Intake document**:
A logical source submission represented by an ordered set of document chunks while the ingestion pipeline processes it.
_Avoid_: queue item, ingest job, unprocessed document

**Document chunk**:
An ordered segment of an intake document, stored and indexed for hybrid search until processed. Processed chunks stay stored as raw provenance and leave hybrid search.
_Avoid_: staging chunk, unprocessed note

**Note chunk**:
An ordered segment of note content that carries its own embedding vector, so long notes stay searchable by their parts. Each chunk embeds with a context header naming the note summary and source.
_Avoid_: note slice, note fragment, child note

**Capture time**:
The client-supplied RFC 3339 time, including its numeric UTC offset, when a user records an intake document. It describes recording time, not the event described by the document.
_Avoid_: event time, created time, updated time

**Freshness time**:
The timestamp used as a recency signal for information represented by a graph node or edge. It normally comes from the latest capture time, with lifecycle creation time as a fallback for legacy and direct records.
_Avoid_: updated time, last modified time, event time

**Intake staging**:
The synchronous operation that chunks, embeds, and stores source text before returning the stored chunk count.
_Avoid_: ingest job, completed ingestion

**Ingestion pipeline**:
The background worker system that claims document chunks, assembles processing batches, and runs the ingest agent.
_Avoid_: ingest job

**Unprocessed evidence**:
Document chunks that remain searchable before graph organization and appear separately from graph nodes and edges.
_Avoid_: unprocessed note, unprocessed document

**Note evidence**:
The document chunk IDs a note was organized from. The pipeline records them on the notes a clean batch created or updated, and `memory_get_evidence` fetches the chunks.
_Avoid_: source chunks, provenance list

**Recall citation**:
A memory record ID an agent declares as support for an answer. Server recall validates IDs against reads from that run. Raw Pi citations remain agent-declared.
_Avoid_: search hit, record access

**Record access**:
A successful explicit fetch of a node, edge, or document chunk. It updates access counters separately from citation declarations. Search, exploration, and similar results do not count.
_Avoid_: citation, search exposure

**Embedded edge**:
The reduced form of one edge carried inside a node record: its edge ID, the far endpoint as `other`, and the edge type. Inbound and outbound lists hold them, so a node read shows its relationships without a second call.
_Avoid_: inlined relationship, edge stub

**Distillation**:
The dream phase that reads notes, creates entities the notes identify, and links notes to entities with references edges. It runs before deduplication and connection in a dream cycle.
_Avoid_: entity extraction pass, second ingestion

**Pipeline snapshot**:
An aggregate view of queue counts, worker activity, and recent intake errors.
_Avoid_: job status

**Processing batch**:
The contiguous document chunks packed into one ingest-agent call.
_Avoid_: ingestion increment, chunk batch

## Relationships

- A **Brain profile** owns one **Capture outbox**, one answer history, and one **Graph workspace**.
- **Intake staging** creates one or more **document chunks** for an **intake document** and returns after they are searchable.
- A **document chunk** belongs to exactly one **intake document**.
- An **intake document** has one **capture time**, copied to each of its **document chunks**.
- The **ingestion pipeline** packs eligible **document chunks** into one **processing batch**.
- A **document chunk** is **unprocessed evidence** until the pipeline acknowledges a clean processing batch, then becomes a processed chunk retained for provenance.
- Clean acknowledgement marks a **processing batch's** chunks processed and records their IDs as **note evidence** on the notes the batch touched.
- **Distillation** selects notes with the oldest dream age and may consult their **note evidence**.
- A successful explicit fetch increments each returned record's access counter once.
- A node read carries one **embedded edge** per incident relationship, grouped by direction.
- An **Answer snapshot** records graph record IDs, but does not depend on them to display its evidence.
