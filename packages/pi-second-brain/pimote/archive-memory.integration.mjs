import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import archiveMemory from './index.mjs';
import { captureMemory } from './capture.mjs';
const evidence = 'The deployment requires a rollback window.';

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'archive-memory-test-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(join(cwd, 'AGENTS.md'), '# Code project\n\nKeep durable decisions.\n');
  async function save(id, model) {
    const filePath = join(cwd, `${id}.jsonl`);
    const timestamp = '2026-12-06T12:00:00.000Z';
    const data = [
      { type: 'session', version: 3, id, timestamp, cwd },
      { type: 'message', id: 'first', parentId: null, timestamp, message: {
        role: 'user', content: [{ type: 'text', text: evidence }], timestamp: Date.parse(timestamp),
      } },
      ...(model ? [{ type: 'model_change', id: 'model', parentId: 'first', timestamp, ...model }] : []),
    ].map(entry => JSON.stringify(entry)).join('\n') + '\n';
    await writeFile(filePath, data);
    return { filePath, data };
  }
  return { cwd, save };
}

function subscribe(capture, additionalExtensionPaths) {
  const events = {};
  const warnings = [];
  const context = { on: (name, handler) => { events[name] = handler; } };
  if (additionalExtensionPaths) context.sessions = { additionalExtensionPaths };
  archiveMemory(context, {
    capture,
    log: { info() {}, warn: warning => warnings.push(warning) },
  });
  return { archive: events.session_archived, shutdown: events.shutdown, warnings };
}

test('reads an archive from a code workspace without changing the source', async t => {
  const { cwd, save } = await fixture(t);
  const { filePath, data } = await save('code-session');
  const jobs = [];
  const extensionPath = join(cwd, 'second-brain');
  const paths = [];
  const { archive, shutdown, warnings } = subscribe((job, options) => {
    jobs.push(job);
    paths.push(...options.additionalExtensionPaths);
  }, async workspace => workspace === cwd ? [extensionPath] : []);

  void archive(filePath);
  await shutdown();

  assert.deepEqual(jobs.map(job => job.source), ['code-session']);
  assert.equal(jobs[0].cwd, cwd);
  assert.equal(jobs[0].transcriptPath, filePath);
  assert.deepEqual(paths, [extensionPath]);
  assert.match(jobs[0].transcript, /requires a rollback window/);
  assert.equal(await readFile(filePath, 'utf8'), data);
  assert.deepEqual(warnings, []);
});

test('captures stay in order within a folder and run independently across folders', { timeout: 3000 }, async t => {
  const { save } = await fixture(t);
  const other = await fixture(t);
  const [first, second, independent] = await Promise.all([save('first'), save('second'), other.save('independent')]);
  const { promise: started, resolve: start } = Promise.withResolvers();
  const { promise: otherStarted, resolve: startOther } = Promise.withResolvers();
  const { promise: hold, resolve: release } = Promise.withResolvers();
  t.after(release);
  const sameFolderOrder = [];
  const { archive, shutdown, warnings } = subscribe(async job => {
    if (job.source === 'independent') {
      startOther();
      return;
    }
    sameFolderOrder.push(`started ${job.source}`);
    if (job.source === 'first') {
      start();
      await hold;
      sameFolderOrder.push('finished first');
      throw new Error('test failure');
    }
    sameFolderOrder.push('finished second');
  });

  void archive(first.filePath);
  void archive(second.filePath);
  void archive(independent.filePath);
  await Promise.all([started, otherStarted]);
  try {
    assert.deepEqual(sameFolderOrder, ['started first']);
  } finally {
    release();
    await shutdown();
  }
  assert.deepEqual(sameFolderOrder, ['started first', 'finished first', 'started second', 'finished second']);
  assert.match(warnings[0], /test failure/);
});

test('rejects a malformed transcript and still handles later archives', async t => {
  const { save } = await fixture(t);
  const malformed = await save('broken');
  const good = await save('good');
  await writeFile(malformed.filePath, '{\n');
  const jobs = [];
  const { archive, shutdown, warnings } = subscribe(job => jobs.push(job.source));
  void archive(malformed.filePath);
  void archive(good.filePath);
  await shutdown();
  assert.deepEqual(jobs, ['good']);
  assert.match(warnings[0], /pi-parse could not read the transcript/);
});

