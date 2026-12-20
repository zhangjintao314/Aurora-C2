import { useCallback, useState } from 'react';
import { api } from '../api';
import { errorMessage } from '../utils';
import type { RpcResponse } from '../types';

export interface RpcRunner {
  pending: boolean;
  error: string | null;
  run: <T = unknown>(type: string, args?: unknown, timeoutMs?: number) => Promise<RpcResponse<T> | null>;
  clearError: () => void;
}

/**
 * Small wrapper around one agent RPC channel. `pending` and `error` are local
 * to this hook instance, so independent forms can keep independent errors.
 */
export function useRpc(agentId: string): RpcRunner {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async <T = unknown>(type: string, args: unknown = {}, timeoutMs?: number): Promise<RpcResponse<T> | null> => {
      setPending(true);
      setError(null);
      try {
        return await api.rpc<T>(agentId, type, args, timeoutMs);
      } catch (err) {
        setError(errorMessage(err));
        return null;
      } finally {
        setPending(false);
      }
    },
    [agentId],
  );

  const clearError = useCallback(() => setError(null), []);

  return { pending, error, run, clearError };
}

export function rpcFailureMessage(response: RpcResponse<unknown>): string | null {
  if (response.ok) return null;
  return (
    response.error?.trim() ||
    response.output?.trim() ||
    'The agent reported that the command failed, but did not include an error message.'
  );
}
