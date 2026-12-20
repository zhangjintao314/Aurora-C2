import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { useOpsEvent } from '../../ops';
import type { Command, CommandStatus } from '../../types';
import type { BadgeTone } from '../../components/ui';
import { Badge, Button, EmptyState, ErrorBanner, LoadingPanel } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { errorMessage, formatDate, prettyJson } from '../../utils';
import { TabHeader } from './shared';
import type { AgentTabProps } from './shared';

function statusTone(status: CommandStatus): BadgeTone {
  switch (status) {
    case 'done':
      return 'success';
    case 'error':
      return 'danger';
    case 'timeout':
      return 'warning';
    case 'cancelled':
      return 'warning';
    case 'sent':
      return 'info';
    default:
      return 'neutral';
  }
}

function statusLabel(status: string): string {
  if (!status) return 'Unknown';
  return `${status.charAt(0).toUpperCase()}${status.slice(1)}`;
}

function outputPreview(command: Command): string {
  const raw = command.output?.trim() || command.error?.trim() || '';
  if (!raw) return '—';
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) ?? raw;
  return firstLine.length > 120 ? `${firstLine.slice(0, 120)}…` : firstLine;
}

export function CommandsTab({ agent }: AgentTabProps) {
  const [commands, setCommands] = useState<Command[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const load = useCallback(
    async (initial = false) => {
      if (initial) setLoading(true);
      else setRefreshing(true);
      try {
        const result = await api.listCommands(agent.id, 50);
        setCommands(result.items);
        setError(null);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [agent.id],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  useOpsEvent((event) => {
    if (event.type === 'command' && event.agentId === agent.id) {
      const incoming = event.command;
      setCommands((current) => {
        const index = current.findIndex((item) => item.id === incoming.id);
        if (index >= 0) {
          const next = [...current];
          next[index] = incoming;
          return next;
        }
        return [incoming, ...current].slice(0, 50);
      });
      return;
    }
    if (event.type === 'commands.changed' && event.agentId === agent.id) {
      void load();
    }
  });

  function toggleExpanded(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <>
      <TabHeader
        title="Commands"
        description="The 50 most recent commands issued to this agent, including queued work and replayable results."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={refreshing}>
            {!refreshing && <Icon name="refresh" size={15} />}
            Refresh
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {loading && commands.length === 0 ? (
        <LoadingPanel label="Loading command history…" />
      ) : commands.length === 0 ? (
        <section className="card">
          <EmptyState
            title="No commands yet"
            message="Commands issued from the terminal, file browser and other tools will be recorded here with their results."
          />
        </section>
      ) : (
        <section className="card table-card">
          <div className="table-wrap commands-table-wrap">
            <table className="data-table compact commands-table">
              <caption className="sr-only">Command history</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Type</th>
                  <th scope="col">Status</th>
                  <th scope="col">Output</th>
                  <th scope="col">
                    <span className="sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {commands.map((command) => {
                  const isExpanded = expanded.has(command.id);
                  const detailId = `command-detail-${command.id}`;
                  return (
                    <CommandRow
                      key={command.id}
                      command={command}
                      isExpanded={isExpanded}
                      detailId={detailId}
                      onToggle={() => toggleExpanded(command.id)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function CommandRow({
  command,
  isExpanded,
  detailId,
  onToggle,
}: {
  command: Command;
  isExpanded: boolean;
  detailId: string;
  onToggle: () => void;
}) {
  return (
    <>
      <tr>
        <td className="nowrap">{formatDate(command.createdAt)}</td>
        <td>
          <span className="command-type mono">{command.type}</span>
        </td>
        <td>
          <Badge tone={statusTone(command.status)}>{statusLabel(command.status)}</Badge>
        </td>
        <td>
          <span className="command-output-preview" title={outputPreview(command)}>
            {outputPreview(command)}
          </span>
        </td>
        <td className="nowrap">
          <Button
            variant="ghost"
            size="sm"
            onClick={onToggle}
            aria-expanded={isExpanded}
            aria-controls={detailId}
            title={isExpanded ? 'Hide command details' : 'Show command details'}
          >
            <Icon name={isExpanded ? 'chevronDown' : 'chevronRight'} size={14} />
            {isExpanded ? 'Hide' : 'Details'}
          </Button>
        </td>
      </tr>
      {isExpanded && (
        <tr className="command-detail-row" id={detailId}>
          <td colSpan={5}>
            <div className="command-detail-grid">
              <div className="command-detail-block">
                <span className="detail-label">Arguments</span>
                <pre className="code-block" tabIndex={0}>
                  {prettyJson(command.args) || '{}'}
                </pre>
              </div>
              <div className="command-detail-block">
                <span className="detail-label">Output</span>
                <pre className="code-block" tabIndex={0}>
                  {command.output?.trim() ? command.output : 'No output was recorded.'}
                </pre>
              </div>
              {command.error?.trim() && (
                <div className="command-detail-block">
                  <span className="detail-label">Error</span>
                  <pre className="code-block code-block-error" tabIndex={0}>
                    {command.error}
                  </pre>
                </div>
              )}
              {command.result !== undefined && command.result !== null && (
                <div className="command-detail-block">
                  <span className="detail-label">Structured result</span>
                  <pre className="code-block" tabIndex={0}>
                    {prettyJson(command.result)}
                  </pre>
                </div>
              )}
              <div className="command-detail-meta">
                <span>
                  Command ID <code className="mono">{command.id}</code>
                </span>
                {command.operatorEmail && (
                  <span>
                    Operator <code className="mono">{command.operatorEmail}</code>
                  </span>
                )}
                {command.sentAt && <span>Sent {formatDate(command.sentAt)}</span>}
                {command.completedAt && <span>Completed {formatDate(command.completedAt)}</span>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
