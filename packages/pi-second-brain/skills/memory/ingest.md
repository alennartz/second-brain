# Capture organization

## Search by topic

1. Identify the topics in the source. Use `memory_search` to find articles
   about each topic. Read likely matches in full with `memory_get_node`.
2. Extend the best matching article with `memory_update_node`. Organize it as
   a durable wiki article with descriptive Markdown headings and coherent sections.
3. Create an article only for a distinct topic that existing articles do not
   cover. Give it a summary that names the topic. Keep related facts together
   instead of creating one article per fact or one article per chunk.

## Facts and attribution

Cover every source fact. Preserve dates, quantities, useful details, and quoted
wording. Attribute claims to their sources in article content. Keep attribution
from earlier captures. If evidence repeats a claim, add new attribution without
repeating the claim. Leave the article unchanged if its facts, attribution, and
links need no edits. On retry, verify what survived before making missing edits.

Keep conflicting claims distinct and attributed. Prefer supported corrections,
not recency alone. Compare source capture times or use `freshnessAt` when they
are unavailable. Neither timestamp describes when an event occurred.

## Entities and relationships

Search by name and context for each person, project, organization, event, work,
or concept the evidence substantiates. Read candidate entities with
`memory_get_node`. Use `memory_explore` when their relationships can clarify
identity. Check for namesakes. When no candidate matches, create the entity
and read it before linking.

Link supported mentions in the article as `[[Name|entity:id]]`. Use only a
canonical entity ID verified by reading the entity. If identity remains unclear,
leave the mention unlinked.

Use `memory_store_edge` for supported entity-to-entity relationships and
`relates_to` between articles. Read both endpoints and choose the direction
that expresses the evidence. Use inline links for article references, not
`memory_store_edge`. The intake pipeline records chunk evidence automatically.

When evidence explicitly corrects a name, search for both names and read the
candidates. If they identify one entity, correct its name and description.
Reuse its canonical ID.

## Mutations and completion

For `memory_store_node`, article payloads contain only kind, content, source,
and summary. Entity payloads contain only kind, name, type, and description.
Before `memory_update_node`, read the current field and select text that occurs
exactly once. Articles accept content, source, and summary. Entities accept
name, type, and description. If validation fails, check the tool arguments.

Each successful mutation commits immediately. Check that articles cover the
source facts and preserve attribution. Report failures and unresolved identities.
