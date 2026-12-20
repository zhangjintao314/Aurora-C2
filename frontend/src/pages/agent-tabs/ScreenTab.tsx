import { useState } from 'react';
import { api } from '../../api';
import { useArtifactBlob } from '../../hooks/useArtifactBlob';
import { useRpc, rpcFailureMessage } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import type { ArtifactRef } from '../../types';
import { Icon } from '../../components/Icon';
import { Button, ErrorBanner, Field, LoadingPanel } from '../../components/ui';
import { errorMessage, formatBytes } from '../../utils';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

const QUALITY_OPTIONS = [50, 65, 80, 90, 95];

export function ScreenTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [quality, setQuality] = useState(80);
  const [shot, setShot] = useState<ArtifactRef | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const { run, pending, error } = useRpc(agent.id);
  const preview = useArtifactBlob(shot?.artifactId ?? null);

  async function capture() {
    if (!canOperate || pending) return;
    setCommandError(null);
    setShot(null);
    const response = await run<ArtifactRef>('screen.capture', { quality }, 60_000);
    if (!response) return;
    if (!response.ok) {
      setCommandError(rpcFailureMessage(response) ?? 'Screen capture failed.');
      return;
    }
    if (!response.data?.artifactId) {
      setCommandError('The agent completed the capture but did not return an artifact.');
      return;
    }
    setShot(response.data);
    toast({ kind: 'success', title: 'Screen captured', message: response.data.name || 'Screenshot saved as an artifact.' });
  }

  async function download() {
    if (!shot || downloading) return;
    setDownloading(true);
    try {
      await api.downloadArtifact(shot.artifactId, shot.name || 'screen.jpg');
    } catch (err) {
      toast({ kind: 'error', title: 'Download failed', message: errorMessage(err) });
    } finally {
      setDownloading(false);
    }
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Screen" description="Capture a still image of the agent's primary display." />
        <ReadOnlyNotice>Capturing a screenshot requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const failure = commandError ?? error;

  return (
    <>
      <TabHeader
        title="Screen"
        description="Capture a still image of the agent's primary display. Captures are stored as downloadable artifacts."
      />

      <section className="card capture-controls">
        <Field label="JPEG quality" htmlFor="screen-quality" hint="Higher quality produces a larger image.">
          <select
            id="screen-quality"
            className="input select"
            value={quality}
            onChange={(event) => setQuality(Number(event.target.value))}
            disabled={pending}
          >
            {QUALITY_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </Field>
        <Button variant="primary" loading={pending} onClick={() => void capture()}>
          {pending ? 'Capturing…' : 'Capture screen'}
        </Button>
      </section>

      {failure && <ErrorBanner message={failure} />}

      {shot && (
        <section className="card media-card">
          <div className="card-header">
            <div>
              <h3>Latest capture</h3>
              <p className="card-subtitle">
                {shot.name}
                {typeof shot.size === 'number' ? ` · ${formatBytes(shot.size)}` : ''}
              </p>
            </div>
            <Button variant="secondary" size="sm" loading={downloading} onClick={() => void download()}>
              {!downloading && <Icon name="download" size={14} />}
              Download
            </Button>
          </div>
          {preview.loading && <LoadingPanel label="Loading image…" compact />}
          {preview.error && <ErrorBanner message={preview.error} />}
          {preview.url && (
            <div className="media-frame">
              <img src={preview.url} alt={`Screen capture of ${agent.hostname || agent.name || 'agent'}`} />
            </div>
          )}
        </section>
      )}
    </>
  );
}
