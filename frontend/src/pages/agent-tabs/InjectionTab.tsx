import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import { decodeShellcode } from '../../lib/shellcode';
import type { DecodedShellcode } from '../../lib/shellcode';
import { Button, Callout, ErrorBanner, Field } from '../../components/ui';
import { errorMessage, parseNonNegativeInt } from '../../utils';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

const MAX_PID = 2_147_483_647;

function parsePid(value: string): number | null {
  const parsed = parseNonNegativeInt(value);
  return parsed !== null && parsed <= MAX_PID ? parsed : null;
}

interface ParsedShellcode {
  decoded: DecodedShellcode | null;
  error: string | null;
}

export function InjectionTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [shellcode, setShellcode] = useState('');
  const [targetPid, setTargetPid] = useState('0');
  const [dllPid, setDllPid] = useState('0');
  const [dllPath, setDllPath] = useState('');
  const [shellcodeError, setShellcodeError] = useState<string | null>(null);
  const [shellcodeSuccess, setShellcodeSuccess] = useState<string | null>(null);
  const [dllError, setDllError] = useState<string | null>(null);
  const [dllSuccess, setDllSuccess] = useState<string | null>(null);
  const shellcodeRpc = useRpc(agent.id);
  const dllRpc = useRpc(agent.id);

  const parsed = useMemo<ParsedShellcode>(() => {
    if (!shellcode.trim()) return { decoded: null, error: null };
    try {
      return { decoded: decodeShellcode(shellcode), error: null };
    } catch (error) {
      return { decoded: null, error: errorMessage(error) };
    }
  }, [shellcode]);

  async function runShellcode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOperate || shellcodeRpc.pending) return;
    setShellcodeError(null);
    setShellcodeSuccess(null);
    if (!parsed.decoded) {
      setShellcodeError(parsed.error ?? 'Enter base64 or hex shellcode.');
      return;
    }
    const pid = parsePid(targetPid);
    if (pid === null) {
      setShellcodeError('Target PID must be a non-negative integer. Use 0 for the agent process itself.');
      return;
    }
    const response = await shellcodeRpc.run(
      'inject.shellcode',
      { pid, data: parsed.decoded.base64 },
      60_000,
    );
    if (!response) return;
    if (!response.ok) {
      setShellcodeError(rpcFailureMessage(response) ?? 'Shellcode injection failed.');
      return;
    }
    const message = response.output?.trim() || 'Shellcode injection completed.';
    setShellcodeSuccess(message);
    toast({ kind: 'success', title: 'Shellcode executed', message });
  }

  async function runDll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOperate || dllRpc.pending) return;
    setDllError(null);
    setDllSuccess(null);
    const pid = parsePid(dllPid);
    if (pid === null) {
      setDllError('Target PID must be a non-negative integer. Use 0 for the agent process itself.');
      return;
    }
    const path = dllPath.trim();
    if (!path) {
      setDllError('Enter the full path of the DLL on the agent.');
      return;
    }
    const response = await dllRpc.run('inject.dll', { pid, path }, 30_000);
    if (!response) return;
    if (!response.ok) {
      setDllError(rpcFailureMessage(response) ?? 'DLL injection failed.');
      return;
    }
    const message = response.output?.trim() || 'DLL injection completed.';
    setDllSuccess(message);
    toast({ kind: 'success', title: 'DLL injected', message });
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Injection" description="Run shellcode or load a DLL inside a target process on the agent." />
        <ReadOnlyNotice>Shellcode and DLL injection require the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const shellcodeFailure = shellcodeError ?? shellcodeRpc.error;
  const dllFailure = dllError ?? dllRpc.error;

  return (
    <>
      <TabHeader
        title="Injection"
        description="Run shellcode or load a DLL inside a target process on the agent."
      />

      <section className="card injection-card">
        <div className="card-header">
          <div>
            <h3>Shellcode injection</h3>
            <p className="card-subtitle">Accepts hexadecimal or base64 payloads. The agent always receives base64.</p>
          </div>
        </div>
        <form className="form-stack" onSubmit={(event) => void runShellcode(event)}>
          <Field
            label="Shellcode"
            htmlFor="shellcode-input"
            hint="Hex may include 0x or \x prefixes, commas and whitespace. All-hex character sets are interpreted as hex."
            error={shellcode.trim() ? parsed.error : null}
          >
            <textarea
              id="shellcode-input"
              className="input textarea mono injection-textarea"
              value={shellcode}
              onChange={(event) => {
                setShellcode(event.target.value);
                setShellcodeError(null);
                setShellcodeSuccess(null);
              }}
              placeholder="fc 48 83 e4 f0 ...  (or base64)"
              rows={7}
              spellCheck={false}
              disabled={shellcodeRpc.pending}
            />
          </Field>
          <div className="inline-status">
            {parsed.decoded && (
              <Callout tone={parsed.decoded.byteLength > 0 ? 'info' : 'warning'}>
                Detected {parsed.decoded.encoding} · {parsed.decoded.byteLength.toLocaleString()} bytes → base64 encoded for
                transport.
              </Callout>
            )}
          </div>
          <div className="injection-target-row">
            <Field
              label="Target PID"
              htmlFor="shellcode-pid"
              hint="Use 0 to target the current agent process."
              className="pid-field"
            >
              <input
                id="shellcode-pid"
                className="input mono"
                type="number"
                min={0}
                step={1}
                value={targetPid}
                onChange={(event) => {
                  setTargetPid(event.target.value);
                  setShellcodeError(null);
                  setShellcodeSuccess(null);
                }}
                disabled={shellcodeRpc.pending}
              />
            </Field>
            <div className="injection-submit">
              <Button type="submit" variant="primary" loading={shellcodeRpc.pending}>
                {shellcodeRpc.pending ? 'Running…' : 'Run shellcode'}
              </Button>
            </div>
          </div>
          {shellcodeFailure && <ErrorBanner message={shellcodeFailure} />}
          {shellcodeSuccess && <Callout tone="success">{shellcodeSuccess}</Callout>}
        </form>
      </section>

      <section className="card injection-card">
        <div className="card-header">
          <div>
            <h3>DLL injection</h3>
            <p className="card-subtitle">Load a DLL that already exists on the agent's filesystem into a target process.</p>
          </div>
        </div>
        <form className="form-stack" onSubmit={(event) => void runDll(event)}>
          <div className="injection-target-row">
            <Field
              label="Target PID"
              htmlFor="dll-pid"
              hint="Use 0 to target the current agent process."
              className="pid-field"
            >
              <input
                id="dll-pid"
                className="input mono"
                type="number"
                min={0}
                step={1}
                value={dllPid}
                onChange={(event) => {
                  setDllPid(event.target.value);
                  setDllError(null);
                  setDllSuccess(null);
                }}
                disabled={dllRpc.pending}
              />
            </Field>
            <Field label="DLL path" htmlFor="dll-path" hint="Full path on the agent, for example C:\payloads\module.dll.">
              <input
                id="dll-path"
                className="input mono"
                type="text"
                value={dllPath}
                onChange={(event) => {
                  setDllPath(event.target.value);
                  setDllError(null);
                  setDllSuccess(null);
                }}
                placeholder="C:\payloads\module.dll"
                spellCheck={false}
                autoComplete="off"
                disabled={dllRpc.pending}
              />
            </Field>
            <div className="injection-submit">
              <Button type="submit" variant="primary" loading={dllRpc.pending}>
                {dllRpc.pending ? 'Injecting…' : 'Inject DLL'}
              </Button>
            </div>
          </div>
          {dllFailure && <ErrorBanner message={dllFailure} />}
          {dllSuccess && <Callout tone="success">{dllSuccess}</Callout>}
        </form>
      </section>
    </>
  );
}
