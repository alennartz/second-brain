# Extraction recovery and chunk retention

Design directions from the muse-glimmer benchmarking session (2026-11-02 to
2026-11-03, experiment 16 and follow-ups). Problem, evidence, and options for
a future redesign. Nothing here is implemented yet.

## Problem statement

Extraction happens exactly once per document chunk, at ingest, with no
verification and no recovery path. After a clean processing batch the pipeline
deletes the chunks, so the only surviving representation of captured knowledge
is whatever the ingest agent wrote in that single pass. Extraction misses are
therefore permanent, silent, and unmeasurable after the fact.

## Evidence (experiment 16, muse-glimmer:low)

- Ingest created 101 entities but skipped mission/artifact hubs (Apollo 11,
  Apollo 1, Sistine Chapel, Gemini 8, Marshall, Lunar Module, School of
  Athens, Donatello) while creating the people around them. Facts survive
  only inside entity descriptions and agent-written notes.
- Run-to-run extraction differs at the model's recommended sampling settings
  (temp 1.0): attempt 1 created Apollo 11 and Sistine Chapel, attempt 2 did
  not. Variance at the source is a given, not a bug to tune away.
- Relationship scores: space 9/22 → 10/22, renaissance 11/19, cross-domain
  1/1. Most failures trace to entities that were never extracted.
- A dream cycle was a silent no-op for a reason unrelated to this document
  (developer-role messages dropped by the muse-glimmer chat template; fixed
  with `supportsDeveloperRole: false` in the model compat). With the fix, the
  dream's connect phase added 7 edges between existing nodes (graph 41 → 45)
  and flipped one assertion. Dream connects what exists; it cannot recover
  what extraction never created.

## Terminology (canonical, see glossary.md)

- **Document chunk**: staged, embedded, searchable source text. "Unprocessed
  evidence" while pending; deleted on clean acknowledgement today.
- **Graph note**: a `note` record the ingest agent itself writes via
  memory_store_node — the model's compressed representation of source content.
- Do not conflate the two. The repair designs below must name their source
  layer explicitly: chunks are full-fidelity source text; notes are the
  agent's own compression.

## Current seam (code refs)

- `src/workflows/intake-pipeline.ts:180` — deleteIntakeBatch on clean ack.
- `src/storage/embedded.ts:60-64` — idempotency fingerprint includes
  captured_at; replays with different metadata return 409.
- `src/workflows/dream-scheduler.ts:44` — two phases per cycle:
  ("entity", deduplication) and ("all", connection). The connection batch
  includes graph notes, but its closed tool set has no memory_store_node.
- `src/workflows/prompts.ts` — dream phase prompts; delivered correctly since
  the developer-role fix.
- Recall already surfaces chunks as `unprocessed` evidence next to graph
  nodes/edges — the system knows where source text still matters.

## Design directions

### 1. Retain chunks as a durable source-evidence layer (leading candidate)

Chunks transition on clean ack from "unprocessed evidence" to retained,
processed, still-searchable source evidence instead of deletion.

- Gives every later mechanism a full-fidelity source: re-extraction, recall
  grounding in original text, audit, undo.
- Dissolves the notes-vs-chunks confusion: chunks are sources, notes are
  agent claims, entities are organized knowledge.
- Costs: storage growth (chunk text; the embedding already exists for
  search) and a privacy decision — full capture text persists server-side.
- Requires glossary work: "unprocessed evidence" splits into a chunk
  lifecycle (unprocessed → processed, retained). Search and recall treat
  both states as citable evidence.
- Needs a decision record (storage, privacy, ingest/dream seam).

### 2. Conditional retention (rejected)

Delete "covered" chunks, keep thin ones. Coverage is unmeasurable at
extraction time: the Apollo 11 facts lived in a chunk that looked covered
(it produced Saturn V plus three crew entities). Heuristic retention
silently re-creates the same loss.

### 3. Dream repair phase

A third dream phase with memory_store_node + memory_store_edge in its
loadout, fed retained chunks (or zero-linked graph notes as a cheaper first
step) whose processing produced thin coverage.

- Reuses the scheduler, batching, and prompt delivery that now works.
- Must keep the closed-set discipline: a fixed tool set per phase,
  find-before-create, and the dedup phase ordered first so naming
  collisions reconcile next cycle.
- Softens the "dream never writes nodes" invariant. The invariant to keep is
  narrower: dream writes only what evidence in its batch supports.
- Needs a decision record; also a coverage query or per-chunk coverage field
  to select repair targets.

### 4. Ingest verify pass

A second session per processing batch that reviews the note against created
entities with write tools. Catches misses at birth but roughly doubles ingest
cost and samples the same model distribution twice. Not preferred over 1+3.

### 5. Ingest prompt nudge (cheap, compatible with 1+3)

A guidance line at ingest to create entities for named missions, artworks,
programs, and organizations. Prompt-side only; do not change sampling
settings — temp 1.0 stays as the model recommends for thinking models.

## Deliberately out of scope

- Lowering sampling temperature below model-recommended values.
- Letting the dream dedup/connect phases write new nodes (fixed tool sets
  stay; recovery belongs to a dedicated phase).

## When picked up

1. Decision record: chunk retention + the evidence-layer lifecycle split.
2. Glossary: chunk lifecycle terms; retire the transient-only reading of
   "unprocessed evidence".
3. Design the repair phase tool set and its batch selection signal.
4. Experiment 17: same harness (`experiments/run16.ts`, parameterized name),
   ingest prompt nudge A/B, then repair phase once retention lands.

## State left behind (2026-11-03)

- Experiment container `exp16-server` removed; prod service paused.
- Four extra dream cycles were launched after the first post-dream
  measurement (cycle 1 complete in ~8 min; log:
  `experiments/data/16-muse-glimmer-low/dream-cycles.log`). To measure their
  effect once they finish: archive the current artifacts, reset
  `state.json` to the minimal resume form, run
  `node experiments/run16.ts`, and diff `graph.json` connection counts and
  assertion outcomes against the 45-connection post-dream baseline.
- Artifacts: `experiments/data/16-muse-glimmer-low/` (top level = post-dream
  measurement; `attempt1/`, `attempt2/`, `attempt3-predream/` = earlier
  passes). Journal entries in `experiments/JOURNAL.md`.
