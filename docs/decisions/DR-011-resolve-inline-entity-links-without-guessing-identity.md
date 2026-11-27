# DR-011: Resolve Inline Entity Links Without Guessing Identity

## Status
Accepted

## Context

Article references are projections of inline links, but entity names are not
unique. Agents need stable ID-based links, and save-time parsing must handle
bare names without confusing namesakes. Silently accepting an invalid explicit
ID would hide an agent's mistake. Rejecting every bare name would make a
unique-name fallback unusable.

## Decision

Instruct agents to write full `[[Name|entity:id]]` links from canonical entity
IDs they verified by reading. Do not describe bare-link fallback behavior in
agent prompts.

When a full link contains an ID for an existing entity, accept the link and
include its occurrences in the article's `references` projection. If the ID
does not identify an existing entity, fail the enclosing create or update
call with an error that names the ID. Also fail if the ID identifies a
non-entity record.

For a bare `[[Name]]` link, find exact entity-name matches. If exactly one
entity matches, complete the stored link with that entity's ID. If no entity
matches or multiple entities match, remove the link markup and retain `Name`
as plain article text. Do not create an edge or return an error for an
unresolved bare link.

Keep entity names non-unique. Use a non-unique exact-name index to support
bare-link resolution without imposing a uniqueness rule.

## Consequences

- An explicit hallucinated or stale ID blocks the mutation and gives the agent
  a clear value to correct.
- Bare links create references only when one exact entity name matches. Namesake
  links remain readable text until an agent supplies a verified ID.
- The parser does not guess among entities or create entities. Its fallback
  only completes an authored bare link when the target is unambiguous.
- Prompts keep agents on the ID-based path and do not expose fallback rules.
- Exact-name lookup gains an index, but the index permits namesakes.
