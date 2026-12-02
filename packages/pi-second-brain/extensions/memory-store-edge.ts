import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { isJson } from "../../../src/core/json.ts";
import { storeEdgeInput, storeEdgeOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_store_edge",
    label: "Store Edge",
    description: "Create a typed relationship between existing articles or between existing entities. Returns created with the edge, or skipped for a self-edge or duplicate. Article-to-entity references belong in article text.",
    promptSnippet: "Connect two articles or two entities with an explicit relationship.",
    promptGuidelines: ["Before calling memory_store_edge, inspect both endpoints, verify the relationship is supported, and use canonical node IDs."],
    parameters: storeEdgeInput,
    outputSchema: storeEdgeOutput,
    annotations: { destructiveHint: false },
    executionMode: "sequential",
    prepareArguments: args => prepareToolArguments(storeEdgeInput, args),
    async execute(_toolCallId, params: Static<typeof storeEdgeInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.storeEdge(params);
      if (!check(storeEdgeOutput, structuredContent)) {throw new Error("Invalid memory_store_edge output");}
      if (!isJson(structuredContent)) {throw new Error("Invalid memory_store_edge output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
