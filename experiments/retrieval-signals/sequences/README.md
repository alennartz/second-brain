# Agent-driven recall sequences

## Result: no answer-level gain

One cheap-tier questioner and three independent cheap-tier answerers (`gpt-6-luna`) completed 60 answers to the same 20 questions. All histories started empty. The retriever searched 64 fictional articles before the corrections and 72 afterward. Four projects, not 60 independent questions, are the units of comparison.

| Result per 20 turns | A: baseline, selective | B: usage-aware, selective | C: baseline, exploratory |
|---|---:|---:|---:|
| Correct, supported factual answers | 16/16 | 16/16 | 16/16 |
| Correct abstentions with no citation | 4/4 | 4/4 | 4/4 |
| Gold article at rank one | 15/16 | 15/16 | 15/16 |
| Explicit opens / distinct articles opened | 24 / 12 | 24 / 13 | 76 / 27 |
| Citations / distinct articles cited | 16 / 8 | 16 / 8 | 17 / 9 |

**What the event histories show:**

- Before each correction question, the old decision had earned two citations and its replacement had earned none. That was accurate usage history but poor evidence of which decision still applied. The baseline retrieved all four corrections first.
- The exploratory reader made 52 more opens than the selective baseline. That produced only one additional citation and no additional correct answers. It cited a slide lecture alongside the Fen opening catalogue. The lecture corroborated the heading but was not the original source. The intended step-four source had been cited on step one in every arm.
- The usage-aware policy changed four candidate lists per arm in shadow comparisons, all below first place. Its router recognized all four current-state turns and **none** of the four old-source reuse turns. On the one baseline miss at rank one, the right source was second and the answerer opened it. The answer metric had no room to improve.

This is inconclusive for deployment. Question sequences were scripted by the questioner in advance, not adapted to answers. The search included the project name. The reader could remember previous turns and choose from four previews. These conditions test continuity and correction handling, not all real recall failures. Each arm had one cheap-tier run. Do not infer production rates from it.

**Next step:** observe a fresh brain during ordinary use for two to three weeks. Keep retrieval unchanged. With consent, record the ordered candidates, which were explicitly opened, which supported the answer, and an occasional user judgment about a missed or stale source. Record intent and distinguish user opens from background refreshes. Inspect cases where a useful source lost to a plausible alternative before testing a boost. The pilot did not start this collection.

## Pilot protocol

Can use history distinguish evidence when an old decision returns as a historical source but stops being current? Start each isolated brain with zero usage. Use the existing fictional articles, never the fixture counters or a user's database. A cheap-tier questioner writes five questions for each of four projects. Freeze questions, gold source IDs, and short factual keys before answering. Ask all projects' first questions before advancing to their follow-ups.

1. Research the initial decision.
2. Revisit the same source for a different detail.
3. Release a correction and a competing draft. Ask about current practice.
4. Recall the source for the original work.
5. Request an unrecorded fact. Abstention is the correct answer.

Use one shared 12-article hybrid capture per question. Do not index future articles for the early searches. Show four short previews. The answerer chooses which articles to open, reads them, and submits a short answer with supporting IDs or abstains. An open counts as an access. Only submitted citations to opened articles count as citations. Use storage's counter writers and a virtual clock, never assigned counts. No gold, usage totals, ranker identity, or other arm's transcript goes to the answerer.

| Arm | Visible ranking | Reading instructions |
|---|---|---|
| A | Existing hybrid order | Selective, open at most two |
| B | Published `gated` policy with the arm's own history | Same as A |
| C | Existing hybrid order | Exploratory, inspect alternatives, open up to four |

Use separate cheap-tier answerers. Compare A/B to assess the rank intervention. Use A/C to describe browsing behavior, not as another ranking trial. On each lane record the pre-answer order under baseline and gated using identical histories. Separate gold rank, article opened, answer correctness, supporting citations, and abstentions. Inspect corrections and old-source reuse separately. The step-four intended source and the source actually cited on step one can differ: report such cases rather than silently redefining gold.

A deployment candidate must improve supported factual answers on at least two independent projects, lose none, and introduce no unsupported answer on the four negative controls. A few changed ranks without answer improvements do not qualify. This small synthetic panel is exploratory, not a statistically powered estimate of user behavior. Do not tune the router on it. If the pilot is inconclusive, prefer a prospective observation period over another round of synthetic tuning.

## Replay or run a fresh lane

```sh
P=experiments/retrieval-signals/sequences
python3 "$P/analyze.py" "$P/pilot"
D=$(mktemp -d)
bun "$P/simulate.ts" prepare "$D/pools.json"
bun "$P/simulate.ts" serve "$D/pools.json" A "$D/output"
```

`prepare` uses the production storage search with local Granite embeddings. Use `pilot/pools.json` instead for an exact replay. `serve` starts a disposable loopback listener and prints its URL. Use one reader per lane. `GET /next` returns four questions and previews. For the current step, `POST /open` with `{step,items:{topic:[ids]}}`, using all four topic keys. Then `POST /answer` with `{step,items:{topic:{answer,citations}}}` to advance the clock. Send SIGTERM when finished. No endpoint connects to the live brain. The answerer interface is narrower than production recall: one fixed search per question, explicit opens required for citations, no query rewrite or graph traversal.

`pilot/` preserves both candidate orders, visible results, opened sources, submitted citations, and full answers. The factual review compared each distinct answer with the frozen key without arm labels. `content-grades.json` records these content judgments separately from the source match. `analyze.py` checks captured counter snapshots against prior opens and citations before calculating the totals. For a new run, grade the new answers separately, not by matching old answer wording.
