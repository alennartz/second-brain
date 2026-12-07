# Codemap

## Overview

Second Brain is a Bun-native TypeScript memory server. Elysia exposes intake,
recall, graph, pipeline, and dream-job HTTP routes. Application composition
connects Pi workflows, the knowledge graph, embedded SurrealDB storage, and
configurable embedding providers. Go and Flutter clients use the HTTP boundary.

```mermaid
graph LR
  G["Go client"] --> H["HTTP"]
  M["Flutter mobile client"] --> H
  MT["Manual Test Tools"] --> H
  MT --> G
  MT --> M
  H --> A["Application"]
  A --> W["Workflows"]
  A --> K["Pi package"]
  A --> AR["Agent runtime"]
  W --> AR
  AR --> K
  K --> S["Storage"]
  S --> C["Core"]
  S --> E["Embeddings"]
  S --> DB[(SurrealKV)]
```

### Key Flows

```mermaid
sequenceDiagram
  participant G as Go client
  participant H as HTTP
  participant A as Application
  participant W as Workflows
  participant AR as Agent runtime
  participant K as Pi package
  participant S as Storage
  G->>H: POST /ingest
  H->>A: enqueue intake
  A->>W: stage and queue chunks
  W->>S: store searchable chunks
  W->>AR: process leased batch
  AR->>K: invoke graph tools
  K->>S: read and mutate graph
  W->>S: acknowledge clean batch
  H-->>G: chunks_stored
```

```mermaid
sequenceDiagram
  participant H as HTTP
  participant A as Application
  participant W as Workflows
  participant AR as Agent runtime
  participant K as Pi package
  participant S as Storage
  H->>A: POST /dream
  A->>W: start dream cycle
  W->>AR: distillation session
  AR->>K: entity and article tools
  K->>S: read evidence, write entities and inline links
  W->>AR: deduplication session
  AR->>K: merge and edit tools
  K->>S: reconcile graph atomically
  W->>AR: connection session
  AR->>K: discovery and edge tools
  K->>S: read candidates and write edges
  W-->>A: cycle result
  A-->>H: dream job status
```

## TypeScript modules

### Core (`src/core/`)

Shared configuration and domain rules for the TypeScript server.

**Responsibilities:** workflow model parsing, environment settings, shared graph and intake types, article link resolution and formatting, structural text chunking, invalid-input errors, error reporting to stderr

**Dependencies:** none

**Files:** `src/core/**`, `tests/config.test.ts`

### Storage (`src/storage/`)

Owns embedded SurrealKV persistence behind plain domain and transaction interfaces.

**Responsibilities:** schema and indexes, article migration, SDK normalization, transactional inline-reference and chunk projections, in-database article search fusion, entity cooccurrence, graph usage counters, intake idempotency, leases and provenance, dream batch selection

**Dependencies:** Core for domain types, Embeddings for vector generation

**Files:** `src/storage/**`, `tests/storage*.test.ts`, `tests/article-migration.test.ts`, `tests/surrealdb-latest.test.ts`, `tests/android-workflows.test.ts`

### Embeddings (`src/embeddings/`)

Provides validated embedding calls through OpenAI, local CPU ONNX, and shared llama.cpp providers, independent of Pi chat model selection.

**Responsibilities:** single and batch embedding, vector validation, cancellation, OpenAI client adaptation, local ONNX model download/caching, llama.cpp tokenization and overflow-window aggregation, CLS pooling, L2 normalization, provider selection

**Dependencies:** Core for embedding defaults and model selection

**Files:** `src/embeddings/**`, `tests/embedding*.test.ts`, `tools/reembed.ts`

### Pi package (`packages/pi-second-brain/`)

Ships the knowledge tools as a pi package: one idiomatic extension file per tool, a typed graph library, and a storage bridge.

**Responsibilities:** JSON Schema tool input and output schemas authored with pi-schema, graph business rules as free functions over storage, cancellation scoping, storage resolution (injected instance, injected configuration, or Pi settings with env-var and command secrets), session lifecycle cleanup, direct Pi memory entry points, per-turn citation declarations, explicit-fetch access counters, and shared workflow guidance in `skills/memory/ingest.md`, `recall.md`, `distill.md`, `deduplicate.md`, and `connect.md`

**Dependencies:** Core for domain types, Storage for persistence, Embeddings for self-initialized storage

**Files:** `packages/pi-second-brain/**`, `tests/knowledge.test.ts`, `tests/knowledge-schemas.test.ts`

The `pimote/` entry point reads session archives and queues private memory forks
by workspace. Pi resolves workspace packages and any extra extension paths from
the host. Resolved tools and effective database settings determine eligibility.
Forks load only the shipped Second Brain tools and helpers.

