import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';

import 'android_contract_fixtures.dart';

void main() {
  test('failed workspace saves keep the in-memory projection optimistic',
      () async {
    final repository = FailingWorkspaces();
    final controller = ExploreWorkspaceControllerImpl(
      brainId: 'home',
      workspaces: repository,
      gateway: ControlledGateway(),
    );
    await controller.openNode(garden.id);
    repository.fail = true;

    await expectLater(controller.clearWorkspace(), throwsStateError);
    expect(controller.state.nodes, isEmpty);
    expect((await repository.load('home'))!.nodes.map((item) => item.node.id),
        contains(garden.id));

    repository.fail = false;
    await controller.clearWorkspace();
    expect(controller.state.nodes, isEmpty);
    expect((await repository.load('home'))!.nodes, isEmpty);
  });

  test('clear-deleted saves finish before later workspace writes', () async {
    final repository = OrderedWorkspaces();
    final controller = ExploreWorkspaceControllerImpl(
      brainId: 'home',
      workspaces: repository,
      gateway: ControlledGateway(),
      initialWorkspace: const Workspace(
        nodes: [
          WorkspaceNode(
            node: garden,
            status: WorkspaceItemStatus.missing,
          ),
          WorkspaceNode(node: layout),
        ],
        edges: [WorkspaceEdge(edge: edge)],
      ),
    );
    controller.clearDeleted();
    await repository.firstSaveStarted.future;

    var laterSaveCompleted = false;
    final laterSave = controller.clearWorkspace().then((_) {
      laterSaveCompleted = true;
    });
    await Future<void>.delayed(Duration.zero);
    expect(laterSaveCompleted, isFalse);

    repository.releaseFirstSave.complete();
    await laterSave;
    expect((await repository.load('home'))!.nodes, isEmpty);
  });

  test('failed initial node save leaves the loaded node in memory', () async {
    final repository = FailingWorkspaces()..fail = true;
    final controller = ExploreWorkspaceControllerImpl(
      brainId: 'home',
      workspaces: repository,
      gateway: ControlledGateway(),
    );
    await expectLater(controller.openNode(garden.id), throwsStateError);
    expect(controller.state.nodes.map((item) => item.node.id),
        contains(garden.id));
    expect(await repository.load('home'), isNull);
  });
}

final class OrderedWorkspaces implements GraphWorkspaceRepository {
  final firstSaveStarted = Completer<void>();
  final releaseFirstSave = Completer<void>();
  Workspace? workspace;
  var _saveCount = 0;

  @override
  Future<Workspace?> load(String brainId) async => workspace;

  @override
  Future<void> save(String brainId, Workspace workspace) async {
    if (_saveCount++ == 0) {
      firstSaveStarted.complete();
      await releaseFirstSave.future;
    }
    this.workspace = workspace;
  }
}

final class FailingWorkspaces implements GraphWorkspaceRepository {
  bool fail = false;
  Workspace? workspace;

  @override
  Future<Workspace?> load(String brainId) async => workspace;

  @override
  Future<void> save(String brainId, Workspace workspace) async {
    if (fail) throw StateError('Storage unavailable');
    this.workspace = workspace;
  }
}
