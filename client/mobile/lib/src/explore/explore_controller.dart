import 'dart:async';

import '../gateway/brain_gateway.dart';
import '../gateway/models.dart';
import '../persistence/models.dart';
import '../persistence/repositories.dart';

/// The current in-memory workspace projection.
///
/// The controller returns a fresh projection for every state transition. The
/// node and edge lists cannot be changed by a caller.
final class ExploreWorkspaceState {
  ExploreWorkspaceState({
    required this.status,
    required Iterable<WorkspaceNode> nodes,
    required Iterable<WorkspaceEdge> edges,
    this.selectedNodeId,
  })  : nodes = List<WorkspaceNode>.unmodifiable(nodes),
        edges = List<WorkspaceEdge>.unmodifiable(edges);

  final String? selectedNodeId;
  final WorkspaceItemStatus status;
  final List<WorkspaceNode> nodes;
  final List<WorkspaceEdge> edges;
}

/// Owns Explore workspace refresh, deletion, and clear behavior.
abstract interface class ExploreWorkspaceController {
  ExploreWorkspaceState get state;

  /// Completes when the currently scheduled refresh finishes.
  Future<void> get refreshCompleted;

  void selectNode(String recordId);

  Future<void> addSearchMatches(Iterable<GraphNode> nodes);

  Future<void> openNode(String recordId);

  Future<void> followEdge(String edgeId);

  Future<void> refresh();

  void clearDeleted();

  Future<void> clearWorkspace();
}

