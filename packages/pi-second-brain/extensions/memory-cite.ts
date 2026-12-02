import { defineTool } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Static } from "@earendil-works/pi-schema";
import { InvalidInputError } from "../../../src/core/types.ts";
import { consoleLogger } from "../../../src/core/logger.ts";
import { createCitationTurnRecorder } from "../lib/citation-turn.ts";
import { bindExtensionKnowledge } from "../lib/bridge.ts";
import { recordCitationsInput, recordCitationsOutput, check } from "../lib/schemas.ts";

export default function (pi: ExtensionAPI) {
  const scopedKnowledge = bindExtensionKnowledge(pi);
  const citations = createCitationTurnRecorder();
  pi.on("session_start", () => citations.reset());
  pi.on("turn_start", event => citations.startTurn(event.turnIndex));
  pi.registerTool(defineTool({
    name: "memory_cite",
    label: "Cite Memory",
    description: "Records supporting memory IDs for this assistant turn, incrementing each existing node, edge, or document chunk once per turn and updating its citation time. It returns available and recorded; missing records are skipped. If persistence fails, available is false so the caller can continue answering.",
    promptSnippet: "Record memory IDs that support your answer.",
    promptGuidelines: [
      "Before answering from memory, call memory_cite once with the supporting record IDs.",
      "Use only IDs returned by successful memory read tools when calling memory_cite.",
    ],
    parameters: recordCitationsInput,
    outputSchema: recordCitationsOutput,
    executionMode: "sequential",
    async execute(_toolCallId, params: Static<typeof recordCitationsInput>, signal) {
      signal?.throwIfAborted();
      if (!check(recordCitationsInput, params)) {throw new InvalidInputError("Invalid citation IDs");}
      try {
        const recorded = await citations.record(params.ids, new Date().toISOString(), async (ids, at) => {
          signal?.throwIfAborted();
          const knowledge = await scopedKnowledge(signal);
          return knowledge.recordCitations(ids, at);
        });
        const structuredContent = { available: true, recorded };
        return {
          content: [{ type: "text" as const, text: `Recorded citation counters for ${recorded} records.` }],
          structuredContent,
          details: structuredContent,
        };
      } catch (error) {
        if (signal?.aborted) {throw error;}
        consoleLogger.error("Memory citation counters could not be saved", error);
        const structuredContent = { available: false, recorded: 0 };
        return {
          content: [{ type: "text" as const, text: "Citation counters are unavailable. Continue with the answer." }],
          structuredContent,
          details: structuredContent,
        };
      }
    },
  }));
}
