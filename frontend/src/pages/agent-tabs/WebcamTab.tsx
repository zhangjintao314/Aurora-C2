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

export function WebcamTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [device, setDevice] = useState('0');
  const [quality, setQuality] = useState('4');
  const [capture, setCapture] = useState<ArtifactRef | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const { run, pending, error } = useRpc(agent.id);
  const preview = useArtifactBlob(capture?.artifactId ?? null);

  async function takePhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOperate || pending) return;
    setCommandError(null);
    const nextDevice = parseNonNegativeInt(device);
    if (nextDevice === null) {
      setCommandError('Device index must be a non-negative integer.');
      return;
    }
    const nextQuality = parseNonNegativeInt(quality);
    if (nextQuality === null || nextQuality < 2 || nextQuality > 31) {
      setCommandError('Quality must be between 2 and 31.');
      return;
    }
    setCapture(null);
    const response = await run<ArtifactRef>(
      'webcam.capture',
      { device: nextDevice, quality: nextQuality },
      60_000,
    );
    if (!response) return;
    if (!response.ok) {
      setCommandError(rpcFailureMessage(response) ?? 'Webcam capture failed.');
      return;
    }
    if (!response.data?.artifactId) {
      setCommandError('The agent completed the capture but did not return an artifact.');
      return;
    }
    setCapture(response.data);
    toast({ kind: 'success', title: 'Webcam captured', message: response.data.name || 'Image saved as an artifact.' });
  }

  async function download() {
    if (!capture || downloading) return;
    setDownloading(true);
    try {
      await api.downloadArtifact(capture.artifactId, capture.name || 'webcam.jpg');
    } catch (err) {
      toast({ kind: 'error', title: 'Download failed', message: errorMessage(err) });
    } finally {
      setDownloading(false);
    }
  }

  if (!canOperate) {
    return (
      <>
        <TabHeader title="Webcam" description="Capture a single image from a video device attached to the agent." />
        <ReadOnlyNotice>Capturing from the webcam requires the operator role.</ReadOnlyNotice>
      </>
    );
  }

  const failure = commandError ?? error;

  return (
    <>
      <TabHeader title="Webcam" description="Capture a single image from a video device attached to the agent." />

      <form className="card capture-controls" onSubmit={(event) => void takePhoto(event)}>
        <Field label="Device index" htmlFor="webcam-device" hint="0 selects the first DirectShow video device.">
          <input
            id="webcam-device"
            className="input"
            type="number"
            min={0}
            step={1}
            value={device}
            onChange={(event) => {
              setDevice(event.target.value);
              if (commandError) setCommandError(null);
            }}
            disabled={pending}
          />
        </Field>
        <Field label="Quality" htmlFor="webcam-quality" hint="2 is the highest quality; 31 produces the smallest image.">
          <input
            id="webcam-quality"
            className="input"
            type="number"
            min={2}
            max={31}
            step={1}
            value={quality}
            onChange={(event) => {
              setQuality(event.target.value);
              if (commandError) setCommandError(null);
            }}
            disabled={pending}
          />
        </Field>
        <Button type="submit" variant="primary" loading={pending}>
          {pending ? 'Capturing…' : 'Capture webcam'}
        </Button>
      </form>

      {failure && <ErrorBanner message={failure} />}

      {capture && (
        <section className="card media-card">
          <div className="card-header">
            <div>
              <h3>Latest capture</h3>
              <p className="card-subtitle">
                {capture.name}
                {typeof capture.size === 'number' ? ` · ${formatBytes(capture.size)}` : ''}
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
            <div className="media-frame webcam-frame">
              <img src={preview.url} alt={`Webcam capture from ${agent.hostname || agent.name || 'agent'}`} />
            </div>
          )}
        </section>
      )}
    </>
  );
}
