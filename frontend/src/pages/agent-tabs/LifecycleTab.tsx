import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import { Button, Callout, ConfirmDialog, ErrorBanner, Field } from '../../components/ui';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

type ConfirmAction = 'exit' | 'uninstall';

export function LifecycleTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const { run, pending, error, clearError } = useRpc(agent.id);
  const [updateUrl, setUpdateUrl] = useState('');
  const [updateSha, setUpdateSha] = useState('');
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Lifecycle" description="Update, exit or uninstall the agent process." />
        <ReadOnlyNotice>Updating, exiting or uninstalling the agent requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setUpdateError(null);
    setUpdateNotice(null);
    const url = updateUrl.trim();
    const sha = updateSha.trim();
    if (!url) {
      setUpdateError('Enter the URL of the replacement executable.');
      return;
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('unsupported scheme');
      }
    } catch {
      setUpdateError('Enter an http(s) URL for the replacement executable.');
      return;
    }
    if (!/^[0-9a-fA-F]{64}$/.test(sha)) {
      setUpdateError('Enter the SHA-256 digest as 64 hexadecimal characters.');
      return;
    }
    const response = await run('agent.update', { url, sha256: sha.toLowerCase() }, 120_000);
    if (!response) return;
    if (!response.ok) {
      setUpdateError(rpcFailureMessage(response) ?? 'The agent rejected the update.');
      return;
    }
    setUpdateNotice(
      response.output?.trim() || 'Update scheduled. The agent will exit and restart with the new binary.',
    );
    setUpdateUrl('');
    setUpdateSha('');
    toast({ kind: 'success', title: 'Update scheduled', message: 'The agent will restart shortly.' });
  }

  async function handleConfirm() {
    if (!confirm || pending) return;
    const action = confirm;
    setDialogError(null);
    const response = await run(action === 'exit' ? 'agent.exit' : 'agent.uninstall', {}, 30_000);
    if (!response) return;
    if (!response.ok) {
      setDialogError(rpcFailureMessage(response) ?? 'The agent rejected the command.');
      return;
    }
    setConfirm(null);
    toast({
      kind: 'success',
      title: action === 'exit' ? 'Exit requested' : 'Uninstall requested',
      message:
        action === 'exit'
          ? 'The agent process will terminate.'
          : 'The agent will remove known persistence, schedule self-deletion and exit.',
    });
  }

  function openConfirm(action: ConfirmAction) {
    if (pending) return;
    clearError();
    setDialogError(null);
    setConfirm(action);
  }

  function closeConfirm() {
    if (pending) return;
    setConfirm(null);
    setDialogError(null);
    clearError();
  }

  const pageError = updateError ?? error;

  return (
    <>
      <TabHeader
        title="Lifecycle"
        description="Update the agent binary, terminate the process or uninstall the agent."
      />

      <Callout tone="info" title="Operator-initiated lifecycle">
        The agent must be online for these actions. Updating requires a URL reachable from the target and the exact
        SHA-256 of the replacement file. The agent exits after staging the replacement.
      </Callout>

      {pageError && <ErrorBanner message={pageError} />}

      <div className="split-panels">
        <section className="card">
          <div className="card-header">
            <div>
              <h3>Update agent binary</h3>
              <p className="card-subtitle">Download, verify and apply a replacement executable.</p>
            </div>
          </div>
          <form className="form-stack" onSubmit={(event) => void handleUpdate(event)}>
            <Field label="Replacement URL" htmlFor="lifecycle-update-url">
              <input
                id="lifecycle-update-url"
                className="input mono"
                type="url"
                value={updateUrl}
                onChange={(event) => {
                  setUpdateUrl(event.target.value);
                  if (updateError) setUpdateError(null);
                }}
                placeholder="https://files.example.com/agent.exe"
                spellCheck={false}
                disabled={pending}
              />
            </Field>
            <Field
              label="SHA-256"
              htmlFor="lifecycle-update-sha"
              hint="64 hexadecimal characters of the replacement file."
            >
              <input
                id="lifecycle-update-sha"
                className="input mono"
                type="text"
                value={updateSha}
                onChange={(event) => {
                  setUpdateSha(event.target.value);
                  if (updateError) setUpdateError(null);
                }}
                placeholder="e3b0c44298fc1c149afbf4c8996fb924..."
                spellCheck={false}
                autoComplete="off"
                disabled={pending}
              />
            </Field>
            {updateNotice && <Callout tone="success">{updateNotice}</Callout>}
            <div className="form-actions">
              <Button type="submit" variant="primary" loading={pending}>
                Schedule update
              </Button>
            </div>
          </form>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h3>Process control</h3>
              <p className="card-subtitle">Destructive actions for the running agent.</p>
            </div>
          </div>
          <div className="form-stack">
            <div>
              <Button variant="secondary" onClick={() => openConfirm('exit')} disabled={pending}>
                Exit agent process
              </Button>
              <p className="muted small">
                The process stops. Persistence, if installed, may start it again later.
              </p>
            </div>
            <div>
              <Button variant="danger" onClick={() => openConfirm('uninstall')} disabled={pending}>
                Uninstall agent
              </Button>
              <p className="muted small">
                Removes known persistence mechanisms, schedules self-deletion and exits.
              </p>
            </div>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirm === 'exit'}
        title="Exit agent process"
        message="Terminate the running agent process now? If persistence is installed, the agent may start again later."
        confirmLabel="Exit process"
        pending={pending}
        error={dialogError ?? error}
        onConfirm={() => void handleConfirm()}
        onCancel={closeConfirm}
      />
      <ConfirmDialog
        open={confirm === 'uninstall'}
        title="Uninstall agent"
        message="Remove known persistence mechanisms, schedule self-deletion and exit? The agent will need to be deployed again."
        confirmLabel="Uninstall"
        pending={pending}
        error={dialogError ?? error}
        onConfirm={() => void handleConfirm()}
        onCancel={closeConfirm}
      />
    </>
  );
}