/// A persistence-backed Explore workspace controller.
///
/// [initialWorkspace] is a snapshot loaded by the caller. Use
/// [ExploreWorkspaceControllerImpl.load] when construction must read the
/// repository first.
final class ExploreWorkspaceControllerImpl
    implements ExploreWorkspaceController {
  ExploreWorkspaceControllerImpl({
    required String brainId,
    required GraphWorkspaceRepository workspaces,
    required BrainGateway gateway,
    Future<BrainGateway> Function()? resolveGateway,
    Workspace? initialWorkspace,
  })  : _brainId = brainId,
        _workspaces = workspaces,
        _gateway = gateway,
        _resolveGateway = resolveGateway,
        _fetchedAt = initialWorkspace?.fetchedAt,
        _state = _stateFromWorkspace(initialWorkspace ?? _emptyWorkspace());

  /// Loads one profile's workspace without contacting the server.
  static Future<ExploreWorkspaceControllerImpl> load({
    required String brainId,
    required GraphWorkspaceRepository workspaces,
    required BrainGateway gateway,
    Future<BrainGateway> Function()? resolveGateway,
  }) async {
    final workspace = await workspaces.load(brainId);
    return ExploreWorkspaceControllerImpl(
      brainId: brainId,
      workspaces: workspaces,
      gateway: gateway,
      resolveGateway: resolveGateway,
      initialWorkspace: workspace,
    );
  }

  final String _brainId;
  final GraphWorkspaceRepository _workspaces;
  final BrainGateway _gateway;
  final Future<BrainGateway> Function()? _resolveGateway;

  Future<BrainGateway> _currentGateway() async =>
      _resolveGateway == null ? _gateway : await _resolveGateway();
  DateTime? _fetchedAt;
  ExploreWorkspaceState _state;
  Future<void> _persistenceTail = Future<void>.value();
  Future<void>? _refreshInFlight;
  int _workspaceGeneration = 0;
  int _navigationGeneration = 0;

  @override
  ExploreWorkspaceState get state => _state;

  @override
  Future<void> get refreshCompleted => _refreshInFlight ?? Future<void>.value();

  @override
  void selectNode(String recordId) {
    _navigationGeneration++;
    _state = _stateFor(
      _state,
      selectedNodeId: recordId,
    );
  }

  @override
  Future<void> addSearchMatches(Iterable<GraphNode> matches) async {
    final returned = matches.toList(growable: false);
    if (returned.isEmpty) return;
    _navigationGeneration++;
    final nodes = List<WorkspaceNode>.of(_state.nodes);
    for (final node in returned) {
      _upsertNode(
        nodes,
        node,
        status: WorkspaceItemStatus.loaded,
        expanded: true,
        forceExpanded: true,
      );
    }
    await _persistAndSet(
      _stateFor(_state, nodes: nodes, selectedNodeId: returned.first.id),
      markFetched: false,
    );
  }

  @override
  Future<void> openNode(String recordId) async {
    final generation = _workspaceGeneration;
    final navigation = ++_navigationGeneration;
    final gateway = await _currentGateway();
    final detail = await gateway.getGraph(recordId);
    if (generation != _workspaceGeneration) return;
    final merged = mergeOpenedNode(_state, recordId, detail);
    final next = navigation == _navigationGeneration
        ? merged
        : _stateFor(merged, selectedNodeId: _state.selectedNodeId);
    await _persistAndSet(next);
  }

  @override
  Future<void> followEdge(String edgeId) async {
    final selected = _state.selectedNodeId;
    final workspaceEdge = _findEdge(_state.edges, edgeId);
    if (workspaceEdge == null ||
        workspaceEdge.status == WorkspaceItemStatus.missing) {
      return;
    }

    final edge = workspaceEdge.edge;
    final fromLoaded = _findNode(_state.nodes, edge.from) != null;
    final toLoaded = _findNode(_state.nodes, edge.to) != null;
    final target = fromLoaded != toLoaded
        ? (fromLoaded ? edge.to : edge.from)
        : (selected == edge.to ? edge.from : edge.to);
    await openNode(target);
  }

  @override
  Future<void> refresh() {
    final inFlight = _refreshInFlight;
    if (inFlight != null) return inFlight;

    late final Future<void> completion;
    completion = _performRefresh().whenComplete(() {
      if (identical(_refreshInFlight, completion)) {
        _refreshInFlight = null;
      }
    });
    _refreshInFlight = completion;
    return completion;
  }

  Future<void> _performRefresh() async {
    final generation = _workspaceGeneration;
    final expandedIds = _state.nodes
        .where((node) => node.expanded)
        .map((node) => node.node.id)
        .toList(growable: false);
    if (expandedIds.isEmpty) {
      return;
    }

    final gateway = await _currentGateway();
    final results = <GraphRefreshItem>[];
    for (var offset = 0; offset < expandedIds.length; offset += 200) {
      final end = (offset + 200 < expandedIds.length)
          ? offset + 200
          : expandedIds.length;
      final batch = expandedIds.sublist(offset, end);
      final response = await gateway.refreshGraph(batch);
      results.addAll(response.results);
    }

    if (generation != _workspaceGeneration) return;
    final next = mergeRefresh(_state, results);
    await _persistAndSet(next);
  }

  @override
  void clearDeleted() {
    final next = clearDeletedWorkspace(_state);
    final workspaceChanged = next.nodes.length != _state.nodes.length ||
        next.edges.length != _state.edges.length;
    final selectionChanged = _state.selectedNodeId != next.selectedNodeId;
    if (!workspaceChanged && !selectionChanged) {
      return;
    }
    _state = next;
    if (workspaceChanged) {
      unawaited(_queuePersistence(next).catchError((Object _) {}));
    }
  }

  @override
  Future<void> clearWorkspace() async {
    _workspaceGeneration++;
    _navigationGeneration++;
    _refreshInFlight = null;
    final next = _stateFor(
      _state,
      nodes: const <WorkspaceNode>[],
      edges: const <WorkspaceEdge>[],
      selectedNodeId: null,
    );
    await _persistAndSet(next, markFetched: false);
  }

  Future<void> _persistAndSet(
    ExploreWorkspaceState next, {
    bool markFetched = true,
  }) {
    _fetchedAt = markFetched ? DateTime.now().toUtc() : _fetchedAt;
    _state = next;
    return _queuePersistence(next);
  }

  Future<void> _queuePersistence(ExploreWorkspaceState state) {
    final workspace = _workspaceFromState(state, fetchedAt: _fetchedAt);
    final write = _persistenceTail.then<void>(
      (_) => _workspaces.save(_brainId, workspace),
    );
    _persistenceTail = write.then<void>(
      (_) {},
      onError: (Object _, StackTrace __) {},
    );
    return write;
  }
}

/// Merges a successful single-node read into [state].
///
/// This function has no side effects. It preserves list order, marks the
/// opened node expanded, and retains existing edge identity.
ExploreWorkspaceState mergeOpenedNode(
  ExploreWorkspaceState state,
  String requestedId,
  GraphNodeDetail detail,
) {
  final openedId = detail.node.id.isEmpty ? requestedId : detail.node.id;
  final nodes = List<WorkspaceNode>.of(state.nodes);
  final edges = List<WorkspaceEdge>.of(state.edges);

  _upsertNode(
    nodes,
    detail.node,
    status: WorkspaceItemStatus.loaded,
    expanded: true,
    forceExpanded: true,
  );

  _mergeConnections(
    nodes,
    edges,
    openedId,
    detail.connections,
    edgeStatus: (_) => WorkspaceItemStatus.loaded,
  );

  return _stateFor(
    state,
    nodes: nodes,
    edges: edges,
    selectedNodeId: openedId,
  );
}

