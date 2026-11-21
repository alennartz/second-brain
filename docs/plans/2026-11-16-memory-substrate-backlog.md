# Memory Substrate Backlog

Date: 2026-11-16
Status: item 1 implemented; items 2-6 remain backlog. Each item records intent, mechanics, code anchors, and open questions.

## Context

p-agents builds a persistent agent on pi-durable with second-brain as its memory substrate. The design target is "seamless infinite chat": one continuous conversational experience across indefinite wakes. A grounding packet assembler on the p-agents side composes, at every wake:

1. core facts (always visible)
2. recent episodes on the thread
3. selected notes for the wake's agenda
4. the thread's handoff note
5. a cross-thread digest

The remaining retrieval gaps are time-blind rankings, no supersession concept, and no general access signals. Rankings use RRF over BM25 and cosine; `freshness_at` is not a ranking input. Corrections coexist as equals, dream deduplication deletes losers, and `updateNodeFields` overwrites in place. Item 1 now persists recall citations as the first importance signal. Item 3 will add counters for direct reads and other access paths.

The six items below close those gaps. Field references: Zep bi-temporal invalidation, MIRIX tier taxonomy with a verbatim knowledge vault, ReCAP importance accumulation, and the 2026 survey's five memory operations (store, retrieve, update, compress, forget). Second-brain has the first two only. This backlog adds update and forget, and the signals that make selection deliberate.

Second-brain serves a second consumer at the same time. The Flutter mobile app and the Go client reach the same substrate through the HTTP boundary: `/ingest`, `/recall`, `/search`, `/graph/:record_id`, `/graph/refresh` (src/http/server.ts:29-60). Both use cases must coexist gracefully; see Dual consumers below.

Two field patterns frame every item. Retrieval is a pipeline, not a query: run several cheap high-recall searches in parallel, apply one precision stage, then construct the prompt. One ranking function never serves all memory types. And scoring compounds: Generative Agents retrieve by recency × importance × relevance, with recency as exponential decay, importance as a small model rating, and relevance as similarity. Second-brain's dream cycle descends from that lineage's reflection step, and items 2 and 3 supply the two missing score inputs.

## Design principles

Every item obeys these constraints.

1. Structural over voluntary. No load-bearing memory behavior depends on a calling agent's discretion. Capture is dumb. Judgment lives in the pipeline or in explicit tool parameters.
2. The tool layer stays judgment-free. Calling agents pass judgment as optional parameters. Background pipeline agents remain the backbone of judgment.
3. Concurrent writers stay safe because they only capture. The pipeline reconciles. A feature that breaks this property is wrongly designed.
4. Mechanical first. Where a feature splits into mechanics and judgment, ship the mechanics. Judgment arrives as optional tool parameters or background phases, never inline in a tool call.

## Dual consumers

This backlog serves two consumers that must coexist. p-agents assembles grounding packets through the pi-package tools. The Flutter mobile app and the Go client reach the same substrate through HTTP. Three rules keep them graceful.

1. Land every selection feature in storage first. Then grow a tool parameter for p-agents and an HTTP contract surface for the clients. The substrate stays shared, the surfaces differ.
2. Count both consumers. Reads that arrive only through HTTP must feed the same counters as tool reads, or mobile usage stays invisible to selection.
3. Judgment stays server-side for HTTP callers. Mobile clients cannot pass judgment parameters, so defaults live in the HTTP contracts and the pipeline owns the rest. The recall workflow answering with citations is already the mobile analog of packet assembly; tiers and counters are the missing pieces.

---

## 1. Persist recall citations

Status: implemented. Effort: small to medium. First importance signal.

### Why

The assembler ranks candidates partly by importance. The recall workflow already collects the needed evidence: `answerRecall` validates citation IDs against the session's read-tool results (src/workflows/workflows.ts:166-222). Server recall then discarded those IDs. Direct Pi sessions expose raw tools but have no structured answer submission.

