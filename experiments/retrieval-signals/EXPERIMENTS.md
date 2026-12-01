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
| E001 | Enable binary citation history on explicit reuse only (+1.5 if ever cited). | A past citation is evidence of reuse. A one-time source deserves as much eligibility as a popular one. Increase reuse MRR. | Kept on selection |
| E002 | Select capped citation frequency instead of the current reuse transform: +1.5 × min(1, log2(1+n)/4). | Repeated support distinguishes previously cited near matches. Improve reuse beyond the current reference. | Rejected |
| E003 | Enable time-decayed access on explicit resume only: +1.5 × 2^(-days/7). | Last read can identify a work-in-progress better than text alone. Improve resume without rewarding incidental opens on controls. | Rejected |
| E004 | Enable relative freshness on explicit current only: swap adjacent candidates if the lower result is ≥90 days newer. Scan from the top and skip both after a swap. | A large vintage gap matters more than a small difference between a draft and a signed decision. Improve current-state rank with no general age penalty. | Rejected |

Apply each to the last selection winner. Stop after the queue or an independently confirmed winner. No weight sweeps, failed-candidate retries, or post-confirmation tuning on this panel.

### Trial ledger

**E001 — selection win.** Binary citation eligibility raised target MRR@5 from 0.7361 to 0.8056 hybrid (+0.0694, 95% interval +0.0278 to +0.1111) and 0.7912 to 0.8204 lexical (+0.0292). Five hybrid and three lexical gold ranks improved, none fell. Eight rankings changed on each engine. Current, resume, and controls stayed flat. No new traps. Both repeat pairs reproduced identical score files. Policy digest `717d86a78316` → `f4df3a37fdd4`. Use the new policy for E002–E004. Rollback: revert E001 (`bef587d`).

**E002 — rejected.** Changing citation eligibility to log frequency (`844ab8316968`) moved target MRR to 0.8194 hybrid (+0.0139, interval 0 to +0.0417) and 0.8204 lexical (+0.0000). Two hybrid rankings and four lexical rankings changed, but only one gold rank improved. No veto triggered. Neither point met the +0.020 threshold. Repeat pairs matched. Restored E001 and reproduced its score files byte-for-byte.

**E003 — rejected.** Adding seven-day access decay (`df15d8c6e413`) changed five hybrid and four lexical rankings, but no gold MRR@5 on either engine. Target MRR remained 0.8056 / 0.8204, both intervals [0, 0]. No traps or control losses. Recency moved other articles, not the desired evidence. Both repeats and the restored reference matched exactly.

**E004 — rejected.** Large vintage-gap swaps (`1ad17ad2dd62`) changed three rankings per engine. Each gained one correct first-ranked result on current questions. Target MRR reached 0.8194 / 0.8343, +0.0139 on each engine (both intervals 0 to +0.0417). No new trap or control loss. Improvement did not meet the minimum effect. Repeats and restored E001 scores matched exactly.

**Freeze:** queue exhausted. Only E001, digest `f4df3a37fdd4`, advances to independent confirmation. No changes to policy or gates after this point.
