import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { registerBridgeSettings, scopedKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { searchMemoryInput, searchMemoryOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  registerBridgeSettings(pi);
  pi.registerTool(defineTool({
    name: "memory_search",
    label: "Search Memory",
    description: "Hybrid lexical and vector search over stored notes, entities, and unprocessed intake evidence. Returns nodes, the edges that touch them, and unprocessed evidence. Each node lists its inbound and outbound edges, and the edges array holds the full record for every listed edge, including edges whose other endpoint lies outside the result. limit defaults to 10, maximum 100.",
    promptSnippet: "Search stored notes, entities, and raw evidence by text query.",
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
