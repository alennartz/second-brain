import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { updateNodeInput, updateNodeOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_update_node",
    label: "Update Node",
    description: "Apply one exact text edit to a node field and return the updated node. The call fails if oldText does not match exactly once or an article link contains an unknown or non-entity ID.",
    promptSnippet: "Extend an existing article or correct a node field.",
    promptGuidelines: ["Before calling memory_update_node, read the current field value with memory_get_node.", "Before adding an inline [[Name|entity:id]] link with memory_update_node, verify the entity ID with memory_get_node."],
    parameters: updateNodeInput,
    outputSchema: updateNodeOutput,
    annotations: { destructiveHint: false },
    executionMode: "sequential",
    prepareArguments: args => prepareToolArguments(updateNodeInput, args),
    async execute(_toolCallId, params: Static<typeof updateNodeInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.updateNode(params);
      if (!check(updateNodeOutput, structuredContent)) {throw new Error("Invalid memory_update_node output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
