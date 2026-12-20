import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { useToast } from '../../context/ToastContext';
import type { ProxyInfo } from '../../types';
import { Icon } from '../../components/Icon';
import { Badge, Button, Callout, CopyButton, EmptyState, ErrorBanner, Field, LoadingPanel } from '../../components/ui';
import { errorMessage } from '../../utils';
import { TabHeader } from './shared';
import type { AgentTabProps } from './shared';

const POLL_MS = 5000;

export function ProxyTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [proxy, setProxy] = useState<ProxyInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [action, setAction] = useState<'start' | 'stop' | 'forward' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [remoteHost, setRemoteHost] = useState('127.0.0.1');
  const [remotePort, setRemotePort] = useState('');
  const [localPort, setLocalPort] = useState('');

  const load = useCallback(
    async (initial = false) => {
      if (initial) setLoading(true);
      try {
        const response = await api.getProxy(agent.id);
        setProxy(response.proxy ?? null);
        setLoadError(null);
      } catch (error) {
        setLoadError(errorMessage(error));
      } finally {
        setLoading(false);
      }
    },
    [agent.id],
  );

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  async function startProxy() {
    if (!canOperate || action) return;
    setAction('start');
    setActionError(null);
    try {
      const response = await api.startProxy(agent.id);
      setProxy(response.proxy);
      setLoadError(null);
      toast({ kind: 'success', title: 'Reverse SOCKS5 proxy started', message: `${response.proxy.bind}:${response.proxy.port}` });
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setAction(null);
    }
  }

  async function startForward() {
    if (!canOperate || action) return;
    const host = remoteHost.trim();
    const rPort = Number(remotePort);
    const lPort = localPort.trim() === '' ? 0 : Number(localPort);
    if (!host) {
      setActionError('Enter a remote host to forward to.');
      return;
    }
    if (!Number.isInteger(rPort) || rPort < 1 || rPort > 65535) {
      setActionError('Remote port must be between 1 and 65535.');
      return;
    }
    if (!Number.isInteger(lPort) || lPort < 0 || lPort > 65535) {
      setActionError('Local port must be between 0 and 65535.');
      return;
    }
    setAction('forward');
    setActionError(null);
    try {
      const response = await api.startForward(agent.id, host, rPort, lPort);
      setProxy(response.proxy);
      setLoadError(null);
      toast({
        kind: 'success',
        title: 'TCP port forward started',
        message: `${response.proxy.bind}:${response.proxy.port} -> ${response.proxy.remoteHost}:${response.proxy.remotePort}`,
      });
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setAction(null);
    }
  }

  async function stopProxy() {
    if (!canOperate || action) return;
    const wasForward = proxy?.type === 'forward';
    setAction('stop');
    setActionError(null);
    try {
      await api.stopProxy(agent.id);
      setProxy(null);
      setLoadError(null);
      toast({
        kind: 'info',
        title: wasForward ? 'TCP port forward stopped' : 'Reverse SOCKS5 proxy stopped',
        message: 'The listener is no longer accepting clients.',
      });
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setAction(null);
    }
  }

  const isForward = proxy?.type === 'forward';
  const endpoint = proxy ? `${proxy.bind}:${proxy.port}` : '';

  return (
    <>
      <TabHeader
        title="Proxy"
        description="Expose a reverse SOCKS5 listener or a fixed TCP port forward that relays traffic through the agent."
      />

      {!canOperate && (
        <Callout tone="info" title="Operator access required">
          Listener status is visible to all roles, but starting and stopping a listener requires the operator role.
        </Callout>
      )}

      <Callout tone="info" title="How clients use it">
        Point a SOCKS5-capable client at the bind address and port below (no authentication), or start a TCP port
        forward to relay connections on the listener port to a fixed target reachable from the agent. Traffic is relayed
        through the agent's C2 connection and exits on the agent's network.
      </Callout>

      {actionError && <ErrorBanner message={actionError} />}
      {loadError && <ErrorBanner message={loadError} onRetry={() => void load()} />}

      <section className="card proxy-card" aria-busy={loading}>
        <div className="card-header">
          <div>
            <h3>{proxy ? (isForward ? 'TCP port forward' : 'Reverse SOCKS5 listener') : 'Tunnel listener'}</h3>
            <p className="card-subtitle">Status refreshes automatically every {POLL_MS / 1000} seconds.</p>
          </div>
          <Badge tone={proxy ? 'success' : 'neutral'}>{proxy ? 'Running' : 'Stopped'}</Badge>
        </div>

        {loading && !proxy ? (
          <LoadingPanel label="Checking listener status…" compact />
        ) : proxy ? (
          <>
            <div className="proxy-endpoint-row">
              <div className="proxy-endpoint">
                <span className="proxy-endpoint-label">{isForward ? 'Forward endpoint' : 'SOCKS5 endpoint'}</span>
                <code className="proxy-endpoint-value">{endpoint}</code>
              </div>
              <CopyButton
                value={endpoint}
                label="Copy endpoint"
                title={isForward ? 'Copy the forward endpoint' : 'Copy the SOCKS5 endpoint'}
                variant="secondary"
              />
            </div>
            <dl className="kv proxy-kv">
              <dt>Bind address</dt>
              <dd className="mono">{proxy.bind}</dd>
              <dt>Port</dt>
              <dd className="mono">{proxy.port}</dd>
              <dt>Protocol</dt>
              <dd>{isForward ? 'TCP forward' : 'SOCKS5'}</dd>
              {isForward && (
                <>
                  <dt>Remote target</dt>
                  <dd className="mono">
                    {proxy.remoteHost}:{proxy.remotePort}
                  </dd>
                </>
              )}
              <dt>Agent</dt>
              <dd className="mono wrap-anywhere">{proxy.agentId}</dd>
            </dl>
            {canOperate && (
              <div className="card-footer-actions">
                <Button
                  variant="danger"
                  loading={action === 'stop'}
                  disabled={action !== null && action !== 'stop'}
                  onClick={() => void stopProxy()}
                >
                  <Icon name="stop" size={14} />
                  {isForward ? 'Stop forward' : 'Stop proxy'}
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <EmptyState
              title="No listener is running"
              message={
                canOperate
                  ? 'Start a reverse SOCKS5 listener or configure a TCP port forward below.'
                  : 'An operator has not started a proxy or forward for this agent.'
              }
              action={
                canOperate ? (
                  <Button
                    variant="primary"
                    loading={action === 'start'}
                    disabled={action !== null && action !== 'start'}
                    onClick={() => void startProxy()}
                  >
                    <Icon name="play" size={14} />
                    Start SOCKS5 proxy
                  </Button>
                ) : undefined
              }
            />
            {canOperate && (
              <div className="proxy-forward-form">
                <h4>TCP port forward</h4>
                <p className="muted small">
                  Connections to the listener port are dialed by the agent at the remote target below.
                </p>
                <div className="form-grid">
                  <Field label="Remote host" htmlFor="forward-host">
                    <input
                      id="forward-host"
                      className="input mono"
                      type="text"
                      value={remoteHost}
                      onChange={(event) => {
                        setRemoteHost(event.target.value);
                        if (actionError) setActionError(null);
                      }}
                      placeholder="10.0.0.20"
                      spellCheck={false}
                      disabled={action !== null}
                    />
                  </Field>
                  <Field label="Remote port" htmlFor="forward-port">
                    <input
                      id="forward-port"
                      className="input"
                      type="number"
                      min={1}
                      max={65535}
                      value={remotePort}
                      onChange={(event) => {
                        setRemotePort(event.target.value);
                        if (actionError) setActionError(null);
                      }}
                      placeholder="445"
                      disabled={action !== null}
                    />
                  </Field>
                  <Field
                    label="Local port (optional)"
                    htmlFor="forward-local-port"
                    hint="Leave empty or 0 to let the server choose a free port."
                  >
                    <input
                      id="forward-local-port"
                      className="input"
                      type="number"
                      min={0}
                      max={65535}
                      value={localPort}
                      onChange={(event) => {
                        setLocalPort(event.target.value);
                        if (actionError) setActionError(null);
                      }}
                      placeholder="Automatic"
                      disabled={action !== null}
                    />
                  </Field>
                </div>
                <div className="form-actions">
                  <Button
                    type="button"
                    variant="primary"
                    loading={action === 'forward'}
                    disabled={action !== null && action !== 'forward'}
                    onClick={() => void startForward()}
                  >
                    <Icon name="play" size={14} />
                    Start forward
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}
