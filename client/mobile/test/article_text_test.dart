import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/src/widgets/article_text.dart';

const _east = 'entity:East_Maple-1';
const _west = 'entity:⟨west-maple⟩';
const _malformed = '[[Missing bracket|entity:⟨maple]]';
const _wrongKind = '[[Wrong table|article:maple]]';
const _bare = '[[Bare name]]';

void main() {
  test('Plain article labels remove only canonical entity references', () {
    expect(
      articlePlainText(
        '# [[Pear|$_east]] [[Plum|$_west]] $_malformed $_wrongKind $_bare',
      ),
      '# Pear Plum $_malformed $_wrongKind $_bare',
    );
  });

  testWidgets('Articles render Markdown headings, lists, and emphasis',
      (tester) async {
    await _show(tester, const ArticleText('''
# Planting plan

Check **important details** and *rough notes*.

1. Measure the plot
2. Water the trees
'''));

    final body = _styleOf('Check');
    expect(_styleOf('Planting plan').fontSize, greaterThan(body.fontSize!));
    expect(_styleOf('important details').fontWeight?.index,
        greaterThan((body.fontWeight ?? FontWeight.normal).index));
    expect(_styleOf('rough notes').fontStyle, FontStyle.italic);
    expect(find.textContaining('# Planting plan', findRichText: true),
        findsNothing);
    expect(find.textContaining('1.', findRichText: true), findsOneWidget);
    expect(find.textContaining('2.', findRichText: true), findsOneWidget);
    expect(find.textContaining('Measure the plot', findRichText: true),
        findsOneWidget);
    expect(find.textContaining('Water the trees', findRichText: true),
        findsOneWidget);
  });

  testWidgets('Same-name entity references open their exact IDs',
      (tester) async {
    final opened = <String>[];
    await _show(
      tester,
      ArticleText(
        'Compare [[Maple|$_east]] with **[[Maple|$_west]]**.',
        onOpenEntity: opened.add,
      ),
    );

    final maples = find.textRange.ofSubstring('Maple');
    expect(maples.evaluate(), hasLength(2));
    expect(find.textContaining('entity:', findRichText: true), findsNothing);
    await tester.tapOnText(maples.first);
    await tester.tapOnText(maples.last);
    expect(opened, [_east, _west]);
  });

  testWidgets('Code and invalid references stay literal and inert',
      (tester) async {
    const inline = '[[Inline sample|entity:inline]]';
    const fenced = '[[Fence sample|entity:fence]]';
    const escaped = '[[Escaped sample|entity:escaped]]';
    final opened = <String>[];
    await _show(
      tester,
      ArticleText(
        '`$inline`\n\n```text\n$fenced\n```\n\n'
        '\\$escaped\n\n$_malformed $_wrongKind $_bare',
        onOpenEntity: opened.add,
      ),
    );

    for (final source in [
      inline,
      fenced,
      escaped,
      _malformed,
      _wrongKind,
      _bare
    ]) {
      expect(find.textContaining(source, findRichText: true), findsOneWidget);
      await tester.tapOnText(find.textRange.ofSubstring(source));
    }
    expect(find.textContaining('`', findRichText: true), findsNothing);
    expect(opened, isEmpty);
  });

  testWidgets('Markdown URLs stay inert and images display as alt text',
      (tester) async {
    final opened = <String>[];
    await _show(
      tester,
      ArticleText('''
[[Maple|$_east]]

[Spoofed entity]($_east) and [External map](https://example.invalid/map).

![Remote map](https://example.invalid/map.png)

![Broken map](https://[)
''', onOpenEntity: opened.add),
    );

    for (final label in [
      'Spoofed entity',
      'External map',
      'Remote map',
      'Broken map'
    ]) {
      await tester.tapOnText(find.textRange.ofSubstring(label));
    }
    expect(opened, isEmpty);
  });

  testWidgets('References still show labels without a callback',
      (tester) async {
    const reference = '[[Maple|$_west]]';
    await _show(tester, const ArticleText(reference));
    expect(find.text('Maple', findRichText: true), findsOneWidget);

    final opened = <String>[];
    await _show(tester, ArticleText(reference, onOpenEntity: opened.add));
    await tester.tapOnText(find.textRange.ofSubstring('Maple'));
    expect(opened, [_west]);
  });
}

Future<void> _show(WidgetTester tester, ArticleText article) =>
    tester.pumpWidget(
      MaterialApp(home: Scaffold(body: SingleChildScrollView(child: article))),
    );

TextStyle _styleOf(String text) {
  final range = find.textRange.ofSubstring(text).evaluate().single;
  final root = range.renderObject.text;
  final target =
      root.getSpanForPosition(TextPosition(offset: range.textRange.start));

  TextStyle? resolve(InlineSpan span, TextStyle inherited) {
    final style = inherited.merge(span.style);
    if (identical(span, target)) return style;
    if (span is TextSpan) {
      for (final child in span.children ?? const <InlineSpan>[]) {
        final found = resolve(child, style);
        if (found != null) return found;
      }
    }
    return null;
  }

  return resolve(root, const TextStyle())!;
}
