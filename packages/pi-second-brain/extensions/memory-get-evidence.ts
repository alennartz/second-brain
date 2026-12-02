import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { getEvidenceInput, getEvidenceOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  pi.registerTool(defineTool({
    name: "memory_get_evidence",
    label: "Get Evidence",
    description: "Fetch document chunks by ID, including processed chunks linked as article evidence. Return found chunks in input order and omit unknown IDs. Successful fetches record each returned chunk as accessed, best-effort, and return access_count and last_accessed_at from before this fetch.",
    promptSnippet: "Fetch document chunks, including processed ones, by ID.",
    parameters: getEvidenceInput,
    outputSchema: getEvidenceOutput,
    prepareArguments: args => prepareToolArguments(getEvidenceInput, args),
    async execute(_toolCallId, params: Static<typeof getEvidenceInput>, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.getEvidence(params);
      if (!check(getEvidenceOutput, structuredContent)) {throw new Error("Invalid memory_get_evidence output");}
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent, details: structuredContent };
    },
  }));
}
