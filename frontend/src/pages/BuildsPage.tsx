import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../api';
import { useToast } from '../context/ToastContext';
import type { Build, License } from '../types';
import { Icon } from '../components/Icon';
import {
  Button,
  Callout,
  CopyButton,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingPanel,
  PageHeader,
} from '../components/ui';
import { errorMessage, formatBytes, formatDate, isLicenseUsable, parseNonNegativeInt, shortId } from '../utils';

interface BuildFormState {
  name: string;
  licenseId: string;
  serverUrl: string;
  persist: boolean;
  startupDelaySec: string;
  heartbeatSec: string;
  insecureTls: boolean;
  tags: string;
  iconBase64: string;
  iconName: string;
}

function initialForm(): BuildFormState {
  return {
    name: 'agent',
    licenseId: '',
    serverUrl: '',
    persist: false,
    startupDelaySec: '0',
    heartbeatSec: '15',
    insecureTls: false,
    tags: '',
    iconBase64: '',
    iconName: '',
  };
}

export function BuildsPage() {
  const { toast } = useToast();
  const [builds, setBuilds] = useState<Build[]>([]);
  const [licenses, setLicenses] = useState<License[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [templateAvailable, setTemplateAvailable] = useState<boolean | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [form, setForm] = useState<BuildFormState>(initialForm);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const iconInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [buildsResult, licensesResult, healthResult] = await Promise.allSettled([
      api.listBuilds(),
      api.listLicenses(),
      api.health(),
    ]);

    let firstError: unknown = null;
    if (buildsResult.status === 'fulfilled') {
      setBuilds(buildsResult.value.items);
    } else {
      firstError = buildsResult.reason;
    }
    if (licensesResult.status === 'fulfilled') {
      const nextLicenses = licensesResult.value.items;
      setLicenses(nextLicenses);
      const usable = nextLicenses.filter(isLicenseUsable);
      setForm((current) => {
        if (usable.some((license) => license.id === current.licenseId)) return current;
        return { ...current, licenseId: usable[0]?.id ?? '' };
      });
    } else {
      if (firstError === null) firstError = licensesResult.reason;
    }
    if (healthResult.status === 'fulfilled') {
      setTemplateAvailable(healthResult.value.templateAvailable);
    } else if (firstError === null) {
      firstError = healthResult.reason;
    }
    setError(firstError === null ? null : errorMessage(firstError));
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const usableLicenses = useMemo(() => licenses.filter(isLicenseUsable), [licenses]);
  const licenseNames = useMemo(() => new Map(licenses.map((license) => [license.id, license.name])), [licenses]);

  function updateForm<K extends keyof BuildFormState>(key: K, value: BuildFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    if (createError) setCreateError(null);
  }

  function handleIconChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setCreateError(null);
    if (!file) {
      updateForm('iconBase64', '');
      updateForm('iconName', '');
      return;
    }
    if (!/\.ico$/i.test(file.name)) {
      setCreateError('Choose a Windows .ico icon file.');
      event.target.value = '';
      return;
    }
    if (file.size > 1024 * 1024) {
      setCreateError('The icon must be 1 MiB or smaller.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateForm('iconBase64', reader.result);
        updateForm('iconName', file.name);
      } else {
        setCreateError('Could not read the icon file.');
      }
    };
    reader.onerror = () => setCreateError('Could not read the icon file.');
    reader.readAsDataURL(file);
  }

  function clearIcon() {
    updateForm('iconBase64', '');
    updateForm('iconName', '');
    if (iconInputRef.current) iconInputRef.current.value = '';
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    setCreateError(null);

    if (templateAvailable === false) {
      setCreateError('The agent template is unavailable, so a build cannot be generated right now.');
      return;
    }

    const name = form.name.trim() || 'agent';
    if (!form.licenseId) {
      setCreateError('Select an active license for this build.');
      return;
    }
    if (!usableLicenses.some((license) => license.id === form.licenseId)) {
      setCreateError('The selected license is no longer active or has expired. Choose another license.');
      return;
    }
    const serverUrl = form.serverUrl.trim();
    const startupDelaySec = parseNonNegativeInt(form.startupDelaySec);
    if (startupDelaySec === null || startupDelaySec > 86_400) {
      setCreateError('Startup delay must be a whole number between 0 and 86400 seconds.');
      return;
    }
    const heartbeatSec = parseNonNegativeInt(form.heartbeatSec);
    if (heartbeatSec === null || heartbeatSec > 3_600) {
      setCreateError('Heartbeat must be a whole number between 0 and 3600 seconds.');
      return;
    }
    const tags = form.tags
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag, index, all) => tag.length > 0 && all.indexOf(tag) === index);

    setCreating(true);
    try {
      const response = await api.createBuild({
        name,
        licenseId: form.licenseId,
        ...(serverUrl ? { serverUrl } : {}),
        persist: form.persist,
        startupDelaySec,
        heartbeatSec,
        insecureTls: form.insecureTls,
        tags,
        iconBase64: form.iconBase64 || undefined,
      });
      setBuilds((current) => [response.build, ...current]);
      toast({
        kind: 'success',
        title: 'Build created',
        message: `${response.build.name} is ready to download (${formatBytes(response.build.size)}).`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) setTemplateAvailable(false);
      setCreateError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function downloadBuild(build: Build) {
    if (downloadingId) return;
    setDownloadingId(build.id);
    try {
      await api.downloadBuild(build.id, `${build.name || 'agent'}.exe`);
    } catch (err) {
      toast({ kind: 'error', title: 'Download failed', message: errorMessage(err) });
    } finally {
      setDownloadingId(null);
    }
  }

  const templateBlocked = templateAvailable === false;
  const noLicenses = usableLicenses.length === 0;

  return (
    <div className="page builds-page">
      <PageHeader
        title="Builds"
        description="Generate agent executables bound to an active license, then download them through authenticated links."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            {!loading && <Icon name="refresh" size={15} />}
            Refresh
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <section className="card build-form-card">
        <div className="card-header">
          <div>
            <h3>Create build</h3>
            <p className="card-subtitle">All generated agents embed the selected license and callback configuration.</p>
          </div>
        </div>

        {templateBlocked && (
          <Callout tone="warning" title="Agent template unavailable">
            The server does not have an agent template on disk. Build creation is disabled until the template is
            installed. The existing build list remains available below.
          </Callout>
        )}

        {!loading && !templateBlocked && noLicenses && (
          <Callout tone="warning" title="No active licenses">
            A build needs an active, unexpired license. Create or activate a license before generating an agent.{' '}
            <Link to="/licenses" className="text-link">
              Open licenses
            </Link>
          </Callout>
        )}

        <form className="build-form" onSubmit={(event) => void handleCreate(event)}>
          <div className="form-grid">
            <Field label="Name" htmlFor="build-name" hint="Displayed in the build list and used for the executable name.">
              <input
                id="build-name"
                className="input"
                type="text"
                value={form.name}
                onChange={(event) => updateForm('name', event.target.value)}
                maxLength={120}
                placeholder="agent"
                disabled={creating}
                required
              />
            </Field>

            <Field label="License" htmlFor="build-license" hint="Only active, unexpired licenses can be built for.">
              <select
                id="build-license"
                className="input select"
                value={form.licenseId}
                onChange={(event) => updateForm('licenseId', event.target.value)}
                disabled={creating || noLicenses}
                required
              >
                {noLicenses && <option value="">No active licenses</option>}
                {usableLicenses.map((license) => (
                  <option key={license.id} value={license.id}>
                    {license.name}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              label="Server URL (optional)"
              htmlFor="build-server-url"
              hint="Leave blank to use the control plane's configured public URL (AURORA_PUBLIC_URL). Otherwise enter a URL reachable by targets."
              className="span-2"
            >
              <input
                id="build-server-url"
                className="input mono"
                type="url"
                value={form.serverUrl}
                onChange={(event) => updateForm('serverUrl', event.target.value)}
                placeholder="https://c2.example.com"
                spellCheck={false}
                disabled={creating}
              />
            </Field>

            <Field label="Startup delay (seconds)" htmlFor="build-startup-delay" hint="0–86400 seconds before first execution.">
              <input
                id="build-startup-delay"
                className="input"
                type="number"
                min={0}
                max={86400}
                step={1}
                value={form.startupDelaySec}
                onChange={(event) => updateForm('startupDelaySec', event.target.value)}
                disabled={creating}
              />
            </Field>

            <Field label="Heartbeat interval (seconds)" htmlFor="build-heartbeat" hint="0–3600 seconds between heartbeats.">
              <input
                id="build-heartbeat"
                className="input"
                type="number"
                min={0}
                max={3600}
                step={1}
                value={form.heartbeatSec}
                onChange={(event) => updateForm('heartbeatSec', event.target.value)}
                disabled={creating}
              />
            </Field>

            <Field label="Tags" htmlFor="build-tags" hint="Optional comma-separated labels stored with the build." className="span-2">
              <input
                id="build-tags"
                className="input"
                type="text"
                value={form.tags}
                onChange={(event) => updateForm('tags', event.target.value)}
                placeholder="finance, windows-11, pilot"
                spellCheck={false}
                disabled={creating}
              />
            </Field>

            <Field
              label="Executable icon"
              htmlFor="build-icon"
              hint="Optional Windows .ico file, up to 1 MiB, embedded as the agent executable's icon."
              className="span-2"
            >
              <input
                ref={iconInputRef}
                id="build-icon"
                className="input file-input"
                type="file"
                accept=".ico,image/x-icon,image/vnd.microsoft.icon"
                onChange={handleIconChange}
                disabled={creating}
              />
              {form.iconName && (
                <div className="icon-upload-row">
                  <span className="icon-upload-name">{form.iconName}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={clearIcon} disabled={creating}>
                    Remove
                  </Button>
                </div>
              )}
            </Field>
          </div>

          <div className="build-options">
            <label className="checkbox-field" htmlFor="build-persist">
              <input
                id="build-persist"
                type="checkbox"
                checked={form.persist}
                onChange={(event) => updateForm('persist', event.target.checked)}
                disabled={creating}
              />
              <span>
                <strong>Persist</strong>
                <small>Install an autostart entry when the agent first runs.</small>
              </span>
            </label>
            <label className="checkbox-field" htmlFor="build-insecure-tls">
              <input
                id="build-insecure-tls"
                type="checkbox"
                checked={form.insecureTls}
                onChange={(event) => updateForm('insecureTls', event.target.checked)}
                disabled={creating}
              />
              <span>
                <strong>Allow insecure TLS</strong>
                <small>Skip certificate verification for self-signed control-plane certificates.</small>
              </span>
            </label>
          </div>

          {createError && <ErrorBanner message={createError} />}

          <div className="form-actions">
            <Button type="submit" variant="primary" loading={creating} disabled={templateBlocked || noLicenses}>
              {creating ? 'Building agent…' : 'Create build'}
            </Button>
            <span className="muted small">Building can take a few seconds while the executable is assembled.</span>
          </div>
        </form>
      </section>

      <section className="card table-card">
        <div className="card-header">
          <div>
            <h3>Generated builds</h3>
            <p className="card-subtitle">{builds.length} {builds.length === 1 ? 'build' : 'builds'} available to download.</p>
          </div>
        </div>

        {loading && builds.length === 0 ? (
          <LoadingPanel label="Loading builds…" />
        ) : builds.length === 0 ? (
          <EmptyState
            title="No builds yet"
            message="Create a build above to generate a downloadable agent executable."
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table compact builds-table">
              <caption className="sr-only">Generated agent builds</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">License</th>
                  <th scope="col">Size</th>
                  <th scope="col">SHA-256</th>
                  <th scope="col">Created</th>
                  <th scope="col">Download</th>
                </tr>
              </thead>
              <tbody>
                {builds.map((build) => (
                  <tr key={build.id}>
                    <td>
                      <span className="primary-cell">{build.name || 'agent'}</span>
                      <span className="secondary-cell mono" title={build.serverUrl}>
                        {build.serverUrl}
                      </span>
                    </td>
                    <td>{licenseNames.get(build.licenseId) || shortId(build.licenseId)}</td>
                    <td className="nowrap">{formatBytes(build.size)}</td>
                    <td>
                      <div className="hash-cell">
                        <span className="mono hash-value" title={build.sha256 || undefined}>
                          {build.sha256 ? `${build.sha256.slice(0, 16)}…` : '—'}
                        </span>
                        {build.sha256 && (
                          <CopyButton value={build.sha256} label="Copy" title="Copy full SHA-256" variant="ghost" size="sm" />
                        )}
                      </div>
                    </td>
                    <td className="nowrap">{formatDate(build.createdAt)}</td>
                    <td>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={downloadingId === build.id}
                        disabled={Boolean(downloadingId) && downloadingId !== build.id}
                        onClick={() => void downloadBuild(build)}
                        title={`Download ${build.name}.exe`}
                      >
                        {downloadingId !== build.id && <Icon name="download" size={14} />}
                        Download
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
