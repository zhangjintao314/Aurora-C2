import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import type { ProcessInfo, ProcessListData } from '../../types';
import { Icon } from '../../components/Icon';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingPanel,
} from '../../components/ui';
import { formatMemory } from '../../utils';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

export function ProcessesTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [processToKill, setProcessToKill] = useState<ProcessInfo | null>(null);
  const [killError, setKillError] = useState<string | null>(null);

  const { run: runList, pending: listPending, error: listError } = useRpc(agent.id);
  const { run: runKill, pending: killPending, error: killRpcError } = useRpc(agent.id);

  const load = useCallback(async () => {
    if (!canOperate) return;
    setCommandError(null);
    const response = await runList<ProcessListData>('process.list', {}, 60_000);
    if (!response) return;
    if (!response.ok) {
      setCommandError(rpcFailureMessage(response) ?? 'Could not list processes.');
      return;
    }
    setProcesses(response.data?.processes ?? []);
    setHasLoaded(true);
  }, [canOperate, runList]);

  useEffect(() => {
    if (canOperate) void load();
  }, [canOperate, load]);

  const filtered = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return processes;
    return processes.filter(
      (process) =>
        process.name.toLowerCase().includes(query) ||
        String(process.pid).includes(query) ||
        process.session.toLowerCase().includes(query),
    );
  }, [filter, processes]);

  async function confirmKill() {
    if (!processToKill || killPending) return;
    setKillError(null);
    const target = processToKill;
    const response = await runKill('process.kill', { pid: target.pid }, 30_000);
    if (!response) return;
    if (!response.ok) {
      setKillError(rpcFailureMessage(response) ?? 'The agent could not terminate the process.');
      return;
    }
    setProcessToKill(null);
    toast({ kind: 'success', title: 'Process terminated', message: `${target.name} (PID ${target.pid})` });
    void load();
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Processes" description="Inspect running processes on the agent and terminate them selectively." />
        <ReadOnlyNotice>Listing and terminating processes requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const failure = commandError ?? listError;

  return (
    <>
      <TabHeader
        title="Processes"
        description="Inspect running processes on the agent and terminate them selectively."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={listPending}>
            {!listPending && <Icon name="refresh" size={15} />}
            Refresh
          </Button>
        }
      />

      {failure && <ErrorBanner message={failure} onRetry={() => void load()} />}

      {!hasLoaded && listPending && <LoadingPanel label="Listing processes…" />}

      {hasLoaded && (
        <section className="card table-card" aria-busy={listPending}>
          <div className="toolbar-row">
            <Field label="Filter processes" htmlFor="process-filter" className="filter-search">
              <input
                id="process-filter"
                className="input"
                type="search"
                placeholder="Name, PID or session"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
            </Field>
            <span className="toolbar-meta">
              {filtered.length} of {processes.length} {processes.length === 1 ? 'process' : 'processes'}
            </span>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              title={processes.length === 0 ? 'No processes reported' : 'No processes match this filter'}
              message={processes.length === 0 ? 'The agent returned an empty process list.' : 'Try a different name or PID.'}
            />
          ) : (
            <div className="table-wrap processes-table-wrap">
              <table className="data-table compact">
                <caption className="sr-only">Running processes on the agent</caption>
                <thead>
                  <tr>
                    <th scope="col">PID</th>
                    <th scope="col">Name</th>
                    <th scope="col">Session</th>
                    <th scope="col">Memory</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((process) => (
                    <tr key={`${process.pid}-${process.name}`}>
                      <td className="mono">{process.pid}</td>
                      <td>{process.name || '—'}</td>
                      <td>{process.session || '—'}</td>
                      <td className="nowrap">{formatMemory(process.memKb)}</td>
                      <td>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="danger-text"
                          onClick={() => {
                            setKillError(null);
                            setProcessToKill(process);
                          }}
                          title={`Terminate ${process.name} (PID ${process.pid})`}
                        >
                          <Icon name="x" size={14} />
                          Kill
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(processToKill)}
        title="Terminate process"
        message={
          <>
            Terminate <strong>{processToKill?.name}</strong> (PID <span className="mono">{processToKill?.pid}</span>)?
            Unsaved work in that process will be lost.
          </>
        }
        confirmLabel="Terminate process"
        pending={killPending}
        error={killError ?? killRpcError}
        onConfirm={() => void confirmKill()}
        onCancel={() => {
          if (!killPending) {
            setProcessToKill(null);
            setKillError(null);
          }
        }}
      />
    </>
  );
}
