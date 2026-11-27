import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';

const node = {
  'id': 'article:layout',
  'table': 'article',
  'content': 'The [[Garden|entity:garden]] is behind the shed.',
};
const reference = {
  'edge': {
    'id': 'references:1',
    'table': 'references',
    'from': 'article:layout',
    'to': 'entity:garden',
    'count': 1,
  },
  'node': {'id': 'entity:garden', 'table': 'entity', 'name': 'Garden'},
};
const relation = {
  'edge': {
    'id': 'relates_to:1',
    'table': 'relates_to',
    'from': 'article:layout',
    'to': 'article:soil',
    'context': 'Preparing the beds',
  },
  'node': {'id': 'article:soil', 'table': 'article', 'summary': 'Soil test'},
};
const searchBody = {
  'nodes': [
    {'id': 'article:layout', 'summary': 'Behind shed'},
  ],
  'unprocessed': [
    {
      'id': 'intake_chunk:1',
      'intake_id': 'intake:1',
      'chunk_index': 0,
      'total_chunks': 1,
      'content': 'Raw thought',
      'source': 'mobile',
      'hints': <String>[]
    }
  ]
};
const graphBody = {
  'node': node,
  'connections': [reference, relation],
};
const refreshBody = {
  'results': [
    {'id': 'article:layout', 'status': 'found', ...graphBody},
    {'id': 'article:deleted', 'status': 'missing'},
  ],
};

HttpBrainGateway gateway(Object body,
        {void Function(http.Request)? inspect, int status = 200}) =>
    HttpBrainGateway(
        baseUrl: 'https://brain.example.test',
        client: MockClient((request) async {
          inspect?.call(request);
          return http.Response(jsonEncode(body), status,
              headers: {'content-type': 'application/json'});
        }));

void main() {
  test('search sends query and limit to direct search and separates raw chunks',
      () async {
    final result = await gateway(searchBody, inspect: (request) {
      expect(request.method, 'POST');
      expect(request.url.path, '/search');
      expect(jsonDecode(request.body)['query'], 'garden');
      expect(jsonDecode(request.body)['limit'], 20);
    }).searchMemory('garden', limit: 20);
    expect(result.nodes.single.id, 'article:layout');
    expect(result.nodes.single.table, 'article');
    expect(result.nodes.single.summary, 'Behind shed');
    expect(result.unprocessed.single.id, 'intake_chunk:1');
    expect(result.unprocessed.single.content, 'Raw thought');
    expect(result.unprocessed.single.isUnprocessed, isTrue);
  });
  test('empty search results remain empty', () async {
    final result =
        await gateway({'nodes': [], 'unprocessed': []}).searchMemory('absent');
    expect(result.nodes, isEmpty);
    expect(result.unprocessed, isEmpty);
  });
  test('article reads retain full content and both kinds of connections',
      () async {
    final result = await gateway(graphBody, inspect: (request) {
      expect(request.method, 'GET');
      expect(Uri.decodeComponent(request.url.path), '/graph/article:layout');
    }).getGraph('article:layout');
    expect(result.node.table, 'article');
    expect(result.node.content, node['content']);

    final connections = {
      for (final item in result.connections) item.edge.table: item
    };
    final mention = connections['references']!;
    expect(mention.edge.from, 'article:layout');
    expect(mention.edge.to, 'entity:garden');
    expect(mention.node.id, 'entity:garden');
    expect(mention.edge.count, 1);
    final explicit = connections['relates_to']!;
    expect(explicit.edge.to, 'article:soil');
    expect(explicit.node.id, 'article:soil');
    expect(explicit.edge.context, 'Preparing the beds');
    expect(explicit.edge.count, isNull);
  });
  test('batch refresh returns found details and missing results in order',
      () async {
    const ids = ['article:layout', 'article:deleted'];
    final result = await gateway(refreshBody, inspect: (request) {
      expect(request.method, 'POST');
      expect(request.url.path, '/graph/refresh');
      expect(jsonDecode(request.body)['ids'], ids);
    }).refreshGraph(ids);
    expect(result.results.map((r) => r.id), ids);
    final found = result.results.first as GraphRefreshFound;
    expect(found.node.id, 'article:layout');
    expect(
      found.connections
          .singleWhere((item) => item.edge.table == 'references')
          .edge
          .count,
      1,
    );
    expect(result.results.last, isA<GraphRefreshMissing>());
  });
  for (final operation in ['search', 'graph', 'refresh']) {
    Future<Object> call(HttpBrainGateway g) => switch (operation) {
          'search' => g.searchMemory('garden'),
          'graph' => g.getGraph('entity:garden'),
          _ => g.refreshGraph(['entity:garden']),
        };
    test(
        '$operation propagates unavailable HTTP status without fabricating data',
        () async {
      await expectLater(
          call(gateway({'detail': 'offline'}, status: 503)),
          throwsA(isA<HttpStatusException>()
              .having((e) => e.statusCode, 'status', 503)));
    });
    test('$operation reports malformed successful response', () async {
      await expectLater(call(gateway({'unexpected': true})),
          throwsA(isA<MalformedResponseException>()));
    });
    test('$operation reports transport failure', () async {
      final g = HttpBrainGateway(
          baseUrl: 'https://brain.test',
          client:
              MockClient((_) async => throw http.ClientException('offline')));
      await expectLater(call(g), throwsA(isA<NetworkException>()));
    });
  }
}
