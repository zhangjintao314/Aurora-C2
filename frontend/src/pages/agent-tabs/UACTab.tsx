import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import { Button, Callout, ErrorBanner, Field } from '../../components/ui';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

const METHODS = [
  { value: 'fodhelper', label: 'fodhelper' },
  { value: 'computerdefaults', label: 'computerdefaults' },
];

export function UACTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [method, setMethod] = useState<'fodhelper' | 'computerdefaults'>('fodhelper');
  const [command, setCommand] = useState('');
  const [commandError, setCommandError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const { run, pending, error } = useRpc(agent.id);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOperate || pending) return;
    setCommandError(null);
    setSuccess(null);
    const nextCommand = command.trim();
    if (!nextCommand) {
      setCommandError('Enter the command to launch elevated.');
      return;
    }
    const response = await run('uac.bypass', { method, command: nextCommand }, 30_000);
    if (!response) return;
    if (!response.ok) {
      setCommandError(rpcFailureMessage(response) ?? 'The UAC bypass command failed.');
      return;
    }
    const message = response.output?.trim() || 'Elevated command launched.';
    setSuccess(message);
    toast({ kind: 'success', title: 'Command launched', message });
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader
          title="UAC"
          description="Launch a command elevated through an auto-elevating Windows binary."
        />
        <ReadOnlyNotice>Running an elevation command requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const failure = commandError ?? error;

  return (
    <>
      <TabHeader
        title="UAC"
        description="Launch a command elevated through an auto-elevating Windows binary."
      />

      <section className="card">
        <div className="card-header">
          <div>
            <h3>Elevation command</h3>
            <p className="card-subtitle">
              The selected method runs <span className="mono">command</span> in the context of the auto-elevating binary.
            </p>
          </div>
        </div>
        <form className="form-stack" onSubmit={(event) => void handleSubmit(event)}>
          <Field label="Method" htmlFor="uac-method">
            <select
              id="uac-method"
              className="input select"
              value={method}
              onChange={(event) => {
                setMethod(event.target.value as 'fodhelper' | 'computerdefaults');
                setSuccess(null);
                if (commandError) setCommandError(null);
              }}
              disabled={pending}
            >
              {METHODS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Command"
            htmlFor="uac-command"
            hint="The command line to execute with elevated privileges."
          >
            <input
              id="uac-command"
              className="input mono"
              type="text"
              value={command}
              onChange={(event) => {
                setCommand(event.target.value);
                setSuccess(null);
                if (commandError) setCommandError(null);
              }}
              placeholder="cmd.exe /c whoami"
              spellCheck={false}
              autoComplete="off"
              disabled={pending}
            />
          </Field>

          {failure && <ErrorBanner message={failure} />}
          {success && <Callout tone="success">{success}</Callout>}

          <div className="form-actions">
            <Button type="submit" variant="primary" loading={pending}>
              {pending ? 'Launching…' : 'Run elevated command'}
            </Button>
          </div>
        </form>
      </section>
    </>
  );
}
