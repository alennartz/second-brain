# Article retrieval experiments

## Protocol (fixed before trials)

**Goal:** improve source rank using existing metadata, without burying factual answers, promoting a new known wrong answer, or adding a model call. Production search order at `04dfec1` is the original reference. The earlier `gated` policy is a published comparator, not production. This campaign changes a benchmark policy only.

Use all 50 previously seen questions as a single **selection** set (12 topics, 36 target questions, 14 controls). Neither old split is a new holdout. Run each trial on the checked-in hybrid pool and an independently captured SQLite BM25 pool. Both contain at most 12 candidates. Judge the first five. Never add candidates, use query labels for routing, or fit constants to results. The original bounded `gated` result motivates a stricter question: can a smaller intervention survive new topics?

**Decision rule for each trial:** versus the last kept reference, require a topic-paired target MRR@5 gain ≥0.020 on **both** retrievers and a positive lower 95% topic-bootstrap bound on hybrid. Veto any negative mean delta on current, reuse, or resume, any new named top-one trap, any control MRR@5 loss, or any pool membership change on either retriever. No new model calls, network calls, or data fields. Report absolute ranks and per-slice effects. A no-op is not a win. A reranker cannot recover a missing candidate.

**Independent confirmation:** commission a different author to write ≥12 new topics, including difficult counterexamples, without consulting the old corpus, rankers, or results. Keep its questions, labels, and ranks sealed until the final policy is frozen. Test that one policy once against production order, with the same gates. Report the old `gated` comparator separately, never as a fallback winner. If confirmation fails, keep no recommendation or production change. A selection winner is only an experimental reference, not permission to deploy.

**Reference measurements, original order:** hybrid target MRR@5 was 0.7407 (dev, 9 questions) and 0.7346 (old holdout, 27). Correct at rank one: 18/36 targets, 14/14 controls. BM25 target MRR@5 was 0.7315 and 0.8111. Correct at rank one: 23/36 targets, 13/14 controls. All measurements use the same fixed article histories. No access or citation writes during replay.

### Commands and repeat convention

Run from a clean isolated checkout with Bun. `P=experiments/retrieval-signals`; `D` is an empty directory outside git. Initial measurement: `bun $P/run.ts capture lexical $D/lex.json`, then `bun $P/run.ts score POOL SPLIT --json` for both pools and both old splits. Keep raw output in `$D`.

For each trial `E`, run these commands immediately before and after the single policy change. `POOL` is `$P/hybrid.json` and then `$D/lex.json`. `ENGINE` is `hybrid` or `lex`. `SIDE` is `A` or `B`.

```sh
bun $P/campaign.ts score original "$POOL" > "$D/$E.$ENGINE.$SIDE.json"
bun $P/campaign.ts compare "$D/$E.$ENGINE.A.json" "$D/$E.$ENGINE.B.json"
```

Check the recorded policy digest, changed rankings, and pool identity. Fresh process per replay. No server, inference, or concurrency during scoring. Bootstrap 3,000 topic resamples, seed 20260101. Fixed inputs have zero replay noise. Repeat pairs within 0.005 of either 0.020 boundary, or with a confidence endpoint exactly zero. Repeat the restored A after every rejection. Use git revert for later rollback, never rewrite history.

For confirmation substitute `confirmation.json` for `original`. Capture each engine once using `bun $P/campaign.ts capture FIXTURE ENGINE NEW_POOL`. Score the same pool with `score FIXTURE POOL baseline`, `score FIXTURE POOL` (winner), and `score FIXTURE POOL gated` (published comparator). Archive raw ranks outside git and keep frozen confirmation pools for replay. The CI describes these hand-authored topics, not production users.

### Candidate queue

The fixed router is the published `querySignal`. No new keywords or thresholds after viewing results. Bounded bonuses use at most 1.5 baseline positions, so a result can pass at most one neighbor.

| ID | One policy change | Hypothesis and target | Status |
|---|---|---|---|
| E001 | Enable binary citation history on explicit reuse only (+1.5 if ever cited). | A past citation is evidence of reuse. A one-time source deserves as much eligibility as a popular one. Increase reuse MRR. | Passed selection, rejected on confirmation |
| E002 | Select capped citation frequency instead of the current reuse transform: +1.5 × min(1, log2(1+n)/4). | Repeated support distinguishes previously cited near matches. Improve reuse beyond the current reference. | Rejected |
| E003 | Enable time-decayed access on explicit resume only: +1.5 × 2^(-days/7). | Last read can identify a work-in-progress better than text alone. Improve resume without rewarding incidental opens on controls. | Rejected |
| E004 | Enable relative freshness on explicit current only: swap adjacent candidates if the lower result is ≥90 days newer. Scan from the top and skip both after a swap. | A large vintage gap matters more than a small difference between a draft and a signed decision. Improve current-state rank with no general age penalty. | Rejected |

Apply each to the last selection winner. Stop after the queue or an independently confirmed winner. No weight sweeps, failed-candidate retries, or post-confirmation tuning on this panel.

### Trial ledger

