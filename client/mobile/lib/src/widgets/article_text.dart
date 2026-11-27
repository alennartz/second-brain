import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;

const _entityLinkPattern =
    r'\[\[([^\[\]|\r\n]+)\|(entity:(?:[a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩))\]\]';
final _entityLinks = RegExp(_entityLinkPattern);

// Markdown encodes spaces in URLs, so only entity references can use this prefix.
const _entityTargetPrefix = 'entity reference ';

String articlePlainText(String text) =>
    text.replaceAllMapped(_entityLinks, (link) => link[1]!);

final class ArticleText extends StatelessWidget {
  const ArticleText(this.text, {super.key, this.onOpenEntity});

  final String text;
  final ValueChanged<String>? onOpenEntity;

  @override
  Widget build(BuildContext context) {
    final canOpenEntity = onOpenEntity != null;
    return MarkdownBody(
      key: ValueKey(canOpenEntity),
      data: text,
      extensionSet: md.ExtensionSet.commonMark,
      inlineSyntaxes: [_EntityLinkSyntax(canOpenEntity)],
      builders: {'img': _ImageAltText()},
      styleSheet: MarkdownStyleSheet(
        a: TextStyle(
          color: Theme.of(context).colorScheme.primary,
          decoration: TextDecoration.underline,
        ),
      ),
      onTapLink: _openEntityLink,
    );
  }

  void _openEntityLink(String text, String? target, String title) {
    if (target != null && target.startsWith(_entityTargetPrefix)) {
      onOpenEntity?.call(target.substring(_entityTargetPrefix.length));
    }
  }
}

final class _EntityLinkSyntax extends md.InlineSyntax {
  _EntityLinkSyntax(this.canOpenEntity)
      : super(_entityLinkPattern, startCharacter: '['.codeUnitAt(0));

  final bool canOpenEntity;

  @override
  bool onMatch(md.InlineParser parser, Match match) {
    final label = match[1]!;
    if (canOpenEntity) {
      parser.addNode(md.Element.text('a', label)
        ..attributes['href'] = '$_entityTargetPrefix${match[2]!}');
    } else {
      parser.addNode(md.Text(label));
    }
    return true;
  }
}

final class _ImageAltText extends MarkdownElementBuilder {
  @override
  Widget visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    return Text.rich(TextSpan(
      text: element.attributes['alt'] ?? '',
      style: parentStyle,
    ));
  }
}
