# Second Brain

Second Brain stores and retrieves knowledge. It stages source text for immediate
search, then uses Pi workflows to organize it into articles and entities.
The server runs as a Bun-native TypeScript application with an embedded
SurrealDB database.

## Quickstart

**Prerequisites:** Bun 1.4+, Docker for container workflows, Go 1.25+ for the
terminal client, and Flutter tooling for Android builds.

```bash
# Install dependencies and pre-commit hooks
make install

# Configure provider credentials and workflow models
cp .env.example .env
# Edit .env. Set credentials for the configured Pi chat provider and embeddings.

# Start the Bun server with hot reload
make dev

# In another terminal, build the supported CLI client
make build-client
./client/brain ingest "A first memory"
```

The server opens or creates a SurrealKV database at `BRAIN_DB_PATH`. It does not
support database files from the former Python server. The Docker image uses the
Pi model and settings files in `config/pi`, not the host's `~/.pi/agent` directory.

### Direct memory for a Pi workspace

Run `make deploy-pi-package` from the checkout. It publishes the committed `HEAD`
with locked production dependencies under `${XDG_DATA_HOME:-$HOME/.local/share}/second-brain/pi/releases/`.
Only a successful publish changes the `current` symlink. Working-tree edits do not reach workspaces.

Add these entries to the workspace's `.pi/settings.json`. Use the package path
printed by the deploy command and an absolute path to the workspace's database.

```json
{
  "packages": ["/home/USER/.local/share/second-brain/pi/current/packages/pi-second-brain"],
  "secondBrain": {
    "dbPath": "/path/to/workspace/.pi/private/brain.surreal"
  }
}
```

Use a separate database directory for each workspace. Keep `.pi/private/` out of Git.
The package adds the `memory` skill and direct `memory_*` tools. The default
embedder runs locally. No Second Brain server is required. Keep the package local
to each workspace to limit where its tools load. Reload or reopen existing Pi
sessions after a release. `make deploy` updates the separate Docker service.

#### Capture memory on archive in Pimote

`make deploy-pi-package` also installs the Pimote listener. Run `/reload` in
Pimote after publishing. Keep `pi-parse` on the Pimote service's `PATH`.

To enable Second Brain in all Pimote persona sessions, add the installed package
path to `personaExtensions` in `~/.config/pimote/config.json`. Keep each
workspace's `secondBrain.dbPath`. You do not need a `packages` entry in those
workspaces unless you also use Second Brain from standalone Pi.

When you archive a session, the listener checks both the workspace's Pi settings
and any extra paths the Pimote SDK supplies for that workspace. It runs only
when Pi can resolve enabled Second Brain tools and a database path.
It follows Pi's saved trust settings and does not install missing packages.
The capture runs in a separate fork with only Second Brain tools and helpers.
It uses the tools from the published release, not the workspace's package copy.
Ordinary closes, idle reaping, and earlier archives do not trigger capture.

To migrate from the standalone listener, move `~/.config/pimote/extensions/archive-memory/`
out of `extensions/` before deploying. If you set a model override, copy its
`config.json` to `~/.config/pimote/archive-memory.json`. The override accepts a
`model` (`provider/model`) and a `thinkingLevel`. Both fields are optional.

Look for `[archive-memory]` in `journalctl --user -u pimote.service`. Forks live in
`${XDG_STATE_HOME:-$HOME/.local/state}/pimote/archive-memory/runs/`. They do not
change the source session. Run `node --test packages/pi-second-brain/pimote/archive-memory.integration.mjs`
to check archive capture without a live model or database.

### Upgrade to articles

Before upgrading a Bun database, stop the server and back up its database
directory. For the systemd deployment, [`make deploy`](deploy/README.md) takes
a pre-update archive before it restarts the service.

On startup, the new server moves notes and their chunks to the article tables.
The record keys stay the same, but node IDs change from `note:` to `article:`.
Upgrade clients and Pi tools with the server. Set `BRAIN_ARTICLE_CHUNK_CHARS`
if you used `BRAIN_NOTE_CHUNK_CHARS` to override the chunk size.

Migration retains article text, evidence, and existing chunk vectors. Legacy
entity references start at count 1 until the article links to that entity in
its text. The migration does not merge articles. To roll back the server, use
the pre-upgrade archive.

## HTTP API

The server exposes the non-conversation API:

- `GET /health`
- `POST /ingest` with optional `Idempotency-Key`
- `GET /ingest/pipeline`
- `POST /ingest/pipeline/{intake_id}/pause`
- `POST /ingest/pipeline/{intake_id}/resume`
- `POST /ingest/pipeline/{intake_id}/discard`
- `POST /recall`
- `GET /articles` with optional `query`, `after`, or `limit`
- `POST /dream` and `GET /dream/jobs/{job_id}`
- `GET /graph/{record_id}`

`POST /ingest` stages searchable chunks before it returns. The background
pipeline later organizes those chunks. Each intake request must include the
client capture time in `captured_at`. Use `POST /recall` with a JSON body
containing `question` and optional `hints`. Conversation and MCP routes are
intentionally absent.