/// Merges all successful batch-refresh results into one state transition.
///
/// Missing records and removed connections retain their cached projections so
/// the UI can render them as dimmed until the user clears deleted items.
ExploreWorkspaceState mergeRefresh(
  ExploreWorkspaceState state,
  Iterable<GraphRefreshItem> results,
) {
  final nodes = List<WorkspaceNode>.of(state.nodes);
  final edges = List<WorkspaceEdge>.of(state.edges);
  final resultList = List<GraphRefreshItem>.of(results);
  final found = <GraphRefreshFound>[];
  final missing = <GraphRefreshMissing>[];

  for (final result in resultList) {
    if (result is GraphRefreshFound) {
      found.add(result);
    } else if (result is GraphRefreshMissing) {
      missing.add(result);
    }
  }

  for (final result in found) {
    _mergeFoundRefresh(nodes, edges, result);
  }

  for (final result in missing) {
    _markNodeMissing(nodes, edges, result.id);
  }

  return _stateFor(
    state,
    nodes: nodes,
    edges: edges,
  );
}

/// Removes missing nodes and edges, including edges attached to those nodes.
ExploreWorkspaceState clearDeletedWorkspace(ExploreWorkspaceState state) {
  final removedNodeIds = state.nodes
      .where((node) => node.status == WorkspaceItemStatus.missing)
      .map((node) => node.node.id)
      .toSet();
  final nodes = state.nodes
      .where((node) => node.status != WorkspaceItemStatus.missing)
      .toList(growable: false);
  final edges = state.edges
      .where(
        (edge) =>
            edge.status != WorkspaceItemStatus.missing &&
            !removedNodeIds.contains(edge.edge.from) &&
            !removedNodeIds.contains(edge.edge.to),
      )
      .toList(growable: false);
  final nodeIds = nodes.map((node) => node.node.id).toSet();
  final selected = state.selectedNodeId;
  final selectedNodeId =
      selected != null && nodeIds.contains(selected) ? selected : null;

  return _stateFor(
    state,
    nodes: nodes,
    edges: edges,
    selectedNodeId: selectedNodeId,
  );
}

Workspace _workspaceFromState(
  ExploreWorkspaceState state, {
  required DateTime? fetchedAt,
}) {
  return Workspace(
    nodes: List<WorkspaceNode>.unmodifiable(state.nodes),
    edges: List<WorkspaceEdge>.unmodifiable(state.edges),
    fetchedAt: fetchedAt,
  );
}

ExploreWorkspaceState _stateFromWorkspace(Workspace workspace) {
  final nodes = _uniqueNodes(workspace.nodes);
  final edges = _uniqueEdges(workspace.edges);
  return ExploreWorkspaceState(
    status: _workspaceStatus(nodes, edges),
    nodes: nodes,
    edges: edges,
  );
}

Workspace _emptyWorkspace() => const Workspace(nodes: [], edges: []);

ExploreWorkspaceState _stateFor(
  ExploreWorkspaceState previous, {
  Iterable<WorkspaceNode>? nodes,
  Iterable<WorkspaceEdge>? edges,
  Object? selectedNodeId = _keepSelection,
}) {
  final nextNodes = nodes ?? previous.nodes;
  final nextEdges = edges ?? previous.edges;
  final nextSelection = identical(selectedNodeId, _keepSelection)
      ? previous.selectedNodeId
      : selectedNodeId as String?;
  return ExploreWorkspaceState(
    status: _workspaceStatus(nextNodes, nextEdges),
    nodes: nextNodes,
    edges: nextEdges,
    selectedNodeId: nextSelection,
  );
}

const _keepSelection = Object();

WorkspaceItemStatus _workspaceStatus(
  Iterable<WorkspaceNode> nodes,
  Iterable<WorkspaceEdge> edges,
) {
  if (nodes.any((node) => node.status == WorkspaceItemStatus.missing) ||
      edges.any((edge) => edge.status == WorkspaceItemStatus.missing)) {
    return WorkspaceItemStatus.missing;
  }
  if (nodes.any((node) => node.status == WorkspaceItemStatus.newItem) ||
      edges.any((edge) => edge.status == WorkspaceItemStatus.newItem)) {
    return WorkspaceItemStatus.newItem;
  }
  return WorkspaceItemStatus.loaded;
}

List<WorkspaceNode> _uniqueNodes(Iterable<WorkspaceNode> source) {
  final output = <WorkspaceNode>[];
  final indexes = <String, int>{};
  for (final node in source) {
    final index = indexes[node.node.id];
    if (index == null) {
      indexes[node.node.id] = output.length;
      output.add(node);
    } else {
      output[index] = node;
    }
  }
  return output;
}

List<WorkspaceEdge> _uniqueEdges(Iterable<WorkspaceEdge> source) {
  final output = <WorkspaceEdge>[];
  final indexes = <String, int>{};
  for (final edge in source) {
    final index = indexes[edge.edge.id];
    if (index == null) {
      indexes[edge.edge.id] = output.length;
      output.add(edge);
    } else {
      output[index] = edge;
    }
  }
  return output;
}

