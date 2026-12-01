import { afterEach, describe, expect, test } from "bun:test";
import { createEmbedder } from "../src/embeddings/embedder.ts";
import { createLlamaEmbeddingProvider } from "../src/embeddings/llama.ts";

const CLS = 50_281;
const SEP = 50_282;
const servers: Array<ReturnType<typeof Bun.serve>> = [];
afterEach(() => { for (const server of servers.splice(0)) { server.stop(true); } });

function service(options: { wrongUsage?: boolean; wrongModel?: boolean } = {}) {
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      if (request.headers.get("authorization") !== "Bearer test-key") { return new Response("unauthorized", { status: 401 }); }
      if (new URL(request.url).pathname === "/v1/models") {
        return Response.json({ data: [{ id: options.wrongModel ? "other" : "granite-embedding-small-english-r2", meta: { n_embd: 2, n_ctx_train: 8192 } }] });
      }
      const body = await request.json();
      if (new URL(request.url).pathname === "/tokenize") {
        if (body.add_special !== true || body.parse_special !== true) { return new Response("invalid tokenizer options", { status: 400 }); }
        return Response.json({ tokens: [CLS, ...Array.from(String(body.content), char => char.codePointAt(0)), SEP] });
      }
      if (new URL(request.url).pathname === "/v1/embeddings") {
        const tokens = body.input;
        if (!Array.isArray(tokens) || tokens[0] !== CLS || tokens.at(-1) !== SEP || tokens.length > 4) {
          return new Response("invalid embedding input", { status: 400 });
        }
        const content = tokens.slice(1, -1);
        return Response.json({
          data: [{ index: 0, embedding: [content.filter(token => token === 97).length, content.filter(token => token === 98).length] }],
          usage: { prompt_tokens: options.wrongUsage ? tokens.length - 1 : tokens.length },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

function embedder(baseUrl: string) {
  return createEmbedder({
    model: "llama:granite-embedding-small-english-r2",
    dimensions: 2,
    provider: createLlamaEmbeddingProvider({ baseUrl, apiKey: "test-key", maxTokens: 4 }),
  });
}

describe("llama.cpp embedding provider", () => {
  test("embeds all tokens when the input exceeds the model window", async () => {
    const vector = await embedder(service()).embed("aaaab");
    expect(vector[0]).toBeCloseTo(4 / Math.sqrt(17));
    expect(vector[1]).toBeCloseTo(1 / Math.sqrt(17));
  });

  test("preserves input order in batches", async () => {
    const vectors = await embedder(service()).embedBatch(["aa", "bb"]);
    expect(vectors).toEqual([[1, 0], [0, 1]]);
  });

  test("rejects a response when the server reports fewer embedded tokens", async () => {
    await expect(embedder(service({ wrongUsage: true })).embed("aa")).rejects.toThrow("token count");
  });

  test("rejects a different model rather than mixing its vectors into the index", async () => {
    await expect(embedder(service({ wrongModel: true })).embed("aa")).rejects.toThrow("model");
  });

  test("rejects requests after cancellation", async () => {
    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    await expect(embedder(service()).embed("aa", controller.signal)).rejects.toThrow("cancelled");
  });
});
