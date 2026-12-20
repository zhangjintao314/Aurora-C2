import { useState } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import type { EnvCheckData } from '../../types';
import { Badge, Button, Callout, ErrorBanner } from '../../components/ui';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

export function EnvironmentTab({ agent, canOperate }: AgentTabProps) {
  const [result, setResult] = useState<EnvCheckData | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const { run, pending, error } = useRpc(agent.id);

  async function checkEnvironment() {
    if (!canOperate || pending) return;
    setCommandError(null);
    const response = await run<EnvCheckData>('env.check', {}, 30_000);
    if (!response) return;
    if (!response.ok) {
      setCommandError(rpcFailureMessage(response) ?? 'Environment check failed.');
      return;
    }
    setResult({
      suspicious: Boolean(response.data?.suspicious),
      reasons: response.data?.reasons ?? [],
      manufacturer: response.data?.manufacturer,
      model: response.data?.model,
    });
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Environment" description="Inspect virtualization, analysis and sandbox indicators reported by the agent." />
        <ReadOnlyNotice>Running an environment check requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const failure = commandError ?? error;

  return (
    <>
      <TabHeader
        title="Environment"
        description="Inspect virtualization, analysis and sandbox indicators reported by the agent."
        actions={
          <Button variant="primary" loading={pending} onClick={() => void checkEnvironment()}>
            {pending ? 'Checking…' : result ? 'Check again' : 'Run check'}
          </Button>
        }
      />

      {failure && <ErrorBanner message={failure} />}

      {!result && !pending && (
        <Callout tone="info" title="No check has been run">
          Run the environment check to collect manufacturer, model and any suspicious indicators.
        </Callout>
      )}

      {result && (
        <>
          <Callout
            tone={result.suspicious ? 'warning' : 'success'}
            title={result.suspicious ? 'Suspicious environment detected' : 'No analysis indicators found'}
          >
            {result.suspicious
              ? 'The agent reported one or more indicators that may affect execution. Review the reasons below.'
              : 'The agent did not report any virtualization or analysis indicators.'}
          </Callout>

          <div className="detail-grid">
            <section className="card detail-card">
              <div className="detail-card-head">
                <span className="detail-card-icon" aria-hidden="true">
                  <Badge tone={result.suspicious ? 'warning' : 'success'}>{result.suspicious ? 'Suspicious' : 'Clean'}</Badge>
                </span>
                <h3>System identity</h3>
              </div>
              <dl className="kv">
                <dt>Manufacturer</dt>
                <dd>{result.manufacturer || '—'}</dd>
                <dt>Model</dt>
                <dd>{result.model || '—'}</dd>
                <dt>Suspicious</dt>
                <dd>{result.suspicious ? 'Yes' : 'No'}</dd>
              </dl>
            </section>

            <section className="card detail-card">
              <div className="detail-card-head">
                <span className="detail-card-icon" aria-hidden="true">
                  <Badge tone={result.reasons.length > 0 ? 'warning' : 'neutral'}>{result.reasons.length}</Badge>
                </span>
                <h3>Reasons</h3>
              </div>
              {result.reasons.length === 0 ? (
                <p className="muted">No reasons were reported.</p>
              ) : (
                <ul className="reason-list">
                  {result.reasons.map((reason, index) => (
                    <li key={`${index}-${reason}`}>{reason}</li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}
