import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { registerBridgeSettings, scopedKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { exploreGraphInput, exploreGraphOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  registerBridgeSettings(pi);
  pi.registerTool(defineTool({
    name: "memory_explore",
    label: "Explore Graph",
    description: "Read a bounded neighborhood around one node by following edges. Returns nodes, the edges among them, and each node lists the edges found for it. Edges may reference nodes outside the result. depth defaults to 1 (maximum 3), limit defaults to 50.",
    promptSnippet: "Read connected nodes and edges around one node to see structure.",
    parameters: exploreGraphInput,
    outputSchema: exploreGraphOutput,
    annotations: { readOnlyHint: true },
    prepareArguments: args => prepareToolArguments(exploreGraphInput, args),
    async execute(_toolCallId, params: Static<typeof exploreGraphInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.exploreGraph(params);
      if (!check(exploreGraphOutput, structuredContent)) {throw new Error("Invalid memory_explore output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
