# Evidence research

1. Search with `memory_search` using the question and relevant hints.
2. Read promising records with `memory_get_node`. Each node read lists its
   inbound and outbound edges, so reach the next node with `memory_get_node`.
   Use `memory_explore` only to sweep several hops at once.
3. Refine the search when evidence is incomplete or ambiguous.
4. Answer from the inspected evidence. Distinguish established facts, conflicting
   claims, and gaps.

## Embedded edges

Every node returned by a read carries `inbound` and `outbound` lists. Each entry
names the edge `id`, the `other` endpoint, and the `edgeType`. `other` names the
node at the far end: the source for an inbound edge, the target for an outbound
one.

The result also carries an `edges` array with the full record for every edge that
touches a returned node, including `context` and `freshnessAt`. Look up an
embedded edge by its `id` in that array when you need those fields.

An edge can name an `other` node that the result does not include. Read that node
with `memory_get_node` before reasoning about it or citing it.

## Evidence and precedence

Search returns note summaries, not full content. Fetch the full note with
`memory_get_node` before quoting details or reasoning over the complete text.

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
