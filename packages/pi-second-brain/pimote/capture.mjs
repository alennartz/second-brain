import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pi from '@earendil-works/pi-coding-agent';
import { obj } from '@earendil-works/pi-schema';

const memoryPackage = fileURLToPath(new URL('../', import.meta.url));
const archiveConfigPath = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'pimote', 'archive-memory.json');
const forksDir = join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'pimote', 'archive-memory', 'runs');
const thinkingLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const activeTools = [
  'tool_search',
  'memory_read_skill',
  'memory_cite',
  'memory_explore',
  'memory_find_similar',
  'memory_get_evidence',
  'memory_get_node',
  'memory_search',
  'memory_store_edge',
  'memory_store_node',
  'memory_suggest_edges',
  'memory_update_node',
];
const deferredTools = [
  'memory_merge_edges',
  'memory_merge_nodes',
  'memory_remove_edge',
  'memory_rename_edge_type',
];
const allowedTools = [...activeTools, ...deferredTools];
const memoryExtensions = allowedTools.filter(name => name !== 'tool_search' && name !== 'memory_read_skill')
  .map(name => join('extensions', `${name.replaceAll('_', '-')}.ts`));
const memoryGuides = ['SKILL.md', 'recall.md', 'ingest.md', 'dream.md', 'distill.md', 'deduplicate.md', 'connect.md'];

const archiveMessage = 'This session is about to end. From now on, your only task is to update your own memory based on everything that happened. Use the memory skills and tools.';

async function readArchiveConfig(path) {
  let contents;
  try {
    contents = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }

  let config;
  try {
    config = JSON.parse(contents);
  } catch {
    throw new Error('Archive memory config.json is not valid JSON');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      Object.keys(config).some(key => key !== 'model' && key !== 'thinkingLevel')) {
    throw new Error('Archive memory config.json accepts only model and thinkingLevel');
  }
  const { model, thinkingLevel } = config;
  if (thinkingLevel !== undefined && !thinkingLevels.includes(thinkingLevel)) {
    throw new Error(`Archive memory thinkingLevel must be one of: ${thinkingLevels.join(', ')}`);
  }
  if (model === undefined) return { thinkingLevel };
  const match = typeof model === 'string' && /^([^/\s]+)\/(\S+)$/.exec(model);
  if (!match) throw new Error('Archive memory model must use provider/model format');
  return { modelOverride: { provider: match[1], id: match[2] }, thinkingLevel };
}

function resolveModelOverride(modelRuntime, override) {
  if (!override) return;
  const { provider, id } = override;
  const model = modelRuntime.getModel(provider, id);
  if (!model || !modelRuntime.hasConfiguredAuth(provider)) {
    throw new Error(`Configured archive memory model ${JSON.stringify(`${provider}/${id}`)} is unavailable or lacks credentials`);
  }
  return model;
}

function createMemorySkillReader(packagePath, parameters) {
  return {
    name: 'memory_read_skill',
    label: 'Read memory skill',
    description: 'Returns the installed Second Brain skill and its guides as Markdown.',
    promptSnippet: 'Read the Second Brain skill for memory capture and maintenance.',
    exposure: 'model-only',
    annotations: { readOnlyHint: true },
    parameters,
    async execute(_callId, _params, signal) {
      const guides = await Promise.all(memoryGuides.map(async name => {
        const content = await readFile(join(packagePath, 'skills', 'memory', name), { encoding: 'utf8', signal });
        return `## ${name}\n\n${content.trim()}`;
      }));
      return { content: [{ type: 'text', text: guides.join('\n\n') }], details: {} };
    },
  };
}

async function saveFork(archive, directory) {
  const endOfHeader = archive.transcript.indexOf('\n');
  const header = JSON.parse(archive.transcript.slice(0, endOfHeader));
  const prefix = header.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const runDir = await mkdtemp(join(directory, `${prefix}-`));
  const forkPath = join(runDir, 'fork.jsonl');
  const forkHeader = {
    ...header,
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    cwd: archive.cwd,
    parentSession: archive.transcriptPath,
  };
  await writeFile(forkPath, `${JSON.stringify(forkHeader)}\n${archive.transcript.slice(endOfHeader + 1)}`, {
    flag: 'wx',
    mode: 0o600,
  });
  return { forkPath, runDir };
}

function openWorkspaceSettings(cwd, agentDir) {
  const settings = pi.SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const savedTrust = new pi.ProjectTrustStore(agentDir).get(cwd);
  settings.setProjectTrusted(savedTrust ?? (
    !pi.hasTrustRequiringProjectResources(cwd) || settings.getDefaultProjectTrust() === 'always'
  ));
  return settings;
}

