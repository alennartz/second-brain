# Connection discovery

For each node under review:

1. Use `memory_explore` to find supporting articles and inspect relationships.
2. Call `memory_suggest_edges` to discover entity pairs with shared articles.
3. Read the `sharedArticleIds` with `memory_get_node`. Check that candidates
   relate to the knowledge under review.
4. Use `memory_find_similar` to investigate nodes without useful structural
   connections.
5. Use `memory_store_edge` to connect entities when evidence supports a specific
   directed relationship. Use `relates_to` for related articles. Read both
   endpoints and use their canonical IDs.

Shared articles and similarity identify candidates, not proof. Verify the
relationship before writing. Leave identity reconciliation to deduplication and
inline article links to distillation. Do not write article references as edges.

When evidence conflicts, compare source capture times when available. Otherwise,
use `freshnessAt` as a recency signal, not absolute authority or event time.
Preserve useful older facts and captured wording.

## Completion

Review each node for supported connections. Successful mutations remain
committed. Report unsupported candidates, unresolved ambiguities, and failures.
