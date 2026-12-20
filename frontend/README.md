# Aurora C2 Console

React 19 + TypeScript + Vite operator panel for Aurora C2.

## Development

Requirements: Node.js 22+ and npm.

```powershell
cd frontend
npm install
npm run dev
```

The dev server listens on `http://127.0.0.1:5173` and proxies `/api` (including
the operator and live-desktop WebSockets) to the control plane. The proxy
target defaults to `http://127.0.0.1:18080` and can be overridden:

```powershell
$env:VITE_API_TARGET = 'http://127.0.0.1:18080'
npm run dev
```

The Windows agent WebSocket (`/ws/agent`) is intentionally not proxied by the
Vite dev server. When creating a build from the dev console, set the build's
**Server URL** to the control plane's address (for example
`http://127.0.0.1:18080`), not the Vite origin. The field can be left blank
when the control plane has `AURORA_PUBLIC_URL` configured.

## Production build

```powershell
npm run build
```

Output is written to `frontend/dist`. Serve it with nginx using
`deploy/nginx/aurora.conf` (or `aurora-tls.conf`); nginx serves the SPA,
proxies `/api/` and `/ws/agent` to the control plane, and provides the SPA
fallback for client-side routes. The production API base is relative (`/api`)
and WebSocket URLs derive from `window.location`, so no build-time API URL is
required.

The Docker image for the panel is built from the repository root using
`deploy/Dockerfile.frontend`.

## Structure

- `src/api.ts` — fetch/WebSocket client, token storage and downloads
- `src/types.ts` — API and RPC types
- `src/context/` — authentication and toast state
- `src/ops.tsx` — operator event WebSocket (`/api/ws/ops`)
- `src/pages/` — dashboard, agents, agent detail and its tabs, builds,
  licenses, users, customers, audit, account
- `src/styles/` — dark console theme (no external UI or icon dependencies)

When running as a tenant user, navigation and actions are limited by role and
customer scope; the control plane enforces the same limits on the API.
