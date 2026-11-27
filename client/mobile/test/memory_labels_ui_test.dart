import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/src/explore/explore_controller.dart';
import 'package:second_brain_mobile/src/gateway/models.dart';
import 'package:second_brain_mobile/src/persistence/models.dart';
import 'package:second_brain_mobile/src/screens/graph_node_detail_screen.dart';
import 'package:second_brain_mobile/src/widgets/evidence_cards.dart';
import 'package:second_brain_mobile/src/widgets/memory_labels.dart';

const _planId = 'article:database-plan-731';
const _gardenId = 'entity:database-garden-842';
const _layoutId = 'article:database-layout-953';
const _untitledId = 'private_nodes:database-untitled-386';

const _plan = GraphNode(
  id: _planId,
  table: 'article',
  name: 'Seed plan',
  summary: 'Spring planting',
  content: 'Plant seeds near the shed. Keep the path clear.',
);
const _garden = GraphNode(
  id: _gardenId,
  table: 'entity',
  name: 'Garden',
);
const _layout = GraphNode(
  id: _layoutId,
  table: 'article',
  summary: 'Shed layout',
  content: 'Leave room for tools.',
);
const _eastMapleId = 'entity:east-maple';
const _westMapleId = 'entity:⟨west-maple⟩';
const _linkedArticle = GraphNode(
  id: 'article:trees',
  table: 'article',
  summary: 'Tree locations',
  content:
      'Compare [[Maple|$_eastMapleId]] and [[Maple|$_westMapleId]] near the shed.',
);
const _gardenLink = LinkedEdge(
  id: 'located_in:database-edge-164',
  table: 'located_in',
  from: _planId,
  to: _gardenId,
  context: '  Plant vegetables here.\nLeave a path.  ',
);
const _layoutLink = LinkedEdge(
  id: 'relates_to:database-edge-275',
  table: 'relates_to',
  from: _layoutId,
  to: _planId,
  context: 'The shed layout guides planting.',
);
const _untitled = GraphNode(
  id: _untitledId,
  table: 'private_nodes',
  name: '   ',
  summary: '\n',
  content: '  ',
);
const _unknownLink = LinkedEdge(
  id: 'related_to:database-edge-497',
  table: 'related_to',
  from: _planId,
  to: 'entity:database-unloaded-508',
  context: 'A connection saved without its target.',
);
const _chunk = IntakeChunk(
  id: 'intake_chunk:database-chunk-619',
  intakeId: 'intake:database-intake-720',
  chunkPosition: 1,
  totalChunks: 3,
  content: 'Remember to water the seedlings.',
  source: 'mobile',
  hints: ['weekly watering'],
  isUnprocessed: true,
);

