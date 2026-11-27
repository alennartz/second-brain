import 'package:flutter/material.dart';

import '../gateway/errors.dart';
import '../gateway/models.dart';
import '../widgets/article_text.dart';

final _atxHeading = RegExp(r'^#{1,6}[ \t]+(.+)$');
final _closingHashes = RegExp(r'[ \t]+#+[ \t]*$');
final _setextUnderline = RegExp(r'^(=+|-+)[ \t]*$');
final _unfinishedLink = RegExp(r'\[\[[^\]\n]*$');

String? _leadingHeading(String text) {
  final lines = text.trimLeft().split('\n');
  final first = lines.first.trimRight();
  final heading = _atxHeading.firstMatch(first)?.group(1);
  if (heading != null) return heading.replaceFirst(_closingHashes, '').trim();
  if (first.isNotEmpty &&
      lines.length > 1 &&
      _setextUnderline.hasMatch(lines[1].trimRight())) {
    return first;
  }
  return null;
}

String wikiArticleTitle(ArticlePreview article) {
  final text =
      articlePlainText(article.preview.replaceFirst(_unfinishedLink, ''));
  final title =
      (_leadingHeading(text) ?? articlePlainText(article.summary ?? '')).trim();
  if (title.isNotEmpty) return title;
  final line = text.trimLeft().split('\n').first.trim();
  if (line.isEmpty) return 'Untitled article';
  if (line.characters.length <= 100) return line;
  return '${line.characters.take(99)}…';
}

typedef WikiNodeReader = Future<GraphNodeDetail> Function(String id);

final class WikiArticleScreen extends StatelessWidget {
  const WikiArticleScreen({
    super.key,
    required this.article,
    required this.readNode,
  });

  final ArticlePreview article;
  final WikiNodeReader readNode;

  @override
  Widget build(BuildContext context) {
    final title = wikiArticleTitle(article);
    return Scaffold(
      appBar: AppBar(
        title: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis),
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
              children: [
                _WikiRecord(
                  id: article.id,
                  readNode: readNode,
                  kind: 'article',
                  builder: (node) {
                    final content = node.content ?? '';
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (_leadingHeading(content) == null) ...[
                          Text(title,
                              style:
                                  Theme.of(context).textTheme.headlineMedium),
                          const SizedBox(height: 16),
                        ],
                        if (content.trim().isEmpty)
                          const Text('This article has no text.')
                        else
                          ArticleText(
                            content,
                            onOpenEntity: (id) => _openEntity(context, id),
                          ),
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _openEntity(BuildContext context, String id) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      useSafeArea: true,
      isScrollControlled: true,
      constraints: BoxConstraints(
        maxWidth: 640,
        maxHeight: MediaQuery.sizeOf(context).height * .75,
      ),
      builder: (context) => SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('Entity details',
                  style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 12),
              _WikiRecord(
                id: id,
                readNode: readNode,
                kind: 'entity',
                builder: (node) => _EntityDetails(node: node),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final class _EntityDetails extends StatelessWidget {
  const _EntityDetails({required this.node});

  final GraphNode node;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final type = node.type?.trim() ?? '';
    final description = node.description?.trim() ?? '';
    final name = node.name?.trim() ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(name.isEmpty ? 'Unnamed entity' : name,
            style: theme.textTheme.headlineSmall),
        if (type.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(type, style: theme.textTheme.labelLarge),
        ],
        const SizedBox(height: 12),
        if (description.isEmpty)
          const Text('No description.')
        else
          ArticleText(description),
      ],
    );
  }
}

final class _WikiRecord extends StatefulWidget {
  const _WikiRecord({
    required this.id,
    required this.readNode,
    required this.kind,
    required this.builder,
  });

  final String id;
  final WikiNodeReader readNode;
  final String kind;
  final Widget Function(GraphNode node) builder;

  @override
  State<_WikiRecord> createState() => _WikiRecordState();
}

final class _WikiRecordState extends State<_WikiRecord> {
  late Future<GraphNode> _record;

  @override
  void initState() {
    super.initState();
    _record = _read();
  }

  Future<GraphNode> _read() async {
    final node = (await widget.readNode(widget.id)).node;
    if (node.id != widget.id || node.table != widget.kind) {
      throw const MalformedResponseException('Unexpected Wiki record');
    }
    return node;
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<GraphNode>(
      future: _record,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        final node = snapshot.data;
        if (node != null) return widget.builder(node);
        final error = snapshot.error;
        final missing = error is HttpStatusException && error.statusCode == 404;
        return Column(
          children: [
            Text(missing
                ? 'This ${widget.kind} is no longer available.'
                : 'Could not load this ${widget.kind}.'),
            if (!missing)
              TextButton(
                onPressed: () => setState(() => _record = _read()),
                child: const Text('Retry'),
              ),
          ],
        );
      },
    );
  }
}