test('offline archive fork', async t => {
  const { cwd, save } = await fixture(t);
  const { data, filePath } = await save('offline-fork', { provider: 'test-provider', modelId: 'archived-model' });
  const agentDir = join(cwd, 'agent');
  const configPath = join(cwd, 'config.json');
  const memoryPackage = join(cwd, 'shipped-memory');
  const configuredPackage = join(cwd, 'configured-memory');
  const source = '../current-memory';
  const toolRuns = join(cwd, 'tool-runs');
  const dbPath = join(cwd, 'test-graph');
  const settingsPath = join(cwd, '.pi', 'settings.json');
  const trustPath = join(agentDir, 'trust.json');
  const configure = (packages, config = { dbPath }) => writeFile(settingsPath, JSON.stringify({ packages, secondBrain: config }));
  const trust = decision => writeFile(trustPath, JSON.stringify({ [cwd]: decision }));
  await Promise.all([
    mkdir(agentDir), mkdir(join(memoryPackage, 'extensions'), { recursive: true }),
    mkdir(join(configuredPackage, 'extensions'), { recursive: true }),
    mkdir(join(memoryPackage, 'skills', 'memory'), { recursive: true }), mkdir(join(cwd, '.pi')),
  ]);

  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks));
    requests.push(payload);
    const call = [
      { name: 'memory_read_skill', arguments: '{}' },
      { name: 'tool_search', arguments: '{"query":"memory_merge_nodes","limit":1}' },
      { name: 'memory_merge_nodes', arguments: '{}' },
    ][requests.length - 1];
    const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function',
      function: call }] } : { role: 'assistant', content: 'Merged one duplicate in the test graph.' };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ id: 'test', model: payload.model, object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  await Promise.all([
    trust(true),
    writeFile(join(agentDir, 'settings.json'), JSON.stringify({ defaultProvider: 'test-provider', defaultModel: 'local-test' })),
    writeFile(join(agentDir, 'models.json'), JSON.stringify({ providers: {
      'test-provider': { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: 'openai-completions', apiKey: 'fixture',
        models: ['local-test', 'archived-model', 'configured-model'].map(id =>
          ({ id, name: id, reasoning: id === 'configured-model', input: ['text'], contextWindow: 16384, maxTokens: 256 })) },
    } })),
    writeFile(join(configuredPackage, 'package.json'), JSON.stringify({ name: 'pi-second-brain', pi: { extensions: ['./extensions/*.ts'] } })),
    writeFile(join(configuredPackage, 'extensions', 'memory-search.ts'), 'throw new Error("Do not execute the workspace package for capture");'),
    symlink(configuredPackage, join(cwd, 'current-memory'), 'dir'),
    configure([source]),
  ]);
  const active = ['memory-cite', 'memory-explore', 'memory-find-similar', 'memory-get-evidence', 'memory-get-node',
    'memory-search', 'memory-store-edge', 'memory-store-node', 'memory-suggest-edges', 'memory-update-node'];
  const deferred = ['memory-merge-edges', 'memory-merge-nodes', 'memory-remove-edge', 'memory-rename-edge-type'];
  const guides = ['SKILL.md', 'recall.md', 'ingest.md', 'dream.md', 'distill.md', 'deduplicate.md', 'connect.md'];
  await Promise.all(guides.map(guide => writeFile(join(memoryPackage, 'skills', 'memory', guide), `Fixture guide: ${guide}`)));
  await Promise.all([...active, ...deferred].map(name => writeFile(join(memoryPackage, 'extensions', `${name}.ts`), `
    import { appendFile } from 'node:fs/promises';
    export default pi => pi.registerTool({
      name: ${JSON.stringify(name.replaceAll('-', '_'))}, label: 'Test', description: 'Test Second Brain tool',
      ${deferred.includes(name) ? "exposure: 'deferred'," : ''}
      parameters: { type: 'object', properties: {} },
      async execute() {
        await appendFile(${JSON.stringify(toolRuns)}, ${JSON.stringify(name)} + ':' + pi.getSettings().secondBrain.dbPath);
        return { content: [{ type: 'text', text: 'No matches' }], details: {} };
      }
    });
  `)));

  const forksDir = join(cwd, 'archive-runs');
  const forkPaths = [];
  const capture = (options = {}) => captureMemory({ cwd, transcript: data, transcriptPath: filePath }, {
    agentDir, memoryPackage, configPath, forksDir, onForkCreated: path => forkPaths.push(path), ...options,
  });
  const parseFork = async path => {
    const { stdout } = await promisify(execFile)('pi-parse', ['filter', path]);
    return stdout.trim().split('\n').map(line => JSON.parse(line));
  };

  await t.test('does not fork when Pi cannot load the configured memory tools or database', async () => {
    await configure([]);
    assert.match(await capture(), /tools are not enabled/);
    await configure(['../missing-memory']);
    assert.match(await capture(), /tools are not enabled/);
    await configure([{ source, extensions: [] }]);
    assert.match(await capture(), /tools are not enabled/);
    await configure([source], {});
    assert.match(await capture(), /no Second Brain database/);
    await configure([source]);
    await trust(false);
    assert.match(await capture(), /no Second Brain database/);
    assert.equal(forkPaths.length, 0);
    assert.equal(requests.length, 0);
    await trust(true);
  });

  await t.test('resolves host-added tools but runs only the shipped tools and guidance', async () => {
    await configure([]);
    assert.equal(await capture({ additionalExtensionPaths: [join(cwd, 'current-memory')] }), 'completed');
    assert.equal(requests[0].model, 'archived-model');
    assert.equal(await readFile(toolRuns, 'utf8'), `memory-merge-nodes:${dbPath}`);
    const initialTools = [...active.map(name => name.replaceAll('-', '_')), 'memory_read_skill', 'tool_search'];
    const toolsIn = request => request.tools.map(tool => tool.function.name).sort();
    assert.deepEqual(toolsIn(requests[0]), initialTools.sort());
    assert.deepEqual(toolsIn(requests[2]), [...initialTools, 'memory_merge_nodes'].sort());
    const firstContext = JSON.stringify(requests[0].messages);
    assert.match(firstContext, /requires a rollback window/);
    assert.match(firstContext, /Keep durable decisions/);
    const closingMessage = requests[0].messages.filter(message => message.role === 'user').at(-1);
    const closingText = typeof closingMessage.content === 'string' ? closingMessage.content :
      closingMessage.content.map(block => block.text).join('');
    assert.equal(closingText,
      'This session is about to end. From now on, your only task is to update your own memory based on everything that happened. Use the memory skills and tools.');
    const systemContext = JSON.stringify(requests[0].messages.filter(message => message.role === 'system'));
    assert.doesNotMatch(systemContext, /Archive memory capture|This session is about to end/);
    const skillResult = JSON.stringify(requests[1].messages.filter(message => message.role === 'tool'));
    for (const guide of guides) assert.ok(skillResult.includes(`Fixture guide: ${guide}`));
    const [fork] = forkPaths;
    assert.equal(dirname(dirname(fork)), forksDir);
    const [header, ...entries] = await parseFork(fork);
    assert.equal(header.parentSession, filePath);
    assert.notEqual(header.id, 'offline-fork');
    assert.ok(entries.some(entry => entry.message?.role === 'toolResult' && entry.message.toolName === 'memory_merge_nodes'));
    assert.match(JSON.stringify(entries.at(-1)), /Merged one duplicate in the test graph/);
    assert.equal(await readFile(filePath, 'utf8'), data);
  });

  await t.test('uses the configured model and thinking level with a project package', async () => {
    await configure([source]);
    await writeFile(configPath, JSON.stringify({ model: 'test-provider/configured-model', thinkingLevel: 'high' }));
    assert.equal(await capture(), 'completed');
    assert.equal(requests.at(-1).model, 'configured-model');
    assert.equal(requests.at(-1).reasoning_effort, 'high');
    assert.notEqual(forkPaths.at(-1), forkPaths[0]);
  });

  await t.test('does not send the transcript to another model if the override is unavailable', async () => {
    await writeFile(configPath, JSON.stringify({ model: 'test-provider/missing-model' }));
    const priorRequests = requests.length;
    await assert.rejects(capture, /configured archive memory model .* unavailable/i);
    assert.equal(requests.length, priorRequests);
    const [header] = await parseFork(forkPaths.at(-1));
    assert.equal(header.parentSession, filePath);
  });
});
