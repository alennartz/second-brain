import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { WorkflowName } from "./index";
import { consoleLogger } from "../core/logger";
import type { Logger } from "../core/logger";

const responseHeaders = new Set(["content-type", "x-request-id", "request-id", "retry-after"]);

export function createProviderTraceExtension(path: string, sessionId: string, workflow: WorkflowName, logger: Logger = consoleLogger): ExtensionFactory {
  return pi => {
    const state = { request: 0, sequence: 0, started: false, failed: false };
    function record(type: string, data: unknown) {
      if (state.failed) {return;}
      try {
        if (!state.started) {
          mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
          writeFileSync(path, `${JSON.stringify({ type: "trace", version: 1, sessionId, workflow })}\n`, { flag: "wx", mode: 0o600 });
          state.started = true;
        }
        appendFileSync(path, `${JSON.stringify({ type, request: state.request, sequence: ++state.sequence, timestamp: new Date().toISOString(), data })}\n`);
      } catch {
        state.failed = true;
        logger.error(`Provider trace could not be written: ${path}`);
      }
    }
    pi.on("before_provider_request", event => {
      state.request++;
      record("request", event.payload);
    });
    pi.on("after_provider_response", event => {
      const headers = Object.fromEntries(Object.entries(event.headers).filter(([name]) => responseHeaders.has(name.toLowerCase())));
      record("response", { status: event.status, headers });
    });
    pi.on("provider_stream_event", event => {
      record("provider_chunk", { provider: event.provider, api: event.api, model: event.model, chunk: event.data });
    });
    pi.on("message_end", event => {
      if (event.message.role === "assistant") {record("parsed_assistant", event.message);}
    });
  };
}