### Mechanics vs judgment

Storage writes `citation_count` and `last_cited_at` on notes, entities, edges, and document chunks. It counts each unique ID once per server answer or Pi turn. An edge citation does not count its endpoint nodes. Processed document chunks count when cited through `memory_get_evidence`.

Server recall keeps its existing read-result validation. HTTP `/recall` uses the same service and counters. Direct Pi sessions get a `memory_cite` tool. Its citations are agent-declared and are not checked against that session's read history. Both paths write best-effort. Merges sum counters into survivors and preserve the latest citation time. Raw reads that the agent does not submit remain for item 3.

### Code anchors

- src/workflows/workflows.ts (server citation collection and validation)
- src/http/contracts.ts (recall citation persistence and live evidence)
- src/storage/storage.ts and src/storage/embedded.ts (citation mutation and counter fields)
- src/storage/schema.ts and src/core/types.ts (counter persistence and projections)
- src/application/composition.ts (HTTP field mapping and storage wiring)
- packages/pi-second-brain/extensions/memory-cite.ts and lib/citation-turn.ts (raw-Pi declarations and per-turn deduplication)
- packages/pi-second-brain/lib/graph.ts and lib/schemas.ts (tool surface and output contracts)

### Boundary

Server citations must come from successful reads in that recall run. Raw-Pi citations rely on the agent to submit supported IDs. Treat both as usage signals, not audit records.

## 2. Recency-fused retrieval

Effort: small to medium. All inputs exist. One fusion chokepoint to extend.

### Why

The assembler selects recent episodes and agenda-relevant notes. Today every search orders by score only: BM25 `search::score(1)` or cosine, then reciprocal rank fusion. `freshness_at` sits on every node and edge (propagated from chunk `captured_at`, src/workflows/workflows.ts:137) and no query reads it as a ranking input. Time-blind rankings return stale records as equals.

### Mechanics vs judgment

All mechanics. Extend the fusion chokepoints:

- App-side: add a recency term to `rankCandidates` (src/storage/embedded.ts:27-31), which fuses the note and entity lists and the intake-chunk results. Score = RRF contribution + a bounded freshness boost from `freshness_at`.
- Notes: the in-DB `search::rrf` path (`searchNoteHybrid`, embedded.ts) groups by `note_id` with `math::max(rrf_score)`. Adjust the fused note score after grouping, or run a parallel freshness-sorted list and fuse it in `rankCandidates`.
- Opt-in, not replacement: expose the boost as a parameter on `searchCandidates` and `memory_search`, default off, so pure-similarity consumers keep current behavior. `find_similar` and the dream phases must not change ranking.

### Code anchors

- src/storage/embedded.ts:27-31 (`rankCandidates`), `search` (state filter and per-table lists), `searchNoteHybrid` and `searchNoteLegacy`, `searchEntity`, `searchCandidates` (final fusion)
- src/core/types.ts (`MemorySearchResult`, add a search options shape)
- packages/pi-second-brain/lib/schemas.ts and extensions/memory-search.ts (parameter surface)
- src/http contracts if the boost reaches the HTTP search route

### Open questions

- Decay shape and half-life for the freshness term.
- Interaction with `dream_age`: it is a pipeline staleness counter, not a retrieval signal. Exclude it from ranking.
- Does the boost apply to the `unprocessed` intake-chunk results in the same call?
- Boost-after-fusion versus a third fused list (freshness-sorted). Boost is simpler; a third list treats recency as a first-class rank.
- HTTP surfacing is a requirement, not an option: mobile search runs through `/search` (src/http/server.ts:54) and clients cannot pass tool parameters. Add a recency parameter to the search contract or fix a default there. Keep the response shape stable for existing clients.
- Reranker ladder beyond fusion: MMR for diversity, mention-frequency boost (consumes item 3 counters), node-distance locality, cross-encoder scoring. Zep runs RRF, MMR, mention frequency, node distance, and cross-encoders as a cost and quality spread. Ship the freshness boost first and treat the ladder as later precision options.
- Graph diffusion as a future candidate generator: breadth-first search seeded from recent episodes (Zep) or Personalized PageRank from matched entities (HippoRAG) adds multi-hop reach that lexical and vector lists miss. `memory_explore` is the shallow version that exists today.

