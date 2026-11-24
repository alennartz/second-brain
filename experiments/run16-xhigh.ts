#!/usr/bin/env node
// Experiment 16: muse-glimmer baseline at reasoning low, LLM-judged.
//
// Drives the Bun HTTP API through the same phases as the historical runner:
// ingest 30 snippets, drain the intake queue, recall 9 questions, probe 20
// graph entities, then score assertion-targeted graph evidence with Pi's cheap-tier judge.
// The experiment server runs in Docker from the second-brain:local image with
// the repository mounted at /app; this driver runs on the host under node.
// State persists after every operation; rerun to resume an interrupted run.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, appendFileSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chooseEntityCandidate, formatAssertionEvidence, targetsForAssertion } from './benchmark-evidence.ts';
import type { AssertionEvidence, EntityCandidate } from './benchmark-evidence.ts';

// ── Run configuration ──────────────────────────────────────────────────────

const NAME = "16-muse-glimmer-xhigh";
const MODEL_REF = "local-sglang/muse-glimmer:xhigh";
const PORT = Number(process.env.EXPERIMENT_PORT ?? "8010");
const BASE = `http://127.0.0.1:${PORT}`;
const REPO_DIR = resolve(import.meta.dirname, "..");
const CONTAINER = "exp16-server";
const IMAGE = "second-brain:local";
const DATA_DIR = join(REPO_DIR, "experiments", "data", NAME);
const DB_PATH = "data/brain-exp16-xhigh.surreal";
const SESSION_DIR = "data/exp16-xhigh-sessions";
const SERVER_LOG = join(DATA_DIR, "server.log");
const OP_TIMEOUT_MS = Number(process.env.BENCH_OP_TIMEOUT ?? "900") * 1000;
const PIPELINE_POLL_MS = Math.max(200, Number(process.env.BENCH_PIPELINE_POLL ?? "5") * 1000);
const PENDING_FIELDS = ["ready", "leased", "retry_wait", "paused"] as const;

const corpus = JSON.parse(readFileSync(join(DATA_DIR, "corpus.json"), "utf8")) as {
  SPACE_SNIPPETS: Array<string>;
  RENAISSANCE_SNIPPETS: Array<string>;
  RECALL_QUESTIONS: Array<string>;
  SPACE_PROBES: Array<string>;
  RENAISSANCE_PROBES: Array<string>;
  SPACE_ASSERTIONS: Array<string>;
  RENAISSANCE_ASSERTIONS: Array<string>;
  CROSS_DOMAIN_ASSERTIONS: Array<string>;
};

const GRAPH_PROBES: Array<{ name: string; domain: "SPACE" | "RENAISSANCE" }> = [
  ...corpus.SPACE_PROBES.map((name) => ({ name, domain: "SPACE" as const })),
  ...corpus.RENAISSANCE_PROBES.map((name) => ({ name, domain: "RENAISSANCE" as const })),
];

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

// ── Durable state ──────────────────────────────────────────────────────────

type IngestRow = {
  index: number; domain: "SPACE" | "RENAISSANCE"; chars: number;
  chunks_stored: number | null; stage_elapsed_s: number | null; status: string;
};
type RecallRow = {
  question_index: number; question: string; answer: string; context: unknown;
  elapsed_s: number; error?: string;
  context_counts?: { nodes: number; edges: number; unprocessed: number };
};
type GraphRow = {
  name: string; domain: string; id: string | null; node: Record<string, unknown> | null;
  connections: Array<Record<string, unknown>>; elapsed_s?: number; error?: string; status?: string;
};

type State = {
  name: string; model: string; started_epoch: number; phase: string;
  ingest: Array<IngestRow>; pipeline: Record<string, unknown>;
  recall: Array<RecallRow>; graph: Array<GraphRow>;
  assertionEvidence: Record<string, AssertionEvidence>;
  judge: Record<string, unknown>; judge_errors: Record<string, string>;
  judge_model: Record<string, unknown>; current: Record<string, unknown> | null;
};

const STATE_PATH = join(DATA_DIR, "state.json");

function freshState(): State {
  return {
    name: NAME, model: MODEL_REF, started_epoch: Date.now() / 1000, phase: "ingest",
    ingest: [], pipeline: {}, recall: [], graph: [], assertionEvidence: {}, judge: {}, judge_errors: {},
    judge_model: {}, current: null,
  };
}

let state: State;
if (existsSync(STATE_PATH)) {
  state = JSON.parse(readFileSync(STATE_PATH, "utf8")) as State;
  console.log(`resuming ${NAME}: phase=${state.phase}`);
} else {
  state = freshState();
  for (const p of [join(REPO_DIR, DB_PATH), join(REPO_DIR, SESSION_DIR)]) {
    rmSync(p, { recursive: true, force: true });
  }
  rmSync(SERVER_LOG, { force: true });
}

state.assertionEvidence ??= {};

function save() {
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 1));
}

