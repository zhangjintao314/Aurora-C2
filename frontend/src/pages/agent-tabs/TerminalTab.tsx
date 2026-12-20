import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import type { RpcResponse, ShellExecData } from '../../types';
import { Badge, Button, ErrorBanner, Field } from '../../components/ui';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

const QUICK_COMMANDS = ['whoami', 'ipconfig', 'systeminfo'];

export function TerminalTab({ agent, canOperate }: AgentTabProps) {
  const [shell, setShell] = useState<'cmd' | 'powershell'>('powershell');
  const [command, setCommand] = useState('');
  const [result, setResult] = useState<RpcResponse<ShellExecData> | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const { run, pending, error, clearError } = useRpc(agent.id);
  const { toast } = useToast();

  async function execute(value?: string) {
    if (!canOperate || pending) return;
    const nextCommand = (value ?? command).trim();
    if (!nextCommand) {
      setValidationError('Enter a command to run.');
      return;
    }
    setValidationError(null);
    setResult(null);
    const response = await run<ShellExecData>(
      'shell.exec',
      { command: nextCommand, shell, timeoutSec: 120 },
      150_000,
    );
    if (!response) return;
    setResult(response);
    if (!response.ok) {
      toast({
        kind: 'error',
        title: 'Command failed',
        message: response.error?.trim() || 'The agent reported an error.',
      });
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void execute();
  }

  return (
    <>
      <TabHeader
        title="Terminal"
        description="Execute one command at a time in cmd.exe or PowerShell. Output is returned when the command exits."
      />

      {!canOperate && <ReadOnlyNotice>Running commands requires the operator role.</ReadOnlyNotice>}

      <section className="card terminal-command-card">
        <form onSubmit={handleSubmit}>
          <div className="terminal-controls">
            <Field label="Shell" htmlFor="terminal-shell" className="terminal-shell-field">
              <select
                id="terminal-shell"
                className="input select"
                value={shell}
                onChange={(event) => setShell(event.target.value as 'cmd' | 'powershell')}
                disabled={!canOperate || pending}
              >
                <option value="powershell">PowerShell</option>
                <option value="cmd">Command Prompt (cmd)</option>
              </select>
            </Field>
            <Field label="Command" htmlFor="terminal-command" className="terminal-command-field">
              <input
                id="terminal-command"
                className="input mono"
                type="text"
                placeholder={shell === 'powershell' ? 'Get-Process | Select-Object -First 10' : 'ipconfig /all'}
                value={command}
                onChange={(event) => {
                  setCommand(event.target.value);
                  if (validationError) setValidationError(null);
                }}
                disabled={!canOperate || pending}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <div className="terminal-run">
              <Button type="submit" variant="primary" loading={pending} disabled={!canOperate}>
                {pending ? 'Running…' : 'Run'}
              </Button>
            </div>
          </div>

          <div className="quick-commands">
            <span className="quick-commands-label">Quick commands</span>
            {QUICK_COMMANDS.map((quick) => (
              <Button
                key={quick}
                variant="secondary"
                size="sm"
                disabled={!canOperate || pending}
                onClick={() => {
                  setCommand(quick);
                  void execute(quick);
                }}
                title={`Run ${quick}`}
              >
                {quick}
              </Button>
            ))}
          </div>
        </form>
      </section>

      {(validationError || error) && <ErrorBanner message={validationError ?? error ?? ''} />}
      {result && !result.ok && <ErrorBanner message={rpcFailureMessage(result) ?? 'Command failed.'} />}

      <section className="card terminal-output-card">
        <div className="terminal-output-head">
          <div className="terminal-output-title">
            <h3>Output</h3>
            {pending && <span className="muted small">Waiting for the agent…</span>}
            {result && (
              <Badge tone={result.ok ? (result.data && result.data.exitCode !== 0 ? 'danger' : 'success') : 'danger'}>
                {result.data ? `Exit code ${result.data.exitCode}` : result.ok ? 'Completed' : 'Failed'}
              </Badge>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setResult(null);
              setValidationError(null);
              clearError();
            }}
            disabled={pending || (!result && !error && !validationError)}
          >
            Clear
          </Button>
        </div>
        <pre className="terminal-output" tabIndex={0} aria-label="Command output">
          {pending
            ? 'Running command…'
            : result
              ? result.output?.trim()
                ? result.output
                : result.ok
                  ? 'The command completed without producing output.'
                  : result.error?.trim() || 'The command failed.'
              : 'Run a command to see its output here.'}
        </pre>
      </section>
    </>
  );
}