void main() {
  test('Memory titles prefer names, summaries, and the first content sentence',
      () {
    expect(memoryTitle(_plan), 'Seed plan');
    expect(memoryTitle(_layout), 'Shed layout');
    expect(
      memoryTitle(const GraphNode(
        id: 'article:database-content-only',
        table: 'article',
        name: ' ',
        summary: '\n',
        content:
            '  Behind the [[shed|entity:private-shed]]. Keep the gate clear.  ',
      )),
      'Behind the shed',
    );
    expect(
      memoryTitle(const GraphNode(
        id: 'entity:database-spaces',
        table: 'entity',
        name: ' Garden ',
      )),
      'Garden',
    );
    expect(memoryTitle(_untitled), 'Untitled memory');
    expect(
      memoryTitle(
          const GraphNode(id: 'article:database-empty', table: 'article')),
      'Untitled memory',
    );
    expect(
        connectedMemoryTitle(const GraphNode(
          id: 'article:planting',
          table: 'article',
          summary: 'Water the [[Maple|$_westMapleId]] at dawn',
        )),
        'Water the Maple at dawn');
    expect(connectedMemoryTitle(null), 'Connected memory');
    expect(connectedMemoryTitle(_untitled), 'Connected memory');
    expect(connectedMemoryTitle(_garden), 'Garden');
  });

  test('Content titles remain short', () {
    final content = '${List.filled(40, 'Plant seeds').join(' ')}. Water them.';
    final title = memoryTitle(GraphNode(
      id: 'article:database-long-content',
      table: 'article',
      content: content,
    ));
    expect(title, startsWith('Plant seeds'));
    expect(title.length, lessThanOrEqualTo(120));
    expect(title, isNot(contains('Water them')));
  });

  test('Memory kinds and relationship titles use human language', () {
    expect(memoryKind(_plan), 'Article');
    expect(memoryKind(_garden), 'Concept');
    expect(memoryKind(_untitled), 'Memory');
    expect(
      relationshipTitle(const LinkedEdge(
        id: 'related_to:database-title',
        table: '  related__to   ',
        from: _planId,
        to: _gardenId,
        context: 'This context is not the relationship name.',
      )),
      'Related to',
    );
    expect(
      relationshipTitle(const LinkedEdge(
        id: 'database-empty-relationship',
        table: ' ',
        from: _planId,
        to: _gardenId,
      )),
      'Connection',
    );
  });

  testWidgets('Detail uses connection names and preserves content and context',
      (tester) async {
    await _show(
        tester,
        const GraphNodeDetailScreen(
          node: _plan,
          connections: [
            GraphConnection(edge: _gardenLink, node: _garden),
            GraphConnection(edge: _layoutLink, node: _layout),
          ],
        ));

    expect(find.text('Seed plan'), findsOneWidget);
    expect(find.text('Article'), findsOneWidget);
    expect(find.textContaining('Garden'), findsOneWidget);
    expect(find.textContaining('Shed layout'), findsOneWidget);
    expect(find.textContaining('Located in'), findsOneWidget);
    expect(find.textContaining('Relates to'), findsOneWidget);
    expect(find.text(_plan.content!), findsOneWidget);
    expect(find.text(_gardenLink.context!), findsOneWidget);
    expect(find.text(_layoutLink.context!), findsOneWidget);
    expect(find.text(_plan.table), findsNothing);
    _expectNoIds([
      _plan.id,
      _garden.id,
      _layout.id,
      _gardenLink.id,
      _layoutLink.id,
    ]);
  });

  testWidgets('Article links open the exact entity when names match',
      (tester) async {
    final controller = _LoadedWorkspace(
      nodes: const [WorkspaceNode(node: _linkedArticle)],
      edges: const [],
      available: const {
        _eastMapleId: GraphNode(
          id: _eastMapleId,
          table: 'entity',
          name: 'Maple',
          description: 'The tree at the east gate.',
        ),
        _westMapleId: GraphNode(
          id: _westMapleId,
          table: 'entity',
          name: 'Maple',
          description: 'The tree at the west gate.',
        ),
      },
    );
    await _show(
        tester,
        GraphNodeDetailScreen(
          controller: controller,
          nodeId: _linkedArticle.id,
        ));

    expect(find.text('Compare Maple and Maple near the shed.'), findsOneWidget);
    _expectNoIds([_eastMapleId, _westMapleId]);
    await tester.tapOnText(find.textRange.ofSubstring('Maple').last);
    await tester.pumpAndSettle();
    expect(find.text('The tree at the west gate.'), findsOneWidget);
  });

  testWidgets('Detail resolves workspace and supplied connection names',
      (tester) async {
    final controller = _LoadedWorkspace(
      nodes: const [
        WorkspaceNode(node: _plan),
        WorkspaceNode(node: _garden),
      ],
      edges: const [
        WorkspaceEdge(edge: _gardenLink, status: WorkspaceItemStatus.newItem),
        WorkspaceEdge(edge: _layoutLink, status: WorkspaceItemStatus.missing),
        WorkspaceEdge(edge: _unknownLink),
      ],
    );
    await _show(
        tester,
        GraphNodeDetailScreen(
          controller: controller,
          nodeId: _plan.id,
          connections: const [
            GraphConnection(edge: _layoutLink, node: _layout)
          ],
        ));

    expect(find.textContaining('Garden'), findsOneWidget);
    expect(find.textContaining('Shed layout'), findsOneWidget);
    expect(find.textContaining('Connected memory'), findsOneWidget);
    expect(find.text('New'), findsOneWidget);
    expect(find.text('Missing'), findsOneWidget);
    expect(find.text(_gardenLink.context!), findsOneWidget);
    expect(find.text(_unknownLink.context!), findsOneWidget);
    expect(tester.takeException(), isNull);
    _expectNoIds([
      _plan.id,
      _garden.id,
      _layout.id,
      _gardenLink.id,
      _layoutLink.id,
      _unknownLink.id,
      _unknownLink.to,
    ]);
  });

  testWidgets('Detail uses human fallbacks when metadata is absent',
      (tester) async {
    const neighbor = GraphNode(
      id: 'private_nodes:database-neighbor-831',
      table: 'private_nodes',
    );
    const link = LinkedEdge(
      id: 'private_edges:database-fallback-942',
      table: ' ',
      from: _untitledId,
      to: 'private_nodes:database-neighbor-831',
    );
    await _show(
        tester,
        const GraphNodeDetailScreen(
          node: _untitled,
          connections: [GraphConnection(edge: link, node: neighbor)],
        ));

    expect(find.text('Untitled memory'), findsOneWidget);
    expect(find.text('Memory'), findsWidgets);
    expect(find.textContaining(RegExp(r'^Connection(?:\W|$)')), findsOneWidget);
    expect(find.textContaining('Connected memory'), findsOneWidget);
    expect(find.text(_untitled.table), findsNothing);
    _expectNoIds([_untitled.id, neighbor.id, link.id]);
  });

  testWidgets('Evidence uses names and retains chunk content and provenance',
      (tester) async {
    await _show(
        tester,
        const Scaffold(
          body: SingleChildScrollView(
            child: EvidenceCards(evidence: [
              GraphNodeEvidence(node: _plan, links: [_gardenLink, _layoutLink]),
              GraphNodeEvidence(node: _garden, links: []),
              GraphNodeEvidence(node: _layout, links: []),
              UnprocessedEvidence(chunk: _chunk),
            ]),
          ),
        ));

    expect(find.text('Seed plan'), findsOneWidget);
    expect(find.text('Garden'), findsOneWidget);
    expect(find.text('Shed layout'), findsOneWidget);
    expect(find.text('Article'), findsWidgets);
    expect(find.text('Concept'), findsOneWidget);
    expect(find.textContaining('Located in'), findsOneWidget);
    expect(find.textContaining('Relates to'), findsOneWidget);
    expect(find.textContaining('Connected memory'), findsNothing);
    expect(find.text(_plan.content!), findsOneWidget);
    expect(find.text(_gardenLink.context!), findsOneWidget);
    expect(find.text(_chunk.content), findsOneWidget);
    expect(find.text('Unprocessed'), findsOneWidget);
    expect(find.textContaining('mobile'), findsOneWidget);
    expect(find.textContaining('chunk 2 of 3'), findsOneWidget);
    expect(find.textContaining(_chunk.hints.single), findsOneWidget);
    expect(find.text(_plan.table), findsNothing);
    expect(find.text(_garden.table), findsNothing);
    _expectNoIds([
      _plan.id,
      _garden.id,
      _layout.id,
      _gardenLink.id,
      _layoutLink.id,
      _chunk.id,
      _chunk.intakeId,
    ]);
  });

  testWidgets('Evidence handles untitled and unloaded memories without IDs',
      (tester) async {
    const link = LinkedEdge(
      id: 'related_to:database-absent-053',
      table: 'related_to',
      from: _untitledId,
      to: 'entity:database-unloaded-164',
      context: 'Preserve this useful explanation.',
    );
    const contentNode = GraphNode(
      id: 'article:database-content-275',
      table: 'article',
      content: 'Water seedlings daily. Keep the soil moist.',
    );
    await _show(
        tester,
        const Scaffold(
          body: SingleChildScrollView(
            child: EvidenceCards(evidence: [
              GraphNodeEvidence(node: _untitled, links: [link]),
              GraphNodeEvidence(node: contentNode, links: []),
            ]),
          ),
        ));

    expect(find.text('Untitled memory'), findsOneWidget);
    expect(find.text('Memory'), findsOneWidget);
    expect(find.text('Water seedlings daily'), findsOneWidget);
    expect(find.text(contentNode.content!), findsOneWidget);
    expect(find.textContaining('Related to'), findsOneWidget);
    expect(find.textContaining('Connected memory'), findsOneWidget);
    expect(find.text(link.context!), findsOneWidget);
    expect(find.text(_untitled.table), findsNothing);
    _expectNoIds([_untitled.id, contentNode.id, link.id, link.to]);
  });

  testWidgets('Evidence keeps the full content behind a short title',
      (tester) async {
    final content = '${List.filled(40, 'Plant seeds').join(' ')}. Water them.';
    await _show(
        tester,
        Scaffold(
          body: SingleChildScrollView(
            child: EvidenceCards(evidence: [
              GraphNodeEvidence(
                node: GraphNode(
                  id: 'article:database-full-content-386',
                  table: 'article',
                  content: content,
                ),
                links: const [],
              ),
            ]),
          ),
        ));

    expect(find.text(content), findsOneWidget);
    _expectNoIds(['article:database-full-content-386']);
  });

  testWidgets('Article evidence can open an entity not cited in the answer',
      (tester) async {
    String? openedId;
    await _show(
        tester,
        Scaffold(
          body: EvidenceCards(
            evidence: const [
              GraphNodeEvidence(node: _linkedArticle, links: [])
            ],
            onOpenGraphNode: (node) => openedId = node.id,
          ),
        ));
    expect(find.text('Compare Maple and Maple near the shed.'), findsOneWidget);
    _expectNoIds([_eastMapleId, _westMapleId]);
    await tester.tapOnText(find.textRange.ofSubstring('Maple').first);
    expect(openedId, _eastMapleId);
  });
}

