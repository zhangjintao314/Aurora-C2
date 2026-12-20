import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import { Button, Callout, ErrorBanner, Field } from '../../components/ui';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

type PersistMethod = 'run' | 'startup' | 'schtask' | 'watchdog';

const METHODS: Array<{ value: PersistMethod; title: string; description: string }> = [
  { value: 'run', title: 'Run key', description: 'HKCU Run entry that launches at user sign-in.' },
  { value: 'startup', title: 'Startup folder', description: 'Shortcut in the current user Startup folder.' },
  { value: 'schtask', title: 'Scheduled task', description: 'User-level scheduled task triggered at logon.' },
  {
    value: 'watchdog',
    title: 'Watchdog task',
    description: 'Minute-level scheduled task that relaunches the agent if it is not running.',
  },
];

export function PersistenceTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [method, setMethod] = useState<PersistMethod>('run');
  const [name, setName] = useState('');
  const [commandError, setCommandError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const { run, pending, error } = useRpc(agent.id);

  async function apply(action: 'install' | 'remove') {
    if (!canOperate || pending) return;
    setCommandError(null);
    setSuccess(null);
    const trimmedName = name.trim();
    const args = trimmedName ? { method, name: trimmedName } : { method };
    const response = await run(action === 'install' ? 'persist.install' : 'persist.remove', args, 30_000);
    if (!response) return;
    if (!response.ok) {
      setCommandError(rpcFailureMessage(response) ?? 'The persistence operation failed.');
      return;
    }
    const message =
      response.output?.trim() ||
      (action === 'install' ? `Persistence installed via ${method}.` : `Persistence removed via ${method}.`);
    setSuccess(message);
    toast({
      kind: 'success',
      title: action === 'install' ? 'Persistence installed' : 'Persistence removed',
      message: message,
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void apply('install');
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Persistence" description="Install or remove an autostart mechanism on the agent." />
        <ReadOnlyNotice>Installing or removing persistence requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const failure = commandError ?? error;

  return (
    <>
      <TabHeader
        title="Persistence"
        description="Install or remove an autostart mechanism on the agent using a user-level or system-level method."
      />

      <div className="split-panels persistence-layout">
        <section className="card">
          <div className="card-header">
            <div>
              <h3>Install or remove</h3>
              <p className="card-subtitle">Choose the mechanism and optionally provide an entry name.</p>
            </div>
          </div>
          <form className="form-stack" onSubmit={handleSubmit}>
            <Field label="Method" htmlFor="persistence-method">
              <select
                id="persistence-method"
                className="input select"
                value={method}
                onChange={(event) => {
                  setMethod(event.target.value as PersistMethod);
                  setSuccess(null);
                  if (commandError) setCommandError(null);
                }}
                disabled={pending}
              >
                {METHODS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.title} ({item.value})
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Name (optional)"
              htmlFor="persistence-name"
              hint="Leave blank to use the agent's default naming scheme."
            >
              <input
                id="persistence-name"
                className="input"
                type="text"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setSuccess(null);
                  if (commandError) setCommandError(null);
                }}
                placeholder="AuroraAgent"
                disabled={pending}
                spellCheck={false}
                autoComplete="off"
              />
            </Field>

            {failure && <ErrorBanner message={failure} />}
            {success && <Callout tone="success">{success}</Callout>}

            <div className="form-actions">
              <Button type="submit" variant="primary" loading={pending}>
                Install
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() => void apply('remove')}
                title="Remove the selected persistence mechanism"
              >
                Remove
              </Button>
            </div>
          </form>
        </section>

        <section className="card persistence-methods-card">
          <div className="card-header">
            <div>
              <h3>Mechanisms</h3>
              <p className="card-subtitle">Each method registers a different autostart path.</p>
            </div>
          </div>
          <ul className="method-list">
            {METHODS.map((item) => (
              <li key={item.value} className={item.value === method ? 'selected' : undefined}>
                <div>
                  <strong>{item.title}</strong>
                  <span className="mono small muted"> {item.value}</span>
                </div>
                <p>{item.description}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