## 3. Usage and access counters as a general mechanism

Effort: medium. Storage design is small. Caller wiring is incremental.

### Why

Item 1 counts explicit citations from server recall and raw-Pi `memory_cite` declarations. It does not count reads that an agent does not submit. Item 3 adds separate access signals: access counts, mention frequency, and last-accessed time. ReCAP-style importance accumulation reads these fields. Mention frequency doubles as a retrieval input: Zep reranks by it, boosting records the conversation keeps touching. Generative Agents rate importance with a model, but the cheap versions come first: counts need no model calls. Direct-tool callers also read nodes: the pi package extensions and the p-agents bridge. Design the storage fields once, wire callers incrementally.

### Mechanics vs judgment

All mechanics in second-brain. Add `access_count` and `last_accessed_at`, separate from Item 1's citation fields, plus one mutation: `recordAccess(ids, kind, at)`. Callers:

- memory_get_node and memory_explore reads at the bridge level
- direct reads through the pi package tools
- HTTP `/search`, graph lookup, and refresh results

Deciding what the counts mean for selection is assembler policy on the p-agents side. Second-brain stores and increments, it does not score.

### Code anchors

- src/storage/storage.ts (interface), src/storage/embedded.ts (implementation), src/core/types.ts (record fields)
- packages/pi-second-brain/lib/graph.ts (bridge-level increments on read paths)
- packages/pi-second-brain/extensions/memory-get-node.ts, memory-explore.ts (pass-through)
- src/application/composition.ts (graph wire projections must carry the new fields, see the node/edge projections at :30-35)

### Open questions

- Which reads count: get_node only, explore traversals, find_similar results, HTTP graph refresh and `/search` hits? Mobile usage arrives only through HTTP, so if those reads stay uncounted, the mobile use case generates no importance signal.
- Write amplification: every read becomes a write. Batch increments, defer them, or accept the cost at current scale?
- One access counter per record or separate counters per channel (direct read, search exposure, graph refresh, API read)?
- Do the counters join `dream_age` as pipeline-visible state, or stay retrieval-only?
- A later, model-rated importance field (Generative Agents rates 1 to 10) alongside raw counts, written by a background phase? Counts first, rating only if counts underperform.

## 4. Supersession

Effort: large. The correctness gap, and the only item requiring schema work before mechanics.

### Why

Corrections must supersede, not coexist. Today nothing in storage records replacement: no invalidation concept exists anywhere, dream deduplication merges and deletes, and `updateNodeFields` overwrites content in place. Correction policy lives in prompts only ("prefer newer supported corrections", packages/pi-second-brain/skills/memory/ingest.md:46-47, deduplicate.md:24). The assembler's core-facts slot must present the current view, with history queryable on demand. The field argument is sharp: append-only stores make the agent guess which fact is current, and the 2026 survey names that coexistence the most common production failure. Invalidation beats deletion and beats append-only. Zep sets `t_invalid` on contradicted edges and keeps history with exact bounds.

### Mechanics vs judgment

Mechanics first, and schema work gates them:

- Edges carry no `created_at` or `updated_at` today. The edge tables define only `freshness_at` and `dream_age` (src/storage/schema.ts:27-35), and the storage mapper emits only id, from, to, edgeType, context, freshnessAt (src/storage/embedded.ts:19). Add the timestamps before building validity on edges.
- A `superseded_by` edge type, or Zep-style validity fields (`t_valid`, `t_invalid`) on nodes and edges.
- Query-time exclusion: current-view searches filter superseded records. History stays queryable through an explicit include flag. All search paths get the filter where they already apply the processed-state filter.
- The dream deduplication phase writes supersession records instead of deleting merged losers.

