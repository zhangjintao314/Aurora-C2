import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../../api';
import { useArtifactBlob } from '../../hooks/useArtifactBlob';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import type { ArtifactRef } from '../../types';
import { Icon } from '../../components/Icon';
import { Button, ErrorBanner, Field, LoadingPanel } from '../../components/ui';
import { errorMessage, formatBytes, parseNonNegativeInt } from '../../utils';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

export function AudioTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [duration, setDuration] = useState('5');
  const [recording, setRecording] = useState<ArtifactRef | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const { run, pending, error } = useRpc(agent.id);
  const preview = useArtifactBlob(recording?.artifactId ?? null);

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOperate || pending) return;
    setCommandError(null);
    const seconds = parseNonNegativeInt(duration);
    if (seconds === null || seconds < 1 || seconds > 60) {
      setCommandError('Recording duration must be between 1 and 60 seconds.');
      return;
    }
    setRecording(null);
    const response = await run<ArtifactRef>('audio.record', { durationSec: seconds }, 150_000);
    if (!response) return;
    if (!response.ok) {
      setCommandError(rpcFailureMessage(response) ?? 'Audio recording failed.');
      return;
    }
    if (!response.data?.artifactId) {
      setCommandError('The agent completed the recording but did not return an artifact.');
      return;
    }
    setRecording(response.data);
    toast({ kind: 'success', title: 'Recording complete', message: `${seconds}s of audio captured.` });
  }

  async function download() {
    if (!recording || downloading) return;
    setDownloading(true);
    try {
      await api.downloadArtifact(recording.artifactId, recording.name || 'recording.wav');
    } catch (err) {
      toast({ kind: 'error', title: 'Download failed', message: errorMessage(err) });
    } finally {
      setDownloading(false);
    }
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Audio" description="Record audio from the agent's default capture device." />
        <ReadOnlyNotice>Recording audio requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const failure = commandError ?? error;

  return (
    <>
      <TabHeader title="Audio" description="Record audio from the agent's default capture device and review it as a WAV artifact." />

      <form className="card capture-controls" onSubmit={(event) => void record(event)}>
        <Field
          label="Duration (seconds)"
          htmlFor="audio-duration"
          hint="Between 1 and 60 seconds. The command returns after the recording finishes."
        >
          <input
            id="audio-duration"
            className="input"
            type="number"
            min={1}
            max={60}
            step={1}
            value={duration}
            onChange={(event) => {
              setDuration(event.target.value);
              if (commandError) setCommandError(null);
            }}
            disabled={pending}
          />
        </Field>
        <Button type="submit" variant="primary" loading={pending}>
          {pending ? 'Recording…' : 'Record audio'}
        </Button>
      </form>

      {failure && <ErrorBanner message={failure} />}

      {recording && (
        <section className="card media-card">
          <div className="card-header">
            <div>
              <h3>Latest recording</h3>
              <p className="card-subtitle">
                {recording.name}
                {typeof recording.size === 'number' ? ` · ${formatBytes(recording.size)}` : ''}
              </p>
            </div>
            <Button variant="secondary" size="sm" loading={downloading} onClick={() => void download()}>
              {!downloading && <Icon name="download" size={14} />}
              Download
            </Button>
          </div>
          {preview.loading && <LoadingPanel label="Loading recording…" compact />}
          {preview.error && <ErrorBanner message={preview.error} />}
          {preview.url && (
            <div className="audio-frame">
              <audio controls preload="metadata" src={preview.url} className="audio-player">
                Your browser does not support embedded audio playback. Use Download instead.
              </audio>
            </div>
          )}
        </section>
      )}
    </>
  );
}
