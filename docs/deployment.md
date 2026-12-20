# Deployment

## Docker Compose (recommended)

### 1. Build the agent template

The control plane cannot build agents until an `agent-template.exe` exists. On a
Windows build host:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-all.ps1
```

Outputs:

- `dist\agent-template.exe` and `data\agent-template.exe`
- `dist\aurora-server.exe`
- `dist\aurora-builder.exe`

The compose file mounts `dist\agent-template.exe` read-only into the server at
`/data/agent-template.exe`.

### 2. Configure the environment

```powershell
Copy-Item .env.example .env
```

Set at minimum:

| Variable | Notes |
|---|---|
| `AURORA_DB_PASSWORD` | long random password for the bundled PostgreSQL; use URL-safe characters (letters/digits) or percent-encode it, because it is interpolated into the server's DSN |
| `AURORA_JWT_SECRET` | `openssl rand -hex 32`; rotating it logs all panel users out |
| `AURORA_ADMIN_EMAIL` / `AURORA_ADMIN_PASSWORD` | used only when the `users` table is empty |
| `AURORA_PUBLIC_URL` | public base URL, for example `https://c2.example.com`; agents connect to WSS and builds default to this URL |
| `AURORA_HTTP_PORT` | host port for the panel (default 80) |

The server creates the initial administrator on first start. Changing
`AURORA_ADMIN_PASSWORD` later has no effect; change the password from the
panel's **Account** page.

### 3. Start

```powershell
docker compose up -d --build
docker compose ps
```

The panel is served by nginx on `AURORA_HTTP_PORT`. PostgreSQL is not exposed
to the host; the control plane is only reachable through nginx.

Health check:

```powershell
curl http://localhost/api/health
```

### 4. Logs and maintenance

```powershell
docker compose logs -f aurora-server frontend postgres
docker compose restart aurora-server
docker compose down            # keep volumes
docker compose down -v         # WARNING: destroys database and data volumes
```

To update the agent template, replace `dist\agent-template.exe` and recreate
the server so the bind mount reflects the new file:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-all.ps1
docker compose up -d --force-recreate aurora-server
```

New builds use the new template. Existing agents keep running.

## TLS

Agents carry their enrollment key in the first WebSocket frame, and panel
JWTs are sent on every request. Terminate TLS in front of nginx or enable it
in the bundled nginx.

### Option A — TLS at a cloud load balancer / reverse proxy

Forward `https://your-domain` to the frontend container on port 80, preserve
the `Upgrade`/`Connection` headers for `/api/` and `/ws/agent`, and set
`AURORA_PUBLIC_URL=https://your-domain`. The base compose stack works as-is.

### Option B — TLS in the bundled nginx

1. Place `fullchain.pem` and `privkey.pem` in `certs\`.
2. Edit `deploy\nginx\aurora-tls.conf`: replace `c2.example.com` and, if
   needed, the certificate paths.
3. Use the provided compose override (requires Docker Compose v2.24+):

   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.tls.yml up -d --build
   ```

   If your Compose version does not support `!override`, edit the `ports`
   section of `docker-compose.yml` to map `80:80` and `443:443` and mount the
   TLS config/certs as shown in `docker-compose.tls.yml`.

For a quick self-signed certificate in a lab:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\gen-self-signed.ps1 -HostName c2.lab.local
```

Browsers will warn until you trust the certificate; agents built with
`insecureTls: true` will accept it. Do not use insecure TLS in production.

## Ports and firewall

| Port | Exposure | Purpose |
|---|---|---|
| 80/443 | public | Panel UI, `/api`, `/ws/agent` |
| 5432 | internal only | PostgreSQL |
| 19000–19100 | host loopback by default | Reverse SOCKS5 listeners |

The reverse SOCKS5 listeners are **no-auth**. The panel reports the bind
address and port for each agent. In the compose stack the server binds
`0.0.0.0` inside the container and Docker publishes the range only on
`127.0.0.1` of the host. To use the proxy from your workstation, forward the
port with SSH (`ssh -L 19000:127.0.0.1:19000 user@c2-host`) or connect from a
session on the server itself. If you expose the range publicly, anyone who can
reach a listener can tunnel through the connected agent.

## Backups

Persistent data:

- PostgreSQL volume `aurora_pgdata` (accounts, licenses, agents, commands,
  audit).
- Container data volume `aurora_data` (artifacts, builds, temporary state).

PostgreSQL dump:

```powershell
docker compose exec -T postgres pg_dump -U aurora aurora > backup-aurora.sql
```

Restore (empty database):

```powershell
docker compose exec -T postgres psql -U aurora -d aurora < backup-aurora.sql
```

Artifacts and builds can be archived from the `aurora_data` volume; the
database is the source of truth for metadata.

## Secrets and hardening

- Set `AURORA_JWT_SECRET`, `AURORA_DB_PASSWORD` and `AURORA_ADMIN_PASSWORD`
  before exposing the panel. The server logs a warning if it generates an
  ephemeral JWT secret.
- Do not expose PostgreSQL or the raw control-plane port; only nginx should be
  public.
- Rotate agent enrollment keys by revoking licenses and issuing new ones.
- The agent-config trailer key lives in `pkg/agentcfg/agentcfg.go`
  (`protocolSecret`). Change it and rebuild the template and every agent for
  a new trust domain; existing agents cannot decrypt configuration built with
  a different secret.
- Restrict access to the `data/` and `certs/` directories on the host.
- The default nginx config sends security headers for the panel; if you front
  it with another proxy, preserve them.

## Without Docker

1. Build `dist\aurora-server.exe`, `dist\agent-template.exe` and the panel
   (`cd frontend; npm ci; npm run build`).
2. Start PostgreSQL and create a database; set `AURORA_DB_DSN`.
3. Run `aurora-server.exe` with the environment from the table in the README.
4. Serve `frontend/dist` with nginx using `deploy/nginx/aurora.conf` (change
   the `upstream` server from `aurora-server:8080` to your host:port). Nginx
   proxies `/api/` and `/ws/agent` and falls back to `index.html` for SPA
   routes.
5. Point `AURORA_PUBLIC_URL` at the public HTTPS URL.

Windows service wrapping, process supervision and log rotation are left to
your normal deployment tooling (NSSM, Task Scheduler, systemd, etc.).
