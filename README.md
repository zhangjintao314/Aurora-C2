# Aurora C2

Aurora C2 is a self-hosted command-and-control suite for Windows endpoints. It
pairs a Go control plane and a Windows agent with a React operator panel. The
control plane handles multi-tenant operator accounts, license-bound agent
enrollment, live desktop streaming, file transfer, keylogging, credential
collection, persistence, injection, reverse tunnels and audit logging.

## Contents

| Path | What it is |
|---|---|
| `server/` | Go control plane: PostgreSQL store, JWT auth, REST API, WebSocket hub, live sessions, reverse SOCKS5, artifact transfers, builder API |
| `agent/` | Windows x64 agent (Go) and the `aurora-builder` CLI for personalizing a prebuilt agent |
| `pkg/` | Shared protocol, AES-256-GCM session cipher and sealed agent configuration trailer |
| `frontend/` | React 19 + TypeScript + Vite admin panel |
| `deploy/` | Frontend Dockerfile and nginx configs (HTTP, TLS, WebSocket proxying) |
| `docs/` | API reference, architecture, deployment and operator guide |
| `scripts/` | Build, quick-start and end-to-end test scripts |
| `docker-compose.yml` | PostgreSQL + control plane + nginx/panel stack |
| `dist/` | Built binaries and generated agents (git-ignored) |

## Features

- **Control plane**: PostgreSQL, JWT sessions, RBAC (`admin` / `operator` /
  `viewer`), customer-scoped tenancy, login rate limiting, audit log.
- **Agent enrollment**: license keys with expiry, max-agent caps, revocation
  and automatic kick of connected agents.
- **Transport**: WebSocket over TLS (WSS in production) with an application
  layer AES-256-GCM session cipher derived from the enrollment key.
- **Agent lifecycle**: persistent identity, automatic reconnect with backoff,
  heartbeat, optional autostart, startup delay, and update/exit/uninstall
  controls from the panel.
- **Remote control**: shell (cmd/PowerShell), file browser, upload/download,
  process list/kill, screenshot, live desktop with mouse/keyboard/text input,
  clipboard get/set.
- **Surveillance**: low-level keyboard hook with batched upload, audio
  recording (MCI), webcam capture (ffmpeg/DirectShow).
- **Post-exploitation**: run/startup/scheduled-task/watchdog persistence, UAC
  bypass (fodhelper/computerdefaults), remote shellcode/DLL injection,
  credential collection (Chromium-family logins/cookies, Wi-Fi profiles),
  environment/anti-analysis check, agent update, uninstall.
- **Networking**: per-agent reverse SOCKS5 listener, fixed TCP port
  forwarding through the agent, live desktop stream, artifact transfer.
- **Builder**: personalize a prebuilt agent with the C2 URL, license key,
  startup options, tags and an optional custom icon; build from the panel or
  with the CLI.

## Architecture at a glance

```
                 +--------------------+        +----------------------+
                 |  React panel       |  REST  |  Aurora control      |
                 |  (nginx in prod)   |------->|  plane (Go)          |
                 |                    |  WS    |  /api  /ws/agent     |
                 +--------------------+        +----------+-----------+
                                                          |  PostgreSQL
                                                          |
                                             WSS + AES-256-GCM frames
                                                          |
                 +----------------------------------------v-----------+
                 |                 Windows agent (x64)                 |
                 | shell | files | desktop | keylog | creds | inject  |
                 | persistence | proxy tunnels | audio | webcam | ... |
                 +-----------------------------------------------------+
```

The control plane keeps live agent connections, live desktop sessions,
tunnel multiplexing and in-memory RPC waiters inside one process. PostgreSQL
stores accounts, licenses, agents, commands, artifacts, keylogs and audit
records. See [docs/architecture.md](docs/architecture.md) for the protocol and
data model.

## Screenshots

![Dashboard](docs/img/dashboard.png)

![Builds](docs/img/builds.png)

## Quick start (Docker)

