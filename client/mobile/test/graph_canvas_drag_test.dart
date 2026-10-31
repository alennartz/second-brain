import 'dart:ui' show SemanticsAction;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/src/explore/explore_controller.dart';
import 'package:second_brain_mobile/src/explore/graph_canvas.dart';
import 'package:second_brain_mobile/src/gateway/models.dart';
import 'package:second_brain_mobile/src/persistence/models.dart';

void main() {
  testWidgets('dragging a memory body pans the graph in normal mode',
      (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    final first = tester.getCenter(find.text('First'));
    final second = tester.getCenter(find.text('Second'));
    final positions = layout.positions;

    await tester.drag(find.text('First'), const Offset(70, 30));
    await tester.pumpAndSettle();

    final firstDelta = tester.getCenter(find.text('First')) - first;
    final secondDelta = tester.getCenter(find.text('Second')) - second;
    expect(firstDelta.distance, greaterThan(30));
    expect((firstDelta - secondDelta).distance, lessThan(1));
    expect(layout.positions, positions);
    expect(layout.pinnedNodeIds, isEmpty);
  });

  testWidgets('dragging the handle moves only that memory in normal mode',
      (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    final first = tester.getCenter(find.text('First'));
    final second = tester.getCenter(find.text('Second'));
    final positions = layout.positions;
    final handle = find.byTooltip('Move First');

    await tester.drag(handle, const Offset(70, 30));
    await tester.pumpAndSettle();

    expect((tester.getCenter(find.text('First')) - first).distance,
        greaterThan(30));
    expect(
        (tester.getCenter(find.text('Second')) - second).distance, lessThan(1));
    expect(layout.positions['entity:first'], isNot(positions['entity:first']));
    expect(layout.positions['entity:second'], positions['entity:second']);
    expect(layout.pinnedNodeIds, contains('entity:first'));
  });

  testWidgets('a continuous handle drag follows the finger in pan mode',
      (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    final start = tester.getCenter(find.text('First'));
    final other = tester.getCenter(find.text('Second'));
    final handle = find.byTooltip('Move First');
    await tester.timedDrag(
        handle, const Offset(100, 40), const Duration(milliseconds: 600));
    await tester.pumpAndSettle();
    final delta = tester.getCenter(find.text('First')) - start;
    expect((delta - const Offset(100, 40)).distance, lessThan(10));
    expect(
        (tester.getCenter(find.text('Second')) - other).distance, lessThan(1));
  });

  testWidgets('the handle remains usable when zoomed out on a phone',
      (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout, size: const Size(390, 750));
    for (var i = 0; i < 8; i++) {
      await tester.tap(find.byTooltip('Zoom out'));
      await tester.pump();
    }
    final first = tester.getCenter(find.text('First'));
    final second = tester.getCenter(find.text('Second'));
    final handle = find.byTooltip('Move First');
    final start = tester.getCenter(handle);
    await tester.timedDragFrom(
        start, const Offset(80, 30), const Duration(milliseconds: 500));
    await tester.pumpAndSettle();
    expect((tester.getCenter(find.text('First')) - first).distance,
        greaterThan(30));
    expect(
        (tester.getCenter(find.text('Second')) - second).distance, lessThan(1));
    expect(layout.pinnedNodeIds, contains('entity:first'));
  });

  testWidgets('the rest of a zoomed-out memory still pans the graph',
      (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout, size: const Size(390, 750));
    for (var i = 0; i < 8; i++) {
      await tester.tap(find.byTooltip('Zoom out'));
      await tester.pump();
    }
    final first = tester.getCenter(find.text('First'));
    final second = tester.getCenter(find.text('Second'));
    final card =
        find.ancestor(of: find.text('First'), matching: find.byType(Card));
    final bounds = tester.getRect(card.first);
    await tester.timedDragFrom(
      Offset(bounds.left + 2, bounds.center.dy),
      const Offset(80, 30),
      const Duration(milliseconds: 500),
    );
    await tester.pumpAndSettle();
    final firstDelta = tester.getCenter(find.text('First')) - first;
    final secondDelta = tester.getCenter(find.text('Second')) - second;
    expect(firstDelta.distance, greaterThan(30));
    expect((firstDelta - secondDelta).distance, lessThan(1));
    expect(layout.pinnedNodeIds, isEmpty);
  });

  testWidgets('move mode drags the memory body without panning',
      (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    await tester.tap(find.byTooltip('Move nodes'));
    await tester.pump();
    final first = tester.getCenter(find.text('First'));
    final second = tester.getCenter(find.text('Second'));
    final positions = layout.positions;

    await tester.drag(find.text('First'), const Offset(70, 30));
    await tester.pumpAndSettle();

    expect((tester.getCenter(find.text('First')) - first).distance,
        greaterThan(30));
    expect(
        (tester.getCenter(find.text('Second')) - second).distance, lessThan(1));
    expect(layout.positions['entity:first'], isNot(positions['entity:first']));
    expect(layout.positions['entity:second'], positions['entity:second']);
  });

  testWidgets('moving a node left past the graph origin stays visible',
      (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    await tester.tap(find.byTooltip('Move nodes'));
    await tester.pump();
    final firstBefore = tester.getCenter(find.text('First'));
    final secondBefore = tester.getCenter(find.text('Second'));

    await tester.timedDrag(
      find.text('First'),
      const Offset(-700, 0),
      const Duration(milliseconds: 700),
    );
    await tester.pumpAndSettle();

    final firstPosition = layout.positions['entity:first']!.dx;
    expect(firstPosition, lessThan(0));
    expect(find.text('First'), findsOneWidget);
    expect((tester.getCenter(find.text('First')) - firstBefore).dx,
        lessThan(-100));
    expect((tester.getCenter(find.text('Second')) - secondBefore).distance,
        lessThan(1));
  });

  testWidgets('panning has no finite edge margin', (tester) async {
    await tester.binding.setSurfaceSize(const Size(1000, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: GraphCanvas(
          height: 560,
          state: ExploreWorkspaceState(
            status: WorkspaceItemStatus.loaded,
            nodes: [],
            edges: [],
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    final viewer =
        tester.widget<InteractiveViewer>(find.byType(InteractiveViewer));
    expect(viewer.boundaryMargin.horizontal.isInfinite, isTrue);
    expect(viewer.boundaryMargin.vertical.isInfinite, isTrue);
    final before = viewer.transformationController!.value.storage[12];
    for (var i = 0; i < 4; i++) {
      await tester.timedDragFrom(
        const Offset(500, 280),
        const Offset(-600, 0),
        const Duration(milliseconds: 500),
      );
      await tester.pumpAndSettle();
    }
    final after = viewer.transformationController!.value.storage[12];
    expect(after - before, lessThan(-2000));
  });

  testWidgets('move mode also drags from the handle', (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    await tester.tap(find.byTooltip('Move nodes'));
    await tester.pump();
    final positions = layout.positions;
    final handle = find.byTooltip('Move First');

    await tester.drag(handle, const Offset(70, 30));
    await tester.pumpAndSettle();

    expect(layout.positions['entity:first'], isNot(positions['entity:first']));
    expect(layout.positions['entity:second'], positions['entity:second']);
  });

  testWidgets('normal mode retains node taps and accessibility',
      (tester) async {
    final semantics = tester.ensureSemantics();
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    final selected = <String>[];
    await _showGraph(tester, layout, onSelectNode: selected.add);

    final node = find.bySemanticsLabel(RegExp(r'^First\.'));
    try {
      expect(
          tester
              .getSemantics(node)
              .getSemanticsData()
              .hasAction(SemanticsAction.tap),
          isTrue);
    } finally {
      semantics.dispose();
    }
    await tester.tap(find.text('First'));
    await tester.pump();
    expect(selected, ['entity:first']);
    final handle = find.byTooltip('Move First');
    await tester.tap(handle);
    await tester.pump();
    expect(selected, ['entity:first', 'entity:first']);
    await tester.tap(find.byTooltip('Move nodes'));
    await tester.pump();
    await tester.tap(find.text('First'));
    await tester.pump();
    expect(selected, ['entity:first', 'entity:first']);
  });

  testWidgets('six-dot grip stays inset from the node border', (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    final card = find
        .ancestor(
          of: find.text('First'),
          matching: find.byType(Card),
        )
        .first;
    final icon = find.descendant(
      of: find.byTooltip('Move First'),
      matching: find.byIcon(Icons.drag_indicator),
    );
    final cardRect = tester.getRect(card);
    final iconRect = tester.getRect(icon);
    expect(cardRect.right - iconRect.right, greaterThan(1));
    expect(iconRect.top - cardRect.top, greaterThan(1));
  });

  testWidgets('six-dot grip is centered in its drag target', (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    final icon = find.descendant(
      of: find.byTooltip('Move First'),
      matching: find.byIcon(Icons.drag_indicator),
    );
    final handle = find
        .ancestor(
          of: find.byTooltip('Move First'),
          matching: find.byType(GestureDetector),
        )
        .first;
    expect((tester.getCenter(icon) - tester.getCenter(handle)).distance,
        lessThan(0.5));
    expect(find.byIcon(Icons.drag_indicator), findsNWidgets(2));
  });

  testWidgets('accessibility scroll moves a memory without panning',
      (tester) async {
    final semantics = tester.ensureSemantics();
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    try {
      await _showGraph(tester, layout);
      final before = layout.positions;
      final other = tester.getCenter(find.text('Second'));
      final node =
          tester.getSemantics(find.bySemanticsLabel(RegExp(r'^First\.')));
      expect(node.getSemanticsData().hasAction(SemanticsAction.scrollRight),
          isTrue);
      node.owner!.performAction(node.id, SemanticsAction.scrollRight);
      await tester.pump();
      expect(layout.positions['entity:first']!.dx,
          greaterThan(before['entity:first']!.dx));
      expect((tester.getCenter(find.text('Second')) - other).distance,
          lessThan(1));
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('pinching over a memory zooms without moving nodes',
      (tester) async {
    final layout = GraphCanvasController();
    addTearDown(layout.dispose);
    await _showGraph(tester, layout);
    await tester.tap(find.byTooltip('Zoom out'));
    await tester.pump();
    final before = (tester.getCenter(find.text('First')) -
            tester.getCenter(find.text('Second')))
        .distance;
    final positions = layout.positions;
    final center = tester.getCenter(find.text('First'));
    final first = await tester.startGesture(center);
    final second = await tester.startGesture(center + const Offset(-40, 0));
    await first.moveBy(const Offset(20, 0));
    await second.moveBy(const Offset(-20, 0));
    await tester.pump();
    await first.up();
    await second.up();
    await tester.pumpAndSettle();

    final after = (tester.getCenter(find.text('First')) -
            tester.getCenter(find.text('Second')))
        .distance;
    expect(after, greaterThan(before));
    expect(layout.positions, positions);
    expect(layout.pinnedNodeIds, isEmpty);
  });
}

Future<void> _showGraph(
  WidgetTester tester,
  GraphCanvasController layout, {
  ValueChanged<String>? onSelectNode,
  Size size = const Size(1000, 700),
}) async {
  await tester.binding.setSurfaceSize(size);
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(MaterialApp(
    home: Scaffold(
      body: GraphCanvas(
        height: 560,
        layoutController: layout,
        onSelectNode: onSelectNode,
        state: ExploreWorkspaceState(
          status: WorkspaceItemStatus.loaded,
          nodes: const [
            WorkspaceNode(
              node:
                  GraphNode(id: 'entity:first', table: 'entity', name: 'First'),
            ),
            WorkspaceNode(
              node: GraphNode(
                  id: 'entity:second', table: 'entity', name: 'Second'),
            ),
          ],
          edges: const [],
        ),
      ),
    ),
  ));
  await tester.pumpAndSettle();
}
