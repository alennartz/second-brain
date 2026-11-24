import { errorReporter } from "../core/logger.ts";
import type { Logger } from "../core/logger.ts";
import type { Timestamp } from "../core/types.ts";
import type { Storage } from "./storage.ts";

export type AccessCounterOptions = { onError?: (error: unknown) => void; logger?: Logger };

export async function recordAccessBestEffort(
  storage: Pick<Storage, "recordAccess">,
  ids: ReadonlyArray<string>,
  at: Timestamp,
  options: AccessCounterOptions = {},
): Promise<number> {
  const onError = options.onError ?? errorReporter("Memory access counters could not be saved", options.logger);
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) {return 0;}
  try {
    return await storage.recordAccess(uniqueIds, at);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {throw error;}
    onError(error);
    return 0;
  }
}