Judgment: an optional `supersedes: [ids]` parameter on `memory_store_node` and `memory_store_edge`, as a calling-agent hint. Implicit detection stays with the ingest agent, which already reconciles existing knowledge on replay (src/workflows/prompts.ts:1), and with the dedup phase, formalized over time. Concurrent capture writers never decide supersession, so principle 3 holds.

### Code anchors

- src/storage/schema.ts (edge timestamps, validity fields, superseded_by table)
- src/storage/embedded.ts (createEdge, updateEdgeFields, the `edge()` mapper, state filters in `search` and `searchNoteHybrid`)
- src/core/types.ts (EdgeRecord, NodeRecord validity exposure)
- packages/pi-second-brain/lib/schemas.ts and extensions/memory-store-node.ts, memory-store-edge.ts (supersedes parameter)
- src/workflows/workflows.ts (dedup phase writes supersession instead of delete)
- src/application/composition.ts (wire projections carry validity)

### Open questions

- Edge type versus validity fields. An edge type reuses the relation machinery. Validity fields attach time ranges directly to records and match Zep's model more closely.
- Transitive exclusion: if A is superseded by B and B by C, a current-view query must return C only. Resolve chains at write time or at query time?
- Distinct concerns: deduplication resolves duplicates, supersession resolves contradictions. Confirm the dedup phase keeps its merge behavior for duplicates and gains supersession writes only for contradictions.
- What "current view" means for an edge whose endpoint note is corrected but whose claim still holds.
- Migration: existing contradictory records have no supersession history. Leave them, or let a background phase backfill?
- Validity time base: Zep's `t_valid` describes event time, when the fact held in the world. Second-brain's `captured_at` is recording time, not event time (glossary.md, capture time). Decide whether validity bounds describe capture time or wait for a future event-time field.

## 5. Tier separation (core, procedural, verbatim)

Effort: medium. Verbatim exists structurally. The work is a field, filters, and defaults.

### Why