// ── Interrupt handling ─────────────────────────────────────────────────────

let interrupted = false;
process.on("SIGINT", () => { interrupted = true; });
process.on("SIGTERM", () => { interrupted = true; });

function checkInterrupt(): void {
  if (!interrupted) {return;}
  save();
  console.log("interrupted: state saved; rerun to resume");
  server.stopLogs();
  process.exit(130);
}

// ── Process helpers ────────────────────────────────────────────────────────

function runCapture(cmd: Array<string>, timeoutMs = 60_000): { status: number; stdout: string; stderr: string } {
  const r = spawnSync(cmd[0], cmd.slice(1), { encoding: "utf8", timeout: timeoutMs });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

// ── Server supervisor (Docker) ─────────────────────────────────────────────

const server = {
  logPiper: null as ReturnType<typeof spawn> | null,

  containerExists(): boolean {
    return runCapture(["docker", "container", "inspect", CONTAINER]).status === 0;
  },

  install(): void {
    console.log("server: installing production dependencies in image");
    const r = runCapture(["docker", "run", "--rm", "--user", "1000:1000",
      "-v", `${REPO_DIR}:/app`, "-w", "/app", IMAGE,
      "bun", "install", "--production", "--frozen-lockfile"], 300_000);
    if (r.status !== 0) {throw new Error(`bun install failed: ${r.stderr.slice(-1000)}`);}
  },

  start(): void {
    if (this.containerExists()) {
      runCapture(["docker", "start", CONTAINER]);
    } else {
      console.log("server: creating experiment container");
      const r = runCapture([
        "docker", "run", "-d", "--name", CONTAINER, "--user", "1000:1000", "--no-healthcheck",
        "-p", `127.0.0.1:${PORT}:${PORT}`,
        "-v", `${REPO_DIR}:/app`,
        "-v", `${process.env.HOME}/.pi/agent:/pi-agent`,
        "--env-file", join(REPO_DIR, ".env"),
        "-e", `PI_CODING_AGENT_DIR=/pi-agent`,
        "-e", `BRAIN_PORT=${PORT}`,
        "-e", `BRAIN_DB_PATH=${DB_PATH}`,
        "-e", `BRAIN_SESSION_DIR=${SESSION_DIR}`,
        "-e", `BRAIN_INGEST_MODEL=${MODEL_REF}`,
        "-e", `BRAIN_RECALL_MODEL=${MODEL_REF}`,
        "-e", `BRAIN_DREAM_MODEL=${MODEL_REF}`,
        "-e", "BRAIN_DREAM_ENABLED=false",
        "-e", "BRAIN_PROVIDER_TRACE=true",
        "-w", "/app",
        IMAGE, "bun", "src/main.ts",
      ]);
      if (r.status !== 0) {throw new Error(`docker run failed: ${r.stderr.slice(-1000)}`);}
    }
    this.startLogs();
  },

  startLogs(): void {
    if (this.logPiper) {return;}
    this.logPiper = spawn("docker", ["logs", "-f", "--tail", "all", CONTAINER], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const write = (chunk: Uint8Array | string, kind: string) => {
      appendFileSync(SERVER_LOG, `[${kind}] ${chunk.toString()}`);
    };
    this.logPiper.stdout?.on("data", (c: Uint8Array) => write(c, "out"));
    this.logPiper.stderr?.on("data", (c: Uint8Array) => write(c, "err"));
  },

  stopLogs(): void {
    this.logPiper?.kill("SIGTERM");
    this.logPiper = null;
  },

  async healthy(): Promise<boolean> {
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(5000) });
      return r.ok;
    } catch { return false; }
  },

  async ensure(): Promise<void> {
    if (await this.healthy()) {return;}
    console.log("server: unhealthy — restarting container");
    this.stopLogs();
    if (this.containerExists()) {runCapture(["docker", "restart", CONTAINER]);}
    else {this.start();}
    this.startLogs();
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      if (await this.healthy()) {return;}
      await sleep(1000);
    }
    throw new Error(`experiment server failed to become healthy on port ${PORT}`);
  },
};

// ── HTTP helpers ───────────────────────────────────────────────────────────

async function postJson(path: string, body: unknown, headers?: Record<string, string>): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(OP_TIMEOUT_MS),
  });
}

// ── Phase: ingest ──────────────────────────────────────────────────────────

const SNIPPETS: Array<{ text: string; domain: "SPACE" | "RENAISSANCE" }> = [
  ...corpus.SPACE_SNIPPETS.map((text) => ({ text, domain: "SPACE" as const })),
  ...corpus.RENAISSANCE_SNIPPETS.map((text) => ({ text, domain: "RENAISSANCE" as const })),
];

