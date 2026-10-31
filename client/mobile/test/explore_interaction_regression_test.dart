import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/src/explore/explore_controller.dart';
import 'package:second_brain_mobile/src/explore/graph_canvas.dart';
import 'package:second_brain_mobile/src/gateway/brain_gateway.dart';
import 'package:second_brain_mobile/src/gateway/models.dart';
import 'package:second_brain_mobile/src/persistence/models.dart';
import 'package:second_brain_mobile/src/screens/explore_screen.dart';

void main() {
  for (final destination in [1, 3, 4]) {
    testWidgets('Parallel edges remain tappable toward node $destination',
        (tester) async {
      await tester.binding.setSurfaceSize(const Size(1000, 700));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final nodes = List.generate(
        5,
        (index) => WorkspaceNode(
          node:
              GraphNode(id: 'entity:$index', table: 'entity', name: 'N$index'),
        ),
      );
      final selected = <String>[];
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: GraphCanvas(
            height: 560,
            state: ExploreWorkspaceState(
              status: WorkspaceItemStatus.loaded,
              nodes: nodes,
              edges: [
                WorkspaceEdge(
                  edge: LinkedEdge(
                    id: 'references:a',
                    table: 'references',
                    from: 'entity:0',
                    to: 'entity:$destination',
                    context: 'First connection',
                  ),
                ),
                WorkspaceEdge(
                  edge: LinkedEdge(
                    id: 'references:b',
                    table: 'references',
                    from: 'entity:$destination',
                    to: 'entity:0',
                    context: 'Second connection',
                  ),
                ),
              ],
            ),
            onSelectEdge: selected.add,
          ),
        ),
      ));
      final first = find.byTooltip('First connection → N$destination');
      final second = find.byTooltip('Second connection → N0');
      expect(tester.getRect(first).overlaps(tester.getRect(second)), isFalse);
      await tester.tap(first);
      await tester.tap(second);
      expect(selected, ['references:a', 'references:b']);
    });
  }

  testWidgets('Independent graph components do not overlap', (tester) async {
    await tester.binding.setSurfaceSize(const Size(1000, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    const nodes = [
      WorkspaceNode(
          node: GraphNode(id: 'entity:a1', table: 'entity', name: 'A1')),
      WorkspaceNode(
          node: GraphNode(id: 'entity:a2', table: 'entity', name: 'A2')),
      WorkspaceNode(
          node: GraphNode(id: 'entity:b1', table: 'entity', name: 'B1')),
      WorkspaceNode(
          node: GraphNode(id: 'entity:b2', table: 'entity', name: 'B2')),
    ];
    const edges = [
      WorkspaceEdge(
        edge: LinkedEdge(
          id: 'references:a',
          table: 'references',
          from: 'entity:a1',
          to: 'entity:a2',
        ),
      ),
      WorkspaceEdge(
        edge: LinkedEdge(
          id: 'references:b',
          table: 'references',
          from: 'entity:b1',
          to: 'entity:b2',
        ),
      ),
    ];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: GraphCanvas(
          height: 560,
          state: ExploreWorkspaceState(
            status: WorkspaceItemStatus.loaded,
            nodes: nodes,
            edges: edges,
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();

    Rect cardBounds(Iterable<String> labels) {
      final cards = labels
          .map((label) => tester.getRect(find
              .ancestor(
                of: find.text(label),
                matching: find.byType(Card),
              )
              .first))
          .toList();
      return Rect.fromLTRB(
        cards.map((rect) => rect.left).reduce(math.min),
        cards.map((rect) => rect.top).reduce(math.min),
        cards.map((rect) => rect.right).reduce(math.max),
        cards.map((rect) => rect.bottom).reduce(math.max),
      );
    }

    expect(
        cardBounds(['A1', 'A2']).overlaps(cardBounds(['B1', 'B2'])), isFalse);
  });

  testWidgets('selection changes keep existing memories in place',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(1000, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final layoutController = GraphCanvasController();
    addTearDown(layoutController.dispose);
    const node0 = GraphNode(id: 'entity:0', table: 'entity', name: 'N0');
    const node1 = GraphNode(id: 'entity:1', table: 'entity', name: 'N1');
    const edge = LinkedEdge(
        id: 'references:1',
        table: 'references',
        from: 'entity:0',
        to: 'entity:1');

    Widget canvas(ExploreWorkspaceState state) => MaterialApp(
          home: Scaffold(
            body: GraphCanvas(
              height: 560,
              state: state,
              layoutController: layoutController,
              onSelectNode: (_) {},
            ),
          ),
        );

    await tester.pumpWidget(canvas(ExploreWorkspaceState(
      status: WorkspaceItemStatus.loaded,
      nodes: const [WorkspaceNode(node: node0), WorkspaceNode(node: node1)],
      edges: const [WorkspaceEdge(edge: edge)],
    )));
    await tester.pumpAndSettle();
    final before0 = tester.getCenter(find.text('N0'));
    final before1 = tester.getCenter(find.text('N1'));

    await tester.pumpWidget(canvas(ExploreWorkspaceState(
      status: WorkspaceItemStatus.loaded,
      nodes: const [WorkspaceNode(node: node0), WorkspaceNode(node: node1)],
      edges: const [WorkspaceEdge(edge: edge)],
      selectedNodeId: node1.id,
    )));
    await tester.pumpAndSettle();

    expect(
        (tester.getCenter(find.text('N0')) - before0).distance, lessThan(0.5));
    expect(
        (tester.getCenter(find.text('N1')) - before1).distance, lessThan(0.5));
  });

  testWidgets('opening new connections keeps existing memories in place',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(1000, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final layoutController = GraphCanvasController();
    addTearDown(layoutController.dispose);
    const node0 = GraphNode(id: 'entity:0', table: 'entity', name: 'N0');
    const node1 = GraphNode(id: 'entity:1', table: 'entity', name: 'N1');
    const node2 = GraphNode(id: 'entity:2', table: 'entity', name: 'N2');
    const edge01 = LinkedEdge(
        id: 'references:01',
        table: 'references',
        from: 'entity:0',
        to: 'entity:1');
    const edge12 = LinkedEdge(
        id: 'references:12',
        table: 'references',
        from: 'entity:1',
        to: 'entity:2');

    Widget canvas(ExploreWorkspaceState state) => MaterialApp(
          home: Scaffold(
            body: GraphCanvas(
              height: 560,
              state: state,
              layoutController: layoutController,
              onSelectNode: (_) {},
            ),
          ),
        );

    await tester.pumpWidget(canvas(ExploreWorkspaceState(
      status: WorkspaceItemStatus.loaded,
      nodes: const [WorkspaceNode(node: node0), WorkspaceNode(node: node1)],
      edges: const [WorkspaceEdge(edge: edge01)],
    )));
    await tester.pumpAndSettle();
    final before0 = tester.getCenter(find.text('N0'));
    final before1 = tester.getCenter(find.text('N1'));

    await tester.pumpWidget(canvas(ExploreWorkspaceState(
      status: WorkspaceItemStatus.loaded,
      nodes: const [
        WorkspaceNode(node: node0),
        WorkspaceNode(node: node1),
        WorkspaceNode(node: node2),
      ],
      edges: const [WorkspaceEdge(edge: edge01), WorkspaceEdge(edge: edge12)],
    )));
    await tester.pumpAndSettle();

    expect(
        (tester.getCenter(find.text('N0')) - before0).distance, lessThan(0.5));
    expect(
        (tester.getCenter(find.text('N1')) - before1).distance, lessThan(0.5));
    expect(find.text('N2'), findsOneWidget);
  });

  testWidgets('Move mode taps do not open memories', (tester) async {
    await tester.binding.setSurfaceSize(const Size(1000, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final opened = <String>[];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: GraphCanvas(
          height: 560,
          state: ExploreWorkspaceState(
            status: WorkspaceItemStatus.loaded,
            nodes: const [
              WorkspaceNode(
                  node: GraphNode(
                      id: 'entity:0', table: 'entity', name: 'N0')),
            ],
            edges: const [],
          ),
          onSelectNode: opened.add,
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Move nodes'));
    await tester.pump();
    await tester.tap(find.text('N0'));
    await tester.pump();
    expect(opened, isEmpty);
  });

  testWidgets('dragging a memory moves it without panning the canvas',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(1000, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    const nodes = [
      WorkspaceNode(
          node: GraphNode(id: 'entity:0', table: 'entity', name: 'N0')),
      WorkspaceNode(
          node: GraphNode(id: 'entity:1', table: 'entity', name: 'N1')),
    ];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: GraphCanvas(
          height: 560,
          state: ExploreWorkspaceState(
            status: WorkspaceItemStatus.loaded,
            nodes: nodes,
            edges: const [],
          ),
          onSelectNode: (_) {},
        ),
      ),
    ));
    await tester.pumpAndSettle();
    final before0 = tester.getCenter(find.text('N0'));
    final before1 = tester.getCenter(find.text('N1'));
    await tester.drag(find.text('N0'), const Offset(80, 0));
    await tester.pump();
    final after0 = tester.getCenter(find.text('N0'));
    final after1 = tester.getCenter(find.text('N1'));
    expect(after0.dx, greaterThan(before0.dx + 40));
    expect(after0.dx, lessThan(before0.dx + 120));
    expect((after1 - before1).distance, lessThan(0.5));
  });

  testWidgets('Move mode lets users drag a node', (tester) async {
    await tester.binding.setSurfaceSize(const Size(1000, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final nodes = List.generate(
      2,
      (index) => WorkspaceNode(
        node: GraphNode(id: 'entity:$index', table: 'entity', name: 'N$index'),
      ),
    );
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: GraphCanvas(
          height: 560,
          state: ExploreWorkspaceState(
            status: WorkspaceItemStatus.loaded,
            nodes: nodes,
            edges: const [],
          ),
          onSelectNode: (_) {},
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Move nodes'));
    await tester.pump();
    final node = find.descendant(
      of: find.byType(GraphCanvas),
      matching: find.text('N0'),
    );
    final before = tester.getCenter(node);
    final gesture = await tester.startGesture(before);
    await tester.pump(const Duration(milliseconds: 100));
    await gesture.moveBy(const Offset(80, 0));
    await tester.pump();
    await gesture.up();
    expect(tester.getCenter(node).dx, greaterThan(before.dx + 20));
  });

  testWidgets('Empty submission does not strand an active search',
      (tester) async {
    final gateway = _SearchGateway();
    await tester.pumpWidget(MaterialApp(
      home: ExploreScreen(controller: _EmptyController(), gateway: gateway),
    ));
    await tester.enterText(find.byType(TextField), 'garden');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pump();
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    await tester.enterText(find.byType(TextField), '   ');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pump();
    gateway.result
        .complete(const MemorySearchResult(nodes: [], unprocessed: []));
    await tester.pumpAndSettle();
    expect(find.byType(LinearProgressIndicator), findsNothing);
  });
}

final class _SearchGateway implements BrainGraphGateway {
  final result = Completer<MemorySearchResult>();

  @override
  Future<MemorySearchResult> searchMemory(String query, {int? limit}) =>
      result.future;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

final class _EmptyController implements ExploreWorkspaceController {
  @override
  ExploreWorkspaceState get state => ExploreWorkspaceState(
        status: WorkspaceItemStatus.loaded,
        nodes: const [],
        edges: const [],
      );

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
