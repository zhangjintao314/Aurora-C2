# Architecture

## Components

```
┌──────────────────────────┐        HTTPS / WSS        ┌──────────────────────────────┐
│ React panel (browser)    │──────────────────────────▶│ nginx (optional, prod)        │
│ - operator console       │                           │ - TLS termination            │
│ - REST + WebSockets      │                           │ - static SPA + proxy         │
└──────────────────────────┘                           └──────────────┬───────────────┘
                                                                      │ /api /ws/agent
                                                                      ▼
┌──────────────────────────┐        SQL (5432)         ┌──────────────────────────────┐
│ PostgreSQL               │◀──────────────────────────│ Aurora control plane (Go)     │
│ accounts, licenses,      │                           │ - REST API + JWT + RBAC       │
│ agents, commands, events,│                           │ - agent WebSocket hub          │
│ artifacts, audits        │                           │ - RPC waiters / command queue  │
└──────────────────────────┘                           │ - live desktop sessions        │
                                                       │ - artifact transfer manager    │
                                                       │ - reverse SOCKS5 manager       │
                                                       │ - builder (template + trailer) │
                                                       └──────────────┬───────────────┘
                                                                      │ WSS + AES-256-GCM
                                                                      ▼
                                                       ┌──────────────────────────────┐
                                                       │ Windows agent (x64)           │
                                                       │ shell/files/desktop/keylog    │
                                                       │ creds/inject/persist/tunnel   │
                                                       │ audio/webcam/update           │
                                                       └──────────────────────────────┘
```

Code layout:

- `server/cmd/aurora-server` — process entry point, config, admin bootstrap, graceful shutdown.
- `server/internal/store` — PostgreSQL schema/migrations and all queries.
- `server/internal/auth` — bcrypt passwords and HS256 JWTs.
- `server/internal/hub` — live agent connections, command dispatch, transfers, live desktop, reverse SOCKS5, operator event fan-out.
- `server/internal/api` — routing, middleware, handlers, WebSocket upgrades.
- `server/internal/builder` — appends the sealed config trailer to the agent template.
- `server/internal/config` — environment configuration.
- `agent/cmd/aurora-agent` — Windows agent entry point (flags + trailer config).
- `agent/cmd/aurora-builder` — standalone build CLI.
- `agent/internal/win` — Win32 subsystems (GDI capture, input injection, clipboard, keyboard hook, persistence, registry, DPAPI/Chromium decryption, MCI audio, ffmpeg webcam, injection, UAC, environment check).
- `agent/internal/agent` — transport, session state, command dispatch, uploads, tunnels, artifacts.
- `pkg/protocol` — shared wire types and command constants.
- `pkg/secure` — AES-256-GCM session cipher.
- `pkg/agentcfg` — sealed build-configuration trailer.
- `frontend/` — React panel.

## Enrollment and transport

1. The builder appends a `Config` (`serverUrl`, `licenseKey`, name, tags, persist, startup delay, heartbeat, insecure-TLS flag, mutex) to a prebuilt agent template as an AES-256-GCM sealed trailer. The AES key is derived from a compile-time secret in `pkg/agentcfg`.
2. On start, the agent derives its fingerprint path from the license key and loads/creates `%APPDATA%\Aurora\Agents\agent-<hash>.id`. A single-instance mutex prevents duplicate execution.
3. The agent opens `ws(s)://<serverUrl>/ws/agent` and sends a **plaintext** `hello` text frame (the connection must be TLS in production):

   ```json
   {"agentId":"…","licenseKey":"AUR-…","name":"…","hostname":"…","username":"…",
    "os":"windows","arch":"amd64","version":"1.0.0","pid":1234,"capabilities":["shell", …]}
   ```

4. The server validates the license inside a transaction (`active`, not expired, agent cap, agent not bound to another license), upserts the agent, and returns a `welcome` **binary** frame encrypted with the session cipher.
5. From then on every frame in both directions is binary: `nonce(12) || AES-256-GCM(ciphertext+tag)` with the key

   ```
   SHA-256("aurora-c2/session/v1:" + licenseKey)
   ```

   The plaintext is a JSON envelope:

   ```json
   {"type":"command|result|event|heartbeat","id":"…","payload":{…},"ts":0}
   ```

   The server derives the same key from the license key it received in `hello`.
   License revocation invalidates future enrollments; connected agents are kicked and cannot re-enroll until the license is reactivated.

