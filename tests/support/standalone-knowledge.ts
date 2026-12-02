import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAgentSessionFromServices, createAgentSessionRuntime, createAgentSessionServices, ModelRuntime, SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { AgentSessionRuntime } from "@earendil-works/pi-coding-agent";

async function call(runtime: AgentSessionRuntime, name: string, args: Record<string, string>) {
  const tool = runtime.session.agent.state.tools.find(tool => tool.name === name);
  assert(tool, `Missing ${name}`);
  const result = await tool.execute(crypto.randomUUID(), args);
  assert(!result.isError, JSON.stringify(result.content));
  return result.structuredContent;
}
async function store(runtime: AgentSessionRuntime, name: string) {
  const node = await call(runtime, "memory_store_node", { kind: "entity", type: "person", name });
  assert(node && typeof node === "object" && "id" in node && typeof node.id === "string");
  return node.id;
}
async function readName(runtime: AgentSessionRuntime, id: string) {
  const node = await call(runtime, "memory_get_node", { id });
  if (node === null) {return null;}
  assert(node && typeof node === "object" && "name" in node);
  return node.name;
}

const root = await mkdtemp(join(tmpdir(), "pi-knowledge-"));
const sessions = new Set<AgentSessionRuntime>();
const embeddings = createServer((_request, response) => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0, 0] }] }));
});

try {
  embeddings.listen(0, "127.0.0.1");
  await once(embeddings, "listening");
  const address = embeddings.address();
  assert(address && typeof address !== "string");
  const embedding = { model: "openai:test", dimensions: 3, apiKey: "test", baseUrl: `http://127.0.0.1:${address.port}` };
  const modelRuntime = await ModelRuntime.create({
    authPath: join(root, "auth.json"), modelsPath: join(root, "models.json"), allowModelNetwork: false, refreshOnCreate: false,
  });

  async function configure(agentDir: string, dbPath: string, apiKey = "test") {
    await mkdir(agentDir, { recursive: true });
    await writeFile(join(agentDir, "settings.json"), JSON.stringify({ secondBrain: { dbPath, embedding: { ...embedding, apiKey } } }));
  }
  async function open(agentDir: string) {
    const runtime = await createAgentSessionRuntime(async ({ cwd, sessionManager }) => {
      const services = await createAgentSessionServices({
        cwd, agentDir, modelRuntime,
        resourceLoaderOptions: {
          noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
          additionalExtensionPaths: [fileURLToPath(new URL("../../packages/pi-second-brain", import.meta.url))],
        },
      });
      return { ...await createAgentSessionFromServices({ services, sessionManager }), services, diagnostics: services.diagnostics };
    }, { cwd: root, agentDir, sessionManager: SessionManager.inMemory(root) });
    sessions.add(runtime);
    await runtime.session.bindExtensions({});
    return runtime;
  }
  async function close(runtime: AgentSessionRuntime) {
    await runtime.dispose();
    sessions.delete(runtime);
  }

  const a = join(root, "persona-a");
  const b = join(root, "persona-b");
  const dbA = join(root, "a.surreal");
  const dbB = join(root, "b.surreal");
  await Promise.all([configure(a, dbA), configure(b, dbB)]);
  const a1 = await open(a);
  const a2 = await open(a);
  const b1 = await open(b);
  const [ada, bob] = await Promise.all([store(a1, "Ada"), store(b1, "Bob"), readName(a2, "entity:missing")]);
  assert.equal(await readName(a2, ada), "Ada");
  assert.equal(await readName(b1, ada), null);
  assert.equal(await readName(a1, bob), null);
  assert.equal(await readName(b1, bob), "Bob");

  await close(a1);
  const eve = await store(a2, "Eve");
  assert.equal(await readName(b1, eve), null);
  await configure(b, dbA, "different-key");
  await b1.session.reload();
  await assert.rejects(() => readName(b1, eve), /conflicting.*embedding/i);
  await configure(b, dbA);
  await b1.session.reload();
  assert.equal(await readName(b1, eve), "Eve");
  assert.equal(await readName(b1, bob), null);
  await close(b1);
  assert.equal(await readName(a2, eve), "Eve");
  await close(a2);

  await configure(a, dbA, "replacement-key");
  const reopened = await open(a);
  assert.equal(await readName(reopened, ada), "Ada");
  assert.equal(await readName(reopened, eve), "Eve");
} finally {
  await Promise.all([...sessions].map(runtime => runtime.dispose()));
  embeddings.closeAllConnections();
  embeddings.close();
  await rm(root, { recursive: true, force: true });
}
