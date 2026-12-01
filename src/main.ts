import { ModelRuntime, getAgentDir } from "@earendil-works/pi-coding-agent";
import { isLlamaEmbeddingModel, parseSettings } from "./core/config";
import { consoleLogger } from "./core/logger";
import { createConfiguredEmbedder } from "./embeddings/factory";
import { createProductionFactories } from "./application/composition";
import { startApplication } from "./application/runtime";
import { createHttpServer } from "./http/server";

const port = Number(process.env.BRAIN_PORT ?? "8000");
if (!Number.isInteger(port) || port <= 0 || port > 65_535) {throw new Error("Invalid BRAIN_PORT");}
const settings = parseSettings(process.env);
const modelRuntime = await ModelRuntime.create();
const embedder = createConfiguredEmbedder({
  model: settings.embeddingModel,
  dimensions: settings.embeddingDimensions,
  cacheDir: settings.embeddingCacheDir,
  ...(isLlamaEmbeddingModel(settings.embeddingModel) && {
    baseUrl: process.env.BRAIN_LLAMA_BASE_URL,
    endpointFile: process.env.BRAIN_LLAMA_ENDPOINT_FILE,
    apiKey: process.env.BRAIN_LLAMA_API_KEY,
    apiKeyFile: process.env.BRAIN_LLAMA_API_KEY_FILE,
  }),
});
const runtime = await startApplication(createProductionFactories(settings, modelRuntime, embedder, process.cwd(), getAgentDir()));
const server = createHttpServer(runtime.application).listen(port);
const lifecycle = { stopping: false };
async function terminate() {
  if (lifecycle.stopping) {return;}
  lifecycle.stopping = true;
  try { await server.stop(); await runtime.shutdown(); }
  catch (error) { consoleLogger.error("Application shutdown failed", error); process.exitCode = 1; }
}
process.once("SIGTERM", () => { void terminate(); });
process.once("SIGINT", () => { void terminate(); });