```bash
curl http://localhost:8000/health
curl -X POST http://localhost:8000/ingest \
  -H 'content-type: application/json' \
  -H 'Idempotency-Key: capture-1' \
  -d '{"text":"Kubernetes pods are deployable units","hints":["kubernetes"],"captured_at":"2026-01-01T12:00:00-05:00"}'
curl -X POST http://localhost:8000/recall \
  -H 'content-type: application/json' \
  -d '{"question":"What do I know about Kubernetes?"}'
```

## CLI client

The Go client supports one-shot ingest, recall, and graph commands. The legacy
interactive TUI targets conversation routes that the Bun server does not expose
and is not part of the supported client workflow.

```bash
brain ingest "Kubernetes pods are the smallest deployable units"
brain recall "what do I know about Kubernetes?"
brain graph "entity:abc123"
brain --server http://localhost:8000 recall "..."
```

All commands accept `--server URL` and default to `http://localhost:8000`.

## Android mobile client

The Android app opens Capture. In the Wiki tab, browse or search articles,
read Markdown, and tap entity links for details. Ask and Explore also stay in
the bottom navigation. The app keeps Brain profiles, pending captures, and
saved answers on the phone. Optional Cloudflare Access secrets use Android
secure storage.

Use the container workflow on Linux with Docker and host ADB:

```bash
cp .env.mobile.example .env.mobile.local
# Set MOBILE_DEVICE, MOBILE_SERVER_URL, MOBILE_DEVTOOLS_PORT, and credentials.
make mobile-image
make mobile-check
make mobile-server-up
make mobile-connect
make mobile-install
make mobile-debug
# In another terminal:
make mobile-devtools
```

The mobile server uses real models, an isolated `mobile-brain-data` volume, and
port 8200 on a trusted private LAN. See [`tools/mobile/README.md`](tools/mobile/README.md)
for pairing, cache, and DevTools boundaries.

## Configuration

All settings use environment variables. Workflow model references use
`provider/model:effort`, where effort is one of `off`, `minimal`, `low`,
`medium`, `high`, `xhigh`, or `max`.

| Variable | Default | Description |
|---|---|---|
| `BRAIN_DB_PATH` | `data/brain.db` | SurrealKV database path |
| `BRAIN_SESSION_DIR` | `~/.state/second-brain` | Parent directory for workflow transcripts |
| `BRAIN_PROVIDER_TRACE` | `false` | Capture private provider requests and stream chunks |
| `BRAIN_INGEST_MODEL` | required | Model for intake organization |
| `BRAIN_RECALL_MODEL` | required | Model for evidence-backed recall |
| `BRAIN_DREAM_MODEL` | required | Model for graph refinement |
| `BRAIN_EMBEDDING_MODEL` | `local:granite-embedding-small-english-r2` (or `openai:text-embedding-3-small` when `OPENAI_API_KEY` or `OPENAI_BASE_URL` is set) | Embedding model |
| `BRAIN_EMBEDDING_DIMENSIONS` | `384` (local) / `1536` (OpenAI) | Vector dimensions |
| `BRAIN_EMBEDDING_CACHE_DIR` | `~/.cache/second-brain/models` | Disk cache for downloaded local ONNX model files |
| `BRAIN_LLAMA_ENDPOINT_FILE` | unset | File containing the llama.cpp service root URL |
| `BRAIN_LLAMA_API_KEY_FILE` | unset | File containing the llama.cpp service API key |
| `BRAIN_LLAMA_BASE_URL` | unset | Service root URL, instead of an endpoint file |
| `BRAIN_LLAMA_API_KEY` | unset | Service API key, instead of a key file |
| `BRAIN_ARTICLE_CHUNK_CHARS` | `2000` | Maximum article chunk length before adding the embedding context header |
| `BRAIN_DREAM_ENABLED` | `true` | Enable idle dream scheduling |
| `BRAIN_INTAKE_MAX_REQUEST_CHARS` | `100000` | Maximum intake request size |
| `BRAIN_INTAKE_CHUNK_CHARS` | `4000` | Maximum staged chunk size |
| `BRAIN_INTAKE_PROCESSING_BATCH_CHARS` | `12000` | Maximum leased batch size |
| `BRAIN_INTAKE_WORKER_CONCURRENCY` | `1` | Intake worker count |
| `BRAIN_INTAKE_LEASE_SECONDS` | `300` | Lease duration |
| `BRAIN_INTAKE_RETRY_BASE_DELAY_SECONDS` | `5` | Initial retry delay |
| `BRAIN_INTAKE_RETRY_MAX_DELAY_SECONDS` | `3600` | Retry delay cap |
| `BRAIN_INTAKE_POLL_INTERVAL_SECONDS` | `1` | Queue polling interval |
| `BRAIN_INTAKE_SHUTDOWN_GRACE_SECONDS` | `60` | Worker shutdown grace period |
| `BRAIN_DREAM_IDLE_TIMEOUT_MINUTES` | `10` | Idle time before a dream cycle |
| `BRAIN_DREAM_CYCLE_TIMEOUT_MINUTES` | `10` | Maximum time for one dream cycle |
| `BRAIN_DREAM_DELAY_MULTIPLIER` | `1.5` | Dream backoff multiplier |
| `BRAIN_DREAM_MAX_DELAY_MINUTES` | `720` | Maximum dream backoff |
| `BRAIN_DREAM_BATCH_SIZE` | `25` | Nodes per dream cycle |