async function ingestPhase(): Promise<void> {
  state.phase = "ingest";
  const pipeline = state.pipeline as Record<string, unknown>;
  if (pipeline.ingest_started_epoch === undefined) {pipeline.ingest_started_epoch = Date.now() / 1000;}
  for (const [index, snippet] of SNIPPETS.entries()) {
    const done = state.ingest.find((r) => r.index === index && r.chunks_stored !== null);
    if (done) { console.log(`  [${index + 1}/${SNIPPETS.length}] already staged`); continue; }
    const t0 = Date.now();
    state.current = { phase: "ingest", index: index + 1, label: `snippet ${index + 1}/${SNIPPETS.length}` };
    save();
    const row: IngestRow = {
      index, domain: snippet.domain, chars: snippet.text.length,
      chunks_stored: null, stage_elapsed_s: null, status: "staged",
    };
    try {
      await server.ensure();
      const resp = await postJson("/ingest", {
        text: snippet.text,
        captured_at: new Date().toISOString(),
      }, { "Idempotency-Key": `${NAME}:${index}` });
      if (!resp.ok) {
        if (resp.status === 409) {
          // Same key with a different fingerprint: this snippet slot was already
          // ingested by an earlier attempt (captured_at differs). Treat as staged.
          row.status = "replayed";
          row.stage_elapsed_s = Number(((Date.now() - t0) / 1000).toFixed(2));
          console.log(`  [${index + 1}/${SNIPPETS.length}] already ingested (idempotent replay)`);
          const old0 = state.ingest.find((r) => r.index === index);
          if (old0) {Object.assign(old0, row);} else {state.ingest.push(row);}
          save();
          checkInterrupt();
          continue;
        }
        throw new Error(`POST /ingest returned HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
      }
      const payload = (await resp.json()) as { chunks_stored: number };
      if (!Number.isInteger(payload.chunks_stored) || payload.chunks_stored < 0) {
        throw new Error("ingest response omitted a valid chunks_stored count");
      }
      row.chunks_stored = payload.chunks_stored;
      row.stage_elapsed_s = Number(((Date.now() - t0) / 1000).toFixed(2));
      console.log(`  [${index + 1}/${SNIPPETS.length} ${snippet.domain}] ${row.stage_elapsed_s}s ✓ (${row.chunks_stored} chunks)`);
    } catch (err) {
      // Leave chunks_stored null: retry on resume is safe via the idempotency key.
      console.log(`  [${index + 1}/${SNIPPETS.length}] stage failed: ${err}`);
    }
    const old = state.ingest.find((r) => r.index === index);
    if (old) {Object.assign(old, row);} else {state.ingest.push(row);}
    save();
    checkInterrupt();
  }
  const unstaged = state.ingest.filter((r) => r.chunks_stored === null && r.status !== "replayed");
  if (state.ingest.length < SNIPPETS.length || unstaged.length) {
    throw new Error(`ingest incomplete: ${state.ingest.length}/${SNIPPETS.length} recorded, ${unstaged.length} unstaged; rerun to resume`);
  }
  await drainPhase();
}

async function drainPhase(): Promise<void> {
  state.phase = "ingest_drain";
  const pipeline = state.pipeline as Record<string, unknown>;
  if (pipeline.completed_epoch !== undefined) {return;}
  const started = (pipeline.drain_started_epoch as number | undefined) ?? Date.now() / 1000;
  pipeline.drain_started_epoch = started;
  state.current = { phase: "ingest_drain", label: "waiting for intake queue to drain" };
  save();
  let previous: string | null = null;
  while (true) {
    let snapshot: Record<string, unknown>;
    try {
      await server.ensure();
      const resp = await fetch(`${BASE}/ingest/pipeline`, { signal: AbortSignal.timeout(30_000) });
      if (!resp.ok) {throw new Error(`HTTP ${resp.status}`);}
      snapshot = (await resp.json()) as Record<string, unknown>;
    } catch (err) {
      console.log(`  pipeline status request failed: ${err}`);
      await sleep(PIPELINE_POLL_MS);
      continue;
    }
    const counts = Object.fromEntries(PENDING_FIELDS.map((f) => [f, Number(snapshot[f] ?? 0)]));
    const pending = PENDING_FIELDS.reduce((sum, f) => sum + (counts[f] as number), 0);
    const activeLeases = Number(snapshot.active_leases ?? 0);
    pipeline.last_snapshot = snapshot;
    pipeline.pending_chunks = pending;
    pipeline.active_leases = activeLeases;
    pipeline.poll_count = Number(pipeline.poll_count ?? 0) + 1;
    const errors = (snapshot.recent_errors as Array<unknown>) ?? [];
    const signature = JSON.stringify([counts, activeLeases, (errors.at(-1) as Record<string, unknown>)?.error]);
    if (signature !== previous) {
      const staged = state.ingest.reduce((sum, r) => sum + (r.chunks_stored ?? 0), 0);
      console.log(`  pipeline drain: ${PENDING_FIELDS.map((f) => `${f}=${counts[f]}`).join(" ")} active_leases=${activeLeases} completed≈${Math.max(0, staged - pending)}/${staged}`);
      previous = signature;
    }
    save();
    if (pending === 0 && activeLeases === 0) {
      const done = Date.now() / 1000;
      pipeline.completed_epoch = done;
      pipeline.drain_elapsed_s = Number((done - started).toFixed(2));
      pipeline.ingest_total_elapsed_s = Number((done - (pipeline.ingest_started_epoch as number)).toFixed(2));
      for (const row of state.ingest) { if (row.status === "staged" && row.chunks_stored !== null) { row.status = "complete"; } }
      state.current = null;
      save();
      const staged = state.ingest.reduce((sum, r) => sum + (r.chunks_stored ?? 0), 0);
      console.log(`  pipeline drained: ${staged} chunks processed; drain=${pipeline.drain_elapsed_s}s end-to-end=${pipeline.ingest_total_elapsed_s}s`);
      return;
    }
    await sleep(PIPELINE_POLL_MS);
    checkInterrupt();
  }
}

// ── Phase: recall ──────────────────────────────────────────────────────────

async function recallPhase(): Promise<void> {
  state.phase = "recall";
  const done = new Set(state.recall.filter((r) => !r.answer.startsWith("ERROR:")).map((r) => r.question_index));
  for (const [i, question] of corpus.RECALL_QUESTIONS.entries()) {
    if (done.has(i)) { console.log(`  [${i + 1}/${corpus.RECALL_QUESTIONS.length}] already answered`); continue; }
    const t0 = Date.now();
    state.current = { phase: "recall", index: i, label: `question ${i + 1}/${corpus.RECALL_QUESTIONS.length}` };
    save();
    let record: RecallRow | null = null;
    for (const attempt of [1, 2]) {
      try {
        await server.ensure();
        const resp = await postJson("/recall", { question });
        if (!resp.ok) {throw new Error(`POST /recall returned HTTP ${resp.status}`);}
        record = (await resp.json()) as RecallRow;
        break;
      } catch (err) {
        console.log(`  recall ${i + 1} attempt ${attempt} failed: ${err}`);
        await sleep(10_000);
      }
    }
    if (record === null) {record = { question_index: i, question, answer: "ERROR: exhausted retries", context: null, elapsed_s: 0 };}
    const contextCounts = record.context
      ? {
          nodes: (record.context as { nodes: Array<unknown> }).nodes.length,
          edges: (record.context as { edges: Array<unknown> }).edges.length,
          unprocessed: (record.context as { unprocessed: Array<unknown> }).unprocessed.length,
        }
      : { nodes: 0, edges: 0, unprocessed: 0 };
    const row: RecallRow = {
      question_index: i, question, answer: record.answer, context: record.context,
      elapsed_s: Number(((Date.now() - t0) / 1000).toFixed(2)), context_counts: contextCounts,
    };
    const existing = state.recall.find((r) => r.question_index === i);
    if (existing) {Object.assign(existing, row);} else {state.recall.push(row);}
    save();
    console.log(`  [${i + 1}/${corpus.RECALL_QUESTIONS.length}] ${row.elapsed_s}s ctx=${contextCounts.nodes}n/${contextCounts.edges}e`);
    checkInterrupt();
  }
}

// ── Phase: graph probes ────────────────────────────────────────────────────

async function findEntityId(name: string): Promise<string> {
  let lastError = "recall returned no cited entity nodes";
  for (const attempt of [1, 2, 3]) {
    try {
      await server.ensure();
      const resp = await postJson("/recall", { question: `Find the entity: ${name}` });
      if (!resp.ok) {lastError = `POST /recall returned HTTP ${resp.status}`;}
      else {
        const data = (await resp.json()) as { context: { nodes: Array<Record<string, unknown>> } | null };
        for (const node of data.context?.nodes ?? []) {
          const nodeName = String(node.name ?? "");
          if (String(node.table ?? node.kind ?? "") === "entity" && nodeName.toLowerCase().includes(name.toLowerCase())) {
            return String(node.id);
          }
        }
        lastError = `POST /recall returned no cited entity matching ${JSON.stringify(name)}`;
      }
    } catch (err) { lastError = String(err); }
    if (attempt < 3) {await sleep(5000);}
  }
  throw new Error(`Could not resolve ${JSON.stringify(name)} after 3 recall attempts: ${lastError}`);
}

async function graphPhase(): Promise<void> {
  state.phase = "graph";
  const done = new Set(state.graph.filter((r) => !r.error).map((r) => r.name));
  for (const probe of GRAPH_PROBES) {
    if (done.has(probe.name)) {continue;}
    const t0 = Date.now();
    state.current = { phase: "graph", label: probe.name };
    save();
    let record: GraphRow = { name: probe.name, domain: probe.domain, id: null, node: null, connections: [] };
    try {
      const id = await findEntityId(probe.name);
      record.id = id;
      const resp = await fetch(`${BASE}/graph/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(60_000) });
      if (!resp.ok) {throw new Error(`GET /graph returned HTTP ${resp.status}`);}
      const data = (await resp.json()) as { node: Record<string, unknown>; connections: Array<Record<string, unknown>> };
      record = { ...record, node: data.node, connections: data.connections };
      console.log(`  ${probe.name} [${probe.domain}]: ${data.connections.length} connections (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } catch (err) {
      record.error = String(err);
      record.status = String(err).includes("Could not resolve") ? "lookup_failed" : "graph_fetch_failed";
      console.log(`  ⚠ ${probe.name} [${probe.domain}]: ${record.status}`);
    }
    record.elapsed_s = Number(((Date.now() - t0) / 1000).toFixed(2));
    const old = state.graph.find((r) => r.name === probe.name);
    if (old) {Object.assign(old, record);} else {state.graph.push(record);}
    state.current = null;
    save();
    checkInterrupt();
  }
}

// ── Phase: assertion-targeted graph evidence ──────────────────────────────

type SearchResponse = { nodes?: Array<unknown> };
const entityCandidateCache = new Map<string, Promise<EntityCandidate | undefined>>();
const graphRowCache = new Map<string, Promise<GraphRow>>();

async function searchEntityCandidate(query: string): Promise<EntityCandidate | undefined> {
  const cached = entityCandidateCache.get(query);
  if (cached) {return cached;}
  const pending = (async () => {
    await server.ensure();
    const response = await postJson("/search", { query, limit: 10 });
    if (!response.ok) {throw new Error(`POST /search returned HTTP ${response.status}`);}
    const body = await response.json() as SearchResponse;
    const nodes = Array.isArray(body.nodes) ? body.nodes.filter((node): node is Record<string, unknown> => !!node && typeof node === "object" && !Array.isArray(node)) : [];
    return chooseEntityCandidate(query, nodes);
  })();
  entityCandidateCache.set(query, pending);
  return pending;
}

async function fetchAssertionGraphRow(id: string, label: string, domain: string): Promise<GraphRow> {
  const cached = graphRowCache.get(id);
  if (cached) {return cached;}
  const pending = (async () => {
    await server.ensure();
    const response = await fetch(`${BASE}/graph/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(OP_TIMEOUT_MS) });
    if (!response.ok) {throw new Error(`GET /graph returned HTTP ${response.status}`);}
    const data = await response.json() as { node: Record<string, unknown>; connections: Array<Record<string, unknown>> };
    return {
      name: String(data.node?.name ?? label),
      domain,
      id,
      node: data.node,
      connections: data.connections,
    };
  })();
  graphRowCache.set(id, pending);
  return pending;
}

