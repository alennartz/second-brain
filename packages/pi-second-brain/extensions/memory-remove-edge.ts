import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { removeEdgeInput, removeEdgeOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_remove_edge",
    label: "Remove Edge",
    description: "Delete one edge by canonical ID. Returns id and removed, which is false when the edge was already gone. Nodes are never deleted.",
    promptSnippet: "Delete one wrong relationship between nodes.",
    promptGuidelines: ["Before calling memory_remove_edge, verify that the edge is invalid."],
    exposure: "deferred" as const,
    parameters: removeEdgeInput,
    outputSchema: removeEdgeOutput,
    executionMode: "sequential",
    prepareArguments: args => prepareToolArguments(removeEdgeInput, args),
    async execute(_toolCallId, params: Static<typeof removeEdgeInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.removeEdge(params);
      if (!check(removeEdgeOutput, structuredContent)) {throw new Error("Invalid memory_remove_edge output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
