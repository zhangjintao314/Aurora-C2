import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { api } from '../../api';
import { useRpc } from '../../hooks/useRpc';
import { useToast } from '../../context/ToastContext';
import { useOpsEvent } from '../../ops';
import type { Artifact, ArtifactRef, FileEntry, FileListData } from '../../types';
import { Icon } from '../../components/Icon';
import {
  Button,
  Callout,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingPanel,
  Spinner,
} from '../../components/ui';
import { errorMessage, formatBytes, formatDate, joinPath, parentPath } from '../../utils';
import { ReadOnlyNotice, TabHeader } from './shared';
import type { AgentTabProps } from './shared';

const INITIAL_PATH = 'C:\\';
const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;

interface ArtifactsPanelProps {
  artifacts: Artifact[];
  loading: boolean;
  error: string | null;
  canOperate: boolean;
  downloadingId: string | null;
  onRefresh: () => void;
  onDownload: (artifact: Artifact) => void;
  onDelete: (artifact: Artifact) => void;
}

function ArtifactsPanel({
  artifacts,
  loading,
  error,
  canOperate,
  downloadingId,
  onRefresh,
  onDownload,
  onDelete,
}: ArtifactsPanelProps) {
  return (
    <section className="card artifacts-card" aria-busy={loading}>
      <div className="card-header">
        <div>
          <h3>Artifacts</h3>
          <p className="card-subtitle">Files captured from this agent, newest first.</p>
        </div>
        <div className="card-header-actions">
          {loading && artifacts.length > 0 && (
            <span className="loading-inline" role="status">
              <Spinner size="sm" /> Updating…
            </span>
          )}
          <Button variant="secondary" size="sm" onClick={onRefresh} loading={loading && artifacts.length === 0}>
            {!(loading && artifacts.length === 0) && <Icon name="refresh" size={14} />}
            Refresh
          </Button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={onRefresh} />}
      {loading && artifacts.length === 0 && <LoadingPanel label="Loading artifacts…" compact />}
      {!loading && artifacts.length === 0 && !error && (
        <EmptyState title="No artifacts yet" message="Files downloaded from the agent and captured media will appear here." />
      )}

      {artifacts.length > 0 && (
        <div className="table-wrap">
          <table className="data-table compact">
            <caption className="sr-only">Agent artifacts</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Kind</th>
                <th scope="col">Size</th>
                <th scope="col">Created</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {artifacts.map((artifact) => (
                <tr key={artifact.id}>
                  <td>
                    <span className="artifact-name" title={artifact.name}>
                      <Icon name="file" size={14} />
                      <span>{artifact.name}</span>
                    </span>
                  </td>
                  <td>
                    <span className="badge badge-neutral">{artifact.kind || 'file'}</span>
                  </td>
                  <td className="nowrap">{formatBytes(artifact.size)}</td>
                  <td className="nowrap">{formatDate(artifact.createdAt)}</td>
                  <td>
                    <div className="row-actions">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={downloadingId === artifact.id}
                        onClick={() => onDownload(artifact)}
                        title={`Download ${artifact.name}`}
                      >
                        {downloadingId !== artifact.id && <Icon name="download" size={14} />}
                        Download
                      </Button>
                      {canOperate && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onDelete(artifact)}
                          title={`Delete ${artifact.name}`}
                        >
                          <Icon name="trash" size={14} />
                          Delete
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function FilesTab({ agent, canOperate }: AgentTabProps) {
  const { toast } = useToast();
  const [path, setPath] = useState(INITIAL_PATH);
  const [pathInput, setPathInput] = useState(INITIAL_PATH);
  const [listing, setListing] = useState<FileListData | null>(null);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [artifactsLoading, setArtifactsLoading] = useState(true);
  const [artifactsError, setArtifactsError] = useState<string | null>(null);
  const [downloadingArtifactId, setDownloadingArtifactId] = useState<string | null>(null);
  const [artifactToDelete, setArtifactToDelete] = useState<Artifact | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [uploadPath, setUploadPath] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { run, pending: directoryPending, error: directoryRpcError } = useRpc(agent.id);

  const loadDirectory = useCallback(
    async (targetPath: string) => {
      setDirectoryError(null);
      const response = await run<FileListData>('file.list', { path: targetPath }, 60_000);
      if (!response) return;
      if (response.ok && response.data) {
        const nextPath = response.data.path || targetPath;
        setListing({ path: nextPath, entries: response.data.entries ?? [] });
        setPath(nextPath);
        setPathInput(nextPath);
      } else {
        setDirectoryError(response.error?.trim() || 'The agent could not list that directory.');
      }
    },
    [run],
  );

  const loadArtifacts = useCallback(
    async (initial = false) => {
      if (initial) setArtifactsLoading(true);
      try {
        const result = await api.listAgentArtifacts(agent.id, 50);
        setArtifacts(result.items);
        setArtifactsError(null);
      } catch (error) {
        setArtifactsError(errorMessage(error));
      } finally {
        setArtifactsLoading(false);
      }
    },
    [agent.id],
  );

  useEffect(() => {
    if (!canOperate) return;
    void loadDirectory(INITIAL_PATH);
  }, [agent.id, canOperate, loadDirectory]);

  useEffect(() => {
    void loadArtifacts(true);
  }, [loadArtifacts]);

  useOpsEvent((event) => {
    if (event.type === 'artifact' && event.agentId === agent.id) {
      const incoming = event.artifact;
      setArtifacts((current) => [incoming, ...current.filter((item) => item.id !== incoming.id)].slice(0, 50));
    }
  });

  const entries = useMemo(() => {
    const list = [...(listing?.entries ?? [])];
    list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
    return list;
  }, [listing]);

  const parent = parentPath(path);
  const canGoUp = parent !== '' && parent !== path;
  const displayDirectoryError = directoryError ?? directoryRpcError;

  async function handlePathSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = pathInput.trim();
    if (!target) {
      setDirectoryError('Enter a directory path.');
      return;
    }
    await loadDirectory(target);
  }

  async function handleDownloadEntry(entry: FileEntry) {
    if (!canOperate || downloadingPath) return;
    setTransferError(null);
    setDownloadingPath(entry.path);
    try {
      const response = await api.rpc<ArtifactRef>(agent.id, 'file.download', { path: entry.path }, 150_000);
      if (!response.ok) {
        throw new Error(response.error?.trim() || 'The agent could not download that file.');
      }
      const artifact = response.data;
      if (!artifact?.artifactId) throw new Error('The agent did not return an artifact identifier.');
      await api.downloadArtifact(artifact.artifactId, artifact.name || entry.name);
      toast({ kind: 'success', title: 'Download started', message: entry.name });
      void loadArtifacts();
    } catch (error) {
      setTransferError(errorMessage(error));
    } finally {
      setDownloadingPath(null);
    }
  }

  async function handleDownloadArtifact(artifact: Artifact) {
    if (downloadingArtifactId) return;
    setDownloadingArtifactId(artifact.id);
    try {
      await api.downloadArtifact(artifact.id, artifact.name);
    } catch (error) {
      toast({ kind: 'error', title: 'Download failed', message: errorMessage(error) });
    } finally {
      setDownloadingArtifactId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!artifactToDelete || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await api.deleteArtifact(artifactToDelete.id);
      setArtifacts((current) => current.filter((item) => item.id !== artifactToDelete.id));
      toast({ kind: 'success', title: 'Artifact deleted', message: artifactToDelete.name });
      setArtifactToDelete(null);
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeletePending(false);
    }
  }

  function handleFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setUploadFile(selected);
    setUploadError(null);
    setUploadNotice(null);
    if (selected && !uploadPath.trim()) {
      setUploadPath(joinPath(path, selected.name));
    }
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploading || !canOperate) return;
    setUploadError(null);
    setUploadNotice(null);
    const destination = uploadPath.trim();
    if (!uploadFile) {
      setUploadError('Choose a file to upload.');
      return;
    }
    if (!destination) {
      setUploadError('Enter the full destination path for the file.');
      return;
    }
    if (uploadFile.size > MAX_UPLOAD_BYTES) {
      setUploadError('The selected file exceeds the 64 MiB upload limit.');
      return;
    }
    setUploading(true);
    try {
      const response = await api.uploadAgentFile(agent.id, destination, uploadFile);
      if (!response.ok) {
        throw new Error(response.error?.trim() || 'The agent rejected the upload.');
      }
      setUploadNotice(`Uploaded ${uploadFile.name} to ${destination}.`);
      toast({ kind: 'success', title: 'Upload complete', message: uploadFile.name });
      setUploadFile(null);
      setUploadPath('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      void loadDirectory(path);
    } catch (error) {
      setUploadError(errorMessage(error));
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <TabHeader
        title="Files"
        description="Browse the remote filesystem, stage uploads and collect files as artifacts."
      />

      {!canOperate && (
        <ReadOnlyNotice>
          Browsing the remote filesystem and transferring files require the operator role. Previously collected artifacts
          can still be downloaded below.
        </ReadOnlyNotice>
      )}

      {canOperate && (
        <>
          <section className="card files-browser" aria-busy={directoryPending}>
            <form className="path-bar" onSubmit={(event) => void handlePathSubmit(event)}>
              <Field label="Directory path" htmlFor="files-path" className="path-field">
                <input
                  id="files-path"
                  className="input mono"
                  type="text"
                  value={pathInput}
                  onChange={(event) => {
                    setPathInput(event.target.value);
                    if (directoryError) setDirectoryError(null);
                  }}
                  disabled={directoryPending}
                  spellCheck={false}
                  autoComplete="off"
                />
              </Field>
              <div className="path-actions">
                <Button type="submit" variant="primary" loading={directoryPending} disabled={!pathInput.trim()}>
                  Go
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void loadDirectory(parent)}
                  disabled={!canGoUp || directoryPending}
                  title={canGoUp ? `Go up to ${parent}` : 'Already at the top of this tree'}
                >
                  Up
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => void loadDirectory(path)}
                  loading={directoryPending}
                  title="Refresh this directory"
                >
                  {!directoryPending && <Icon name="refresh" size={15} />}
                  Refresh
                </Button>
              </div>
            </form>

            {displayDirectoryError && (
              <ErrorBanner
                message={displayDirectoryError}
                onRetry={() => void loadDirectory(pathInput.trim() || path)}
                retryLabel="Retry"
              />
            )}

            {directoryPending && !listing ? (
              <LoadingPanel label="Listing directory…" compact />
            ) : listing ? (
              entries.length === 0 ? (
                <EmptyState title="This directory is empty" message="Use Up to return to the parent directory." />
              ) : (
                <div className="table-wrap files-table-wrap">
                  <table className="data-table compact files-table">
                    <caption className="sr-only">Directory contents for {listing.path || path}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Name</th>
                        <th scope="col">Modified</th>
                        <th scope="col">Size</th>
                        <th scope="col">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.map((entry) => (
                        <tr key={entry.path}>
                          <td>
                            {entry.isDir ? (
                              <button
                                type="button"
                                className="file-name-btn"
                                onClick={() => void loadDirectory(entry.path)}
                                disabled={directoryPending}
                                title={`Open ${entry.path}`}
                              >
                                <Icon name="folder" size={16} />
                                <span>{entry.name}</span>
                              </button>
                            ) : (
                              <span className="file-name">
                                <Icon name="file" size={15} />
                                <span>{entry.name}</span>
                              </span>
                            )}
                          </td>
                          <td className="nowrap">{formatDate(entry.modTime)}</td>
                          <td className="nowrap">{entry.isDir ? '—' : formatBytes(entry.size)}</td>
                          <td>
                            {entry.isDir ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void loadDirectory(entry.path)}
                                disabled={directoryPending}
                                title={`Open ${entry.name}`}
                              >
                                Open
                              </Button>
                            ) : (
                              <Button
                                variant="secondary"
                                size="sm"
                                loading={downloadingPath === entry.path}
                                disabled={Boolean(downloadingPath) && downloadingPath !== entry.path}
                                onClick={() => void handleDownloadEntry(entry)}
                                title={`Download ${entry.name}`}
                              >
                                {downloadingPath !== entry.path && <Icon name="download" size={14} />}
                                Download
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <EmptyState
                title="Choose a directory"
                message="Enter a path above and press Go to browse the remote filesystem."
              />
            )}
          </section>

          {transferError && <ErrorBanner message={transferError} />}

          <section className="card upload-card">
            <div className="card-header">
              <div>
                <h3>Upload a file</h3>
                <p className="card-subtitle">Send a file from this workstation to the agent.</p>
              </div>
            </div>
            <form className="form-grid" onSubmit={(event) => void handleUpload(event)}>
              <Field
                label="Destination path"
                htmlFor="upload-path"
                hint="Full path on the agent, including the file name. Maximum 64 MiB."
                className="span-2"
              >
                <input
                  id="upload-path"
                  className="input mono"
                  type="text"
                  placeholder={`${path.endsWith('\\') ? path : `${path}\\`}payload.bin`}
                  value={uploadPath}
                  onChange={(event) => {
                    setUploadPath(event.target.value);
                    if (uploadError) setUploadError(null);
                    if (uploadNotice) setUploadNotice(null);
                  }}
                  disabled={uploading}
                  spellCheck={false}
                  autoComplete="off"
                />
              </Field>
              <Field
                label="File"
                htmlFor="upload-file"
                hint={uploadFile ? `${uploadFile.name} · ${formatBytes(uploadFile.size)}` : 'Choose the file to send.'}
              >
                <input
                  id="upload-file"
                  ref={fileInputRef}
                  className="input file-input"
                  type="file"
                  onChange={handleFileSelected}
                  disabled={uploading}
                />
              </Field>
              <div className="upload-submit">
                <Button type="submit" variant="primary" loading={uploading}>
                  {uploading ? 'Uploading…' : 'Upload file'}
                </Button>
              </div>
            </form>
            {uploadError && <ErrorBanner message={uploadError} />}
            {uploadNotice && <Callout tone="success">{uploadNotice}</Callout>}
          </section>
        </>
      )}

      <ArtifactsPanel
        artifacts={artifacts}
        loading={artifactsLoading}
        error={artifactsError}
        canOperate={canOperate}
        downloadingId={downloadingArtifactId}
        onRefresh={() => void loadArtifacts()}
        onDownload={(artifact) => void handleDownloadArtifact(artifact)}
        onDelete={(artifact) => {
          setDeleteError(null);
          setArtifactToDelete(artifact);
        }}
      />

      <ConfirmDialog
        open={Boolean(artifactToDelete)}
        title="Delete artifact"
        message={
          <>
            Delete <strong>{artifactToDelete?.name}</strong> from the server? This removes the stored file and its record.
          </>
        }
        confirmLabel="Delete artifact"
        pending={deletePending}
        error={deleteError}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deletePending) {
            setArtifactToDelete(null);
            setDeleteError(null);
          }
        }}
      />
    </>
  );
}
