import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';
import 'android_contract_fixtures.dart';

void main() {
  late Directory root;
  late MobileStore store;
  late String home;
  late ControlledGateway gateway;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('explore-contract-');
    addTearDown(() => root.delete(recursive: true));
    store = await openTestMobileStore('${root.path}/mobile.db');
    addTearDown(() => store.close());
    home = await addBrain(store);
    gateway = ControlledGateway();
    await store.workspaces.save(
        home,
        const Workspace(nodes: [
          WorkspaceNode(node: garden, expanded: true),
          WorkspaceNode(node: layout)
        ], edges: [
          WorkspaceEdge(edge: edge)
        ]));
  });
  Future<ExploreWorkspaceController> controller() => createExploreController(
      brainId: home, workspaces: store.workspaces, gateway: gateway);

  test(
      'opening and following nodes merges directed connections and preserves existing nodes',
      () async {
    final c = await controller();
    await c.openNode(garden.id);
    expect(c.state.nodes.map((n) => n.node.id),
        containsAll([garden.id, layout.id]));
    expect(c.state.edges.map((e) => e.edge.id), contains(edge.id));
    gateway.nodeDetail = const GraphNodeDetail(node: layout, connections: []);
    await c.followEdge(edge.id);
    expect(c.state.nodes.singleWhere((n) => n.node.id == layout.id).expanded,
        isTrue);
    expect(c.state.nodes.map((n) => n.node.id), contains(garden.id));
  });
  test(
      'refresh adds edges without expanding unloaded destinations and reuses loaded destinations',
      () async {
    const newNode = GraphNode(id: 'entity:new', table: 'entity', name: 'New');
    const newEdge = LinkedEdge(
        id: 'references:2',
        table: 'references',
        from: 'entity:garden',
        to: 'entity:new');
    gateway.refreshResult = const GraphRefreshResult(results: [
      GraphRefreshFound(id: 'entity:garden', node: garden, connections: [
        GraphConnection(edge: edge, node: layout),
        GraphConnection(edge: newEdge, node: newNode)
      ])
    ]);
    final c = await controller();
    await c.refresh();
    expect(c.state.edges.map((e) => e.edge.id),
        containsAll([edge.id, newEdge.id]));
    expect(c.state.nodes.where((n) => n.node.id == layout.id), hasLength(1));
    expect(c.state.nodes.where((n) => n.node.id == newNode.id), isEmpty);
    expect(c.state.edges.singleWhere((e) => e.edge.id == newEdge.id).status,
        WorkspaceItemStatus.newItem);
  });
  test('following an incoming dangling edge reveals only its other endpoint',
      () async {
    const source =
        GraphNode(id: 'entity:source', table: 'entity', name: 'Source');
    const another =
        GraphNode(id: 'entity:other', table: 'entity', name: 'Other');
    const incoming = LinkedEdge(
        id: 'references:incoming',
        table: 'references',
        from: 'entity:source',
        to: 'entity:garden');
    const next = LinkedEdge(
        id: 'references:next',
        table: 'references',
        from: 'entity:source',
        to: 'entity:other');
    await store.workspaces.save(
        home,
        const Workspace(
            nodes: [WorkspaceNode(node: garden, expanded: true)],
            edges: [WorkspaceEdge(edge: incoming)]));
    gateway.nodeDetail = const GraphNodeDetail(node: source, connections: [
      GraphConnection(edge: incoming, node: garden),
      GraphConnection(edge: next, node: another),
    ]);
    final c = await controller();
    await c.followEdge(incoming.id);
    expect(c.state.selectedNodeId, source.id);
    expect(c.state.nodes.map((n) => n.node.id),
        containsAll([garden.id, source.id]));
    expect(c.state.nodes.map((n) => n.node.id), isNot(contains(another.id)));
    expect(c.state.edges.map((e) => e.edge.id),
        containsAll([incoming.id, next.id]));
    final reopened = await controller();
    expect(reopened.state.nodes.map((n) => n.node.id),
        isNot(contains(another.id)));
    expect(reopened.state.edges.map((e) => e.edge.id), contains(next.id));
  });
  test('refresh keeps previously cached article nodes and links in place',
      () async {
    const previous = GraphNode(
      id: 'note:layout',
      table: 'note',
      content: 'Cached text',
    );
    const soil = GraphNode(
      id: 'article:soil',
      table: 'article',
      summary: 'Soil test',
    );
    const link = LinkedEdge(
      id: 'relates_to:2',
      table: 'relates_to',
      from: 'article:soil',
      to: 'article:layout',
      context: 'Preparing the beds',
    );
    await store.workspaces.save(
        home,
        const Workspace(
          nodes: [WorkspaceNode(node: previous, expanded: true)],
          edges: [
            WorkspaceEdge(
                edge: LinkedEdge(
              id: 'references:1',
              table: 'references',
              from: 'note:layout',
              to: 'entity:garden',
            )),
            WorkspaceEdge(
                edge: LinkedEdge(
              id: 'relates_to:2',
              table: 'relates_to',
              from: 'note:soil',
              to: 'note:layout',
              context: 'Preparing the beds',
            )),
          ],
        ));
    gateway.refreshResult = const GraphRefreshResult(results: [
      GraphRefreshFound(id: 'article:layout', node: layout, connections: [
        GraphConnection(edge: edge, node: garden),
        GraphConnection(edge: link, node: soil),
      ]),
    ]);
    final c = await controller();
    expect(c.state.nodes.single.node.content, 'Cached text');
    final cachedLink = c.state.edges.singleWhere((e) => e.edge.id == link.id);
    expect(cachedLink.edge.from, soil.id);
    expect(cachedLink.edge.to, layout.id);

    await c.refresh();

    expect(gateway.refreshRequests.single, [layout.id]);
    final refreshed = c.state.nodes.single;
    expect(refreshed.node.id, layout.id);
    expect(refreshed.node.content, layout.content);
    expect(refreshed.expanded, isTrue);
    expect(c.state.edges.map((item) => item.edge.id),
        unorderedEquals([edge.id, link.id]));
    expect(
        c.state.edges
            .every((item) => item.status == WorkspaceItemStatus.loaded),
        isTrue);
  });
  test('failed refresh retains cached node and edge content and status',
      () async {
    final c = await controller();
    gateway.failure = const NetworkException('offline');
    await expectLater(c.refresh(), throwsA(isA<BrainClientException>()));
    expect(c.state.nodes.map((n) => n.node.id),
        containsAll([garden.id, layout.id]));
    expect(c.state.nodes.every((n) => n.status == WorkspaceItemStatus.loaded),
        isTrue);
    expect(c.state.edges.single.edge.id, edge.id);
    expect(c.state.edges.single.status, WorkspaceItemStatus.loaded);
  });
  test(
      'confirmed missing nodes and absent edges stay dimmed until local clear-deleted',
      () async {
    gateway.refreshResult = const GraphRefreshResult(
        results: [GraphRefreshMissing(id: 'entity:garden')]);
    final c = await controller();
    await c.refresh();
    expect(c.state.nodes.singleWhere((n) => n.node.id == garden.id).status,
        WorkspaceItemStatus.missing);
    expect(c.state.edges.single.status, WorkspaceItemStatus.missing);
    gateway.failure = StateError('clear must remain local');
    c.clearDeleted();
    expect(c.state.nodes.map((n) => n.node.id), [layout.id]);
    expect(c.state.edges, isEmpty);
  });
  test(
      'found refresh marks removed connections missing rather than erasing cached edges',
      () async {
    gateway.refreshResult = const GraphRefreshResult(results: [
      GraphRefreshFound(id: 'entity:garden', node: garden, connections: [])
    ]);
    final c = await controller();
    await c.refresh();
    expect(c.state.edges.single.edge.id, edge.id);
    expect(c.state.edges.single.status, WorkspaceItemStatus.missing);
    expect(c.state.nodes.singleWhere((n) => n.node.id == layout.id).status,
        WorkspaceItemStatus.loaded);
  });
  test('canvas and detail share selected node and loaded data', () async {
    final c = await controller();
    c.selectNode(layout.id);
    expect(c.state.selectedNodeId, layout.id);
    expect(
        c.state.nodes
            .singleWhere((n) => n.node.id == c.state.selectedNodeId)
            .node
            .content,
        layout.content);
    c.selectNode(garden.id);
    expect(c.state.selectedNodeId, garden.id);
    expect(c.state.edges.single.edge.from, layout.id);
  });
  test('explicit clear persists an empty workspace without server requests',
      () async {
    final c = await controller();
    gateway.failure = StateError('offline');
    await c.clearWorkspace();
    expect(c.state.nodes, isEmpty);
    expect(c.state.edges, isEmpty);
    final reopened = await controller();
    expect(reopened.state.nodes, isEmpty);
    expect(reopened.state.edges, isEmpty);
  });
}
