# Evidence research

1. Search with `memory_search` using the question and relevant hints.
2. Read promising records with `memory_get_node`. Follow inline entity links
   in articles and explicit edges to relevant records with `memory_get_node`.
   Use `memory_explore` to inspect several hops at once.
3. Refine the search when evidence is incomplete or ambiguous.
4. Answer from the inspected evidence. Distinguish established facts, conflicting
   claims, and gaps.

## Embedded edges

A node's `inbound` and `outbound` lists show its explicit edges. Each entry
names the edge `id`, the `other` endpoint, and the `edgeType`. The `other` ID
names the source for an inbound edge and the target for an outbound edge.

When a result includes an `edges` array, look up the explicit edge there for
fields such as `context` and `freshnessAt`.

An edge can name an `other` node that the result does not include. Read that node
with `memory_get_node` before reasoning about it or citing it.

## Evidence and precedence

Search returns article summaries, not full content. Fetch the article with
`memory_get_node` to read its text and inline entity links (`[[Name|entity:id]]`).
Read linked entities before relying on them. The read tools do not list article
references as edge records.

Search returns graph nodes and unprocessed intake evidence separately. Treat
unprocessed intake as source evidence, not organized knowledge. It can support
an answer before ingestion finishes, but do not invent graph relationships for it.

When evidence conflicts, compare source capture times when available. Otherwise,
use graph `freshnessAt` as a recency signal. Prefer newer supporting evidence,
not recency alone. Neither timestamp describes when an event occurred. Preserve
useful older facts and identify unresolved conflicts.

## Answers and citations

Cite only records returned by successful read tools during this research. Never
invent citations. Match citations to the claims they support, not merely to the
search topic. If nothing supports the answer, say that no evidence was found.
Report failed reads rather than treating them as proof that knowledge is absent.
