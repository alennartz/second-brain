import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { mergeNodesInput, mergeNodesOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_merge_nodes",
    label: "Merge Nodes",
    description: "Merge nodes of the same kind, move their explicit relationships, and return survivor and removedIds. Entity merges retarget inline links, and article merges retain document evidence. The operation deletes the losers in one transaction.",
    promptSnippet: "Collapse duplicate nodes into one survivor, keeping their relationships.",
    promptGuidelines: ["Before calling memory_merge_nodes, read each candidate with memory_get_node, merge only supported identities, and reconcile fields explicitly."],
    exposure: "deferred" as const,
    parameters: mergeNodesInput,
    outputSchema: mergeNodesOutput,
    executionMode: "sequential",
    prepareArguments: args => prepareToolArguments(mergeNodesInput, args),
    async execute(_toolCallId, params: Static<typeof mergeNodesInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.mergeNodes(params);
      if (!check(mergeNodesOutput, structuredContent)) {throw new Error("Invalid memory_merge_nodes output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
