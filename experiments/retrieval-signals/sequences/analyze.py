"""Summarize a frozen recall run and verify counter history against its event log."""
import json
import sys
from collections import Counter
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
GOLD = {(t['step'], t['topic']): t for t in json.loads((HERE / 'turns.json').read_text())}


def analyze(path, grades):
    run = json.loads(path.read_text())
    rows = run['rows']
    counts = {k: Counter() for k in ('accesses', 'citations')}
    last = {k: {} for k in counts}
    totals = Counter()
    slices = {}
    if sorted((r['step'], r['topic']) for r in rows) != sorted(GOLD):
        raise ValueError('Incomplete or duplicated turns')
    for step in range(1, 6):
        batch = [r for r in rows if r['step'] == step]
        stats = Counter()
        for r in batch:
            for c in r['history']:
                for count, age in [('accesses', 'accessedDays'), ('citations', 'citedDays')]:
                    seen = last[count].get(c['id'])
                    days = (date.fromisoformat(r['at'][:10]) - seen).days if seen else None
                    if c.get(count, 0) != counts[count][c['id']] or c.get(age) != days:
                        raise ValueError(f"Counter replay mismatch: {c['id']} at step {step}")
            if set(r['citations']) - set(r['opened']) or set(r['opened']) - set(r['visible']):
                raise ValueError('Unobserved evidence')
            gold = set(GOLD[step, r['topic']]['gold'])
            stats['opens'] += len(r['opened'])
            stats['citations'] += len(r['citations'])
            stats['known'] += bool(gold)
            stats['goldFirst'] += r['visible'][0] in gold
            stats['goldVisible'] += bool(gold.intersection(r['visible']))
            stats['goldOpened'] += bool(gold.intersection(r['opened']))
            stats['goldCited'] += bool(gold.intersection(r['citations']))
            stats['shadowOrderChanges'] += r['baseline'] != r['gated']
            stats['shadowFirstChanges'] += r['baseline'][0] != r['gated'][0]
            stats['shadowGoldFirstDelta'] += int(r['gated'][0] in gold) - int(r['baseline'][0] in gold)
            if grades is not None:
                correct = grades[step, r['topic'], r['answer']]
                stats['supportedCorrect'] += correct and bool(gold.intersection(r['citations']))
                stats['correctAbstention'] += correct and not gold and not r['citations']
        # Each round ranks all topics against the same pre-round snapshot.
        for r in batch:
            for count, ids in [('accesses', r['opened']), ('citations', r['citations'])]:
                for doc in ids:
                    counts[count][doc] += 1
                    last[count][doc] = date.fromisoformat(r['at'][:10])
        totals.update(stats)
        slices[step] = dict(stats)
    return {'lane': run['lane'], 'total': dict(totals), 'rounds': slices,
            'uniqueOpened': len(counts['accesses']), 'uniqueCited': len(counts['citations']),
            'mostAccesses': max(counts['accesses'].values(), default=0), 'mostCitations': max(counts['citations'].values(), default=0)}


if __name__ == '__main__':
    directory = Path(sys.argv[1])
    grade_file = directory / 'content-grades.json'
    grades = None if not grade_file.exists() else {(g['step'], g['topic'], g['answer']): g['correct'] for g in json.loads(grade_file.read_text())}
    print(json.dumps([analyze(directory / f'answers-{lane}.json', grades) for lane in 'ABC'], indent=2))
