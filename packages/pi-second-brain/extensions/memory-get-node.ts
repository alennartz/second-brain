import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { getNodeInput, getNodeOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_get_node",
    label: "Get Node",
    description: "Fetch one article or entity, with full article text and its inline links. Return explicit inbound and outbound edges, or null for a missing node. The returned access counters predate this fetch.",
    promptSnippet: "Fetch one node by canonical ID when the ID is known.",
    parameters: getNodeInput,
    outputSchema: getNodeOutput,
    prepareArguments: args => prepareToolArguments(getNodeInput, args),
    async execute(_toolCallId, params: Static<typeof getNodeInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const node = await knowledge.getNode(params);
      const structuredContent = node ?? null;
      if (!check(getNodeOutput, structuredContent)) {throw new Error("Invalid memory_get_node output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