1. Build the agent template and builder on a Windows machine:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\build-all.ps1
   ```

   This writes `dist\agent-template.exe`, `dist\aurora-server.exe`,
   `dist\aurora-builder.exe` and copies the template to `data\agent-template.exe`.

2. Configure secrets:

   ```powershell
   Copy-Item .env.example .env
   # edit .env: AURORA_DB_PASSWORD, AURORA_JWT_SECRET, AURORA_ADMIN_PASSWORD,
   # AURORA_PUBLIC_URL (for example https://c2.example.com)
   ```

3. Start the stack:

   ```powershell
   docker compose up -d --build
   ```

4. Open the panel at the URL in `AURORA_PUBLIC_URL` (or `http://localhost`),
   sign in with the initial administrator, create a license, then open
   **Builds** and download a personalized agent for that license.

5. Run the downloaded executable on a Windows target. It connects to
   `AURORA_PUBLIC_URL` (or the URL entered in the build form), enrolls with the
   embedded license key and appears under **Agents**.

The compose stack publishes the panel on port 80 and the reverse SOCKS5 range
on `127.0.0.1:19000-19100`. For TLS, see
[docs/deployment.md](docs/deployment.md).

## Local development (Windows)

Prerequisites: Go 1.25+, Node 22+, PostgreSQL 13+.

```powershell
# Build all Go binaries using a local Go toolchain
powershell -ExecutionPolicy Bypass -File scripts\build-all.ps1

# Optional: the script also looks for a toolchain in .tools\go
# Start PostgreSQL and create a database, then point the server at it:
$env:AURORA_DB_DSN = 'postgres://aurora@127.0.0.1:5432/aurora?sslmode=disable'
$env:AURORA_LISTEN  = ':18080'
$env:AURORA_PUBLIC_URL = 'http://127.0.0.1:18080'
.\dist\aurora-server.exe

# In another terminal: the panel (Vite dev server proxies /api to :18080)
cd frontend
npm install
npm run dev

# Or serve the production build with a tiny local reverse proxy (no nginx):
# (run `npm run build` in frontend first)
node scripts\serve-frontend.mjs 4173 18080
```

When creating a build from the panel during local development, either set
`AURORA_PUBLIC_URL` for the server or enter the control-plane URL
(`http://127.0.0.1:18080`) in the build's optional **Server URL** field.

On first start the server creates the administrator from
`AURORA_ADMIN_EMAIL` / `AURORA_ADMIN_PASSWORD` (defaults are
`admin@aurora.local` / `AuroraAdmin!2025`; change them).

Run an agent built from the template for development:

```powershell
# via the CLI builder (add -icon .\my.ico to embed an executable icon)
.\dist\aurora-builder.exe -template .\dist\agent-template.exe `
  -server http://127.0.0.1:18080 -license AUR-... -name dev -out .\dist\dev-agent.exe
.\dist\dev-agent.exe -debug

# or run the template directly with flags
.\dist\agent-template.exe -server http://127.0.0.1:18080 -license AUR-... -debug
```

The personalized agent reads its configuration from a sealed trailer appended
to the executable. `-server`, `-license`, `-name`, `-persist`, `-insecure`,
`-delay`, `-heartbeat`, `-mutex` and `-debug` override it for development.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `AURORA_LISTEN` | `:8080` | HTTP listen address |
| `AURORA_DB_DSN` | `postgres://aurora@127.0.0.1:5432/aurora?sslmode=disable` | PostgreSQL DSN |
| `AURORA_JWT_SECRET` | random ephemeral | JWT HMAC secret; set it in production |
| `AURORA_ADMIN_EMAIL` / `AURORA_ADMIN_PASSWORD` | `admin@aurora.local` / `AuroraAdmin!2025` | bootstrap administrator (created only when the users table is empty) |
| `AURORA_DATA_DIR` | `./data` | artifacts, builds, temporary transfers |
| `AURORA_AGENT_TEMPLATE` | `<data>/agent-template.exe` | agent template used by the build API |
| `AURORA_PUBLIC_URL` | empty | default `serverUrl` for builds; set to your public WSS base URL |
| `AURORA_TLS_CERT` / `AURORA_TLS_KEY` | empty | optional direct TLS listeners for the API |
| `AURORA_PROXY_BIND` | `127.0.0.1` | bind address for reverse SOCKS5 listeners |
| `AURORA_PROXY_PORT_MIN` / `AURORA_PROXY_PORT_MAX` | `19000` / `19100` | reverse SOCKS5 port range |
| `AURORA_CORS_ORIGINS` | `*` | comma-separated allowed origins |
| `AURORA_TOKEN_TTL_HOURS` | `12` | JWT lifetime |
| `AURORA_LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `AURORA_FRONTEND_DIR` | empty | reserved |

In production always set `AURORA_JWT_SECRET`, the admin password and
`AURORA_PUBLIC_URL` (HTTPS/WSS) and terminate TLS at nginx or another reverse
proxy.

## API and documentation

- [docs/api.md](docs/api.md) — REST and WebSocket contract
- [docs/architecture.md](docs/architecture.md) — components, protocol, data model, security boundaries
- [docs/deployment.md](docs/deployment.md) — TLS, compose, backups, hardening
- [docs/operator-guide.md](docs/operator-guide.md) — day-to-day workflow and feature reference

## Testing

```powershell
# Go unit tests
go test ./pkg/...
cd agent; go test ./internal/win/; cd ..