async function resolveAssertionTarget(target: { label: string; queries: ReadonlyArray<string> }): Promise<{ candidate?: EntityCandidate; error?: string }> {
  const errors: Array<string> = [];
  for (const query of target.queries) {
    try {
      const candidate = await searchEntityCandidate(query);
      if (candidate) {return { candidate };}
    } catch (error) {
      errors.push(`${query}: ${String(error)}`);
    }
  }
  return errors.length ? { error: errors.join(" | ") } : {};
}

async function assertionEvidencePhase(): Promise<void> {
  state.phase = "assertion_evidence";
  const sections: Array<[string, Array<string>]> = [
    ["space", corpus.SPACE_ASSERTIONS],
    ["renaissance", corpus.RENAISSANCE_ASSERTIONS],
    ["cross_domain", corpus.CROSS_DOMAIN_ASSERTIONS],
  ];
  for (const [domain, assertions] of sections) {
    for (const [index, assertion] of assertions.entries()) {
      const key = `${domain}:${index + 1}`;
      const previous = state.assertionEvidence[key];
      if (previous?.assertion === assertion) {continue;}
      state.current = { phase: "assertion_evidence", domain, index, label: assertion };
      save();
      const targets = targetsForAssertion(assertion);
      const rows: Array<GraphRow> = [];
      const missing: Array<string> = [];
      const errors: Array<string> = [];
      for (const target of targets) {
        const resolved = await resolveAssertionTarget(target);
        if (!resolved.candidate) {
          missing.push(target.label);
          if (resolved.error) {errors.push(resolved.error);}
          continue;
        }
        try {
          const row = await fetchAssertionGraphRow(resolved.candidate.id, target.label, domain);
          if (!rows.some(existing => existing.id === row.id)) {rows.push(row);}
        } catch (error) {
          errors.push(`${target.label}: ${String(error)}`);
        }
      }
      state.assertionEvidence[key] = { assertion, domain, targets: targets.map(target => target.label), rows, missing, errors };
      state.current = null;
      save();
      console.log(`  evidence ${domain} ${index + 1}/${assertions.length}: ${rows.length}/${targets.length} targets (${missing.length} unresolved)`);
      checkInterrupt();
    }
  }
}