async function hasSecondBrainTools(cwd, agentDir, settingsManager, additionalExtensionPaths) {
  const packages = new pi.DefaultPackageManager({ cwd, agentDir, settingsManager });
  const configured = await packages.resolve(async () => 'skip');
  const localPaths = additionalExtensionPaths.filter(isAbsolute);
  const additional = localPaths.length ? await packages.resolveExtensionSources(localPaths, { temporary: true }) : null;
  const extensions = [...configured.extensions, ...(additional?.extensions ?? [])];
  const roots = new Set(extensions.filter(({ enabled, metadata, path }) =>
    enabled && metadata.packageRoot && memoryExtensions.includes(relative(metadata.packageRoot, path))
  ).map(({ metadata }) => metadata.packageRoot));
  for (const root of roots) {
    try {
      const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
      if (manifest.name === 'pi-second-brain') return true;
    } catch (error) {
      if (!(error instanceof SyntaxError) && error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
  }
  return false;
}

export async function captureMemory(archive, options = {}) {
  const agentDir = options.agentDir ?? pi.getAgentDir();
  const { cwd } = archive;
  const workspace = openWorkspaceSettings(cwd, agentDir);
  const { defaultProvider, defaultModel, secondBrain: config } = workspace.getSettings();
  if (typeof config?.dbPath !== 'string' || !config.dbPath.trim()) return 'skipped: no Second Brain database configured';
  if (!await hasSecondBrainTools(cwd, agentDir, workspace, options.additionalExtensionPaths ?? [])) {
    return 'skipped: Second Brain tools are not enabled';
  }

  const { forkPath, runDir } = await saveFork(archive, options.forksDir ?? forksDir);
  options.onForkCreated?.(forkPath);
  const sessionManager = pi.SessionManager.open(forkPath, runDir, cwd);
  const settingsManager = pi.SettingsManager.inMemory({
    defaultProvider,
    defaultModel,
    secondBrain: { ...config, dbPath: resolve(cwd, config.dbPath) },
    cacheWarming: 'off',
    retry: { enabled: false },
  }, { projectTrusted: workspace.isProjectTrusted() });
  const packagePath = options.memoryPackage ?? memoryPackage;
  const { modelOverride, thinkingLevel } = await readArchiveConfig(options.configPath ?? archiveConfigPath);
  const budget = AbortSignal.timeout(120_000);
  const runtime = await pi.createAgentSessionRuntime(async input => {
    const services = await pi.createAgentSessionServices({
      cwd: input.cwd,
      agentDir,
      settingsManager,
      modelRuntimeSignal: budget,
      resourceLoaderOptions: {
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        extensionFactories: [pi.createToolSearchExtension()],
        additionalExtensionPaths: memoryExtensions.map(path => join(packagePath, path)),
      },
    });
    const result = await pi.createAgentSessionFromServices({
      services,
      sessionManager: input.sessionManager,
      model: resolveModelOverride(services.modelRuntime, modelOverride),
      thinkingLevel,
      tools: allowedTools,
      customTools: [createMemorySkillReader(packagePath, obj({}))],
    });
    return { ...result, services, diagnostics: services.diagnostics };
  }, { cwd, agentDir, sessionManager });

  const { session } = runtime;
  const abort = () => { void session.abort().catch(() => {}); };
  try {
    await session.bindExtensions({});
    session.setActiveToolsByName(activeTools);
    const available = session.getAllTools();
    if (available.length !== allowedTools.length ||
        !allowedTools.every(name => available.some(tool => tool.name === name)) ||
        !deferredTools.every(name => available.some(tool => tool.name === name && tool.exposure === 'deferred'))) {
      throw new Error('Second Brain tools did not load with the expected scope');
    }
    budget.throwIfAborted();
    let toolFailed = false;
    const unsubscribe = session.subscribe(event => {
      if (event.type === 'tool_execution_end' && event.isError) toolFailed = true;
    });
    try {
      budget.addEventListener('abort', abort, { once: true });
      await session.prompt(archiveMessage);
      budget.throwIfAborted();
      if (session.messages.at(-1)?.stopReason !== 'stop') throw new Error('Memory capture did not complete');
      return toolFailed ? 'completed with memory tool errors' : 'completed';
    } finally {
      unsubscribe();
    }
  } finally {
    budget.removeEventListener('abort', abort);
    await runtime.dispose();
  }
}
