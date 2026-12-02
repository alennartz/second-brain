import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { searchMemoryInput, searchMemoryOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_search",
    label: "Search Memory",
    description: "Search by text and meaning. Returns article summaries, entities, explicit edges, and unprocessed evidence. limit defaults to 10, maximum 100.",
    promptSnippet: "Search stored articles, entities, and raw evidence by text query.",
    parameters: searchMemoryInput,
    outputSchema: searchMemoryOutput,
    annotations: { readOnlyHint: true },
    prepareArguments: args => prepareToolArguments(searchMemoryInput, args),
    async execute(_toolCallId, params: Static<typeof searchMemoryInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.searchMemory(params);
      if (!check(searchMemoryOutput, structuredContent)) {throw new Error("Invalid memory_search output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
