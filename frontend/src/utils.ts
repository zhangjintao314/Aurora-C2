import type { License } from './types';

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const byteUnits = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return 'Something went wrong. Please try again.';
}

export function formatDate(value?: string | number | null): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '—';
  return dateTimeFormatter.format(date);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < byteUnits.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${byteUnits[unit]}`;
}

export function formatMemory(memKb: number): string {
  if (!Number.isFinite(memKb) || memKb <= 0) return '—';
  return formatBytes(memKb * 1024);
}

export function initials(email: string): string {
  const local = email.split('@')[0]?.trim() ?? '';
  if (!local) return '?';
  const segments = local.split(/[._-]+/).filter(Boolean);
  if (segments.length >= 2) {
    return `${segments[0]?.[0] ?? ''}${segments[1]?.[0] ?? ''}`.toUpperCase() || '?';
  }
  return local.slice(0, 2).toUpperCase();
}

export function roleLabel(role: string): string {
  switch (role) {
    case 'admin':
      return 'Administrator';
    case 'operator':
      return 'Operator';
    case 'viewer':
      return 'Viewer';
    default:
      return role;
  }
}

export function shortId(id: string, length = 8): string {
  if (!id) return '—';
  return id.length > length + 1 ? `${id.slice(0, length)}…` : id;
}

export function effectiveLicenseStatus(license: License): 'active' | 'revoked' | 'expired' {
  if (license.status === 'revoked') return 'revoked';
  if (license.expiresAt) {
    const expires = new Date(license.expiresAt);
    if (!Number.isNaN(expires.getTime()) && expires.getTime() < Date.now()) return 'expired';
  }
  return 'active';
}

export function isLicenseUsable(license: License): boolean {
  return effectiveLicenseStatus(license) === 'active';
}

export function prettyJson(value: unknown): string {
  if (value === undefined) return '{}';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return JSON.stringify(parsed, null, 2) ?? trimmed;
    } catch {
      return value;
    }
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function keylogTsToIso(ts: number | string): string {
  if (typeof ts === 'string') {
    const parsed = new Date(ts);
    return Number.isNaN(parsed.getTime()) ? ts : parsed.toISOString();
  }
  if (!Number.isFinite(ts) || ts <= 0) return new Date().toISOString();
  // Agent batches use Unix milliseconds; accept seconds as a fallback.
  const millis = ts < 1_000_000_000_000 ? ts * 1000 : ts;
  return new Date(millis).toISOString();
}

export async function copyText(value: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Clipboard API can be blocked in embedded or non-secure contexts; fall
    // through to the legacy selection-based approach.
  }
  const helper = document.createElement('textarea');
  helper.value = value;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.top = '-1000px';
  helper.style.opacity = '0';
  document.body.appendChild(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } finally {
    helper.remove();
  }
  if (!copied) throw new Error('The browser blocked clipboard access.');
}

export function toLocalDateTimeInput(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalDateTimeInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function parentPath(path: string): string {
  const normalized = path.trim();
  if (!normalized) return '';
  if (/^[A-Za-z]:[\\/]?$/.test(normalized)) {
    return /[\\/]$/.test(normalized) ? normalized : `${normalized}\\`;
  }
  const trimmed = normalized.replace(/[\\/]+$/, '');
  if (!trimmed) return '/';
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\`;
  const separator = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (separator < 0) return trimmed;
  if (separator === 0) return trimmed.slice(0, 1);
  if (separator === 2 && /^[A-Za-z]:/.test(trimmed)) return trimmed.slice(0, 3);
  return trimmed.slice(0, separator);
}

export function joinPath(directory: string, name: string): string {
  if (!directory) return name;
  if (directory.endsWith('\\') || directory.endsWith('/')) return `${directory}${name}`;
  const separator = directory.includes('\\') ? '\\' : '/';
  return `${directory}${separator}${name}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function parseNonNegativeInt(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return null;
  return parsed;
}
