import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useOpsEvent } from '../ops';
import type { AgentsResponse, License } from '../types';
import { Icon } from '../components/Icon';
import {
  Button,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingPanel,
  PageHeader,
  Spinner,
} from '../components/ui';
import { errorMessage, formatDate, shortId } from '../utils';

const PAGE_SIZES = [10, 25, 50, 100];

export function AgentsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebouncedValue(searchInput, 300).trim();
  const [status, setStatus] = useState<'all' | 'online' | 'offline'>('all');
  const [licenseId, setLicenseId] = useState('');
  const [limit, setLimit] = useState(25);
  const [offset, setOffset] = useState(0);
  const [licenses, setLicenses] = useState<License[]>([]);
  const [data, setData] = useState<AgentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [licenseFilterAvailable, setLicenseFilterAvailable] = useState(true);

  const canOperate = user?.role !== 'viewer';

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .listAgents({
        status: status === 'all' ? undefined : status,
        search: debouncedSearch || undefined,
        licenseId: licenseId || undefined,
        limit,
        offset,
      })
      .then((result) => {
        if (!cancelled) setData(result);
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
  }, [debouncedSearch, status, licenseId, limit, offset, refreshCounter]);

  useEffect(() => {
    if (!canOperate) return;
    let cancelled = false;
    api
      .listLicenses()
      .then((result) => {
        if (!cancelled) setLicenses(result.items);
      })
      .catch(() => {
        if (!cancelled) setLicenseFilterAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canOperate]);

  // If agents disappear while we are on a later page, step back to the last
  // page that still contains results.
  useEffect(() => {
    if (!data || offset === 0 || offset < data.total) return;
    const lastPageStart = Math.max(0, Math.floor((Math.max(data.total, 1) - 1) / limit) * limit);
    setOffset(lastPageStart);
  }, [data, limit, offset]);

  useOpsEvent((event) => {
    if (event.type === 'agent.online' || event.type === 'agent.offline') {
      setRefreshCounter((current) => current + 1);
    }
  });

  function clearFilters() {
    setSearchInput('');
    setStatus('all');
    setLicenseId('');
    setOffset(0);
    setLimit(25);
  }

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const pageNumber = Math.floor(offset / limit) + 1;
  const hasPrevious = offset > 0;
  const hasNext = offset + limit < total;
  const hasFilters = Boolean(searchInput.trim() || status !== 'all' || licenseId);
  const showLicenseFilter = canOperate && licenseFilterAvailable && licenses.length > 0;

  return (
    <div className="page">
      <PageHeader
        title="Agents"
        description="Enrolled endpoints, their current presence and the licenses they are bound to."
        actions={
          <Button variant="secondary" onClick={() => setRefreshCounter((current) => current + 1)} loading={loading && Boolean(data)}>
            {!(loading && Boolean(data)) && <Icon name="refresh" size={15} />}
            Refresh
          </Button>
        }
      />

      <section className="card filter-card" aria-label="Agent filters">
        <div className="filter-grid">
          <Field label="Search" htmlFor="agents-search" className="filter-search">
            <input
              id="agents-search"
              className="input"
              type="search"
              placeholder="Hostname, user, IP or agent ID"
              value={searchInput}
              onChange={(event) => {
                setSearchInput(event.target.value);
                setOffset(0);
              }}
            />
          </Field>
          <Field label="Status" htmlFor="agents-status">
            <select
              id="agents-status"
              className="input select"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as 'all' | 'online' | 'offline');
                setOffset(0);
              }}
            >
              <option value="all">All statuses</option>
              <option value="online">Online</option>
              <option value="offline">Offline</option>
            </select>
          </Field>
          {showLicenseFilter && (
            <Field label="License" htmlFor="agents-license">
              <select
                id="agents-license"
                className="input select"
                value={licenseId}
                onChange={(event) => {
                  setLicenseId(event.target.value);
                  setOffset(0);
                }}
              >
                <option value="">All licenses</option>
                {licenses.map((license) => (
                  <option key={license.id} value={license.id}>
                    {license.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Rows per page" htmlFor="agents-limit">
            <select
              id="agents-limit"
              className="input select"
              value={limit}
              onChange={(event) => {
                setLimit(Number(event.target.value));
                setOffset(0);
              }}
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} rows
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="filter-footer">
          <span className="filter-count">
            {total === 0 ? 'No matching agents' : `${total} matching ${total === 1 ? 'agent' : 'agents'}`}
          </span>
          <span className="filter-footer-actions">
            {loading && data && (
              <span className="loading-inline" role="status">
                <Spinner size="sm" /> Updating…
              </span>
            )}
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </span>
        </div>
      </section>

      {!data && loading && <LoadingPanel label="Loading agents…" />}
      {!data && !loading && error && <ErrorBanner message={error} onRetry={() => setRefreshCounter((c) => c + 1)} />}

      {data && error && (
        <div className="inline-alert">
          <ErrorBanner message={error} onRetry={() => setRefreshCounter((c) => c + 1)} />
        </div>
      )}

      {data && (
        <section className="card table-card" aria-busy={loading}>
          {items.length === 0 ? (
            loading ? (
              <LoadingPanel label="Loading agents…" />
            ) : (
              <EmptyState
                title={hasFilters ? 'No agents match these filters' : 'No agents enrolled yet'}
                message={
                  hasFilters
                    ? 'Try a different search term, status or license.'
                    : 'Deploy an agent built with an active license and it will appear here after it checks in.'
                }
                action={
                  hasFilters ? (
                    <Button variant="secondary" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            )
          ) : (
            <div className="table-wrap">
              <table className="data-table agents-table">
                <caption className="sr-only">Enrolled agents</caption>
                <thead>
                  <tr>
                    <th scope="col">Status</th>
                    <th scope="col">Agent</th>
                    <th scope="col">User</th>
                    <th scope="col">IP address</th>
                    <th scope="col">License</th>
                    <th scope="col">Version</th>
                    <th scope="col">Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((agent) => (
                    <tr
                      key={agent.id}
                      className="clickable-row"
                      onClick={() => navigate(`/agents/${agent.id}`)}
                    >
                      <td>
                        <span className={`status-text ${agent.online ? 'online' : 'offline'}`}>
                          <span className="status-dot" aria-hidden="true" />
                          {agent.online ? 'Online' : 'Offline'}
                        </span>
                      </td>
                      <td>
                        <Link
                          to={`/agents/${agent.id}`}
                          className="agent-name-link"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <span className="primary-cell">{agent.hostname || agent.name || 'Unnamed agent'}</span>
                          <span className="secondary-cell">
                            {agent.name && agent.name !== agent.hostname ? agent.name : shortId(agent.id)}
                          </span>
                        </Link>
                      </td>
                      <td>{agent.username || '—'}</td>
                      <td className="mono">{agent.ip || '—'}</td>
                      <td>{agent.licenseName || '—'}</td>
                      <td className="nowrap" title={`${agent.os || 'unknown OS'} · ${agent.arch || 'unknown arch'}`}>
                        {agent.version || '—'}
                      </td>
                      <td className="nowrap">{formatDate(agent.lastSeen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {items.length > 0 && (
            <div className="pagination">
              <span className="pagination-summary">
                Showing {offset + 1}–{Math.min(offset + items.length, total)} of {total}
              </span>
              <div className="pagination-controls">
                <span className="pagination-page">
                  Page {pageNumber} of {pageCount}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasPrevious || loading}
                  onClick={() => setOffset(Math.max(0, offset - limit))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasNext || loading}
                  onClick={() => setOffset(offset + limit)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
