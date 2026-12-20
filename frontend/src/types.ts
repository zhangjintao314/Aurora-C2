// Domain types shared by the API client, pages and components.

export type Role = 'admin' | 'operator' | 'viewer';
export type CommandStatus = 'queued' | 'sent' | 'done' | 'error' | 'cancelled' | 'timeout';
export type LicenseStatus = 'active' | 'revoked';
export type EffectiveLicenseStatus = LicenseStatus | 'expired';

export interface User {
  id: string;
  email: string;
  role: Role;
  customerId?: string;
  disabled: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface Customer {
  id: string;
  name: string;
  notes: string;
  createdAt: string;
}

export interface License {
  id: string;
  customerId?: string;
  customerName?: string;
  /** Returned only to administrators. */
  key?: string;
  name: string;
  status: LicenseStatus;
  maxAgents: number;
  expiresAt?: string | null;
  notes: string;
  createdBy?: string;
  createdAt: string;
  revokedAt?: string | null;
  boundAgents: number;
}

export interface Agent {
  id: string;
  licenseId: string;
  licenseName?: string;
  customerId?: string;
  customerName?: string;
  name: string;
  hostname: string;
  username: string;
  os: string;
  arch: string;
  version: string;
  pid: number;
  ip: string;
  capabilities: string[];
  info: unknown;
  online: boolean;
  firstSeen: string;
  lastSeen: string;
}

export interface Command {
  id: string;
  agentId: string;
  operatorId?: string;
  operatorEmail?: string;
  type: string;
  args: unknown;
  status: CommandStatus;
  output: string;
  error: string;
  result?: unknown;
  createdAt: string;
  sentAt?: string | null;
  completedAt?: string | null;
}

export interface Artifact {
  id: string;
  agentId: string;
  commandId?: string;
  kind: string;
  name: string;
  size: number;
  sha256: string;
  mime: string;
  meta?: unknown;
  createdAt: string;
}

export interface Build {
  id: string;
  name: string;
  licenseId: string;
  customerId?: string;
  serverUrl: string;
  options?: unknown;
  size: number;
  sha256: string;
  createdBy?: string;
  createdAt: string;
}

export interface Keylog {
  id: number;
  agentId: string;
  vk: number;
  key: string;
  text: string;
  window: string;
  ts: string;
}

export interface KeylogEvent {
  vk: number;
  key: string;
  text?: string;
  window?: string;
  ts: number | string;
}

export interface AuditLog {
  id: number;
  actorId?: string;
  actorEmail: string;
  action: string;
  target: string;
  details: unknown;
  ip: string;
  createdAt: string;
}

export interface Stats {
  agentsTotal: number;
  agentsOnline: number;
  commands24h: number;
  licensesActive: number;
  customers: number;
  artifacts: number;
  recentAgents: Agent[];
}

export interface HealthResponse {
  status: string;
  service: string;
  time: string;
  agentsOnline: number;
  templateAvailable: boolean;
}

export interface StatsResponse {
  stats: Stats;
  templateAvailable: boolean;
}

export interface ListResponse<T> {
  items: T[];
}

export interface AgentsResponse {
  items: Agent[];
  total: number;
}

export interface LoginResponse {
  token: string;
  user: User;
}

export interface RpcResponse<T = unknown> {
  commandId: string;
  ok: boolean;
  output?: string;
  error?: string;
  data?: T;
}

// ---------------------------------------------------------------- RPC payloads

export interface ShellExecData {
  exitCode: number;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modTime: number;
  mode: string;
}

export interface FileListData {
  path: string;
  entries: FileEntry[];
}

export interface ArtifactRef {
  artifactId: string;
  name: string;
  size?: number;
  width?: number;
  height?: number;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  session: string;
  memKb: number;
}

export interface ProcessListData {
  processes: ProcessInfo[];
}

export interface ClipboardData {
  text: string;
}

export interface Credential {
  source: string;
  url?: string;
  username?: string;
  password?: string;
  extra?: string;
}

export interface CredGatherData {
  credentials: Credential[];
  warnings?: string[];
}

export interface EnvCheckData {
  suspicious: boolean;
  reasons: string[];
  manufacturer?: string;
  model?: string;
}

export interface ProxyInfo {
  agentId: string;
  type: string;
  bind: string;
  port: number;
  remoteHost?: string;
  remotePort?: number;
}

// ---------------------------------------------------------------- live desktop

export interface LiveFrame {
  width: number;
  height: number;
  data: string;
  ts: number;
}

// ---------------------------------------------------------------- request payloads

export interface AgentQuery {
  status?: 'online' | 'offline';
  search?: string;
  licenseId?: string;
  limit?: number;
  offset?: number;
}

export interface BuildCreateInput {
  name: string;
  licenseId: string;
  /** Omitted to let the control plane use its configured AURORA_PUBLIC_URL. */
  serverUrl?: string;
  persist: boolean;
  startupDelaySec: number;
  heartbeatSec: number;
  insecureTls: boolean;
  tags: string[];
  /** Optional ICO file encoded as base64 or a data URL (max 1 MiB). */
  iconBase64?: string;
}

export interface LicenseCreateInput {
  name: string;
  maxAgents: number;
  expiresAt?: string | null;
  notes?: string;
  customerId?: string;
}

export interface LicenseUpdateInput {
  name?: string;
  maxAgents?: number;
  expiresAt?: string | null;
  notes?: string;
  customerId?: string;
}

export interface UserCreateInput {
  email: string;
  password: string;
  role: Role;
  customerId?: string;
}

export interface UserUpdateInput {
  role?: Role;
  customerId?: string;
  disabled?: boolean;
  password?: string;
}

export interface CustomerInput {
  name: string;
  notes: string;
}

// ---------------------------------------------------------------- operator events

export type OpsEvent =
  | { type: 'agent.online'; agent: Agent }
  | { type: 'agent.offline'; agentId: string }
  | { type: 'command'; agentId: string; command: Command }
  | { type: 'commands.changed'; agentId: string; commandId?: string }
  | { type: 'keylog'; agentId: string; keys: KeylogEvent[] }
  | { type: 'artifact'; agentId: string; artifact: Artifact }
  | { type: 'notice'; agentId?: string; message: string };
