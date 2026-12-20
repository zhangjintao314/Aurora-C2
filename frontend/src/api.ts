import type {
  Agent,
  AgentQuery,
  AgentsResponse,
  Artifact,
  AuditLog,
  Build,
  BuildCreateInput,
  Command,
  Customer,
  CustomerInput,
  HealthResponse,
  License,
  LicenseCreateInput,
  LicenseUpdateInput,
  LoginResponse,
  RpcResponse,
  StatsResponse,
  User,
  UserCreateInput,
  UserUpdateInput,
  Keylog,
  ProxyInfo,
} from './types';

export const TOKEN_KEY = 'aurora.c2.token';
export const AUTH_EXPIRED_EVENT = 'aurora:auth-expired';

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

// ---------------------------------------------------------------- token storage

// The token is mirrored in memory so the app still authenticates when
// localStorage is unavailable (private/sandboxed contexts). If storage works,
// it remains the source of truth so cross-tab login/logout stays coherent.
let memoryToken: string | null = null;
let storageBroken = false;

export function getToken(): string | null {
  if (!storageBroken) {
    try {
      const stored = window.localStorage.getItem(TOKEN_KEY);
      memoryToken = stored;
      return stored;
    } catch {
      storageBroken = true;
    }
  }
  return memoryToken;
}

export function setToken(token: string): void {
  memoryToken = token;
  if (storageBroken) return;
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    storageBroken = true;
  }
}

export function clearToken(): void {
  memoryToken = null;
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    storageBroken = true;
  }
}

function notifyUnauthorized(): void {
  clearToken();
  window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
}

// ---------------------------------------------------------------- low-level fetch

function jsonInit(method: string, body?: unknown): RequestInit {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return init;
}

async function readError(response: Response): Promise<ApiError> {
  let payload: unknown = null;
  let message = response.statusText || `Request failed with HTTP ${response.status}`;
  try {
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
      if (isRecord(payload) && typeof payload.error === 'string' && payload.error.trim()) {
        message = payload.error.trim();
      }
    }
  } catch {
    // Keep the status-derived fallback message.
  }
  return new ApiError(message, response.status, payload);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function send(path: string, init: RequestInit = {}, requireAuth = true): Promise<Response> {
  const headers = new Headers(init.headers);
  if (requireAuth) {
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('Unable to reach the Aurora control plane. Check your connection and try again.', 0);
  }

  if (!response.ok) {
    const apiError = await readError(response);
    if (response.status === 401 && requireAuth) notifyUnauthorized();
    throw apiError;
  }
  return response;
}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('The server returned an unexpected response.', response.status);
  }
}

async function sendJson<T>(path: string, method: string, body?: unknown, requireAuth = true): Promise<T> {
  const response = await send(path, jsonInit(method, body), requireAuth);
  return readJson<T>(response);
}

function withQuery(path: string, params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

// ---------------------------------------------------------------- binary transfer

function filenameFromDisposition(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disposition);
  if (encoded?.[1]) {
    const candidate = encoded[1].trim().replace(/^"|"$/g, '');
    try {
      return decodeURIComponent(candidate);
    } catch {
      return candidate;
    }
  }
  const quoted = /filename\s*=\s*"((?:\\.|[^"])*)"/i.exec(disposition);
  if (quoted?.[1]) return quoted[1].replace(/\\(.)/g, '$1');
  const plain = /filename\s*=\s*([^;]+)/i.exec(disposition);
  return plain?.[1]?.trim() ?? null;
}

async function saveResponseBlob(response: Response, fallbackName: string): Promise<void> {
  const blob = await response.blob();
  const filename = filenameFromDisposition(response.headers.get('Content-Disposition')) || fallbackName;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
}

async function downloadFromApi(path: string, fallbackName: string): Promise<void> {
  const response = await send(path, { headers: { Accept: '*/*' } });
  await saveResponseBlob(response, fallbackName);
}

