import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';

AnswerSnapshot snapshot(String id, String question) => AnswerSnapshot(
    id: id,
    question: question,
    answer: 'Saved answer for $question',
    answeredAt: DateTime.utc(2026),
    evidence: const []);

void main() {
  testWidgets('history shows the latest search when older results arrive last',
      (tester) async {
    final older = Completer<List<AnswerSnapshot>>();
    final newer = Completer<List<AnswerSnapshot>>();
    final answers = _Answers()
      ..search = (query) => switch (query) {
            'old' => older.future,
            'new' => newer.future,
            _ => Future.value([]),
          };
    await _show(tester, answers);
    await tester.enterText(find.byType(TextField), 'old');
    await tester.pump();
    await tester.enterText(find.byType(TextField), 'new');
    await tester.pump();
    newer.complete([snapshot('new', 'Latest question')]);
    await tester.pumpAndSettle();
    older.complete([snapshot('old', 'Stale question')]);
    await tester.pumpAndSettle();
    expect(find.text('Latest question'), findsOneWidget);
    expect(find.text('Stale question'), findsNothing);
  });

  testWidgets('saved answers with legacy article IDs open offline',
      (tester) async {
    final saved = AnswerSnapshot(
      id: 'answer',
      question: 'Offline question',
      answer: 'Lay the garden beds behind the shed.',
      answeredAt: DateTime.utc(2026),
      evidence: decodeEvidenceJson('''[
        {
          "kind": "graph_node",
          "node": {
            "id": "note:layout",
            "table": "note",
            "summary": "Garden layout",
            "content": "Place the beds behind the shed."
          },
          "links": [{
            "id": "references:1",
            "table": "references",
            "from": "note:layout",
            "to": "entity:garden"
          }]
        }
      ]'''),
    );
    final answers = _Answers()..saved = [saved];
    await _show(tester, answers);
    await tester.tap(find.text('Offline question'));
    await tester.pumpAndSettle();
    expect(find.text(saved.answer), findsOneWidget);
    expect(find.text('Garden layout'), findsOneWidget);
    expect(find.text('Article'), findsOneWidget);
    expect(find.text('Place the beds behind the shed.'), findsOneWidget);
    expect(
        find.textContaining('note:layout', findRichText: true), findsNothing);
    expect(tester.takeException(), isNull);
  });

  for (final fail in [false, true]) {
    testWidgets(
        fail
            ? 'failed deletion retains the saved answer'
            : 'cancelled deletion retains the saved answer', (tester) async {
      final answers = _Answers()
        ..saved = [snapshot('answer', 'Keep this answer')]
        ..failDelete = fail;
      await _show(tester, answers);
      await tester.tap(find.byTooltip('Delete answer'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(
          fail ? FilledButton : TextButton, fail ? 'Delete' : 'Cancel'));
      await tester.pumpAndSettle();
      expect(find.text('Keep this answer'), findsOneWidget);
      expect((await answers.find('home', '')).single.id, 'answer');
      if (fail) {
        expect(find.text('Could not delete this answer.'), findsOneWidget);
      }
    });
  }
}

Future<void> _show(WidgetTester tester, _Answers answers) async {
  await tester.pumpWidget(MaterialApp(
      home: AnswerHistoryScreen(answers: answers, brainId: 'home')));
  await tester.pumpAndSettle();
}

final class _Answers implements AnswerSnapshotRepository {
  List<AnswerSnapshot> saved = [];
  Future<List<AnswerSnapshot>> Function(String)? search;
  bool failDelete = false;
  @override
  Future<List<AnswerSnapshot>> find(String brainId, String query) async =>
      search == null ? saved : await search!(query);
  @override
  Future<void> delete(String id) async {
    if (failDelete) throw StateError('Storage unavailable');
    saved.removeWhere((item) => item.id == id);
  }

  @override
  Future<void> save(String brainId, AnswerSnapshot snapshot) async =>
      saved.add(snapshot);
}
