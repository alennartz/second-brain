import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'android_contract_fixtures.dart';

void main() {
  late Directory root;
  late MobileStore store;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('durable-app-');
    sqfliteFfiInit();
    store = await openMobileStore('${root.path}/mobile.db',
        databaseFactory: databaseFactoryFfi, secretStore: _MemorySecrets());
  });
  tearDown(() async {
    await store.close();
    await root.delete(recursive: true);
  });

  testWidgets('durable app delivers every Brain outbox on open and resume',
      (tester) async {
    final home = await tester.runAsync(() => addBrain(store));
    final work = await tester.runAsync(() => addBrain(store,
        profile: const BrainProfileDraft(
            name: 'Work', baseUrl: 'https://work.test')));
    final homeGateway = ControlledGateway();
    final workGateway = ControlledGateway();
    await tester.runAsync(() async {
      await store.outbox
          .enqueue(home!, 'Home thought', 'home-key', '2026-01-01T00:00:00Z');
      await store.outbox
          .enqueue(work!, 'Work thought', 'work-key', '2026-01-01T00:00:00Z');
    });
    await tester.pumpWidget(MobileApplication(
        store: store,
        gatewayForProfile: (profile) =>
            profile.id == home ? homeGateway : workGateway,
        createIdempotencyKey: () => 'capture-key'));
    await _waitFor(tester, find.text('Work articles').hitTestable());
    await tester.tap(find.widgetWithText(NavigationDestination, 'Capture'));
    await _waitFor(
        tester, find.textContaining('then sent to Work.').hitTestable(),
        complete: () async => (await store.outbox.pendingAll()).isEmpty);
    expect(find.textContaining('then sent to Work.'), findsOneWidget);
    expect(homeGateway.delivered.map((item) => item.text),
        contains('Home thought'));
    expect(workGateway.delivered.map((item) => item.text),
        contains('Work thought'));
    expect(await tester.runAsync(store.outbox.pendingAll), isEmpty);
    await tester.runAsync(() => store.outbox.enqueue(
        home!, 'Resume thought', 'resume-key', '2026-01-02T00:00:00Z'));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await _waitFor(tester, find.byTooltip('Brains'),
        complete: () async => (await store.outbox.pendingAll()).isEmpty);
    expect(homeGateway.delivered.map((item) => item.text),
        contains('Resume thought'));
    expect(await tester.runAsync(store.outbox.pendingAll), isEmpty);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('production Capture sends local time with its numeric offset',
      (tester) async {
    final home = await tester.runAsync(() => addBrain(store));
    final gateway = ControlledGateway();
    await tester.pumpWidget(MobileApplication(
      store: store,
      gatewayForProfile: (_) => gateway,
      createIdempotencyKey: () => 'capture-key',
    ));
    await _waitFor(tester, find.text('Home articles').hitTestable());
    await tester.tap(find.widgetWithText(NavigationDestination, 'Capture'));
    await _waitFor(tester, find.byTooltip('Brains').hitTestable());

    final beganAt = DateTime.now();
    final active = await tester.runAsync(store.profiles.active);
    expect(active?.id, home);
    await tester.enterText(
        find.byType(TextField).hitTestable(), 'Local recording time');
    await tester.pump();
    await tester.tap(find.widgetWithText(ElevatedButton, 'Save thought'));
    await _waitFor(
      tester,
      find.byType(TextField),
      complete: () async =>
          gateway.delivered
              .any((entry) => entry.text == 'Local recording time') &&
          (await store.outbox.pendingAll()).isEmpty,
    );

    final delivered = gateway.delivered.single;
    expect(delivered.text, 'Local recording time');
    expect(
      delivered.time,
      matches(
          RegExp(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?[+-]\d\d:\d\d$')),
    );
    final recordedAt = DateTime.parse(delivered.time);
    expect(recordedAt.isAfter(beganAt.subtract(const Duration(seconds: 5))),
        isTrue);
    expect(recordedAt.isBefore(DateTime.now().add(const Duration(seconds: 5))),
        isTrue);
    expect(
      delivered.time.substring(0, delivered.time.length - 6),
      recordedAt.toLocal().toIso8601String(),
    );
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'opens the active Brain Wiki first and keeps other tabs available',
      (tester) async {
    final home = await tester.runAsync(() => addBrain(store));
    await tester.runAsync(() => addBrain(store,
        profile: const BrainProfileDraft(
            name: 'Work', baseUrl: 'https://work.test')));
    final homeGateway = ControlledGateway()
      ..articles = const [
        ArticlePreview(id: 'article:home', preview: '# House plants')
      ];
    final workGateway = ControlledGateway()
      ..articles = const [
        ArticlePreview(id: 'article:work', preview: '# Project plan')
      ];
    await tester.pumpWidget(MobileApplication(
        store: store,
        gatewayForProfile: (profile) =>
            profile.id == home ? homeGateway : workGateway,
        createIdempotencyKey: () => 'capture-key'));
    await _waitFor(tester, find.text('Project plan').hitTestable());
    expect(
        find.widgetWithText(NavigationDestination, 'Explore'), findsOneWidget);
    await tester.tap(find.byTooltip('Brains').hitTestable());
    await _waitFor(tester, find.text('Use this brain'));
    final homeCard =
        find.ancestor(of: find.text('Home'), matching: find.byType(Card));
    await tester.tap(find.descendant(
        of: homeCard,
        matching: find.widgetWithText(OutlinedButton, 'Use this brain')));
    await _waitFor(tester, find.text('House plants').hitTestable());
    expect(find.text('Project plan'), findsNothing);
    expect((await tester.runAsync(store.profiles.active))!.id, home);
    await tester.tap(find.widgetWithText(NavigationDestination, 'Capture'));
    await _waitFor(
        tester, find.textContaining('then sent to Home.').hitTestable());
    await tester.tap(find.byTooltip('Outbox'));
    await _waitFor(tester, find.text('Outbox'));
    expect(find.text('Outbox'), findsOneWidget);
    await tester.tap(find.byTooltip('Back').last);
    await tester.pump();
    await _waitFor(tester, find.byTooltip('Brains').hitTestable());
    await tester.tap(find.widgetWithText(NavigationDestination, 'Ask'));
    await _waitFor(tester, find.textContaining('Answer history'));
    await tester.tap(find.textContaining('Answer history'));
    await _waitFor(tester, find.text('Answer history'));
    expect(find.text('Answer history'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}

Future<void> _waitFor(WidgetTester tester, Finder ready,
    {Future<bool> Function()? complete}) async {
  final timeout = Stopwatch()..start();
  while (timeout.elapsed < const Duration(seconds: 10)) {
    await tester.pump(const Duration(milliseconds: 50));
    final done = await tester.runAsync(() async {
      await Future<void>.delayed(const Duration(milliseconds: 1));
      return complete == null || await complete();
    });
    if (ready.evaluate().isNotEmpty && done == true) return;
  }
  fail('Timed out waiting for $ready');
}

final class _MemorySecrets implements SecretStore {
  final values = <String, String>{};
  @override
  Future<String?> read(String key) async => values[key];
  @override
  Future<void> write(String key, String value) async {
    values[key] = value;
  }

  @override
  Future<void> delete(String key) async {
    values.remove(key);
  }
}