// ── Phase: LLM judge ───────────────────────────────────────────────────────

const JUDGE_SYSTEM_PROMPT = "You are a strict benchmark judge. Use only the graph data in the user prompt as evidence. Do not use outside knowledge or infer an unstated connection. A relationship passes only when the supplied graph shows a direct edge or a path of at most two edges. Return only the requested JSON array. Mark an assertion false when the graph data does not prove it.";

function resolveCheapModel(): string {
  const read = (p: string): Record<string, string> => {
    if (!existsSync(p)) {return {};}
    try {
      const parsed = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    } catch { return {}; }
  };
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? `${process.env.HOME}/.pi/agent`;
  // The judge runs with --no-extensions, so providers registered by extension
  // modules (devpass, genetec) cannot resolve. Prefer statically registered
  // providers: PI_JUDGE_MODEL override, then zai tiers, then the default tiers.
  const zai = read(join(agentDir, "model-tiers-zai.json"));
  const candidates = [
    process.env.PI_JUDGE_MODEL,
    zai.cheap ?? zai.medium,
    read(join(agentDir, "model-tiers.json")).cheap,
  ].map((ref) => (ref ?? "").trim()).filter(Boolean);
  const ref = candidates[0];
  if (!ref) {throw new Error("No judge model configured (PI_JUDGE_MODEL or model tier files)");}
  return ref;
}

