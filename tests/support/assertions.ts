import { expect } from "bun:test";

/**
 * Await a matcher chain.
 *
 * bun-types declares the matcher results as void, but the runtime returns a
 * promise. Awaiting that promise is what makes a failed assertion fail the test,
 * so wrap the chain here and await the real promise.
 */
export async function assertSettled(assertion: unknown): Promise<void> {
  await Promise.resolve(assertion);
}

export { expect };
