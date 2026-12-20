import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useOpsEvent } from '../ops';
import type { Agent } from '../types';
import { Icon } from '../components/Icon';
import {
  Badge,
  Button,
  Callout,
  ConfirmDialog,
  CopyButton,
  ErrorBanner,
  LoadingPanel,
} from '../components/ui';
import { cx, errorMessage, formatDate } from '../utils';
import type { AgentTabProps } from './agent-tabs/shared';
import { OverviewTab } from './agent-tabs/OverviewTab';
import { TerminalTab } from './agent-tabs/TerminalTab';
import { FilesTab } from './agent-tabs/FilesTab';
import { DesktopTab } from './agent-tabs/DesktopTab';
import { ScreenTab } from './agent-tabs/ScreenTab';
import { ProcessesTab } from './agent-tabs/ProcessesTab';
import { KeyloggerTab } from './agent-tabs/KeyloggerTab';
import { ClipboardTab } from './agent-tabs/ClipboardTab';
import { CredentialsTab } from './agent-tabs/CredentialsTab';
import { ProxyTab } from './agent-tabs/ProxyTab';
import { PersistenceTab } from './agent-tabs/PersistenceTab';
import { InjectionTab } from './agent-tabs/InjectionTab';
import { UACTab } from './agent-tabs/UACTab';
import { AudioTab } from './agent-tabs/AudioTab';
import { WebcamTab } from './agent-tabs/WebcamTab';
import { EnvironmentTab } from './agent-tabs/EnvironmentTab';
import { CommandsTab } from './agent-tabs/CommandsTab';
import { LifecycleTab } from './agent-tabs/LifecycleTab';

const TAB_KEYS = [
  'overview',
  'terminal',
  'files',
  'desktop',
  'screen',
  'processes',
  'keylogger',
  'clipboard',
  'credentials',
  'proxy',
  'persistence',
  'injection',
  'uac',
  'audio',
  'webcam',
  'environment',
  'commands',
  'lifecycle',
] as const;

type TabKey = (typeof TAB_KEYS)[number];

const TABS: Record<TabKey, { label: string; component: ComponentType<AgentTabProps> }> = {
  overview: { label: 'Overview', component: OverviewTab },
  terminal: { label: 'Terminal', component: TerminalTab },
  files: { label: 'Files', component: FilesTab },
  desktop: { label: 'Desktop', component: DesktopTab },
  screen: { label: 'Screen', component: ScreenTab },
  processes: { label: 'Processes', component: ProcessesTab },
  keylogger: { label: 'Keylogger', component: KeyloggerTab },
  clipboard: { label: 'Clipboard', component: ClipboardTab },
  credentials: { label: 'Credentials', component: CredentialsTab },
  proxy: { label: 'Proxy', component: ProxyTab },
  persistence: { label: 'Persistence', component: PersistenceTab },
  injection: { label: 'Injection', component: InjectionTab },
  uac: { label: 'UAC', component: UACTab },
  audio: { label: 'Audio', component: AudioTab },
  webcam: { label: 'Webcam', component: WebcamTab },
  environment: { label: 'Environment', component: EnvironmentTab },
  commands: { label: 'Commands', component: CommandsTab },
  lifecycle: { label: 'Lifecycle', component: LifecycleTab },
};

function isTabKey(value: string | null): value is TabKey {
  return value !== null && (TAB_KEYS as readonly string[]).includes(value);
}

