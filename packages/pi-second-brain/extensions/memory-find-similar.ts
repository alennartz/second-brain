import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { findSimilarInput, findSimilarOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_find_similar",
    label: "Find Similar",
    description: "Return similar articles or entities of the same kind, excluding the source. Results include article summaries and explicit edges. limit defaults to 10, maximum 100.",
    promptSnippet: "Find same-kind nodes near one known node by lexical and embedding similarity.",
    promptGuidelines: ["Use memory_search for a text query and memory_find_similar for a known node ID.", "Read candidate names, types, descriptions, and relationships before judging identity."],
    parameters: findSimilarInput,
    outputSchema: findSimilarOutput,
    annotations: { readOnlyHint: true },
    prepareArguments: args => prepareToolArguments(findSimilarInput, args),
    async execute(_toolCallId, params: Static<typeof findSimilarInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.findSimilar(params);
      if (!check(findSimilarOutput, structuredContent)) {throw new Error("Invalid memory_find_similar output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