Pi reads standard provider credentials. For OpenAI, set `OPENAI_API_KEY`.
External embeddings use the official OpenAI TypeScript client. Set
`OPENAI_BASE_URL` for an OpenAI-compatible embedding endpoint. When neither
`BRAIN_EMBEDDING_MODEL`, `OPENAI_API_KEY`, nor `OPENAI_BASE_URL` is set (or
when `BRAIN_EMBEDDING_MODEL=local:granite-embedding-small-english-r2`), Second
Brain runs `ibm-granite/granite-embedding-small-english-r2` locally on CPU via
`onnxruntime-node` and `@huggingface/tokenizers`, caching weights under
`BRAIN_EMBEDDING_CACHE_DIR`.

To share Amp's llama.cpp service, set `BRAIN_EMBEDDING_MODEL=llama` and
`BRAIN_EMBEDDING_DIMENSIONS=384`. Set `BRAIN_LLAMA_ENDPOINT_FILE` and
`BRAIN_LLAMA_API_KEY_FILE` to the service's endpoint and key files. Alternatively,
set `BRAIN_LLAMA_BASE_URL` and `BRAIN_LLAMA_API_KEY`. Supply one endpoint and
one key. The llama.cpp endpoint must be reachable from the server container.
The connection uses HTTP or HTTPS. Use HTTP only on a trusted network.

The adapter uses the service tokenizer and checks its model metadata. For text
above the 8,192-token window, it embeds every token in separate windows and
combines their vectors by token-weighted averaging. The original text remains
stored. The local ONNX provider rejects oversized inputs rather than silently
truncating them.

Server workflows use only their declared direct tools. Codemode, MCP, and tool
discovery are unavailable. Knowledge-tool inputs reject undeclared parameters.
Direct Pi sessions retain their own tool configuration.

Each workflow invocation creates a new file-backed Pi session under
`BRAIN_SESSION_DIR`, in `ingest/`, `recall/`, `deduplicate/`, or `connect/`.
Sessions remain isolated and are not resumed automatically. Transcripts contain
source text, model messages, and tool results. Directories are owner-only, and
completed transcript files use mode `0600`. There is no automatic retention
cleanup. In Docker, set `BRAIN_SESSION_DIR=/data/sessions` to retain transcripts
through the existing data mount. Database archives do not include these files.

For provider diagnostics, set `BRAIN_PROVIDER_TRACE=true` and restart. Each
session writes `provider-traces/<session-id>.jsonl` inside its workflow folder.
The trace records request payloads, selected response headers, decoded provider
chunks before normalization, and parsed assistant messages. It does not capture
byte-for-byte HTTP/SSE frames. Authentication headers and cookies are excluded.
Payloads contain private evidence. Files use mode `0600`, have no automatic
cleanup, and are not included in database archives. Disable tracing after the
investigation. Trace-write failures report a warning without failing the workflow.

Changing embedding models requires re-embedding all indexed records, even when
both models use the same dimensions. Stop all writers, archive the database,
and run `tools/reembed.ts` against a copy. The tool changes indexes and vectors
in place and can leave a partial migration if interrupted. Verify the copy
before replacing the active database. For llama.cpp, set the four embedding
and service variables above, then run:

```bash
bun run tools/reembed.ts --db /path/to/database-copy
```

Keep the original database and archive until the migrated service is verified.
The HNSW indexes store their configured dimension.

## Local production deployment

The local production service builds the Bun image, mounts `/data`, and listens
on loopback. The rendered service sets `BRAIN_DB_PATH` to the configured active
database under `/data`.

```bash
cp deploy/deploy.env.example deploy/deploy.env
docker build -t second-brain:local .
bash deploy/install.sh
make deploy-status
```

Use `make deploy` for updates and `make deploy-backup` before destructive
operations. The service has no authentication layer, so keep it on loopback or
a trusted network. Follow [`deploy/README.md`](deploy/README.md) and the
[local production manual journey](docs/manual-tests/local-production-server.md).

## Development commands

```bash
make install            # Bun dependencies and pre-commit hooks
make dev                # Bun server with hot reload
make test               # Bun tests
make typecheck          # TypeScript typecheck
make check              # Bun test and typecheck
make build-client       # Go CLI binary
make test-client        # Go tests
make mobile-image       # Pinned Flutter toolchain image
make mobile-check       # Containerized Flutter checks
make docker-build       # Build the Bun image
make docker-up          # Start the production server
make docker-down        # Stop the production Docker server
make clean              # Remove build artifacts
```

The existing `build-mobile`, `test-mobile`, and `analyze-mobile` targets remain
host-toolchain aliases. They are optional and are not part of `make check-all`.
