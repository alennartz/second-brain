import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { mergeEdgesInput, mergeEdgesOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_merge_edges",
    label: "Merge Edges",
    description: "Merge duplicate edges between the same ordered node pair into one survivor edge, combining their context. Losers are deleted in one transaction. Returns survivor and removedIds.",
    promptSnippet: "Collapse duplicate edges between the same node pair into one.",
    exposure: "deferred" as const,
    parameters: mergeEdgesInput,
    outputSchema: mergeEdgesOutput,
    executionMode: "sequential",
    prepareArguments: args => prepareToolArguments(mergeEdgesInput, args),
    async execute(_toolCallId, params: Static<typeof mergeEdgesInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.mergeEdges(params);
      if (!check(mergeEdgesOutput, structuredContent)) {throw new Error("Invalid memory_merge_edges output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
