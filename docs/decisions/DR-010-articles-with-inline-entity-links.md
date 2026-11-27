# DR-010: Notes Become Articles With Inline Entity Links

## Status
Accepted

## Context

Notes and their entity links are two separate stores today. The distillation
agent writes `references` edges through `memory_store_edge` after reading note
content, so text and edges are parallel state that can drift. The graph also
carries no mention strength, so connection discovery treats one mention and
ten alike. The note concept fragments knowledge: ingest guidance splits
independent facts into many small notes, and agents manage relationships as
tool calls detached from the prose they describe.

## Decision

Rename notes to articles everywhere: storage tables, HTTP contracts, tool
kinds, client models, glossary, and skill prose. This is a breaking change
with a data migration.

Article text carries inline links of the form `[[Name|entity:id]]`. At save
time the parser resolves each ID and materializes one `references` edge per
article-entity pair with an occurrence count. Updates re-chunk, re-embed, and
recount together.

Link policy is resolve-only. Save-time parsing never creates entities or
invents link targets. It completes bare links only when one entity matches.
Distillation creates entities from article content and injects links into the
text, so text stays the single source of truth. Legacy `references` edges
survive migration with a count of 1 and gain inline links as dream cycles
revisit each article.

Entity names stay non-unique. Namesakes are real: two people can share a
name, so a unique-name invariant was rejected. The ID inside a link
disambiguates resolution, and identity judgment stays with deduplication.

The explicit seams stay as they are. Article-to-article `relates_to` remains
an open agent-managed edge, and chunk provenance (`derived_from`, note
evidence) stays auto-managed.

## Consequences

- Article text and `references` edges cannot disagree. Text is the source,
  edges are the projection.
- Occurrence counts give connection discovery and cooccurrence ranking a
  strength signal they lacked.
- Distillation loses edge plumbing and gains link injection duty.
- Ingest guidance inverts from splitting facts into small notes to extending
  topic articles, so fewer and longer articles are the expected shape. Dream
  batch selection may need a character budget instead of a note count, and
  recall pays more per full-content fetch.
- Agents write links from canonical IDs verified by reading, which matches
  the existing mutation rules.
- The rename spans server, Pi package, Go client, and Flutter client in one
  migration.
