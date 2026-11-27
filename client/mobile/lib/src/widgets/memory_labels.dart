import '../gateway/models.dart';
import 'article_text.dart';

String memoryTitle(GraphNode node) => _memoryTitle(node, 'Untitled memory');

String connectedMemoryTitle(GraphNode? node) =>
    node == null ? 'Connected memory' : _memoryTitle(node, 'Connected memory');

String _memoryTitle(GraphNode node, String fallback) {
  String label(String? text) {
    final value = text ?? '';
    return node.isArticle ? articlePlainText(value) : value;
  }

  final name = label(node.name).trim();
  if (name.isNotEmpty) return name;

  final summary = label(node.summary).trim();
  if (summary.isNotEmpty) return summary;

  final sentence = label(node.content)
      .split(RegExp(r'[.!?](?:\s|$)'))
      .first
      .trim()
      .replaceAll(RegExp(r'\s+'), ' ');
  if (sentence.isEmpty) return fallback;
  if (sentence.length <= 100) return sentence;

  final prefix = sentence.substring(0, 99);
  final lastSpace = prefix.lastIndexOf(' ');
  final shortened = lastSpace > 0 ? prefix.substring(0, lastSpace) : prefix;
  return '${shortened.trimRight()}…';
}

String memoryKind(GraphNode node) {
  if (node.isArticle) return 'Article';
  return switch (node.table.trim().toLowerCase()) {
    'entity' || 'concept' => 'Concept',
    _ => 'Memory',
  };
}

String relationshipTitle(LinkedEdge edge) {
  final words = edge.table.replaceAll(RegExp(r'[_\s]+'), ' ').trim();
  if (words.isEmpty) return 'Connection';
  return '${words[0].toUpperCase()}${words.substring(1)}';
}
