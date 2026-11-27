import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

final _entityLinks = RegExp(
  r'\[\[([^\[\]|\r\n]+)\|(entity:(?:[a-zA-Z0-9_-]+|⟨[a-zA-Z0-9_-]+⟩))\]\]',
);

String articlePlainText(String text) =>
    text.replaceAllMapped(_entityLinks, (link) => link[1]!);

final class ArticleText extends StatefulWidget {
  const ArticleText(this.text, {super.key, this.onOpenEntity});

  final String text;
  final ValueChanged<String>? onOpenEntity;

  @override
  State<ArticleText> createState() => _ArticleTextState();
}

final class _ArticleTextState extends State<ArticleText> {
  late List<RegExpMatch> _links;
  final _taps = <String, TapGestureRecognizer>{};

  @override
  void initState() {
    super.initState();
    _readLinks();
  }

  @override
  void didUpdateWidget(ArticleText oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.text != widget.text ||
        (oldWidget.onOpenEntity == null) != (widget.onOpenEntity == null)) {
      _readLinks();
    }
  }

  void _readLinks() {
    _links = _entityLinks.allMatches(widget.text).toList(growable: false);
    final targets = {
      if (widget.onOpenEntity != null)
        for (final link in _links) link[2]!,
    };
    _taps.removeWhere((id, tap) {
      if (targets.contains(id)) return false;
      tap.dispose();
      return true;
    });
    for (final id in targets) {
      _taps.putIfAbsent(
        id,
        () =>
            TapGestureRecognizer()..onTap = () => widget.onOpenEntity?.call(id),
      );
    }
  }

  @override
  void dispose() {
    for (final tap in _taps.values) {
      tap.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_taps.isEmpty) return Text(articlePlainText(widget.text));

    final linkStyle = TextStyle(
      color: Theme.of(context).colorScheme.primary,
      decoration: TextDecoration.underline,
    );
    final spans = <TextSpan>[];
    var start = 0;
    for (final link in _links) {
      if (link.start > start) {
        spans.add(TextSpan(text: widget.text.substring(start, link.start)));
      }
      spans.add(TextSpan(
        text: link[1]!,
        style: linkStyle,
        recognizer: _taps[link[2]],
      ));
      start = link.end;
    }
    if (start < widget.text.length) {
      spans.add(TextSpan(text: widget.text.substring(start)));
    }
    return Text.rich(TextSpan(children: spans));
  }
}
