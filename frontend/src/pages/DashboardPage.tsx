import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useOpsEvent } from '../ops';
import type { StatsResponse } from '../types';
import type { IconName } from '../components/Icon';
import { Icon } from '../components/Icon';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  LoadingPanel,
  PageHeader,
} from '../components/ui';
import { errorMessage, formatDate, shortId } from '../utils';

interface StatCardProps {
  label: string;
  value: number | string;
  hint: string;
  icon: IconName;
  highlight?: 'success' | 'accent' | 'neutral';
}

function StatCard({ label, value, hint, icon, highlight = 'neutral' }: StatCardProps) {
  return (
    <article className={`stat-card stat-${highlight}`}>
      <div className="stat-card-top">
        <span className="stat-label">{label}</span>
        <span className="stat-icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
      </div>
      <span className="stat-value">{value}</span>
      <span className="stat-hint">{hint}</span>
    </article>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const result = await api.stats();
      setData(result);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useOpsEvent((event) => {
    if (event.type === 'agent.online' || event.type === 'agent.offline' || event.type === 'artifact') {
      void load();
    }
  });

  const isOperator = user?.role !== 'viewer';
  const isAdmin = user?.role === 'admin';
  const isGlobalAdmin = isAdmin && !user?.customerId;

  const quickLinks: Array<{ to: string; label: string; description: string; icon: IconName }> = [
    { to: '/agents', label: 'Agents', description: 'Inspect online endpoints', icon: 'agents' },
  ];
  if (isOperator) {
    quickLinks.push(
      { to: '/builds', label: 'Builds', description: 'Generate agent binaries', icon: 'builds' },
      { to: '/licenses', label: 'Licenses', description: 'Manage enrollment keys', icon: 'licenses' },
    );
  }
  if (isAdmin) quickLinks.push({ to: '/users', label: 'Users', description: 'Roles and access', icon: 'users' });
  if (isGlobalAdmin) {
    quickLinks.push(
      { to: '/customers', label: 'Customers', description: 'Tenant records', icon: 'customers' },
      { to: '/audit', label: 'Audit log', description: 'Operator activity', icon: 'audit' },
    );
  }
  quickLinks.push({ to: '/account', label: 'Account', description: 'Password and session', icon: 'account' });

  const stats = data?.stats;
  const recentAgents = stats?.recentAgents ?? [];

  return (
    <div className="page dashboard-page">
      <PageHeader
        title="Dashboard"
        description="Fleet health, recent activity and quick access to the tools you use most."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={refreshing}>
            {!refreshing && <Icon name="refresh" size={15} />}
            Refresh
          </Button>
        }
      />

      {!data && loading && <LoadingPanel label="Loading fleet statistics…" />}

      {!data && !loading && error && (
        <ErrorBanner message={<>{error}</>} onRetry={() => void load(true)} />
      )}

      {data && stats && (
        <>
          {error && (
            <div className="inline-alert">
              <ErrorBanner message={`Could not refresh statistics: ${error}`} onRetry={() => void load()} />
            </div>
          )}

          <section className="stat-grid" aria-label="Fleet statistics">
            <StatCard
              label="Agents online"
              value={stats.agentsOnline}
              hint={`of ${stats.agentsTotal} enrolled`}
              icon="agents"
              highlight="success"
            />
            <StatCard
              label="Agents total"
              value={stats.agentsTotal}
              hint="all-time enrollments"
              icon="dashboard"
            />
            <StatCard
              label="Commands · 24h"
              value={stats.commands24h}
              hint="issued by operators"
              icon="terminal"
              highlight="accent"
            />
            <StatCard
              label="Active licenses"
              value={stats.licensesActive}
              hint="available for enrollment"
              icon="licenses"
              highlight="accent"
            />
            <StatCard label="Artifacts" value={stats.artifacts} hint="files and captures" icon="builds" />
            {isGlobalAdmin && (
              <StatCard label="Customers" value={stats.customers} hint="tenant records" icon="customers" />
            )}
          </section>

          <div className="dashboard-grid">
            <section className="card recent-agents-card">
              <div className="card-header">
                <div>
                  <h2>Recent agents</h2>
                  <p className="card-subtitle">The six endpoints seen most recently.</p>
                </div>
                <Link to="/agents" className="text-link">
                  View all
                  <Icon name="chevronRight" size={14} />
                </Link>
              </div>
              {recentAgents.length === 0 ? (
                <EmptyState
                  title="No agents enrolled yet"
                  message="Create a build with an active license and run it on an endpoint to see it here."
                  action={
                    isOperator ? (
                      <Link to="/builds" className="btn btn-primary btn-sm">
                        Go to builds
                      </Link>
                    ) : undefined
                  }
                />
              ) : (
                <div className="table-wrap">
                  <table className="data-table compact">
                    <caption className="sr-only">Recently seen agents</caption>
                    <thead>
                      <tr>
                        <th scope="col">Status</th>
                        <th scope="col">Agent</th>
                        <th scope="col">User</th>
                        <th scope="col">IP</th>
                        <th scope="col">License</th>
                        <th scope="col">Last seen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentAgents.map((agent) => (
                        <tr key={agent.id}>
                          <td>
                            <span className={`status-text ${agent.online ? 'online' : 'offline'}`}>
                              <span className="status-dot" aria-hidden="true" />
                              {agent.online ? 'Online' : 'Offline'}
                            </span>
                          </td>
                          <td>
                            <Link to={`/agents/${agent.id}`} className="agent-name-link">
                              <span className="primary-cell">{agent.hostname || agent.name}</span>
                              <span className="secondary-cell">{agent.name || shortId(agent.id)}</span>
                            </Link>
                          </td>
                          <td>{agent.username || '—'}</td>
                          <td className="mono">{agent.ip || '—'}</td>
                          <td>{agent.licenseName || '—'}</td>
                          <td className="nowrap">{formatDate(agent.lastSeen)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="dashboard-side">
              <section className="card template-card">
                <div className="card-header">
                  <div>
                    <h2>Agent template</h2>
                    <p className="card-subtitle">Required to generate agent builds.</p>
                  </div>
                  <Badge tone={data.templateAvailable ? 'success' : 'warning'}>
                    {data.templateAvailable ? 'Available' : 'Unavailable'}
                  </Badge>
                </div>
                <p className="template-copy">
                  {data.templateAvailable
                    ? 'A valid agent template is present on the server. Builds can be generated immediately.'
                    : 'The server does not currently have an agent template. Build creation will return unavailable until one is installed.'}
                </p>
                {isOperator && (
                  <Link to="/builds" className="btn btn-secondary btn-sm">
                    <Icon name="builds" size={15} />
                    Open builds
                  </Link>
                )}
              </section>

              <section className="card quick-links-card">
                <div className="card-header">
                  <div>
                    <h2>Quick links</h2>
                    <p className="card-subtitle">Jump into a workspace.</p>
                  </div>
                </div>
                <div className="quick-links">
                  {quickLinks.map((link) => (
                    <Link to={link.to} key={link.to} className="quick-link">
                      <span className="quick-link-icon" aria-hidden="true">
                        <Icon name={link.icon} size={17} />
                      </span>
                      <span>
                        <strong>{link.label}</strong>
                        <small>{link.description}</small>
                      </span>
                      <Icon name="chevronRight" size={14} />
                    </Link>
                  ))}
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
