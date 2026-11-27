import 'dart:async';

import 'package:flutter/material.dart';

import '../gateway/brain_gateway.dart';
import '../gateway/models.dart';
import '../widgets/article_text.dart';
import 'wiki_article_screen.dart';

final class WikiScreen extends StatefulWidget {
  const WikiScreen({
    super.key,
    required this.gateway,
    required this.brainName,
    required this.onOpenBrains,
  });

  final BrainGateway gateway;
  final String brainName;
  final VoidCallback onOpenBrains;

  @override
  State<WikiScreen> createState() => _WikiScreenState();
}

final class _WikiScreenState extends State<WikiScreen> {
  final _search = TextEditingController();
  String _query = '';
  List<ArticlePreview> _articles = const [];
  String? _nextCursor;
  bool _loading = true;
  bool _failed = false;
  int _request = 0;

  @override
  void initState() {
    super.initState();
    unawaited(_loadArticles(''));
  }

  @override
  void didUpdateWidget(WikiScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.gateway, widget.gateway)) {
      unawaited(_loadArticles(_query));
    }
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _loadArticles(String query, {String? after}) async {
    final request = ++_request;
    setState(() {
      _query = query;
      _loading = true;
      _failed = false;
      if (after == null) {
        _articles = const [];
        _nextCursor = null;
      }
    });
    try {
      final page = await widget.gateway.listArticles(
        query: query.isEmpty ? null : query,
        after: after,
      );
      if (!mounted || request != _request) return;
      setState(() {
        _articles = {
          for (final article in _articles) article.id: article,
          for (final article in page.articles) article.id: article,
        }.values.toList(growable: false);
        _nextCursor = page.nextCursor == after ? null : page.nextCursor;
        _loading = false;
      });
    } on Object {
      if (!mounted || request != _request) return;
      setState(() {
        _loading = false;
        _failed = true;
      });
    }
  }

  void _submitSearch(String text) {
    FocusScope.of(context).unfocus();
    unawaited(_loadArticles(text.trim()));
  }

  void _openArticle(ArticlePreview article) {
    final readNode = widget.gateway.getGraph;
    FocusScope.of(context).unfocus();
    Navigator.of(context).push<void>(
      MaterialPageRoute<void>(
        builder: (_) => WikiArticleScreen(
          article: article,
          readNode: readNode,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Wiki'),
        actions: [
          IconButton(
            onPressed: () => unawaited(_loadArticles(_query)),
            icon: const Icon(Icons.refresh),
            tooltip: 'Refresh articles',
          ),
          IconButton(
            onPressed: widget.onOpenBrains,
            icon: const Icon(Icons.settings_outlined),
            tooltip: 'Brains',
          ),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '${widget.brainName} articles',
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _search,
                        textInputAction: TextInputAction.search,
                        onSubmitted: _submitSearch,
                        decoration: InputDecoration(
                          labelText: 'Search articles',
                          border: const OutlineInputBorder(),
                          suffixIcon: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (_query.isNotEmpty)
                                IconButton(
                                  onPressed: () {
                                    _search.clear();
                                    _submitSearch('');
                                  },
                                  tooltip: 'Clear search',
                                  icon: const Icon(Icons.clear),
                                ),
                              IconButton(
                                onPressed: () => _submitSearch(_search.text),
                                tooltip: 'Search',
                                icon: const Icon(Icons.search),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                Expanded(child: _results()),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _results() {
    if (_articles.isEmpty) {
      if (_loading) return const Center(child: CircularProgressIndicator());
      if (_failed) {
        return Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('Could not load articles.'),
              TextButton(
                onPressed: () => unawaited(_loadArticles(_query)),
                child: const Text('Retry'),
              ),
            ],
          ),
        );
      }
      return Center(
        child: Text(_query.isEmpty ? 'No articles yet.' : 'No articles found.'),
      );
    }

    final cursor = _nextCursor;
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 20),
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      itemCount: _articles.length + (cursor == null ? 0 : 1),
      separatorBuilder: (_, __) => const Divider(height: 1),
      itemBuilder: (context, index) {
        if (index < _articles.length) {
          final article = _articles[index];
          final title = wikiArticleTitle(article);
          final summary = articlePlainText(article.summary ?? '').trim();
          return ListTile(
            leading: const Icon(Icons.article_outlined),
            title: Text(title, maxLines: 2, overflow: TextOverflow.ellipsis),
            subtitle: summary.isNotEmpty && summary != title
                ? Text(summary, maxLines: 2, overflow: TextOverflow.ellipsis)
                : null,
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _openArticle(article),
          );
        }
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 12),
          child: Column(
            children: [
              if (_failed) const Text('Could not load more articles.'),
              if (_loading)
                const CircularProgressIndicator()
              else
                TextButton(
                  onPressed: () =>
                      unawaited(_loadArticles(_query, after: cursor)),
                  child: Text(_failed ? 'Retry' : 'Load more'),
                ),
            ],
          ),
        );
      },
    );
  }
}
