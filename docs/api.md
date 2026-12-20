# Aurora C2 — Control Plane API

All REST endpoints are prefixed with `/api`. JSON is used for requests and
responses. Authenticated endpoints expect `Authorization: Bearer <JWT>`.

Roles: `viewer` (read-only), `operator` (commands/builds), `admin` (full
control of their scope). A user with an empty `customerId` is global; a user
with a `customerId` is limited to that customer's agents, licenses, builds and
users.

## Authentication

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/auth/login` | `{email,password}` | `{token,user}` |
| GET | `/api/auth/me` | — | `{user}` |
| POST | `/api/auth/change-password` | `{currentPassword,newPassword}` | `{ok}` |
| POST | `/api/auth/logout` | — | `{ok}` |
| GET | `/api/health` | — (no auth) | `{status,service,time,agentsOnline,templateAvailable}` |

A `401` means the token is missing, invalid or expired; the client should
drop its token and show the login screen. Failed logins are rate limited
(HTTP 429).

## Entities

```ts
interface User {
  id: string; email: string; role: 'admin' | 'operator' | 'viewer';
  customerId?: string; disabled: boolean; createdAt: string; lastLoginAt?: string;
}

interface Customer { id: string; name: string; notes: string; createdAt: string }

interface License {
  id: string; customerId?: string; customerName?: string; key?: string; // key only for admins
  name: string; status: 'active' | 'revoked'; maxAgents: number;
  expiresAt?: string; notes: string; createdBy?: string; createdAt: string;
  revokedAt?: string; boundAgents: number;
}

interface Agent {
  id: string; licenseId: string; licenseName?: string; customerId?: string; customerName?: string;
  name: string; hostname: string; username: string; os: string; arch: string; version: string;
  pid: number; ip: string; capabilities: string[]; info: unknown;
  online: boolean; firstSeen: string; lastSeen: string;
}

interface Command {
  id: string; agentId: string; operatorId?: string; operatorEmail?: string;
  type: string; args: unknown; status: 'queued'|'sent'|'done'|'error'|'cancelled'|'timeout';
  output: string; error: string; result?: unknown;
  createdAt: string; sentAt?: string; completedAt?: string;
}

interface Artifact {
  id: string; agentId: string; commandId?: string; kind: string; name: string;
  size: number; sha256: string; mime: string; meta?: unknown; createdAt: string;
}

interface Build {
  id: string; name: string; licenseId: string; customerId?: string; serverUrl: string;
  options: unknown; size: number; sha256: string; createdBy?: string; createdAt: string;
}

interface Keylog { id: number; agentId: string; vk: number; key: string; text: string; window: string; ts: string }

