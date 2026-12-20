import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import type { ClipboardData } from '../../types';
import { Button, CopyButton, ErrorBanner, Field } from '../../components/ui';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

export function ClipboardTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [remoteText, setRemoteText] = useState('');
  const [fetched, setFetched] = useState(false);
  const [draft, setDraft] = useState('');
  const [getError, setGetError] = useState<string | null>(null);
  const [setError, setSetError] = useState<string | null>(null);
  const getRpc = useRpc(agent.id);
  const setRpc = useRpc(agent.id);

  async function readClipboard() {
    if (!canOperate || getRpc.pending) return;
    setGetError(null);
    const response = await getRpc.run<ClipboardData>('clipboard.get', {}, 30_000);
    if (!response) return;
    if (!response.ok) {
      setGetError(rpcFailureMessage(response) ?? 'Could not read the remote clipboard.');
      return;
    }
    setRemoteText(response.data?.text ?? '');
    setFetched(true);
  }

  async function handleSet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOperate || setRpc.pending) return;
    setSetError(null);
    const response = await setRpc.run('clipboard.set', { text: draft }, 30_000);
    if (!response) return;
    if (!response.ok) {
      setSetError(rpcFailureMessage(response) ?? 'Could not update the remote clipboard.');
      return;
    }
    toast({ kind: 'success', title: 'Clipboard updated', message: 'The remote clipboard now contains your text.' });
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Clipboard" description="Read or replace the clipboard text on the remote endpoint." />
        <ReadOnlyNotice>Reading or modifying the remote clipboard requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const readFailure = getError ?? getRpc.error;
  const writeFailure = setError ?? setRpc.error;

  return (
    <>
      <TabHeader title="Clipboard" description="Read or replace the clipboard text on the remote endpoint." />

      <div className="split-panels">
        <section className="card clipboard-card">
          <div className="card-header">
            <div>
              <h3>Remote clipboard</h3>
              <p className="card-subtitle">The current text on the agent's clipboard.</p>
            </div>
            <Button variant="primary" loading={getRpc.pending} onClick={() => void readClipboard()}>
              {getRpc.pending ? 'Reading…' : 'Get clipboard'}
            </Button>
          </div>
          {readFailure && <ErrorBanner message={readFailure} />}
          <Field label="Remote contents" htmlFor="clipboard-remote">
            <textarea
              id="clipboard-remote"
              className="input textarea clipboard-textarea"
              value={remoteText}
              readOnly
              placeholder={fetched ? 'The remote clipboard is empty.' : 'Select “Get clipboard” to read the current contents.'}
              spellCheck={false}
            />
          </Field>
          <div className="clipboard-footer">
            <span className="muted small">
              {fetched ? `${remoteText.length.toLocaleString()} characters` : 'Not loaded yet'}
            </span>
            <CopyButton value={remoteText} label="Copy locally" title="Copy the remote clipboard text to this workstation" disabled={!fetched || remoteText.length === 0} variant="secondary" />
          </div>
        </section>

        <section className="card clipboard-card">
          <div className="card-header">
            <div>
              <h3>Replace clipboard</h3>
              <p className="card-subtitle">The text below replaces the clipboard when you apply it.</p>
            </div>
          </div>
          <form className="clipboard-form" onSubmit={(event) => void handleSet(event)}>
            <Field label="New clipboard text" htmlFor="clipboard-draft">
              <textarea
                id="clipboard-draft"
                className="input textarea clipboard-textarea"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (setError) setSetError(null);
                }}
                placeholder="Paste or type the text to send to the agent."
                spellCheck={false}
                disabled={setRpc.pending}
              />
            </Field>
            {writeFailure && <ErrorBanner message={writeFailure} />}
            <div className="clipboard-footer">
              <span className="muted small">{draft.length.toLocaleString()} characters</span>
              <Button type="submit" variant="primary" loading={setRpc.pending}>
                {setRpc.pending ? 'Setting…' : 'Set clipboard'}
              </Button>
            </div>
          </form>
        </section>
      </div>
    </>
  );
}
