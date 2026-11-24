import type { Timestamp } from "../core/types.ts";
import type { Storage } from "./storage.ts";

export async function recordAccessBestEffort(
  storage: Pick<Storage, "recordAccess">,
  ids: ReadonlyArray<string>,
  at: Timestamp,
  onError: (error: unknown) => void = error => console.error("Memory access counters could not be saved", error),
): Promise<number> {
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
