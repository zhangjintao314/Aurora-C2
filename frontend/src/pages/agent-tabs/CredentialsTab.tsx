import { useState } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import type { CredGatherData } from '../../types';
import { Icon } from '../../components/Icon';
import { Button, Callout, CopyButton, EmptyState, ErrorBanner } from '../../components/ui';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

export function CredentialsTab({ agent, canOperate }: AgentTabProps) {
  const [result, setResult] = useState<CredGatherData | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const { run, pending, error } = useRpc(agent.id);

  async function gather() {
    if (!canOperate || pending) return;
    setCommandError(null);
    const response = await run<CredGatherData>('cred.gather', {}, 90_000);
    if (!response) return;
    if (!response.ok) {
      setCommandError(rpcFailureMessage(response) ?? 'Credential collection failed.');
      return;
    }
    setResult({
      credentials: response.data?.credentials ?? [],
      warnings: response.data?.warnings ?? [],
    });
    setRevealed(new Set());
  }

  function toggleReveal(index: number) {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Credentials" description="Collect stored credentials from the agent and review them without leaving the console." />
        <ReadOnlyNotice>Collecting credentials requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const failure = commandError ?? error;
  const credentials = result?.credentials ?? [];
  const warnings = result?.warnings ?? [];

  return (
    <>
      <TabHeader
        title="Credentials"
        description="Collect stored credentials from the agent and review them without leaving the console."
        actions={
          <Button variant="primary" loading={pending} onClick={() => void gather()}>
            {pending ? 'Gathering…' : result ? 'Gather again' : 'Gather credentials'}
          </Button>
        }
      />

      <Callout tone="warning" title="Sensitive data">
        Passwords are hidden until revealed. Treat collected credentials as sensitive and reveal them only when needed.
      </Callout>

      {failure && <ErrorBanner message={failure} />}

      {warnings.length > 0 && (
        <Callout tone="warning" title="Collection warnings">
          <ul className="plain-list">
            {warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </Callout>
      )}

      {!result && pending && (
        <section className="card">
          <EmptyState
            title="Collecting credentials"
            message="The agent is searching its configured credential stores. This can take a moment."
          />
        </section>
      )}

      {!result && !pending && (
        <section className="card">
          <EmptyState
            title="No credential results yet"
            message="Run a collection to inspect credentials stored on the agent."
            action={
              <Button variant="primary" onClick={() => void gather()}>
                Gather credentials
              </Button>
            }
          />
        </section>
      )}

      {result && (
        <section className="card table-card credentials-card">
          <div className="card-header">
            <div>
              <h3>Collected credentials</h3>
              <p className="card-subtitle">
                {credentials.length} {credentials.length === 1 ? 'entry' : 'entries'} returned by the agent.
              </p>
            </div>
          </div>

          {credentials.length === 0 ? (
            <EmptyState title="No credentials found" message="The agent did not find any matching credentials in its configured stores." />
          ) : (
            <div className="table-wrap credentials-table-wrap">
              <table className="data-table compact credentials-table">
                <caption className="sr-only">Collected credentials</caption>
                <thead>
                  <tr>
                    <th scope="col">Source</th>
                    <th scope="col">URL / target</th>
                    <th scope="col">Username</th>
                    <th scope="col">Password</th>
                    <th scope="col">Extra</th>
                  </tr>
                </thead>
                <tbody>
                  {credentials.map((credential, index) => {
                    const isRevealed = revealed.has(index);
                    const password = credential.password ?? '';
                    return (
                      <tr key={`${credential.source}-${index}`}>
                        <td>{credential.source || '—'}</td>
                        <td>
                          <span className="truncate-cell" title={credential.url || undefined}>
                            {credential.url || '—'}
                          </span>
                        </td>
                        <td>
                          <span className="truncate-cell" title={credential.username || undefined}>
                            {credential.username || '—'}
                          </span>
                          {credential.username && (
                            <CopyButton
                              value={credential.username}
                              label="Copy"
                              title="Copy username"
                              variant="ghost"
                              size="sm"
                            />
                          )}
                        </td>
                        <td>
                          <div className="password-cell">
                            <span className="mono password-value">
                              {password ? (isRevealed ? password : '••••••••') : '—'}
                            </span>
                            {password && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => toggleReveal(index)}
                                  title={isRevealed ? 'Hide password' : 'Reveal password'}
                                  aria-pressed={isRevealed}
                                >
                                  <Icon name={isRevealed ? 'eyeOff' : 'eye'} size={14} />
                                  {isRevealed ? 'Hide' : 'Reveal'}
                                </Button>
                                <CopyButton
                                  value={password}
                                  label="Copy"
                                  title="Copy password"
                                  variant="ghost"
                                  size="sm"
                                />
                              </>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className="truncate-cell" title={credential.extra || undefined}>
                            {credential.extra || '—'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
