import { useEffect, useState } from 'react';
import { api } from '../api';
import type { AuditLog } from '../types';
import type { BadgeTone } from '../components/ui';
import { Badge, Button, EmptyState, ErrorBanner, LoadingPanel, PageHeader } from '../components/ui';
import { Icon } from '../components/Icon';
import { errorMessage, formatDate, prettyJson } from '../utils';

const LIMIT_OPTIONS = [50, 100, 200, 500, 1000];

function actionTone(action: string): BadgeTone {
  if (action.includes('delete') || action.includes('revoke') || action.includes('clear') || action.includes('disconnect')) {
    return 'warning';
  }
  if (action.startsWith('auth.')) return 'info';
  if (action.startsWith('license.') || action.startsWith('build.')) return 'accent';
  return 'neutral';
}

export function AuditPage() {
  const [items, setItems] = useState<AuditLog[]>([]);
  const [limit, setLimit] = useState(200);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshCounter, setRefreshCounter] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .listAudit(limit)
      .then((result) => {
        if (!cancelled) setItems(result.items);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [limit, refreshCounter]);

  return (
    <div className="page audit-page">
      <PageHeader
        title="Audit log"
        description="Administrative and operator activity recorded by the control plane, newest first."
        actions={
          <>
            <div className="inline-control">
              <label htmlFor="audit-limit">Rows</label>
              <select
                id="audit-limit"
                className="input select"
                value={limit}
                onChange={(event) => setLimit(Number(event.target.value))}
              >
                {LIMIT_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <Button variant="secondary" onClick={() => setRefreshCounter((c) => c + 1)} loading={loading && items.length > 0}>
              {!(loading && items.length > 0) && <Icon name="refresh" size={15} />}
              Refresh
            </Button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => setRefreshCounter((c) => c + 1)} />}

      <section className="card table-card">
        <div className="card-header">
          <div>
            <h3>Recorded activity</h3>
            <p className="card-subtitle">
              Showing up to {limit} entries{items.length > 0 ? ` · ${items.length} loaded` : ''}.
            </p>
          </div>
        </div>

        {loading && items.length === 0 ? (
          <LoadingPanel label="Loading audit log…" />
        ) : items.length === 0 && !loading ? (
          <EmptyState title="No audit entries" message="Activity from operators and administrators will appear here." />
        ) : (
          <div className="table-wrap audit-table-wrap">
            <table className="data-table compact audit-table">
              <caption className="sr-only">Audit log entries</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Action</th>
                  <th scope="col">Target</th>
                  <th scope="col">IP</th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => (
                  <tr key={entry.id}>
                    <td className="nowrap">{formatDate(entry.createdAt)}</td>
                    <td>{entry.actorEmail || '—'}</td>
                    <td>
                      <Badge tone={actionTone(entry.action)}>{entry.action || '—'}</Badge>
                    </td>
                    <td>
                      <span className="audit-target mono" title={entry.target || undefined}>
                        {entry.target || '—'}
                      </span>
                    </td>
                    <td className="mono">{entry.ip || '—'}</td>
                    <td>
                      <details className="audit-details">
                        <summary>View JSON</summary>
                        <pre className="code-block" tabIndex={0}>
                          {prettyJson(entry.details)}
                        </pre>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