interface AuditLog {
  id: number; actorId?: string; actorEmail: string; action: string; target: string;
  details: unknown; ip: string; createdAt: string;
}
```

Timestamps are RFC 3339 strings. `expiresAt` may be `null`.

## Dashboard

`GET /api/stats` →

```json
{ "stats": {
    "agentsTotal": 3, "agentsOnline": 1, "commands24h": 42,
    "licensesActive": 2, "customers": 1, "artifacts": 5,
    "recentAgents": [ /* Agent[] */ ]
  },
  "templateAvailable": true
}
```

## Agents

| Method | Path | Notes |
|---|---|---|
| GET | `/api/agents?status=online\|offline&search=&licenseId=&limit=&offset=` | `{items,total}` |
| GET | `/api/agents/{id}` | `{agent}` |
| DELETE | `/api/agents/{id}` | admin, `{ok}` |
| POST | `/api/agents/{id}/command` | body `{type,args,queue?}` → `{command}`; 409 if offline and not queued |
| POST | `/api/agents/{id}/rpc` | body `{type,args,timeoutMs?}` → `{commandId,ok,output?,error?,data?}`; 409 offline, 504 timeout |
| GET | `/api/agents/{id}/commands?limit=50` | `{items:Command[]}` |
| GET | `/api/agents/{id}/events?kind=&limit=` | `{items}` |
| GET | `/api/agents/{id}/artifacts?limit=` | `{items:Artifact[]}` |
| GET | `/api/agents/{id}/keylogs?limit=500` | `{items:Keylog[]}` |
| DELETE | `/api/agents/{id}/keylogs` | operator, `{ok}` |
| POST | `/api/agents/{id}/upload` | multipart fields `path` (target path) and `file`; max 64 MiB; returns rpc-style response |
| POST | `/api/agents/{id}/proxy/start` | SOCKS5 listener: `{proxy:{agentId,type:"socks5",bind,port}}` |
| POST | `/api/agents/{id}/forward/start` | body `{remoteHost, remotePort, localPort?}` → `{proxy:{agentId,type:"forward",bind,port,remoteHost,remotePort}}`; `localPort` 0 picks a free port |
| POST | `/api/agents/{id}/proxy/stop` | stops the active listener (SOCKS5 or forward) → `{ok}` |
| GET | `/api/agents/{id}/proxy` | `{proxy: object \| null}`; `type` is `socks5` or `forward` |
| POST | `/api/agents/{id}/disconnect` | close the agent's live connection; it reconnects automatically |

### RPC command types

`POST /api/agents/{id}/rpc` accepts `{type, args, timeoutMs}`. The response
`data` field has the command-specific shape below. A command that completes
on the agent but reports a failure returns HTTP 200 with `ok:false` and
`error`; transport problems return 409/504.

| type | args | data / notes |
|---|---|---|
| `shell.exec` | `{command, shell:"cmd"\|"powershell", cwd?, timeoutSec?}` | `{exitCode}`; `output` is combined stdout/stderr |
| `file.list` | `{path}` | `{path, entries:[{name,path,isDir,size,modTime,mode}]}` |
| `file.download` | `{path}` | `{artifactId,name,size}`; download via `/api/artifacts/{artifactId}/download` |
| `process.list` | `{}` | `{processes:[{pid,name,session,memKb}]}` |
| `process.kill` | `{pid}` | `{}` |
| `screen.capture` | `{quality}` | `{artifactId,width,height,name}` |
| `keylog.start` | `{intervalMs}` | starts keyboard capture |
| `keylog.stop` | `{}` | stops and flushes capture |
| `clipboard.get` | `{}` | `{text}` |
| `clipboard.set` | `{text}` | `{}` |
| `persist.install` | `{method:"run"\|"startup"\|"schtask"\|"watchdog", name?}` | `{}` |
| `persist.remove` | same | `{}` |
| `cred.gather` | `{}` | `{credentials:[{source,url,username,password,extra}],warnings:string[]}` |
| `inject.shellcode` | `{pid, data:base64, technique?}` | `{}` (pid 0 = current process) |
| `inject.dll` | `{pid, path}` | `{}` |
| `uac.bypass` | `{method:"fodhelper"\|"computerdefaults", command}` | `{}` |
| `audio.record` | `{durationSec}` | `{artifactId,name,size}` |
| `webcam.capture` | `{device?,quality?}` | `{artifactId,name,size}` |
| `env.check` | `{}` | `{suspicious,reasons,manufacturer,model}` |
| `agent.exit` | `{}` | `{}` |
| `agent.uninstall` | `{}` | `{}` |
| `agent.update` | `{url, sha256}` | `{}` |

Unsupported command types or invalid JSON return 400. `screen.capture`,
`audio.record` and `webcam.capture` deliver their result as an artifact; the
data gives the artifact id.

## Artifacts

| Method | Path | Notes |
|---|---|---|
| GET | `/api/artifacts?agentId=&limit=` | `{items:Artifact[]}` |
| GET | `/api/artifacts/{id}/download` | binary response with Content-Disposition |
| DELETE | `/api/artifacts/{id}` | operator, `{ok}` |

Use `fetch` with the Authorization header, then `blob()` for downloads.

## Licenses

| Method | Path | Body / notes |
|---|---|---|
| GET | `/api/licenses` | operator+, `{items:License[]}`; `key` is blank for non-admins |
| POST | `/api/licenses` | admin: `{name, maxAgents, expiresAt?: string\|null, notes?, customerId?}` → `{license}` |
| PATCH | `/api/licenses/{id}` | admin: any of `name, customerId, maxAgents, expiresAt, notes` → `{license}` |
| POST | `/api/licenses/{id}/revoke` | admin → `{license}`; kicks connected agents |
| POST | `/api/licenses/{id}/activate` | admin → `{license}` |
| DELETE | `/api/licenses/{id}` | admin; 409 if agents are bound |

For tenant admins, `customerId` is forced to their own customer. `expiresAt`
is RFC 3339 (`2026-12-31T23:59:59Z`) or `null`/empty to clear.

## Builds

| Method | Path | Notes |
|---|---|---|
| GET | `/api/builds` | operator+, `{items:Build[]}` |
| POST | `/api/builds` | operator+: `{name, licenseId, serverUrl?, persist?, startupDelaySec?, heartbeatSec?, insecureTls?, tags?, iconBase64?}` → `{build}` |
| GET | `/api/builds/{id}/download` | operator+; executable download |

`serverUrl` may be omitted if the server has `AURORA_PUBLIC_URL` configured.
The server must have an agent template on disk; otherwise the endpoint
returns 503. Only active, unexpired licenses can be built for. `iconBase64`
is an optional ICO image (base64 or data URL, ≤ 1 MiB) embedded as the
executable icon.

## Users, customers, audit

| Method | Path | Notes |
|---|---|---|
| GET | `/api/users` | admin; tenant admins see only their customer |
| POST | `/api/users` | admin; `{email,password,role,customerId?}` |
| PATCH | `/api/users/{id}` | admin; any of `email,password,role,customerId,disabled` |
| DELETE | `/api/users/{id}` | admin |
| GET | `/api/customers` | admin; global admins get all, tenant admins get their own |
| POST/PATCH/DELETE | `/api/customers[/{id}]` | global admin only |
| GET | `/api/audit?limit=` | global admin only; `{items:AuditLog[]}` |

Tenant admins cannot create/grant the `admin` role and cannot edit admins.
The last global administrator cannot be disabled, demoted or deleted.

## WebSockets

### Operator events — `/api/ws/ops?token=<JWT>`

Server-push only. Event objects:

| `type` | Payload |
|---|---|
| `agent.online` | `{agent: Agent}` |
| `agent.offline` | `{agentId}` |
| `command` | `{agentId, command: Command}` |
| `commands.changed` | `{agentId, commandId?}` |
| `keylog` | `{agentId, keys:[{vk,key,text,window,ts}]}` |
| `artifact` | `{agentId, artifact: Artifact}` |
| `notice` | `{agentId, message}` |

Events are scoped: tenant users only receive events for their customer.

### Live desktop — `/api/ws/live?agentId=<id>&token=<JWT>`

Server sends `{type:"ready", sessionId}` and repeated
`{type:"frame", width, height, data:<base64 JPEG>, ts}` messages.

Client sends one of:

```json
{"type":"mouse","x":0.5,"y":0.5,"action":"move|down|up|click|wheel","button":"left|right|middle","delta":0}
{"type":"key","vk":65,"action":"down|up|press"}
{"type":"text","text":"hello"}
{"type":"stop"}
```

`x` and `y` are normalized to the primary display (0..1). `vk` values are
Windows virtual-key codes. WebSocket browser clients cannot set headers, so
the JWT is passed in the query string.