function runPiJudge(prompt: string, modelRef: string, executable: string): string {
  const timeout = Number(process.env.PI_JUDGE_TIMEOUT_SECONDS ?? "900") * 1000;
  const result = spawnSync(executable, [
    "--model", modelRef, "--mode", "text", "--no-session", "--no-tools",
    "--no-extensions", "--no-context-files", "--no-skills", "--no-prompt-templates",
    "--no-mcp", "--system-prompt", JUDGE_SYSTEM_PROMPT, "--print", prompt,
  ], { cwd: REPO_DIR, timeout, encoding: "utf8" });
  const stdout = (result.stdout ?? "").trim();
  if (result.status !== 0) {
    const detail = (result.stderr || stdout || "no CLI output").slice(-2000);
    throw new Error(`Pi judge exited with status ${result.status} using ${modelRef}: ${detail}`);
  }
  if (!stdout) {throw new Error(`Pi judge returned empty output using ${modelRef}`);}
  return stdout;
}

function parseJudgeOutput(answer: string, assertionCount: number): Array<{ n: number; pass: boolean; reason: string }> {
  const start = answer.indexOf("[");
  const end = answer.lastIndexOf("]");
  if (start === -1 || end <= start) {throw new Error("judge response did not contain a JSON array");}
  const parsed = JSON.parse(answer.slice(start, end + 1)) as unknown;
  if (!Array.isArray(parsed) || parsed.length !== assertionCount) {throw new Error("judge response must be a JSON array with one object per assertion");}
  const results = (parsed as Array<Record<string, unknown>>).map((row) => ({
    n: Number(row.n), pass: row.pass === true,
    reason: String(row.reason ?? ""),
  }));
  const nums = new Set(results.map((r) => r.n));
  for (let i = 1; i <= assertionCount; i++) {
    if (!nums.has(i)) {throw new Error(`judge response omitted assertion numbers: missing ${i}`);}
  }
  return results;
}