6. Liveness: the server sends WebSocket pings every 20 s; both sides extend read deadlines on pong/data (75 s). The agent sends an application heartbeat (default 15 s), persisted as `agents.last_seen`. The client reconnects with exponential backoff (1 s → 30 s + jitter).

The session cipher provides confidentiality/integrity against passive observers between agent and server and against tampering, but it derives from the enrollment key and has no forward secrecy; the license key is visible in the initial `hello` if TLS is not used. `agentcfg` uses a shared compile-time secret, so anyone with the source and a build can read any agent's embedded config. Rotate the secret and rebuild the template for a new trust domain. Enable agent/configuration protection in your deployment process if those properties matter.

### Frames and events

- `command` — `{type, args, noReply}` with the envelope ID as the command ID.
- `result` — `{status:"ok"|"error", output, error, data}`; the envelope ID is the command ID (or a transfer ID for upload completion).
- `event` — `{kind, data}`, kinds:
  - `transfer.chunk` / `transfer.complete` — artifact upload from agent
  - `display.frame` — JPEG live-desktop frame
  - `keylog` — batch of keystrokes
  - `tunnel.opened` / `tunnel.data` / `tunnel.close` — reverse SOCKS5
  - `notice` — human-readable advisory
- `heartbeat` — liveness timestamp.

Ephemeral commands (input events, display control, tunnel data) are not written to the `commands` table; they are sent with a `noReply` flag when appropriate. Durable commands are stored in `commands` with `queued → sent → done|error|timeout|cancelled`.

## Command flow

1. The panel calls `POST /api/agents/{id}/rpc` (synchronous) or `.../command` (asynchronous).
2. The API validates the agent's customer scope, the role and the command type.
3. The hub allocates a command ID, inserts a `commands` row, registers an in-memory waiter for RPCs, writes the encrypted frame to the agent, and marks the row sent.
4. The agent dispatches the command. Most handlers run in goroutines; order-sensitive streams (upload chunks, tunnel data, input events) run inline on the read loop to preserve ordering.
5. Results update the command row, wake the waiter, and are broadcast to operator WebSockets as `command` events. A disconnect fails in-flight commands and delivers an error to waiting RPCs.

Commands issued while an agent is offline are rejected unless `queue: true`; queued commands are flushed when the agent reconnects. RPC waiters time out client-side; the row status remains whatever the agent reports.

## Artifacts

- **Agent → server** (file downloads, screenshots, audio, webcam):
  - The agent emits `transfer.chunk` events (256 KiB chunks, sequence numbers) followed by `transfer.complete` (name, kind, MIME, size, SHA-256).
  - The server assembles chunks under `<data>/tmp/<transferId>.part`, verifies size and hash on completion, moves the file to `<data>/artifacts/<agentId>/<transferId>-<name>`, and inserts an `artifacts` row with the transfer/command ID.
  - The panel downloads via `GET /api/artifacts/{id}/download` with the JWT.
- **Server → agent** (file uploads):
  - The API accepts a multipart file (≤ 64 MiB), computes its SHA-256 and streams `file.upload.begin`, 256 KiB `file.upload.chunk` commands and `file.upload.end` over the agent WebSocket.
  - The agent writes chunks at `seq * 256 KiB` into a temporary file in the destination directory, verifies size/hash on end and renames it into place. Completion is reported against the upload's transfer ID.
- The server enforces a 1 GiB ceiling for agent→server artifact assembly and sanitizes artifact names before using them on disk.

## Live desktop

- The panel opens `GET /api/ws/live?agentId=…&token=…`.
- The hub creates a session ID, sends `display.start` to the agent (2 fps, quality 55 by default) and forwards JPEG `display.frame` events to the panel.
- Panel messages are translated to ephemeral `input.mouse` (normalized 0..1 coordinates), `input.key` (Windows virtual-key codes) and `input.text` commands. The agent uses `SetCursorPos`/`mouse_event`, `keybd_event` and `SendInput` with unicode.
- Closing the panel WebSocket sends `display.stop`; agent disconnect closes the session.
- Desktop capture covers the primary display only. Pointer and keyboard events target the agent's interactive session.