**E001 — selection win.** Binary citation eligibility raised target MRR@5 from 0.7361 to 0.8056 hybrid (+0.0694, 95% interval +0.0278 to +0.1111) and 0.7912 to 0.8204 lexical (+0.0292). Five hybrid and three lexical gold ranks improved, none fell. Eight rankings changed on each engine. Current, resume, and controls stayed flat. No new traps. Both repeat pairs reproduced identical score files. Policy digest `717d86a78316` → `f4df3a37fdd4`. Use the new policy for E002–E004. Rollback: revert E001 (`bef587d`).

**E002 — rejected.** Changing citation eligibility to log frequency (`844ab8316968`) moved target MRR to 0.8194 hybrid (+0.0139, interval 0 to +0.0417) and 0.8204 lexical (+0.0000). Two hybrid rankings and four lexical rankings changed, but only one gold rank improved. No veto triggered. Neither point met the +0.020 threshold. Repeat pairs matched. Restored E001 and reproduced its score files byte-for-byte.

**E003 — rejected.** Adding seven-day access decay (`df15d8c6e413`) changed five hybrid and four lexical rankings, but no gold MRR@5 on either engine. Target MRR remained 0.8056 / 0.8204, both intervals [0, 0]. No traps or control losses. Recency moved other articles, not the desired evidence. Both repeats and the restored reference matched exactly.

**E004 — rejected.** Large vintage-gap swaps (`1ad17ad2dd62`) changed three rankings per engine. Each gained one correct first-ranked result on current questions. Target MRR reached 0.8194 / 0.8343, +0.0139 on each engine (both intervals 0 to +0.0417). No new trap or control loss. Improvement did not meet the minimum effect. Repeats and restored E001 scores matched exactly.

**Freeze:** queue exhausted. Only E001, digest `f4df3a37fdd4`, advances to independent confirmation. No changes to the tested policy or gates before confirmation.

### Independent confirmation: no candidate qualifies

The blind author supplied 90 articles and 60 questions on 15 new topics (15 per slice). The author saw neither old questions nor policies. Fixture SHA-256: `b377c5f8f869b5d55c43d5959ee9662e6d88f3557ddb6acdae143bcb398f5a73`. Dataset commit: `fcb22ef`. All three policies used the same frozen pool per retriever. One of 45 target answers was outside each retriever's pool.

| Target metric (45 questions) | Hybrid | BM25 |
|---|---:|---:|
| Original / restored MRR@5 | 0.8600 | 0.7619 |
| E001 MRR@5 | 0.8489 | 0.7507 |
| Paired delta, 95% interval | −0.0111 [−0.0333, 0] | −0.0111 [−0.0333, 0] |
| Correct first: original → E001 | 35 → 34 | 31 → 30 |
| New named first-place traps | 1 | 0 |
| Controls losing rank credit | 0 | 0 |
| Published `gated` MRR@5 (diagnostic only) | 0.8081 | 0.6878 |

**Why selection did not transfer.** Only 1 of 15 source-reuse questions activated the citation signal. Twelve routed to neutral and two to last-read. On the one active question (`a0939c20`), text retrieval already ranked the correct article first on both engines. The lookout inventory credited a mapper's postcard method. That article had no recorded citations. On hybrid, E001 promoted a gazetteer with 180 citations that supplied spellings, not the method. This is missing history, not evidence against the source. Lexical retrieval promoted a different wrong article. Neither engine had a gold-rank win. The old `gated` comparator introduced three hybrid traps and one lexical trap. No confirmatory policy lost control MRR. Byte-identical repeats rule out replay noise, not sampling uncertainty.

**Decision:** do not change production defaults. E001 failed both effect thresholds and the hybrid trap veto. Restored the experimental policy to identity (`a89fb41`); rankings match the original order on both panels and both retrievers. The original benchmark's diagnostic policies remain available. No service or database was changed. Kept assets: preregistration `a11cbf1`, paired runner `0eaf701`, comparison test `bda34fd`, confirmation panel `fcb22ef`, and frozen pools beside this log. E001's code remains reproducible at `bef587d`. Raw per-query A/B files from this run are outside git in `/tmp/sb-rank-campaign.8Ec4D6/`.

### Next campaign, not part of this result

1. **Context-specific citation evidence.** Compare a citation tied to the named project or answer with the global counter. First verify that such provenance exists or can be collected with consent. Global popularity cannot identify what a project cited.
2. **Separate routing from ranking.** On a new labeled panel, measure intent coverage and false activations. Compare explicit caller-provided intent with inferred intent at the same rank budget. Do not add keywords from this confirmation panel.
3. **Broaden evidence beyond synthetic questions.** Have users judge conflicting sources on authorized, de-identified recall examples before seeing either ranking. Keep unseen users or projects for the final test. Do not tune and reconfirm on these 15 topics.

To reproduce the failed policy, use a detached checkout at `fcb22ef` and the two `confirmation-*.json` pool files from this checkout. From that detached checkout, run the `score` and `compare` commands above with absolute paths to the fixture and pools. At current HEAD, `score` without an override returns the restored reference.