MIRIX's tier taxonomy maps directly onto packet slots. Core is the always-visible slot. Procedural is task-similarity retrieval, a different ranking logic from fact-similarity. Verbatim is raw provenance. The assembler needs stable, queryable tier membership instead of ad-hoc conventions on the calling side. The split itself is the field's load-bearing decision: every serious system keeps raw experience separate from distilled meaning, and second-brain already has that shape, intake chunks as the episodic tier with evidence back-references, notes and entities as the semantic tier. Tiers extend the split, they do not rework it. The verbatim rationale is paraphrase destruction: addresses, keys, and identifiers are only correct when stored and returned exactly, so they need an immutable vault (MIRIX's Knowledge Vault).

### Mechanics vs judgment

Mechanics:

- A `tier` field on nodes. Tables are schemaless, so the field needs a DEFINE for typing plus filters in the search paths.
- Tier-scoped filter parameters through `searchCandidates`, `searchNote`, `searchEntity`, and `memory_search`.
- Tool schema defaults. Defaults differ by tool: edge stores default to the semantic tier, and p-agents handoff writes default to the episodic tier. Defaults live in tool schemas or the bridge, which is mechanical.
- Verbatim needs no new storage. Processed intake chunks are already retained forever with `state = 'processed'`, excluded from hybrid search by the state filter in `search` (src/storage/embedded.ts), and fetchable by ID through `memory_get_evidence`. Expose that surface as the verbatim tier with filters.

Judgment: classification. A calling agent passes an optional `tier` parameter at store time, or the distill phase assigns and promotes tiers in the background. Neither is load-bearing for capture, so principle 1 holds.

### Code anchors

- src/storage/schema.ts (tier field), src/storage/embedded.ts (search filters, createNode/updateNodeFields defaults)
- src/core/types.ts (NodeFields)
- packages/pi-second-brain/lib/schemas.ts, extensions/memory-store-node.ts, memory-search.ts
- src/http contracts for tier filters
- packages/pi-second-brain/skills/memory/*.md (guidance updates)

### Open questions

- Fixed vocabulary (core, procedural, verbatim, episodic) or an open field? A fixed vocabulary keeps filters simple.
- Does tier apply to edges, or nodes only?
- Default tier for records with no tier set: searchable as today, or excluded from core views?
- Migration for existing records: leave unclassified, or run a one-time background classification phase?
- Interaction with item 6: do community summaries default to core?
- The mobile analog of core: pinned or featured records in the Flutter Explore workspace, served by a tier filter on `/search` and `/graph/:record_id`?

## 6. Communities

Effort: large. Latest polish. Detection is mechanical, labeling is a new dream phase.

### Why

The cross-thread digest needs cluster-level handles: "what is this group of records about". Node-level search cannot answer that. Label propagation over the relation tables gives the assembler stable group memberships, and a summarization phase gives each group a name and description. This is the reflection lineage in full: Generative Agents abstract upward once accumulated importance crosses a threshold, and the dream cycle is second-brain's descendant of that step.

### Mechanics vs judgment

Mechanics: detection runs in code. Label propagation or a Leiden-style pass over the relation tables. The precedent exists: `findUnlinkedCooccurrenceCandidates` (src/storage/embedded.ts) computes graph-derived candidates in plain code over `allEdges`. Store communities as entities with membership edges, recomputed incrementally in the dream cycle.

Judgment: labeling and summarization. A fourth dream phase follows the existing closed-loadout pattern exactly (phase runner at src/workflows/workflows.ts:235-251): a payload of subgraph nodes, a closed tool loadout of read tools plus store and update, structured result collection. The phase writes labels and descriptions onto community entities.

### Code anchors

- src/storage/embedded.ts (adjacency access, community detection, `findUnlinkedCooccurrenceCandidates` as the pattern)
- src/storage/storage.ts (interface additions)
- src/workflows/dream-scheduler.ts (phase ordering: distill, deduplicate, connect, summarize)
- src/workflows/workflows.ts (createDreamWorkflow, new phase), src/workflows/prompts.ts (summarize prompt)
- packages/pi-second-brain skills (a summarize.md guidance file, following connect.md)

### Open questions

- Algorithm and parameters: label propagation is cheap and stable enough; Leiden gives better structure at higher cost.
- Recompute cadence: every dream cycle, or every N cycles?
- Community granularity: how large before a cluster is meaningless for a digest?
- Identity stability: the assembler references communities across wakes, so community IDs must survive recomputes. Key communities by stable members or by a deterministic pass order.
- Do communities participate in tier core for the digest slot?
- Do `/graph/refresh` or `/graph/:record_id` return community groupings, so the mobile graph workspace can navigate by cluster?

---

## Effort ordering

The list order above is the ship order, lowest-hanging first:

1. Persist recall citations (complete)
2. Recency-fused retrieval (small to medium)
3. Usage and access counters (medium, incremental wiring)
4. Supersession (large, schema work gates mechanics)
5. Tier separation (medium, reuses the verbatim surface)
6. Communities (large, new background phase)

Items 1 through 3 are pure mechanics. Items 1 and 3 share the counter fields but record different events. Item 4 and item 5 both touch search filters and tool schemas, so sequence 4 before 5 or land their filter plumbing together. Item 6 depends on nothing above and can proceed in parallel, but it inherits value from items 1 through 3 because importance signals make community selection meaningful.

## Further reading

Full ontology report behind this backlog: `docs/memory-ontologies-research.html` (copied from `/tmp/memory-ontologies/index.html`, 2026-11). Sections 2 to 4 carry the system families, the retrieval toolbox, and the six ontology decisions with reasoning.
