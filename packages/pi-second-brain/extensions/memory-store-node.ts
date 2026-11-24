import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { registerBridgeSettings, scopedKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { storeNodeInput, storeNodeOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  registerBridgeSettings(pi);
  pi.registerTool(defineTool({
    name: "memory_store_node",
    label: "Store Node",
    description: "Create one entity (kind, name, type, description) or one note (kind, content, source, summary). Returns the stored node with its canonical id. Each call creates a new node; it never updates or merges.",
    promptSnippet: "Create one new note or entity when information is missing.",
    promptGuidelines: ["Before calling memory_store_node, use memory_search to check for existing knowledge."],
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