# End-to-end (requires a running server and a connected agent)
node scripts\test-rpc.mjs
node scripts\test-advanced.mjs
node scripts\test-authz.mjs
node scripts\test-ws-hardening.mjs
node scripts\test-agent-hardening.mjs
```

The built panel was also exercised in a browser against the running control
plane: sign-in, dashboard, agent list and detail, terminal command execution,
and creating a build with an uploaded `.ico` icon. Agent self-update was
exercised in the lab by serving a replacement build, checking the resulting
executable hash and confirming the agent reconnected after restart.

The smoke tests cover shell execution, file browsing, large file
upload/download, screenshot capture, clipboard round-trip, keylogger
start/stop, process list/kill, reverse SOCKS5 and TCP port-forward tunneling,
operator event push, live desktop frames, automatic reconnect, RBAC/tenant
isolation (including operator WebSocket scoping), rejection of malformed agent
handshakes, bounded shell output/timeouts, and non-ASCII cmd/PowerShell output.
Automated tests do not synthesize desktop input or verify captured keystroke
content. Modules that act on the host (webcam, audio,
credential extraction, UAC, persistence, injection) should be validated in a
lab before operational use. See "Known limitations" below.

## Known limitations

- Desktop capture covers the primary display; coordinates are normalized to
  that display. Multi-monitor mapping is not implemented.
- Webcam capture requires `ffmpeg` with DirectShow support on the target.
- Credential collection supports Chromium-family profiles (Chrome, Edge, Brave,
  Chromium, Vivaldi) and exported Wi-Fi profiles. Firefox/NSS stores and
  Chrome v20 app-bound encryption are not supported.
- The builder personalizes configuration and can embed an ICO icon. PE
  code-signing is not part of the build pipeline.
- The control plane is a single process: live connections, RPC waiters,
  tunnels and live desktop sessions are in memory. Run one instance per
  deployment; scale vertically. PostgreSQL holds durable data.
- Login throttling is in-process and resets on restart.
- There is no TOTP/SSO integration in this version.
- There is no billing/payment integration; customers and licenses are managed
  manually in the panel.
- Agent updates require a URL reachable from the target and a SHA-256 digest.
- Windows service persistence is not offered; the agent does not implement the
  Service Control Manager protocol. Available autostart methods are Run key,
  Startup folder, logon scheduled task and a minute-level watchdog task.
- Tunnel relay has no TCP half-close; an EOF in either direction closes the
  tunnel, so rare tail bytes can be lost. The server also writes agent tunnel
  data to the SOCKS/forward client synchronously, so a stalled client can delay
  that agent's event stream. Tunnel open/data/close are processed in order on
  the agent command loop; an unreachable target can block that loop for up to
  the 10-second dial timeout.
- Artifact downloads are capped at 1 GiB by the server; the agent may keep
  reading and sending an oversized file until it reaches EOF.
- Browser WebSocket authentication carries the JWT in the query string; it is
  not part of the HTTP request line logging done by the server, but reverse
  proxies that log full URLs may record it.
- `shell.exec` timeouts stop the shell process and bound the wait for output
  pipes, but a detached grandchild process may survive. Very large `input.text`
  payloads can occupy the agent command loop long enough to delay input and
  heartbeats.
- Shell stdout/stderr is decoded with the system OEM code page, which matches
  the default redirected output of cmd.exe and Windows PowerShell. Commands
  that deliberately emit UTF-8 (for example after `chcp 65001`) can display
  incorrectly.

## License

Proprietary source. All rights reserved.