Future<void> _show(WidgetTester tester, Widget screen) async {
  await tester.binding.setSurfaceSize(const Size(480, 1200));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(MaterialApp(home: screen));
  await tester.pumpAndSettle();
}

void _expectNoIds(Iterable<String> ids) {
  for (final id in ids) {
    expect(find.textContaining(id, findRichText: true), findsNothing);
  }
}

final class _LoadedWorkspace implements ExploreWorkspaceController {
  _LoadedWorkspace({
    required List<WorkspaceNode> nodes,
    required List<WorkspaceEdge> edges,
    this.available = const {},
  }) : _state = ExploreWorkspaceState(
          status: WorkspaceItemStatus.loaded,
          nodes: nodes,
          edges: edges,
        );

  final Map<String, GraphNode> available;
  ExploreWorkspaceState _state;

  @override
  ExploreWorkspaceState get state => _state;

  @override
  Future<void> openNode(String recordId) async {
    final node = available[recordId];
    if (node == null) throw StateError('This memory is not available.');
    _state = ExploreWorkspaceState(
      status: _state.status,
      nodes: [..._state.nodes, WorkspaceNode(node: node)],
      edges: _state.edges,
      selectedNodeId: recordId,
    );
  }

  @override
  void selectNode(String recordId) {
    _state = ExploreWorkspaceState(
      status: _state.status,
      nodes: _state.nodes,
      edges: _state.edges,
      selectedNodeId: recordId,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) =>
      throw StateError('This view must use loaded memory data.');
}
