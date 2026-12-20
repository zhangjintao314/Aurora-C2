import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, websocketUrl } from './api';
import { useAuth } from './context/AuthContext';
import { useToast } from './context/ToastContext';
import { isRecord, shortId } from './utils';
import type { Agent, Artifact, Command, KeylogEvent, OpsEvent } from './types';

export type OpsStatus = 'connecting' | 'connected' | 'disconnected';

type OpsListener = (event: OpsEvent) => void;

class OpsEventBus {
  private readonly listeners = new Set<OpsListener>();

  subscribe(listener: OpsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: OpsEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}

const opsBus = new OpsEventBus();
const OpsStatusContext = createContext<OpsStatus>('disconnected');

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function parseKeylogEvents(value: unknown): KeylogEvent[] {
  if (!Array.isArray(value)) return [];
  const keys: KeylogEvent[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.key !== 'string' || typeof item.vk !== 'number') continue;
    if (typeof item.ts !== 'number' && typeof item.ts !== 'string') continue;
    const keyEvent: KeylogEvent = { vk: item.vk, key: item.key, ts: item.ts };
    if (typeof item.text === 'string') keyEvent.text = item.text;
    if (typeof item.window === 'string') keyEvent.window = item.window;
    keys.push(keyEvent);
  }
  return keys;
}

export function parseOpsEvent(raw: string): OpsEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.type !== 'string') return null;

  switch (value.type) {
    case 'agent.online': {
      if (!isRecord(value.agent) || typeof value.agent.id !== 'string') return null;
      return { type: 'agent.online', agent: value.agent as unknown as Agent };
    }
    case 'agent.offline': {
      const agentId = stringField(value, 'agentId');
      return agentId ? { type: 'agent.offline', agentId } : null;
    }
    case 'command': {
      if (!isRecord(value.command) || typeof value.command.id !== 'string') return null;
      const command = value.command as unknown as Command;
      const agentId = stringField(value, 'agentId') ?? command.agentId;
      if (!agentId) return null;
      return { type: 'command', agentId, command };
    }
    case 'commands.changed': {
      const agentId = stringField(value, 'agentId');
      if (!agentId) return null;
      const commandId = stringField(value, 'commandId');
      return commandId
        ? { type: 'commands.changed', agentId, commandId }
        : { type: 'commands.changed', agentId };
    }
    case 'keylog': {
      const agentId = stringField(value, 'agentId');
      if (!agentId) return null;
      return { type: 'keylog', agentId, keys: parseKeylogEvents(value.keys) };
    }
    case 'artifact': {
      if (!isRecord(value.artifact) || typeof value.artifact.id !== 'string') return null;
      const agentId = stringField(value, 'agentId') ?? stringField(value.artifact, 'agentId');
      if (!agentId) return null;
      return { type: 'artifact', agentId, artifact: value.artifact as unknown as Artifact };
    }
    case 'notice': {
      const agentId = stringField(value, 'agentId');
      const message = stringField(value, 'message') ?? 'Agent notice';
      return agentId ? { type: 'notice', agentId, message } : { type: 'notice', message };
    }
    default:
      return null;
  }
}

interface OpsProviderProps {
  children: ReactNode;
}

/**
 * Owns the optional operator event WebSocket. If it cannot connect, the rest
 * of the console continues to work via REST calls.
 */
export function OpsProvider({ children }: OpsProviderProps) {
  const { user, token } = useAuth();
  const { toast } = useToast();
  const [status, setStatus] = useState<OpsStatus>('disconnected');

  useEffect(() => {
    if (!user || !token) {
      setStatus('disconnected');
      return;
    }

    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const scheduleReconnect = () => {
      if (disposed) return;
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5)) + Math.floor(Math.random() * 350);
      attempt += 1;
      reconnectTimer = window.setTimeout(connect, delay);
    };

    const connect = () => {
      if (disposed) return;
      reconnectTimer = null;
      setStatus('connecting');
      let next: WebSocket;
      try {
        next = new WebSocket(websocketUrl('/api/ws/ops', { token }));
      } catch {
        setStatus('disconnected');
        scheduleReconnect();
        return;
      }
      socket = next;

      next.onopen = () => {
        if (disposed || socket !== next) return;
        attempt = 0;
        setStatus('connected');
      };

      next.onmessage = (event: MessageEvent) => {
        if (disposed || socket !== next) return;
        if (typeof event.data !== 'string') return;
        const parsed = parseOpsEvent(event.data);
        if (!parsed) return;
        opsBus.emit(parsed);
        switch (parsed.type) {
          case 'agent.online':
            toast({
              kind: 'success',
              title: 'Agent online',
              message: `${parsed.agent.hostname || parsed.agent.name || shortId(parsed.agent.id)} connected.`,
            });
            break;
          case 'agent.offline':
            toast({
              kind: 'warning',
              title: 'Agent offline',
              message: `Agent ${shortId(parsed.agentId)} disconnected.`,
            });
            break;
          case 'notice':
            toast({ kind: 'info', title: 'Agent notice', message: parsed.message });
            break;
          default:
            break;
        }
      };

      next.onerror = () => {
        // The close handler performs the reconnect; closing here guarantees
        // that a failed handshake reaches it promptly.
        if (socket === next) next.close();
      };

      next.onclose = () => {
        if (disposed || socket !== next) return;
        socket = null;
        setStatus('disconnected');
        // A rejected handshake is indistinguishable from an ordinary close at
        // the WebSocket API level. Probe the session so an expired/revoked
        // token is cleared through the same 401 path as REST calls instead of
        // reconnecting forever.
        void api.me().catch(() => undefined);
        scheduleReconnect();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
        socket = null;
      }
      setStatus('disconnected');
    };
  }, [user, token, toast]);

  const contextValue = useMemo(() => status, [status]);

  return <OpsStatusContext.Provider value={contextValue}>{children}</OpsStatusContext.Provider>;
}

export function useOpsStatus(): OpsStatus {
  return useContext(OpsStatusContext);
}

/** Subscribe a component to operator events for as long as it is mounted. */
export function useOpsEvent(handler: (event: OpsEvent) => void): void {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);
  useEffect(() => opsBus.subscribe((event) => handlerRef.current(event)), []);
}