export function websocketUrl(path: string, params: Record<string, string>): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = new URL(path, `${protocol}//${window.location.host}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

// ---------------------------------------------------------------- API

export const api = {
  // authentication
  login(email: string, password: string): Promise<LoginResponse> {
    return sendJson<LoginResponse>('/api/auth/login', 'POST', { email, password }, false);
  },
  me(): Promise<{ user: User }> {
    return sendJson<{ user: User }>('/api/auth/me', 'GET');
  },
  changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>('/api/auth/change-password', 'POST', { currentPassword, newPassword });
  },
  logout(): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>('/api/auth/logout', 'POST');
  },
  health(): Promise<HealthResponse> {
    return sendJson<HealthResponse>('/api/health', 'GET', undefined, false);
  },
  stats(): Promise<StatsResponse> {
    return sendJson<StatsResponse>('/api/stats', 'GET');
  },

  // agents
  listAgents(query: AgentQuery = {}): Promise<AgentsResponse> {
    return sendJson<AgentsResponse>(
      withQuery('/api/agents', {
        status: query.status,
        search: query.search,
        licenseId: query.licenseId,
        limit: query.limit,
        offset: query.offset,
      }),
      'GET',
    );
  },
  getAgent(id: string): Promise<{ agent: Agent }> {
    return sendJson<{ agent: Agent }>(`/api/agents/${segment(id)}`, 'GET');
  },
  deleteAgent(id: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>(`/api/agents/${segment(id)}`, 'DELETE');
  },
  disconnectAgent(id: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>(`/api/agents/${segment(id)}/disconnect`, 'POST');
  },
  listCommands(agentId: string, limit = 50): Promise<{ items: Command[] }> {
    return sendJson<{ items: Command[] }>(withQuery(`/api/agents/${segment(agentId)}/commands`, { limit }), 'GET');
  },
  listAgentArtifacts(agentId: string, limit = 50): Promise<{ items: Artifact[] }> {
    return sendJson<{ items: Artifact[] }>(withQuery(`/api/agents/${segment(agentId)}/artifacts`, { limit }), 'GET');
  },
  listKeylogs(agentId: string, limit = 500): Promise<{ items: Keylog[] }> {
    return sendJson<{ items: Keylog[] }>(withQuery(`/api/agents/${segment(agentId)}/keylogs`, { limit }), 'GET');
  },
  clearKeylogs(agentId: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>(`/api/agents/${segment(agentId)}/keylogs`, 'DELETE');
  },
  rpc<T = unknown>(agentId: string, type: string, args: unknown = {}, timeoutMs?: number): Promise<RpcResponse<T>> {
    const body: Record<string, unknown> = { type, args };
    if (timeoutMs !== undefined) body.timeoutMs = timeoutMs;
    return sendJson<RpcResponse<T>>(`/api/agents/${segment(agentId)}/rpc`, 'POST', body);
  },
  uploadAgentFile(agentId: string, path: string, file: File): Promise<RpcResponse<unknown>> {
    const form = new FormData();
    form.set('path', path);
    form.set('file', file);
    return send(`/api/agents/${segment(agentId)}/upload`, {
      method: 'POST',
      body: form,
      headers: { Accept: 'application/json' },
    }).then((response) => readJson<RpcResponse<unknown>>(response));
  },
  getProxy(agentId: string): Promise<{ proxy: ProxyInfo | null }> {
    return sendJson<{ proxy: ProxyInfo | null }>(`/api/agents/${segment(agentId)}/proxy`, 'GET');
  },
  startProxy(agentId: string): Promise<{ proxy: ProxyInfo }> {
    return sendJson<{ proxy: ProxyInfo }>(`/api/agents/${segment(agentId)}/proxy/start`, 'POST');
  },
  startForward(
    agentId: string,
    remoteHost: string,
    remotePort: number,
    localPort = 0,
  ): Promise<{ proxy: ProxyInfo }> {
    return sendJson<{ proxy: ProxyInfo }>(`/api/agents/${segment(agentId)}/forward/start`, 'POST', {
      remoteHost,
      remotePort,
      localPort,
    });
  },
  stopProxy(agentId: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>(`/api/agents/${segment(agentId)}/proxy/stop`, 'POST');
  },

  // artifacts
  listArtifacts(agentId?: string, limit = 100): Promise<{ items: Artifact[] }> {
    return sendJson<{ items: Artifact[] }>(withQuery('/api/artifacts', { agentId, limit }), 'GET');
  },
  fetchArtifactBlob(artifactId: string): Promise<Blob> {
    return send(`/api/artifacts/${segment(artifactId)}/download`, { headers: { Accept: '*/*' } }).then((response) =>
      response.blob(),
    );
  },
  downloadArtifact(artifactId: string, fallbackName = 'artifact'): Promise<void> {
    return downloadFromApi(`/api/artifacts/${segment(artifactId)}/download`, fallbackName);
  },
  deleteArtifact(artifactId: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>(`/api/artifacts/${segment(artifactId)}`, 'DELETE');
  },

  // builds
  listBuilds(limit = 100): Promise<{ items: Build[] }> {
    return sendJson<{ items: Build[] }>(withQuery('/api/builds', { limit }), 'GET');
  },
  createBuild(input: BuildCreateInput): Promise<{ build: Build }> {
    return sendJson<{ build: Build }>('/api/builds', 'POST', input);
  },
  downloadBuild(buildId: string, fallbackName = 'agent.exe'): Promise<void> {
    return downloadFromApi(`/api/builds/${segment(buildId)}/download`, fallbackName);
  },

  // licenses
  listLicenses(): Promise<{ items: License[] }> {
    return sendJson<{ items: License[] }>('/api/licenses', 'GET');
  },
  createLicense(input: LicenseCreateInput): Promise<{ license: License }> {
    return sendJson<{ license: License }>('/api/licenses', 'POST', input);
  },
  updateLicense(id: string, input: LicenseUpdateInput): Promise<{ license: License }> {
    return sendJson<{ license: License }>(`/api/licenses/${segment(id)}`, 'PATCH', input);
  },
  revokeLicense(id: string): Promise<{ license: License }> {
    return sendJson<{ license: License }>(`/api/licenses/${segment(id)}/revoke`, 'POST');
  },
  activateLicense(id: string): Promise<{ license: License }> {
    return sendJson<{ license: License }>(`/api/licenses/${segment(id)}/activate`, 'POST');
  },
  deleteLicense(id: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>(`/api/licenses/${segment(id)}`, 'DELETE');
  },

  // users
  listUsers(): Promise<{ items: User[] }> {
    return sendJson<{ items: User[] }>('/api/users', 'GET');
  },
  createUser(input: UserCreateInput): Promise<{ user: User }> {
    return sendJson<{ user: User }>('/api/users', 'POST', input);
  },
  updateUser(id: string, input: UserUpdateInput): Promise<{ user: User }> {
    return sendJson<{ user: User }>(`/api/users/${segment(id)}`, 'PATCH', input);
  },
  deleteUser(id: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>(`/api/users/${segment(id)}`, 'DELETE');
  },

  // customers
  listCustomers(): Promise<{ items: Customer[] }> {
    return sendJson<{ items: Customer[] }>('/api/customers', 'GET');
  },
  createCustomer(input: CustomerInput): Promise<{ customer: Customer }> {
    return sendJson<{ customer: Customer }>('/api/customers', 'POST', input);
  },
  updateCustomer(id: string, input: CustomerInput): Promise<{ customer: Customer }> {
    return sendJson<{ customer: Customer }>(`/api/customers/${segment(id)}`, 'PATCH', input);
  },
  deleteCustomer(id: string): Promise<{ ok: boolean }> {
    return sendJson<{ ok: boolean }>(`/api/customers/${segment(id)}`, 'DELETE');
  },

  // audit
  listAudit(limit = 200): Promise<{ items: AuditLog[] }> {
    return sendJson<{ items: AuditLog[] }>(withQuery('/api/audit', { limit }), 'GET');
  },
};

export type Api = typeof api;
