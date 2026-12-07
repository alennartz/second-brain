import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { captureMemory } from './capture.mjs';

const maxTranscriptBytes = 32 * 1024 * 1024;
const logPrefix = '[pimote-extensions] [archive-memory]';

async function readTranscript(filePath) {
  const file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size > maxTranscriptBytes) {
      throw new Error('Transcript is not a regular file within the 32 MiB limit');
    }

    const child = spawn('pi-parse', ['filter', '/dev/stdin'], {
      stdio: [file.fd, 'pipe', 'ignore'],
      timeout: 10_000,
      killSignal: 'SIGKILL',
    });
    const closed = once(child, 'close').then(([code]) => code, () => null);
    const chunks = [];
    let bytes = 0;
    for await (const chunk of child.stdout) {
      bytes += chunk.length;
      if (bytes > maxTranscriptBytes) {
        child.kill('SIGKILL');
        await closed;
        throw new Error('Parsed transcript exceeds the 32 MiB limit');
      }
      chunks.push(chunk);
    }
    if (await closed !== 0) throw new Error('pi-parse could not read the transcript');

    const after = await file.stat({ bigint: true });
    if (after.size !== before.size || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs) {
      throw new Error('Transcript changed during the read');
    }
    return Buffer.concat(chunks, bytes).toString('utf8');
  } finally {
    await file.close();
  }
}

async function loadArchive(transcriptPath) {
  const transcript = await readTranscript(transcriptPath);
  if (!transcript) return;
  const header = JSON.parse(transcript.slice(0, transcript.indexOf('\n')));
  if (header?.type !== 'session' || typeof header.id !== 'string' ||
      typeof header.cwd !== 'string' || !isAbsolute(header.cwd)) {
    throw new Error('Transcript has no valid session header');
  }

  const cwd = await realpath(header.cwd);
  return { cwd, transcript, transcriptPath, source: header.id };
}

export default function archiveMemory(context, { capture = captureMemory, log = console } = {}) {
  const folderRuns = new Map();
  let dispatch = Promise.resolve();

  function enqueueCapture(archive, reportFailure) {
    const { cwd } = archive;
    const previous = folderRuns.get(cwd) ?? Promise.resolve();
    const run = previous.then(async () => {
      const source = JSON.stringify(archive.source);
      const additionalExtensionPaths = await context.sessions?.additionalExtensionPaths(cwd);
      const outcome = await capture(archive, {
        additionalExtensionPaths,
        onForkCreated: path => log.info(`${logPrefix} ${source}: fork ${JSON.stringify(path)}`),
      });
      log.info(`${logPrefix} ${source}: ${outcome}`);
    }).catch(reportFailure).finally(() => {
      if (folderRuns.get(cwd) === run) folderRuns.delete(cwd);
    });
    folderRuns.set(cwd, run);
  }

  context.on('session_archived', transcriptPath => {
    const snapshot = loadArchive(transcriptPath).then(archive => ({ archive }), error => ({ error }));
    const reportFailure = error => log.warn(`${logPrefix} ${JSON.stringify(transcriptPath)}: ${error.message}`);
    dispatch = dispatch.then(async () => {
      const { archive, error } = await snapshot;
      if (error) throw error;
      if (archive) enqueueCapture(archive, reportFailure);
    }).catch(reportFailure);
    return dispatch;
  });
  context.on('shutdown', async () => {
    await dispatch;
    await Promise.all(folderRuns.values());
  });
}
