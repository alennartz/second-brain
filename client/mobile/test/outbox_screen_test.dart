import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';

void main() {
  for (final fail in [false, true]) {
    testWidgets(
        fail
            ? 'failed conflict discard keeps the edit without a message'
            : 'conflict discard removes the edit without confirmation or a message',
        (tester) async {
      final outbox = _Outbox()..failDiscard = fail;
      await tester.pumpWidget(MaterialApp(
          home: OutboxScreen(outbox: outbox, profiles: _Profiles())));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Discard'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('Retained local edit'),
          fail ? findsOneWidget : findsNothing);
      expect(await outbox.pendingAll(), fail ? hasLength(1) : isEmpty);
      expect(find.text('Retained edit discarded.'), findsNothing);
      expect(find.text('Could not discard the edit.'), findsNothing);
      expect(find.byType(SnackBar), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }
}

final class _Profiles implements BrainProfileRepository {
  @override
  Future<List<BrainProfile>> list() async => const [
        BrainProfile(
            id: 'home',
            name: 'Home',
            baseUrl: 'https://home.test',
            status: BrainProfileStatus.connected)
      ];
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

final class _Outbox implements CaptureOutboxRepository {
  bool failDiscard = false;
  final entries = <OutboxEntry>[
    const OutboxEntry(
        id: 'capture',
        brainId: 'home',
        text: 'Retained local edit',
        idempotencyKey: 'key',
        capturedAt: '2026-01-01T00:00:00Z',
        state: OutboxState.conflict)
  ];
  @override
  Future<List<OutboxEntry>> pendingAll() async => List.of(entries);
  @override
  Future<void> discardConflict(String id) async {
    if (failDiscard) throw StateError('Storage unavailable');
    entries.removeWhere((entry) => entry.id == id);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