export function AgentDetailPage() {
  const { agentId } = useParams<{ agentId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [agent, setAgent] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [disconnectPending, setDisconnectPending] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const loadSeq = useRef(0);

  const canOperate = user?.role !== 'viewer';
  const canDelete = user?.role === 'admin';
  const tabParam = searchParams.get('tab');
  const activeTab: TabKey = isTabKey(tabParam) ? tabParam : 'overview';

  const load = useCallback(async () => {
    if (!agentId) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    // Do not keep showing (or act on) a previously selected agent while the
    // route changes; only ignore the response if a newer request superseded it.
    setAgent(null);
    try {
      const result = await api.getAgent(agentId);
      if (seq !== loadSeq.current) return;
      setAgent(result.agent);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setError(errorMessage(err));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    void load();
  }, [load]);

  useOpsEvent((event) => {
    if (!agentId) return;
    if (event.type === 'agent.online' && event.agent.id === agentId) {
      setAgent(event.agent);
      return;
    }
    if (event.type === 'agent.offline' && event.agentId === agentId) {
      setAgent((current) =>
        current ? { ...current, online: false, lastSeen: new Date().toISOString() } : current,
      );
    }
  });

  function selectTab(key: TabKey) {
    const next = new URLSearchParams(searchParams);
    if (key === 'overview') next.delete('tab');
    else next.set('tab', key);
    setSearchParams(next, { replace: true });
  }

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const currentIndex = TAB_KEYS.indexOf(activeTab);
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % TAB_KEYS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + TAB_KEYS.length) % TAB_KEYS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TAB_KEYS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextKey = TAB_KEYS[nextIndex];
    selectTab(nextKey);
    window.setTimeout(() => document.getElementById(`agent-tab-${nextKey}`)?.focus(), 0);
  }

  async function disconnect() {
    if (!agent || agent.id !== agentId || disconnectPending || !canOperate) return;
    setDisconnectPending(true);
    try {
      await api.disconnectAgent(agent.id);
      toast({
        kind: 'info',
        title: 'Disconnect requested',
        message: 'The live agent connection was closed. The agent will reconnect automatically.',
      });
    } catch (err) {
      toast({ kind: 'error', title: 'Disconnect failed', message: errorMessage(err) });
    } finally {
      setDisconnectPending(false);
    }
  }

  async function confirmDelete() {
    if (!agent || agent.id !== agentId || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await api.deleteAgent(agent.id);
      toast({ kind: 'success', title: 'Agent deleted', message: agent.hostname || agent.name || agent.id });
      navigate('/agents', { replace: true });
    } catch (err) {
      setDeleteError(errorMessage(err));
      setDeletePending(false);
    }
  }

  if (!agentId) {
    return (
      <div className="page">
        <ErrorBanner message="No agent was selected." />
        <Link to="/agents" className="btn btn-secondary">
          Back to agents
        </Link>
      </div>
    );
  }

  if (loading && !agent) {
    return (
      <div className="page">
        <Link to="/agents" className="back-link">
          <Icon name="chevronRight" size={14} className="back-chevron" />
          Back to agents
        </Link>
        <LoadingPanel label="Loading agent details…" />
      </div>
    );
  }

  if (!agent) {
    return (
      <div className="page">
        <Link to="/agents" className="back-link">
          <Icon name="chevronRight" size={14} className="back-chevron" />
          Back to agents
        </Link>
        <ErrorBanner message={error ?? 'The agent could not be loaded.'} onRetry={() => void load()} />
      </div>
    );
  }

  const ActiveTab = TABS[activeTab].component;

  return (
    <div className="page agent-detail-page">
      <Link to="/agents" className="back-link">
        <Icon name="chevronRight" size={14} className="back-chevron" />
        Back to agents
      </Link>

      <header className="agent-header card">
        <div className="agent-header-main">
          <div className="agent-identity">
            <div className="agent-title-line">
              <h1>{agent.hostname || agent.name || 'Unnamed agent'}</h1>
              <Badge tone={agent.online ? 'success' : 'neutral'}>
                <span className={`badge-dot ${agent.online ? 'online' : 'offline'}`} aria-hidden="true" />
                {agent.online ? 'Online' : 'Offline'}
              </Badge>
            </div>
            <p className="agent-subtitle">
              {agent.name || 'Unnamed agent'} · {agent.os || 'unknown OS'} / {agent.arch || 'unknown arch'} ·{' '}
              <span className="mono">{agent.version || 'unknown version'}</span>
            </p>
            <dl className="agent-meta">
              <div>
                <dt>User</dt>
                <dd>{agent.username || '—'}</dd>
              </div>
              <div>
                <dt>IP address</dt>
                <dd className="mono">{agent.ip || '—'}</dd>
              </div>
              <div>
                <dt>License</dt>
                <dd>{agent.licenseName || '—'}</dd>
              </div>
              <div>
                <dt>Agent ID</dt>
                <dd className="agent-id-value">
                  <span className="mono wrap-anywhere">{agent.id}</span>
                  <CopyButton value={agent.id} label="Copy" title="Copy agent ID" variant="ghost" size="sm" />
                </dd>
              </div>
            </dl>
            <p className="agent-seen">
              First seen {formatDate(agent.firstSeen)} · Last seen {formatDate(agent.lastSeen)}
            </p>
          </div>

          {(canOperate || canDelete) && (
            <div className="agent-header-actions">
              {canOperate && (
                <Button
                  variant="secondary"
                  loading={disconnectPending}
                  disabled={!agent.online || disconnectPending}
                  onClick={() => void disconnect()}
                  title={!agent.online ? 'The agent is already offline' : 'Close the live agent connection'}
                >
                  Disconnect
                </Button>
              )}
              {canDelete && (
                <Button
                  variant="danger"
                  onClick={() => {
                    setDeleteError(null);
                    setDeleteOpen(true);
                  }}
                  title="Permanently remove this agent record"
                >
                  <Icon name="trash" size={15} />
                  Delete
                </Button>
              )}
            </div>
          )}
        </div>

        {!agent.online && (
          <Callout tone="warning" title="Agent offline">
            Commands, file operations and live sessions require an active connection. The agent will appear online when it
            reconnects.
          </Callout>
        )}
      </header>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="agent-tabs" role="tablist" aria-label="Agent tools" onKeyDown={handleTabKeyDown}>
        {TAB_KEYS.map((key) => (
          <button
            key={key}
            id={`agent-tab-${key}`}
            type="button"
            role="tab"
            className={cx('agent-tab', activeTab === key && 'active')}
            aria-selected={activeTab === key}
            aria-controls={`agent-panel-${key}`}
            tabIndex={activeTab === key ? 0 : -1}
            onClick={() => selectTab(key)}
          >
            {TABS[key].label}
          </button>
        ))}
      </div>

      <section
        className="tab-panel"
        role="tabpanel"
        id={`agent-panel-${activeTab}`}
        aria-labelledby={`agent-tab-${activeTab}`}
        tabIndex={0}
      >
        <ActiveTab key={`${agent.id}-${activeTab}`} agent={agent} canOperate={canOperate} />
      </section>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete agent"
        message={
          <>
            Permanently delete <strong>{agent.hostname || agent.name || 'this agent'}</strong> and its history? The live
            connection will be closed immediately. This cannot be undone.
          </>
        }
        confirmLabel="Delete agent"
        pending={deletePending}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deletePending) {
            setDeleteOpen(false);
            setDeleteError(null);
          }
        }}
      />
    </div>
  );
}
