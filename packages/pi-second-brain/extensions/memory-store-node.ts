import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { storeNodeInput, storeNodeOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_store_node",
    label: "Store Node",
    description: "Create one article or entity and return the stored record with its canonical ID. An article link with an unknown or non-entity ID fails the call.",
    promptSnippet: "Create an article for a new topic or record a new entity.",
    promptGuidelines: ["Before calling memory_store_node, use memory_search to check for existing knowledge.", "Before adding article links with memory_store_node, verify the entity IDs with memory_get_node."],
    parameters: storeNodeInput,
    outputSchema: storeNodeOutput,
    annotations: { destructiveHint: false },
    executionMode: "sequential",
    prepareArguments: args => prepareToolArguments(storeNodeInput, args),
    async execute(_toolCallId, params: Static<typeof storeNodeInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.storeNode(params);
      if (!check(storeNodeOutput, structuredContent)) {throw new Error("Invalid memory_store_node output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
