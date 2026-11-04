import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Value } from "@sinclair/typebox/value";
import { registerBridgeSettings, scopedKnowledge } from "../lib/bridge.ts";
import { prepareToolArguments } from "../lib/graph.ts";
import { getEvidenceInput, getEvidenceOutput } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  registerBridgeSettings(pi);
  pi.registerTool(defineTool({
    name: "memory_get_evidence",
    label: "Get Evidence",
    description: "Fetch document chunks by ID, including processed ones. Notes carry their source chunk IDs in the evidence field. Returns found chunks in input order; unknown IDs are omitted.",
    promptSnippet: "Fetch document chunks, including processed ones, by ID.",
    parameters: getEvidenceInput,
    outputSchema: getEvidenceOutput,
    annotations: { readOnlyHint: true },
    prepareArguments: prepareToolArguments,
    async execute(_toolCallId, params, signal) {
      const knowledge = await scopedKnowledge(signal);
      const structuredContent = await knowledge.getEvidence(params);
      if (!Value.Check(getEvidenceOutput, structuredContent)) throw new Error("Invalid memory_get_evidence output");
      return { content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }], structuredContent: structuredContent as never, details: structuredContent };
    },
  }));
}
