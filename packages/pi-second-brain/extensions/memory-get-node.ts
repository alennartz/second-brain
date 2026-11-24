import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { registerBridgeSettings, scopedKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { getNodeInput, getNodeOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  registerBridgeSettings(pi);
  pi.registerTool(defineTool({
    name: "memory_get_node",
    label: "Get Node",
    description: "Fetch one note or entity by canonical ID. Return its inbound and outbound edges or null when missing, and record node and edge access on success. Counter writes are best-effort, and returned accessCount and lastAccessedAt reflect state before this fetch.",
    promptSnippet: "Fetch one node by canonical ID when the ID is known.",
    parameters: getNodeInput,
    outputSchema: getNodeOutput,
    prepareArguments: prepareToolArguments,
    async execute(_toolCallId, params: Static<typeof getNodeInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const node = await knowledge.getNode(params);
      const structuredContent = node ?? null;
      if (!check(getNodeOutput, structuredContent)) {throw new Error("Invalid memory_get_node output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent: structuredContent as never, details: structuredContent };
    },
  }));
}
