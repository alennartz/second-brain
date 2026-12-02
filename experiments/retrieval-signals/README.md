# Synthetic recall benchmark

**Question:** Given the same article candidates, does a use of freshness or usage history put the right source nearer the top? Each question names an information need. The answer key names acceptable sources and specific tempting wrong sources. No model judges the answers.

## Run it

From the repository root, replay the included hybrid capture. These scoring commands need Bun, but no model, server, database, or credentials:

```sh
bun experiments/retrieval-signals/run.ts score experiments/retrieval-signals/hybrid.json dev
bun experiments/retrieval-signals/run.ts score experiments/retrieval-signals/hybrid.json holdout --json > /tmp/holdout.json
```

To test a change in retrieval, generate a new capture. Use a new filename. Capture refuses to overwrite a result.

```sh
bun experiments/retrieval-signals/run.ts capture hybrid /tmp/brain-hybrid-v2.json
bun experiments/retrieval-signals/run.ts capture lexical /tmp/brain-bm25.json
bun experiments/retrieval-signals/run.ts score /tmp/brain-bm25.json dev
```

`hybrid` builds a disposable SurrealDB index with the repository’s local Granite ONNX embedder. First use downloads model files if the cache is empty. It calls the real `storage.searchCandidates(text, 12)` and maps generated record IDs to stable fixture IDs. `lexical` runs SQLite FTS5 BM25 with stemming. It is a different first-stage retriever, not SurrealDB’s lexical subscore. Neither path reads or writes a user’s brain. Use the same capture for policy comparisons: ties and approximate vector retrieval can change across index builds.

The [cheap-agent sequence pilot](sequences/README.md) starts with empty histories and records actual reads and citations across corrections, follow-ups, and abstentions.

## Independent confirmation

The [experiment ledger](EXPERIMENTS.md) records four follow-up trials and a blind, 15-topic confirmation. Neither the selection winner nor the original query-gated policy improved target ranking on the new panel. Keep production ordering unchanged. The results below describe only the original synthetic corpus.

## Reference result

The frozen hybrid capture contains 72 articles and 50 queries. Development has 3 topics and 12 queries. Holdout has 9 other topics and 38 queries. Every holdout answer reached the candidate pool. The table reports questions with the correct article at rank one.

| Hybrid holdout | Baseline | Bounded, query-gated boost |
|---|---:|---:|
| Current decision | 6/9 | 7/9 |
| Previously cited source | 3/9 | 9/9 |
| Resume reading | 4/9 | 5/9 |
| Content and historical controls | 11/11 | 11/11 |

On the 27 target questions, MRR@5 rose from **0.735 to 0.883**. The topic-paired gain was **+0.148** (95% interval **+0.111 to +0.167**). Eight answers improved, none fell, and no new trap reached rank one. Six gains came from source reuse. The individual intervals for current and resume include zero. The lexical capture also improved on target MRR@5, from 0.811 to 0.890.

Two failures qualify this result. Sorting by the selected signal first **reduced** target MRR@5 to **0.637** on the hybrid capture. Even a bounded but unconditional freshness boost broke `q501`: a one-day-old fundraising trailer displaced the signed festival curtain cue. Freshness helped on one current-state question and hurt on another, for no net gain on that slice. Test bounded citation boosts for explicit source reuse first. These data do not support a default recency boost.

## What gets tested

Every topic belongs to one split, but **every query searches the entire corpus**. Unrelated topics compete for the same 12 candidate slots. `dataset.ts` freezes content, usage history, questions, gold IDs, and traps. Days are ages before 2026-01-01 12:00 UTC. Zero days means recent. An omitted counter means no observed use. All policies see the same frozen features, joined to the captured article IDs. No replay increments a counter.

| Slice | Desired source | Failure the benchmark exposes |
|---|---|---|
| Current | Evidence for the decision in force | Old but often-cited instructions, or a newer draft mistaken for a decision |
| Reuse | The source used to support earlier work | A similar or generally popular document that the work did not use |
| Resume | A previously read document that fits the question | An incidental refresh mistaken for intentional reading |
| Control | A content-specific, historical, or timeless answer | A boost displaces a better answer with an old or empty usage history |

`policies.ts` accepts only query text and ranked candidates. It never receives a topic, slice, split, or answer key. `baseline` preserves capture order. Five unconditional ablations isolate freshness, citation frequency, last citation, access frequency, and last access. `gated` selects one signal from words in the query, or none. It is a deliberately simple router, not an oracle. `gated-signal-first` uses the same router but sorts the entire candidate pool by the signal. This separates *when to boost* from *how hard to boost*.

For bounded mixing, the score is `-zero_based_rank + 2.5 * feature`. Counts saturate at 15 events. Age decays by half every 45 days for capture freshness, 30 for citations, and 7 for accesses. Missing usage earns zero bonus. These are experimental settings, not calibrated production weights. Change them or add a policy, then replay the same pool. To add a first-stage retriever, capture its ordered IDs per query in the same `Pool` format. Do not prefilter by topic or use judgments to generate candidates.

## How to read a result

* **Pool recall** is the fraction of gold IDs in the first 12 candidates. If it is zero for a query, no reranker can help. Compare retrieval techniques here first.
* **MRR@5** gives the first gold article credit of 1, 1/2, …, 1/5. No gold in the top five earns zero. **Top1** and **Trap1** count questions, not documents.
* **Wins/losses** compare each question’s reciprocal rank with its baseline on the same capture. `--json` includes the actual result IDs, base and new ranks (0 means absent), and newly promoted traps. Inspect losses even when the mean rises.
* **Target** pools current, reuse, and resume queries. The paired delta weights topics equally. The 95% percentile interval uses 3,000 bootstrap samples of whole topics with a fixed seed. Related questions within a topic stay together. Small slices and hand-authored topics limit what these intervals mean.

**Primary comparison:** bounded `gated` versus `baseline` on the hybrid holdout. Count it as a pass only when the target interval excludes zero on the positive side, no new labeled trap reaches rank one, and no control loses MRR@5. Other policies and slices are diagnostics, not extra chances to declare a win. Tune on `dev`. After using holdout failures to redesign a policy, freeze new topics for confirmation. A pass is evidence on these scenarios, not proof of a production benefit.

This benchmark tests article ranking, not answer generation, graph traversal, temporal validity, or abstention. No hit on an unlabeled distractor earns a reward. It does not count as a named trap either. Freshness cannot prove a draft took effect. Shared access counters cannot identify a user. Check any promising policy against independent real recall judgments before changing defaults.