## Reverse SOCKS5 and TCP port forwarding

- `POST /api/agents/{id}/proxy/start` allocates a SOCKS5 listener from the configured port range (default `127.0.0.1:19000-19100`) and returns `{bind, port}`.
- Each accepted client performs a SOCKS5 no-auth greeting and `CONNECT`. The server sends a `tunnel.open` command to the agent; the agent dials the target and replies with `tunnel.opened`.
- `POST /api/agents/{id}/forward/start` allocates an equivalent listener in `forward` mode for a fixed target (`remoteHost:remotePort`). Every accepted TCP connection is dialed by the agent at that target; no SOCKS handshake is involved. An optional `localPort` selects the server port, otherwise a free one from the range is chosen.
- Only one listener (SOCKS5 or forward) is active per agent at a time. `POST .../proxy/stop` closes whichever is running, and agent disconnect closes it as well.
- Data flows as `tunnel.data` events (agent → server) and ephemeral commands (server → agent); either side can close with `tunnel.close`.
- Listeners are no-auth because the security boundary is the bind address. The default compose stack publishes the range on the host loopback only. If you change `AURORA_PROXY_BIND` to a public interface, anyone who can reach the port can proxy traffic through connected agents.

## Builder

`POST /api/builds` or `aurora-builder`:

1. Reads the agent template.
2. If `iconBase64` is supplied, replaces the executable's icon groups with the provided ICO using `winres` (adding a resource section if the template has none).
3. Serializes the build configuration (server URL, license key, name, tags, persist, startup delay, heartbeat, insecure TLS).
4. Encrypts it with the configuration key and appends `nonce || ciphertext+tag || "AURORACFG" || uint32(length)`.
5. Writes the output under `<data>/builds/<id>.exe` and records size/SHA-256.
6. The agent searches the tail of its own executable for the magic at startup.

The trailer is removed/replaced if you build from a template that already has one? The builder always appends a new trailer; `Extract` reads the last trailer, so the newest configuration wins.

## Data model

| Table | Purpose |
|---|---|
| `customers` | Tenants; licenses, users, agents and builds reference them |
| `users` | Panel accounts; `role` and optional `customer_id` |
| `licenses` | Enrollment keys: status, max agents, expiry, customer, notes |
| `agents` | One row per agent ID: license/customer, host info, capabilities, online, first/last seen |
| `commands` | Durable command history and result payloads |
| `events` | Historical agent events (notice/other kinds) |
| `keylogs` | Captured keystrokes (key, text, window title, timestamp) |
| `artifacts` | Files stored on the server, with kind/name/size/hash/command link |
| `builds` | Personalized agent builds and their stored executables |
| `audit_logs` | Operator actions with IP and JSON details |

Schema is created/applied at startup from `server/internal/store/migrations/*.sql` with a `schema_migrations` ledger.

## Authorization and tenancy

- Global users have an empty `customer_id` and can see everything. Tenant users see agents, licenses, builds, artifacts and users in their customer only.
- `viewer` may read; `operator` may issue commands, upload, start proxies and build; `admin` may additionally manage licenses and users. Customers CRUD and the audit log are global-admin only.
- Commands and live sessions re-check agent ownership through its customer on every request.
- License creation/update for tenant admins is forced to their own customer; moving a license with bound agents is rejected; the last global admin cannot be removed or demoted.
- Login failures are throttled per IP+email (10 failures in 5 minutes).

## Scale and availability notes

- Agent WebSockets, RPC waiters, live sessions, tunnels, proxy listeners and transfer assembly are all in-process state. Horizontal scaling would require shared session/routing state (or sticky connections + a distributed bus); the current design is a single control-plane instance backed by PostgreSQL.
- Artifacts and builds live on the server's data volume; PostgreSQL holds metadata. Back up both.
- The reverse proxy pool is in-memory; listeners are released on restart and the panel can restart them per agent.
