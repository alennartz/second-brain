import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "bun:test";

test("standalone SDK tools isolate persona databases and share them until the last owner closes", async () => {
  // Run without the server storage injected by other tests in this process.
  await promisify(execFile)(Bun.which("node") ?? process.execPath, [fileURLToPath(new URL("./support/standalone-knowledge.ts", import.meta.url))], { timeout: 60_000 });
}, 65_000);