### Agent runtime (`src/agent-runtime/`)

Adapts Pi AgentSession to isolated, request-scoped workflow runs.

**Responsibilities:** model selection, isolated file-backed sessions in per-workflow server directories, private transcript storage, opt-in provider request and pre-normalization stream tracing, extension loading from the configured package path, tool activation by name, closed direct-tool loadouts without Codemode, MCP, or tool discovery, custom tools such as answerRecall, event observation and structured result collection, cancellation, disposal

**Dependencies:** Core for workflow model references, the Pi package for discovered tools, Pi SDK for session execution

**Files:** `src/agent-runtime/**`, `tests/agent-runtime.test.ts`, `tests/agent-runtime/**`

### Workflows (`src/workflows/`)

Runs ingest, recall, and dream workflows, plus intake and dream background processing.

**Responsibilities:** closed workflow tool-name sets, citation collection from tool events, the answerRecall custom tool, evidence-validated recall, bounded intake staging, queue leases and retries, processed-batch acknowledgement with article evidence recording, dream phase ordering with distillation before deduplication and connection, idle backoff and convergence, cancellation, prompts

**Dependencies:** Agent runtime for model runs, Core for shared types

**Files:** `src/workflows/**`, `tests/workflows.test.ts`, `tests/intake-pipeline.test.ts`, `tests/intake-reliability.test.ts`, `tests/dream-scheduler.test.ts`, `tests/dream-convergence.test.ts`

### HTTP (`src/http/`)

Defines typed HTTP contracts and adapts Elysia routes to the application boundary.

**Responsibilities:** TypeBox request and response schemas, application errors, live recall citation resolution and best-effort citation persistence, explicit graph-read access counters, health, ingest, pipeline controls, recall, hybrid search, article discovery, batch graph refresh, dream jobs and graph lookup; conversation and MCP routes are absent

**Dependencies:** Application for route operations, Core for input errors

**Files:** `src/http/**`, `tests/http-schemas.test.ts`, `tests/http.test.ts`, `tests/recall-service.test.ts`, `tests/android-workflows.test.ts`

### Application (`src/application/`)

Composes production dependencies and owns application startup, shutdown, and HTTP-facing services.

**Responsibilities:** shared runtime composition, storage injection into the Pi package bridge, loading bundled guidance for separate ingest, recall, distill, dedup, and connect prompts, startup ordering, partial-start cleanup, worker shutdown, storage closure, intake and recall services, counter-bearing graph wire projections, hybrid search, article directory, ordered batch graph refresh, in-memory dream-job lifecycle, Bun entry point

**Dependencies:** Core, Embeddings, Storage, Pi package bridge, Agent runtime, Workflows, HTTP contracts

**Files:** `src/application/**`, `src/main.ts`, `tests/application.test.ts`, `tests/android-workflows.test.ts`

## Clients

### Go client (`client/`)

Cobra commands use the non-conversation HTTP API for ingest, recall, and graph
lookup. The Bubble Tea TUI still targets the removed conversation API and is not
supported by the Bun server.

### Flutter mobile client (`client/mobile/`)

Provides Wiki reading, offline-first Capture, saved Answer snapshots, named Brain profiles, and Graph exploration.

**Responsibilities:** per-Brain Wiki browsing and search, Markdown article rendering, linked entity details, SQLite-backed profiles and workspaces, Capture outbox and sync, saved Answer snapshots, profile-scoped Access secrets, cached-first Explore

**Dependencies:** HTTP for server operations, Flutter storage and secure-storage plugins for local persistence

**Files:** `client/mobile/**`

## Deployment and manual tests

`Dockerfile` builds a Bun production image and copies `packages/` beside `src/`.
`docker-compose.yml` provides server, test, and isolated mobile profiles with separate
database volumes. `tools/mobile/` owns the pinned Flutter toolchain.
`deploy/pi-package.sh` publishes a versioned Pi release and registers its Pimote
archive listener. Workspaces opt into the package through their local settings.
The server registers the package through `BRAIN_PI_TOOLS_PACKAGE` and
`DefaultResourceLoader` extension paths.

### Manual Test Tools (`tools/manual-test/`)

Provides permanent instructions and shell-driven journeys for the public HTTP API and shipped clients.

**Responsibilities:** Bun startup, intake and queue controls, recall, graph lookup, dream jobs, restart and shutdown journeys

**Dependencies:** HTTP, Go client, Flutter mobile client

**Files:** `tools/manual-test/**`, `docs/manual-tests/typescript-server.md`
