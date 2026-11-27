# Distillation

Find the entities each article substantiates and link them in its text. Keep the
article's facts, wording, and attribution unchanged.

1. Read the current article with `memory_get_node`. Identify the people,
   projects, organizations, events, works, and concepts it says something about.
2. Search for each entity by name and context with `memory_search`. Read likely
   matches with `memory_get_node`. Use `memory_explore` if relationships can
   clarify identity, or `memory_find_similar` to check alternatives to a match.
3. When evidence supports a distinct entity and none matches, create it with
   `memory_store_node`. Read it with `memory_get_node` before linking.
4. Use `memory_update_node` to insert `[[Name|entity:id]]` links in `content`.
   Use only canonical entity IDs verified by reading. Use exact edits that
   preserve the visible text. Leave correct links intact. Never write references
   with `memory_store_edge`.

If the article looks incomplete or an identity is unclear, fetch its `evidence`
chunk IDs with `memory_get_evidence`. Use the raw source to verify entities, not
to add facts to the article. Link only mentions that occur in its text.

A passing mention does not justify a new entity. Similarity identifies
candidates, not proof. Check for namesakes and distinct instances. If the
sources disagree, use capture times or `freshnessAt` to assess recency, not
authority. Leave unresolved mentions unchanged.

Review every target for justified entities and missing links. Do not create new
articles or change fields other than article `content` in this phase.
