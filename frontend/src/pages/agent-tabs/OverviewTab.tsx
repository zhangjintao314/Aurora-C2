import { Icon } from '../../components/Icon';
import { CopyButton } from '../../components/ui';
import { formatDate, prettyJson } from '../../utils';
import { TabHeader } from './shared';
import type { AgentTabProps } from './shared';

export function OverviewTab({ agent }: AgentTabProps) {
  const rawInfo = prettyJson(agent.info);

  return (
    <>
      <TabHeader
        title="Overview"
        description="Enrollment details, platform identity and the capabilities the agent advertised at check-in."
        actions={<CopyButton value={agent.id} label="Copy agent ID" title="Copy agent ID" variant="secondary" />}
      />

      <div className="detail-grid">
        <section className="card detail-card">
          <div className="detail-card-head">
            <span className="detail-card-icon" aria-hidden="true">
              <Icon name="agents" size={18} />
            </span>
            <h3>Endpoint</h3>
          </div>
          <dl className="kv">
            <dt>Hostname</dt>
            <dd>{agent.hostname || '—'}</dd>
            <dt>Agent name</dt>
            <dd>{agent.name || '—'}</dd>
            <dt>User</dt>
            <dd>{agent.username || '—'}</dd>
            <dt>IP address</dt>
            <dd className="mono">{agent.ip || '—'}</dd>
            <dt>Process ID</dt>
            <dd className="mono">{agent.pid}</dd>
            <dt>Agent ID</dt>
            <dd className="mono wrap-anywhere">{agent.id}</dd>
          </dl>
        </section>

        <section className="card detail-card">
          <div className="detail-card-head">
            <span className="detail-card-icon" aria-hidden="true">
              <Icon name="licenses" size={18} />
            </span>
            <h3>License &amp; customer</h3>
          </div>
          <dl className="kv">
            <dt>License</dt>
            <dd>{agent.licenseName || '—'}</dd>
            <dt>License ID</dt>
            <dd className="mono wrap-anywhere">{agent.licenseId || '—'}</dd>
            <dt>Customer</dt>
            <dd>{agent.customerName || 'Unassigned'}</dd>
            <dt>Customer ID</dt>
            <dd className="mono wrap-anywhere">{agent.customerId || '—'}</dd>
            <dt>First seen</dt>
            <dd>{formatDate(agent.firstSeen)}</dd>
            <dt>Last seen</dt>
            <dd>{formatDate(agent.lastSeen)}</dd>
          </dl>
        </section>

        <section className="card detail-card">
          <div className="detail-card-head">
            <span className="detail-card-icon" aria-hidden="true">
              <Icon name="terminal" size={18} />
            </span>
            <h3>Platform</h3>
          </div>
          <dl className="kv">
            <dt>Operating system</dt>
            <dd>{agent.os || '—'}</dd>
            <dt>Architecture</dt>
            <dd>{agent.arch || '—'}</dd>
            <dt>Agent version</dt>
            <dd className="mono">{agent.version || '—'}</dd>
            <dt>Presence</dt>
            <dd>
              <span className={`status-text ${agent.online ? 'online' : 'offline'}`}>
                <span className="status-dot" aria-hidden="true" />
                {agent.online ? 'Online' : 'Offline'}
              </span>
            </dd>
          </dl>
        </section>

        <section className="card detail-card">
          <div className="detail-card-head">
            <span className="detail-card-icon" aria-hidden="true">
              <Icon name="dashboard" size={18} />
            </span>
            <h3>Capabilities</h3>
          </div>
          <div className="chip-list">
            {agent.capabilities.length === 0 ? (
              <p className="muted">The agent did not report any capabilities.</p>
            ) : (
              agent.capabilities.map((capability) => (
                <span key={capability} className="chip">
                  {capability}
                </span>
              ))
            )}
          </div>
        </section>

        <section className="card detail-card detail-raw">
          <div className="detail-card-head">
            <span className="detail-card-icon" aria-hidden="true">
              <Icon name="file" size={18} />
            </span>
            <h3>Raw info</h3>
          </div>
          <pre className="code-block" tabIndex={0}>
            {rawInfo || '{}'}
          </pre>
        </section>
      </div>
    </>
  );
}
