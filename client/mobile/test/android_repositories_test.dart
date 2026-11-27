import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';
import 'android_contract_fixtures.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  late Directory root;
  late MobileStore store;
  late String path;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('brain-contract-');
    addTearDown(() => root.delete(recursive: true));
    path = '${root.path}/mobile.db';
    store = await openTestMobileStore(path);
    addTearDown(() => store.close());
  });

  test(
      'profiles save offline, preserve connection history and own their address',
      () async {
    final home = await addBrain(store);
    expect((await store.profiles.list()).single.status,
        BrainProfileStatus.neverConnected);
    await store.profiles.markConnected(home);
    final other = await addBrain(store,
        profile: const BrainProfileDraft(
            name: 'Work', baseUrl: 'https://work.test'));
    await store.profiles.updateAddress(home, 'https://new.test');
    await store.profiles.use(home);
    final profile = (await store.profiles.active())!;
    expect(profile.id, home);
    expect(profile.baseUrl, 'https://new.test');
    expect(profile.status, BrainProfileStatus.connected);
    expect(profile.accessClientId, isNull);
    expect(profile.accessClientSecret, isNull);
    expect((await store.profiles.list()).map((p) => p.id),
        containsAll([home, other]));
  });

  test('address replacement persists the supplied credentials on reopen',
      () async {
    final home = await addBrain(store);
    await store.profiles.updateAddress(home, 'https://new.test',
        credentials: (clientId: 'new-id', clientSecret: 'new-secret'));
    await store.close();
    store = await openTestMobileStore(path);
    final profile = (await store.profiles.active())!;
    expect(profile.id, home);
    expect(profile.name, draft.name);
    expect(profile.baseUrl, 'https://new.test');
    expect(profile.accessClientId, 'new-id');
    expect(profile.accessClientSecret, 'new-secret');
  });

  test(
      'failed credential removal preserves the original address and credentials',
      () async {
    await store.close();
    final secrets = _FailingSecretStore();
    store = await openMobileStore(path,
        databaseFactory: databaseFactoryFfi, secretStore: secrets);
    final home = await addBrain(store);
    secrets.failDelete = true;
    await expectLater(
        store.profiles.updateAddress(home, 'https://new.test',
            credentials: (clientId: 'new-id', clientSecret: 'new-secret')),
        throwsA(isA<StateError>()));
    await store.close();
    store = await openMobileStore(path,
        databaseFactory: databaseFactoryFfi, secretStore: secrets);
    final profile = (await store.profiles.active())!;
    expect(profile.baseUrl, draft.baseUrl);
    expect(profile.accessClientId, draft.accessClientId);
    expect(profile.accessClientSecret, draft.accessClientSecret);
  });

  test(
      'outbox keeps edited text, key, time and brain through conflicts and reopen',
      () async {
    final home = await addBrain(store);
    final entry = await store.outbox
        .enqueue(home, 'Original', 'key', '2026-01-01T00:00:00Z');
    await store.outbox.updateText(entry.id, 'Edited');
    expect((await store.outbox.pendingAll()).single.state, OutboxState.edited);
    await store.outbox.markConflict(entry.id);
    await store.close();
    store = await openTestMobileStore(path);
    final saved = (await store.outbox.pendingAll()).single;
    expect(saved.text, 'Edited');
    expect(saved.idempotencyKey, 'key');
    expect(saved.capturedAt, entry.capturedAt);
    expect(saved.brainId, home);
    expect(saved.state, OutboxState.conflict);
    await store.outbox.requeueAsNew(saved.id);
    final retry = (await store.outbox.pendingAll()).single;
    expect(retry.idempotencyKey, isNot('key'));
    expect(retry.text, 'Edited');
    expect(retry.brainId, home);
    expect(retry.state, OutboxState.pending);
    await store.outbox.markAccepted(retry.id);
    expect(await store.outbox.pendingAll(), isEmpty);
  });

  test('snapshots retain displayed evidence and IDs independently per brain',
      () async {
    final home = await addBrain(store);
    final other = await addBrain(store,
        profile: const BrainProfileDraft(
            name: 'Work', baseUrl: 'https://work.test'));
    final snapshot = AnswerSnapshot(
        id: 'answer:1',
        question: 'Garden?',
        answer: 'Behind shed',
        answeredAt: DateTime.utc(2026),
        evidence: const [
          GraphNodeEvidence(
            node: GraphNode(
                id: 'entity:garden',
                table: 'entity',
                name: 'Garden',
                content: 'Garden content',
                type: 'place',
                description: 'A plot',
                summary: 'Behind shed',
                freshnessAt: '2026-01-02T03:04:05+02:00'),
            links: [
              LinkedEdge(
                  id: 'references:1',
                  table: 'references',
                  from: 'article:layout',
                  to: 'entity:garden',
                  count: 1,
                  context: 'Location',
                  freshnessAt: '2026-01-03T03:04:05+02:00')
            ],
          ),
          UnprocessedEvidence(
              chunk: IntakeChunk(
                  id: 'intake_chunk:2',
                  intakeId: 'intake:1',
                  chunkPosition: 1,
                  totalChunks: 3,
                  content: 'Raw garden thought',
                  source: 'mobile',
                  hints: ['garden'],
                  isUnprocessed: true,
                  capturedAt: '2026-01-01T03:04:05+02:00')),
        ]);
    await store.answers.save(home, snapshot);
    await store.close();
    store = await openTestMobileStore(path);
    final saved = (await store.answers.find(home, 'Garden')).single;
    expect(saved.id, snapshot.id);
    expect(saved.question, snapshot.question);
    expect(saved.answer, snapshot.answer);
    expect(saved.answeredAt, snapshot.answeredAt);
    final item = saved.evidence.whereType<GraphNodeEvidence>().single;
    expect(item.node.name, 'Garden');
    expect(item.node.id, garden.id);
    expect(item.links.single.from, layout.id);
    expect(item.node.table, 'entity');
    expect(item.node.content, 'Garden content');
    expect(item.node.type, 'place');
    expect(item.node.description, 'A plot');
    expect(item.node.summary, 'Behind shed');
    expect(item.node.freshnessAt, '2026-01-02T03:04:05+02:00');
    expect(item.links.single.id, edge.id);
    expect(item.links.single.table, 'references');
    expect(item.links.single.to, garden.id);
    expect(item.links.single.count, 1);
    expect(item.links.single.context, 'Location');
    expect(item.links.single.freshnessAt, '2026-01-03T03:04:05+02:00');
    final raw = saved.evidence.whereType<UnprocessedEvidence>().single.chunk;
    expect(raw.id, 'intake_chunk:2');
    expect(raw.intakeId, 'intake:1');
    expect(raw.chunkPosition, 1);
    expect(raw.totalChunks, 3);
    expect(raw.content, 'Raw garden thought');
    expect(raw.source, 'mobile');
    expect(raw.hints, ['garden']);
    expect(raw.isUnprocessed, isTrue);
    expect(raw.capturedAt, '2026-01-01T03:04:05+02:00');
    expect(await store.answers.find(other, 'Garden'), isEmpty);
    expect(await store.answers.find(home, 'absent'), isEmpty);
    await store.answers.delete(saved.id);
    expect(await store.answers.find(home, ''), isEmpty);
  });

  test('workspace records and flags survive reopen without object identity',
      () async {
    final home = await addBrain(store);
    final other = await addBrain(store,
        profile: const BrainProfileDraft(
            name: 'Work', baseUrl: 'https://work.test'));
    final fetched = DateTime.utc(2026);
    await store.workspaces.save(
        home,
        Workspace(nodes: const [
          WorkspaceNode(node: garden, expanded: true),
          WorkspaceNode(node: layout, status: WorkspaceItemStatus.missing)
        ], edges: const [
          WorkspaceEdge(edge: edge, status: WorkspaceItemStatus.newItem)
        ], fetchedAt: fetched));
    await store.close();
    store = await openTestMobileStore(path);
    final saved = (await store.workspaces.load(home))!;
    expect(saved.nodes.first.node.id, garden.id);
    expect(saved.nodes.first.expanded, isTrue);
    expect(saved.nodes.last.status, WorkspaceItemStatus.missing);
    expect(saved.edges.single.edge.id, edge.id);
    expect(saved.edges.single.edge.count, edge.count);
    expect(saved.edges.single.status, WorkspaceItemStatus.newItem);
    expect(saved.fetchedAt, fetched);
    expect(await store.workspaces.load(other), isNull);
  });

  test('legacy migration preserves profile, key and capture time exactly once',
      () async {
    await store.close();
    const legacy = LegacyMobileData(
        profile: draft,
        pending: OutboxEntry(
            id: 'legacy',
            brainId: 'legacy',
            text: 'Draft',
            idempotencyKey: 'old-key',
            capturedAt: '2025-12-01T01:02:03Z'));
    store = await openTestMobileStore(path, legacy: legacy);
    final profile = (await store.profiles.active())!;
    expect(profile.baseUrl, draft.baseUrl);
    expect(profile.accessClientId, draft.accessClientId);
    final entry = (await store.outbox.pendingAll()).single;
    expect(entry.brainId, profile.id);
    expect(entry.text, 'Draft');
    expect(entry.idempotencyKey, 'old-key');
    expect(entry.capturedAt, legacy.pending!.capturedAt);
    await store.close();
    store = await openTestMobileStore(path, legacy: legacy);
    expect(await store.profiles.list(), hasLength(1));
    expect(await store.outbox.pendingAll(), hasLength(1));
  });
}

final class _FailingSecretStore implements SecretStore {
  final values = <String, String>{};
  bool failDelete = false;
  @override
  Future<String?> read(String key) async => values[key];
  @override
  Future<void> write(String key, String value) async {
    values[key] = value;
  }

  @override
  Future<void> delete(String key) async {
    if (failDelete) throw StateError('Secret store unavailable');
    values.remove(key);
  }
}
