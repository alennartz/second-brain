import { execSync } from "node:child_process";
import { int, obj, opt, str, type Static } from "@earendil-works/pi-schema";
import { check } from "./schemas.ts";

export const embeddingConfigSchema = obj({
  baseUrl: opt(str({ minLength: 1 })),
  model: str({ minLength: 1 }),
  dimensions: int({ minimum: 1 }),
  apiKey: str({ minLength: 1 }),
});
export const secondBrainConfigSchema = obj({
  dbPath: str({ minLength: 1 }),
  embedding: embeddingConfigSchema,
});
export type EmbeddingConfig = Static<typeof embeddingConfigSchema>;
export type SecondBrainConfig = Static<typeof secondBrainConfigSchema>;

export function parseSecondBrainConfig(value: unknown): SecondBrainConfig {
  if (!check(secondBrainConfigSchema, value)) throw new Error("Invalid secondBrain configuration: expected dbPath and embedding { model, dimensions, apiKey }");
  return value;
}

export function resolveSecret(value: string, env: Record<string, string | undefined> = process.env): string {
  if (value.startsWith("$")) {
    const name = value.slice(1);
    const resolved = env[name];
    if (!resolved) throw new Error(`Missing environment variable ${name}`);
    return resolved;
  }
  if (value.startsWith("!")) return execSync(value.slice(1), { encoding: "utf8", timeout: 10000 }).trim();
  return value;
}