function formatGraphNeighborhood(graph: Array<GraphRow>): string {
  const lines: Array<string> = [];
  for (const g of graph) {
    if (!g.node) {
      const status = g.error ? `LOOKUP FAILED: ${g.error}` : "NO NODE DATA RETURNED BY PROBE";
      lines.push(`**${g.name}** [${g.domain}] — ${status}`, "");
      continue;
    }
    lines.push(`**${g.name}** [${g.domain}] (type: ${String(g.node.type ?? "")})`);
    if (g.node.description) {lines.push(`  Description: ${String(g.node.description)}`);}
    lines.push(`  Connections (${g.connections.length}):`);
    for (const conn of g.connections) {
      const edge = conn.edge as Record<string, unknown>;
      const other = conn.node as Record<string, unknown>;
      const direction = String(edge.fromId ?? edge.from) === g.id ? "→" : "←";
      const otherName = String(other.name ?? String(other.content ?? "?").slice(0, 60));
      lines.push(`    ${direction} [${String(edge.table ?? "?")}] ${otherName} (${String(other.table ?? other.kind ?? "?")})`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

async function judgePhase(): Promise<void> {
  state.phase = "judge";
  const sections: Array<[string, string, Array<string>]> = [
    ["space", "Space Race Relationships", corpus.SPACE_ASSERTIONS],
    ["renaissance", "Renaissance Relationships", corpus.RENAISSANCE_ASSERTIONS],
    ["cross_domain", "Cross-Domain Isolation", corpus.CROSS_DOMAIN_ASSERTIONS],
  ];
  let modelRef: string | null = null;
  let piCli: string | null = null;
  let configError: string | null = null;
  try {
    modelRef = resolveCheapModel();
    piCli = process.env.PI_CLI_PATH ?? spawnSync("sh", ["-c", "command -v pi"], { encoding: "utf8" }).stdout.trim();
    if (!piCli) {throw new Error("Pi CLI was not found on PATH");}
    state.judge_model = { tier: "cheap", model: modelRef };
    console.log(`  Judge model: Pi tier cheap (${modelRef})`);
  } catch (err) {
    configError = String(err);
    state.judge_model = { tier: "cheap", error: configError };
  }
  for (const [key, label, assertions] of sections) {
    if (state.judge[key] !== undefined && !state.judge_errors[key]) {continue;}
    console.log(`  Judging ${label}...`);
    delete state.judge_errors[key];
    try {
      if (configError || !modelRef || !piCli) {throw new Error(configError ?? "Pi cheap model or CLI was not resolved");}
      const evidenceText = assertions.map((assertion, index) => {
        const evidence = state.assertionEvidence[`${key}:${index + 1}`];
        if (!evidence) {throw new Error(`Missing targeted evidence for ${key} assertion ${index + 1}`);}
        return formatAssertionEvidence(evidence);
      }).join("\n\n");
      const prompt = `Each assertion below has its own targeted graph evidence. Judge an assertion only from the evidence in that assertion's block. Do not use outside knowledge or infer an unstated connection. A relationship passes only when the supplied evidence shows a direct edge in either direction, or a path of one or two edges.\n\n## ${label} — Assertions and targeted evidence\n\n${evidenceText}\n\nReturn a JSON array with exactly one object per assertion, in assertion-number order. Each object must contain integer "n", boolean "pass", and a brief string "reason" citing the supporting edge/path or stating what is missing.`;
      state.judge[key] = parseJudgeOutput(runPiJudge(prompt, modelRef, piCli), assertions.length);
    } catch (err) {
      delete state.judge[key];
      state.judge_errors[key] = String(err);
      console.log(`    ⚠ judge call failed: ${err}`);
    }
    save();
  }
}

// ── Phase: report ──────────────────────────────────────────────────────────

function latencyStats(values: Array<number>): Record<string, number | null> {
  if (!values.length) {return { n: 0, min: null, median: null, mean: null, p95: null, max: null, total: null };}
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
  const total = values.reduce((a, b) => a + b, 0);
  return {
    n: values.length, min: sorted[0]!, median: q(0.5), mean: Number((total / values.length).toFixed(2)),
    p95: q(0.95), max: sorted.at(-1)!, total: Number(total.toFixed(2)),
  };
}

function fmt(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : `${Number(v).toFixed(2)}s`;
}

function writeArtifacts(): void {
  writeFileSync(join(DATA_DIR, "ingest.json"), JSON.stringify({
    name: NAME, model: MODEL_REF, snippets: state.ingest, pipeline: state.pipeline,
  }, null, 1));
  writeFileSync(join(DATA_DIR, "recall.json"), JSON.stringify(state.recall, null, 1));
  writeFileSync(join(DATA_DIR, "graph.json"), JSON.stringify(state.graph, null, 1));
  writeFileSync(join(DATA_DIR, "assertion_evidence.json"), JSON.stringify(state.assertionEvidence, null, 1));
  writeFileSync(join(DATA_DIR, "llm_scores.json"), JSON.stringify(state.judge, null, 1));
  writeFileSync(join(DATA_DIR, "judge_errors.json"), JSON.stringify(state.judge_errors, null, 1));

  const staging = state.ingest.map((r) => r.stage_elapsed_s).filter((v): v is number => v !== null);
  const recallTimes = state.recall.map((r) => r.elapsed_s);
  const graphTimes = state.graph.map((r) => r.elapsed_s ?? 0);
  const latency = {
    ingest_staging: latencyStats(staging),
    pipeline_drain: latencyStats(state.pipeline.drain_elapsed_s !== undefined ? [state.pipeline.drain_elapsed_s as number] : []),
    recall: latencyStats(recallTimes),
    graph: latencyStats(graphTimes),
    wall_time_s: Number(((Date.now() / 1000) - state.started_epoch).toFixed(1)),
  };
  writeFileSync(join(DATA_DIR, "latency.json"), JSON.stringify(latency, null, 1));

  const scoreLine = (key: string, total: number): string => {
    if (state.judge_errors[key]) {return `**NOT SCORED** — ${state.judge_errors[key]}`;}
    const results = state.judge[key] as Array<{ n: number; pass: boolean }> | undefined;
    if (!results) {return "**NOT SCORED**";}
    return `**${results.filter((r) => r.pass).length}/${total}**`;
  };
  const totalConnections = state.graph.reduce((sum, g) => sum + (g.node ? g.connections.length : 0), 0);
  const recalledWith = state.recall.filter((r) => r.context).length;
  const nodesCited = state.recall.reduce((sum, r) => {
    const ctx = r.context as { nodes?: Array<unknown> } | null;
    return sum + (ctx?.nodes?.length ?? 0);
  }, 0);
  const recallErrors = state.recall.filter((r) => r.answer.startsWith("ERROR:")).length;
  const evidenceRows = Object.values(state.assertionEvidence);
  const evidenceTargets = evidenceRows.reduce((sum, evidence) => sum + evidence.targets.length, 0);
  const evidenceResolved = evidenceRows.reduce((sum, evidence) => sum + evidence.rows.length, 0);
  const evidenceErrors = evidenceRows.reduce((sum, evidence) => sum + evidence.errors.length, 0);

  const lines: Array<string> = [
    `# ${NAME}`, "",
    `**Model:** \`${MODEL_REF}\`  **Judge:** Pi tier cheap \`${String(state.judge_model.model ?? "unresolved")}\`  `,
    `**Data:** 16 space + 14 renaissance snippets, 9 questions, 20 probes  **Scoring:** LLM-judged with per-assertion targeted graph evidence`, "",
    "## Scores", "", "| Metric | Value |", "|--------|-------|",
    `| Space relationships | ${scoreLine("space", corpus.SPACE_ASSERTIONS.length)} |`,
    `| Renaissance relationships | ${scoreLine("renaissance", corpus.RENAISSANCE_ASSERTIONS.length)} |`,
    `| Cross-domain isolation | ${scoreLine("cross_domain", corpus.CROSS_DOMAIN_ASSERTIONS.length)} |`,
    `| Total graph connections | **${totalConnections}** |`,
    `| Recall with context | **${recalledWith}/${state.recall.length}** |`,
    `| Recall errors | **${recallErrors}/${state.recall.length}** |`,
    `| Recall total nodes cited | **${nodesCited}** |`,
    `| Targeted evidence coverage | **${evidenceResolved}/${evidenceTargets}** (${evidenceErrors} retrieval errors) |`,
    `| Total wall time | **${latency.wall_time_s}s** |`, "",
    "## Latency", "", "| Phase | n | min | median | mean | p95 | max | total |",
    "|-------|---|-----|--------|------|-----|-----|-------|",
  ];
  for (const [phase, stats] of Object.entries(latency)) {
    if (typeof stats === "number") {continue;}
    const s = stats as Record<string, number | null>;
    lines.push(`| ${phase} | ${s.n} | ${fmt(s.min)} | ${fmt(s.median)} | ${fmt(s.mean)} | ${fmt(s.p95)} | ${fmt(s.max)} | ${fmt(s.total)} |`);
  }
  for (const [key, label] of [["space", "Space Race Relationships"], ["renaissance", "Renaissance Relationships"], ["cross_domain", "Cross-Domain Isolation"]] as const) {
    lines.push("", `## ${label}`);
    if (state.judge_errors[key]) { lines.push("", `- ${state.judge_errors[key]}`); continue; }
    const results = (state.judge[key] as Array<{ n: number; pass: boolean; reason: string }> | undefined) ?? [];
    const assertions = key === "space" ? corpus.SPACE_ASSERTIONS : key === "renaissance" ? corpus.RENAISSANCE_ASSERTIONS : corpus.CROSS_DOMAIN_ASSERTIONS;
    for (const r of results) {
      lines.push(`- ${r.pass ? "✓" : "✗"} ${assertions[r.n - 1]}`);
      if (!r.pass) {lines.push(`  - ${r.reason}`);}
    }
  }
  lines.push("", "## Graph Probes");
  for (const g of state.graph) {
    if (!g.node) {
      const status = g.error ? `LOOKUP FAILED: ${g.error}` : "NO NODE DATA RETURNED BY PROBE";
      lines.push(`**${g.name}** — ${status}`, "");
      continue;
    }
    lines.push(`**${g.name}** (${g.connections.length} connections)`);
    for (const conn of g.connections) {
      const edge = conn.edge as Record<string, unknown>;
      const other = conn.node as Record<string, unknown>;
      const direction = String(edge.fromId ?? edge.from) === g.id ? "→" : "←";
      lines.push(`- ${direction} [${String(edge.table ?? "?")}] ${String(other.name ?? String(other.content ?? "?").slice(0, 60))}`);
    }
    lines.push("");
  }
  writeFileSync(join(DATA_DIR, "REPORT.md"), lines.join("\n") + "\n");
  console.log(`\nreport written: experiments/data/${NAME}/REPORT.md`);
}

// ── Main ───────────────────────────────────────────────────────────────────

mkdirSync(DATA_DIR, { recursive: true });
server.install();
server.start();
try {
  await server.ensure();
  await ingestPhase();
  await recallPhase();
  await graphPhase();
  await assertionEvidencePhase();
  await judgePhase();
  state.phase = "report";
  save();
  writeArtifacts();
} finally {
  server.stopLogs();
}
console.log(`done: phase=${state.phase}`);
