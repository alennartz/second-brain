import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';
import 'package:second_brain_mobile/src/screens/wiki_screen.dart';

http.Response _json(Object body, {int status = 200}) => http.Response(
      jsonEncode(body),
      status,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );

Future<void> _showWiki(
  WidgetTester tester,
  Future<http.Response> Function(http.Request) server,
) async {
  await tester.pumpWidget(MaterialApp(
    home: WikiScreen(
      gateway: HttpBrainGateway(
        baseUrl: 'https://brain.test',
        client: MockClient(server),
      ),
      brainName: 'Home',
      onOpenBrains: () {},
    ),
  ));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('browses and searches articles without opening Explore',
      (tester) async {
    await _showWiki(tester, (request) async {
      expect(request.url.path, '/articles');
      return switch (request.url.queryParameters) {
        {'after': 'article:maple'} => _json({
            'articles': [
              {'id': 'article:rosemary', 'preview': '# Rosemary'},
            ],
          }),
        {'query': 'seeds'} => _json({
            'articles': [
              {'id': 'article:seeds', 'preview': '# Saving seeds'},
            ],
          }),
        _ => _json({
            'articles': [
              {'id': 'article:maple', 'preview': '# Maple'},
            ],
            'next_cursor': 'article:maple',
          }),
      };
    });

    expect(find.text('Maple'), findsOneWidget);
    await tester.tap(find.text('Load more'));
    await tester.pumpAndSettle();
    expect(find.text('Maple'), findsOneWidget);
    expect(find.text('Rosemary'), findsOneWidget);
    expect(find.text('Load more'), findsNothing);

    await tester.enterText(find.byType(TextField), 'seeds');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(find.text('Saving seeds'), findsOneWidget);
    expect(find.text('Maple'), findsNothing);

    await tester.tap(find.byTooltip('Clear search'));
    await tester.pumpAndSettle();
    expect(find.text('Maple'), findsOneWidget);
    expect(find.text('Saving seeds'), findsNothing);
  });

  testWidgets('reads article Markdown and opens the exact linked entity',
      (tester) async {
    const east = 'entity:maple_east';
    const west = 'entity:⟨west-1⟩';
    final detail = <String, Object?>{
      'id': 'article:guide',
      'table': 'article',
      'content': '# Field guide\n\nCompare [[Maple|$east]] and '
          '[[Maple|$west]].\n\n## Notes\n\n- Check the **seedlings**.',
    };
    await _showWiki(tester, (request) async {
      return switch (request.url.pathSegments) {
        ['articles'] => _json({
            'articles': [
              {'id': 'article:guide', 'preview': '# Field guide'},
            ],
          }),
        ['graph', 'article:guide'] =>
          _json({'node': detail, 'connections': []}),
        ['graph', west] => _json({
            'node': {
              'id': west,
              'table': 'entity',
              'name': 'Maple',
              'type': 'Tree',
              'description': 'The specimen at the west gate.',
            },
            'connections': [],
          }),
        _ => _json({'detail': 'Not found'}, status: 404),
      };
    });

    await tester.tap(find.text('Field guide'));
    await tester.pumpAndSettle();
    expect(find.text('Notes', findRichText: true), findsOneWidget);
    expect(find.textContaining('Check the seedlings.', findRichText: true),
        findsOneWidget);
    expect(
        find.textContaining('**seedlings**', findRichText: true), findsNothing);
    expect(find.textContaining(west, findRichText: true), findsNothing);

    await tester.tapOnText(find.textRange.ofSubstring('Maple').last);
    await tester.pumpAndSettle();
    expect(find.text('Entity details'), findsOneWidget);
    expect(find.text('Tree'), findsOneWidget);
    expect(find.text('The specimen at the west gate.', findRichText: true),
        findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('Entity details'), findsNothing);
    expect(find.text('Notes', findRichText: true), findsOneWidget);
  });

  testWidgets('retries an unavailable article directory', (tester) async {
    var available = false;
    await _showWiki(tester, (_) async {
      return available
          ? _json({
              'articles': [
                {'id': 'article:after', 'preview': '# Back online'},
              ],
            })
          : _json({'detail': 'Unavailable'}, status: 503);
    });
    expect(find.text('Could not load articles.'), findsOneWidget);
    available = true;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Back online'), findsOneWidget);
  });
}