WorkspaceNode? _findNode(Iterable<WorkspaceNode> nodes, String id) {
  for (final node in nodes) {
    if (node.node.id == id) {
      return node;
    }
  }
  return null;
}

WorkspaceEdge? _findEdge(Iterable<WorkspaceEdge> edges, String id) {
  for (final edge in edges) {
    if (edge.edge.id == id) {
      return edge;
    }
  }
  return null;
}

void _upsertNode(
  List<WorkspaceNode> nodes,
  GraphNode node, {
  required WorkspaceItemStatus status,
  required bool expanded,
  bool forceExpanded = false,
}) {
  final index = nodes.indexWhere((entry) => entry.node.id == node.id);
  if (index == -1) {
    nodes.add(
      WorkspaceNode(
        node: node,
        status: status,
        expanded: expanded,
      ),
    );
    return;
  }

  final previous = nodes[index];
  nodes[index] = WorkspaceNode(
    node: node,
    status: status,
    expanded: forceExpanded ? true : previous.expanded,
  );
}

void _upsertEdge(
  List<WorkspaceEdge> edges,
  LinkedEdge edge, {
  required WorkspaceItemStatus status,
}) {
  final index = edges.indexWhere((entry) => entry.edge.id == edge.id);
  if (index == -1) {
    edges.add(WorkspaceEdge(edge: edge, status: status));
    return;
  }

  final previous = edges[index];
  final nextStatus = previous.status == WorkspaceItemStatus.missing
      ? WorkspaceItemStatus.loaded
      : status;
  edges[index] = WorkspaceEdge(edge: edge, status: nextStatus);
}

void _markAbsentConnectionsMissing(
  List<WorkspaceEdge> edges,
  String nodeId,
  Set<String> returnedEdgeIds,
) {
  for (var index = 0; index < edges.length; index++) {
    final current = edges[index];
    final incident = current.edge.from == nodeId || current.edge.to == nodeId;
    if (incident && !returnedEdgeIds.contains(current.edge.id)) {
      edges[index] = WorkspaceEdge(
        edge: current.edge,
        status: WorkspaceItemStatus.missing,
      );
    }
  }
}

void _mergeFoundRefresh(
  List<WorkspaceNode> nodes,
  List<WorkspaceEdge> edges,
  GraphRefreshFound result,
) {
  _upsertNode(
    nodes,
    result.node,
    status: WorkspaceItemStatus.loaded,
    expanded: true,
    forceExpanded: false,
  );
  final existingEdgeIds = edges.map((edge) => edge.edge.id).toSet();
  _mergeConnections(
    nodes,
    edges,
    result.id,
    result.connections,
    edgeStatus: (edge) => existingEdgeIds.contains(edge.id)
        ? WorkspaceItemStatus.loaded
        : WorkspaceItemStatus.newItem,
  );
}

void _mergeConnections(
  List<WorkspaceNode> nodes,
  List<WorkspaceEdge> edges,
  String nodeId,
  Iterable<GraphConnection> connections, {
  required WorkspaceItemStatus Function(LinkedEdge edge) edgeStatus,
}) {
  final returnedEdgeIds = <String>{};
  for (final connection in connections) {
    returnedEdgeIds.add(connection.edge.id);
    final existingNode = _findNode(nodes, connection.node.id);
    if (existingNode != null) {
      _upsertNode(
        nodes,
        connection.node,
        status: existingNode.status == WorkspaceItemStatus.missing
            ? WorkspaceItemStatus.loaded
            : existingNode.status,
        expanded: existingNode.expanded,
      );
    }
    _upsertEdge(
      edges,
      connection.edge,
      status: edgeStatus(connection.edge),
    );
  }
  _markAbsentConnectionsMissing(edges, nodeId, returnedEdgeIds);
}

void _markNodeMissing(
  List<WorkspaceNode> nodes,
  List<WorkspaceEdge> edges,
  String id,
) {
  final nodeIndex = nodes.indexWhere((node) => node.node.id == id);
  if (nodeIndex != -1) {
    final node = nodes[nodeIndex];
    nodes[nodeIndex] = WorkspaceNode(
      node: node.node,
      status: WorkspaceItemStatus.missing,
      expanded: node.expanded,
    );
  }
  for (var index = 0; index < edges.length; index++) {
    final edge = edges[index];
    if (edge.edge.from == id || edge.edge.to == id) {
      edges[index] = WorkspaceEdge(
        edge: edge.edge,
        status: WorkspaceItemStatus.missing,
      );
    }
  }
}
