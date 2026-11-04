# Distillation

The notes in the batch already capture the facts. Your job is the entities the
notes identify. Do not create notes.

For each note in the batch:

1. Search with `memory_search` using the people, projects, organizations,
   events, works, and concepts the note names.
2. Read promising entities with `memory_get_node` and inspect their
   relationships with `memory_explore`.
3. Create the entity with `memory_store_node` when the note identifies a thing
   no existing entity represents. Match each candidate against existing
   entities with `memory_find_similar` before creating, and reuse canonical
   IDs.
4. Link the note to each entity it substantiates with a `references` edge via
   `memory_store_edge`. Read both endpoints first.

When a note seems incomplete, fetch its raw source: read the note's `evidence`
chunk IDs with `memory_get_evidence`, recover what the note missed, and return
to the steps above. Do not rewrite the note. Chunks are raw source text, so a
thin note justifies one lookup, not a reorganization.

## Judgment

A bare mention is not an entity. Create entities for things the note says
something about. Similarity identifies candidates, not proof. Matching names
and compatible types support reuse, but check for distinct instances. Keep
related but distinct entities separate.

When evidence conflicts, compare capture times when available. Otherwise, use
`freshnessAt` as a recency signal, not absolute authority or event time.

## Completion

Review each note for missing entities and unsupported candidates. Successful
mutations remain committed. Report unsupported candidates, unresolved
ambiguities, and failures.
