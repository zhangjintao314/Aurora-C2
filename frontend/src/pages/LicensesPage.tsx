import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Customer, License, LicenseCreateInput, LicenseUpdateInput } from '../types';
import type { BadgeTone } from '../components/ui';
import {
  Badge,
  Button,
  Callout,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingPanel,
  Modal,
  PageHeader,
} from '../components/ui';
import { Icon } from '../components/Icon';
import {
  effectiveLicenseStatus,
  errorMessage,
  formatDate,
  fromLocalDateTimeInput,
  parseNonNegativeInt,
  toLocalDateTimeInput,
} from '../utils';

interface ConfirmAction {
  type: 'revoke' | 'delete';
  license: License;
}

interface EditState {
  id: string;
  name: string;
  maxAgents: string;
  expiresAt: string;
  notes: string;
  customerId: string;
  boundAgents: number;
}

const STATUS_TONE: Record<'active' | 'expired' | 'revoked', BadgeTone> = {
  active: 'success',
  expired: 'warning',
  revoked: 'danger',
};

const STATUS_LABEL: Record<'active' | 'expired' | 'revoked', string> = {
  active: 'Active',
  expired: 'Expired',
  revoked: 'Revoked',
};

export function LicensesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'admin';
  const isGlobalAdmin = isAdmin && !user?.customerId;

  const [licenses, setLicenses] = useState<License[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createName, setCreateName] = useState('');
  const [createMaxAgents, setCreateMaxAgents] = useState('10');
  const [createExpiresAt, setCreateExpiresAt] = useState('');
  const [createNotes, setCreateNotes] = useState('');
  const [createCustomerId, setCreateCustomerId] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [confirmPending, setConfirmPending] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const [edit, setEdit] = useState<EditState | null>(null);
  const [editPending, setEditPending] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [licenseResult, customerResult] = await Promise.all([
        api.listLicenses(),
        isGlobalAdmin ? api.listCustomers() : Promise.resolve({ items: [] as Customer[] }),
      ]);
      setLicenses(licenseResult.items);
      setCustomers(customerResult.items);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [isGlobalAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  function replaceLicense(updated: License) {
    setLicenses((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  }

  function validateMaxAgents(raw: string): number | null {
    const parsed = parseNonNegativeInt(raw);
    if (parsed === null || parsed < 1 || parsed > 100_000) return null;
    return parsed;
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || creating) return;
    setCreateError(null);
    const name = createName.trim();
    if (!name) {
      setCreateError('Enter a name for the license.');
      return;
    }
    const maxAgents = validateMaxAgents(createMaxAgents);
    if (maxAgents === null) {
      setCreateError('Max agents must be a whole number between 1 and 100000.');
      return;
    }
    let expiresAt: string | null = null;
    if (createExpiresAt) {
      expiresAt = fromLocalDateTimeInput(createExpiresAt);
      if (!expiresAt) {
        setCreateError('Enter a valid expiry date and time, or leave it blank.');
        return;
      }
    }
    const payload: LicenseCreateInput = {
      name,
      maxAgents,
      expiresAt,
      notes: createNotes.trim(),
    };
    if (isGlobalAdmin) payload.customerId = createCustomerId;

    setCreating(true);
    try {
      const response = await api.createLicense(payload);
      setLicenses((current) => [response.license, ...current]);
      setCreateName('');
      setCreateMaxAgents('10');
      setCreateExpiresAt('');
      setCreateNotes('');
      toast({ kind: 'success', title: 'License created', message: response.license.name });
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function activateLicense(license: License) {
    if (!isAdmin || activatingId) return;
    setActivatingId(license.id);
    try {
      const response = await api.activateLicense(license.id);
      replaceLicense(response.license);
      toast({ kind: 'success', title: 'License activated', message: license.name });
    } catch (err) {
      toast({ kind: 'error', title: 'Activation failed', message: errorMessage(err) });
    } finally {
      setActivatingId(null);
    }
  }

  async function confirmAction() {
    if (!confirm || confirmPending) return;
    setConfirmPending(true);
    setConfirmError(null);
    const target = confirm.license;
    try {
      if (confirm.type === 'revoke') {
        const response = await api.revokeLicense(target.id);
        replaceLicense(response.license);
        toast({ kind: 'info', title: 'License revoked', message: `${target.name} can no longer enroll agents.` });
      } else {
        await api.deleteLicense(target.id);
        setLicenses((current) => current.filter((item) => item.id !== target.id));
        toast({ kind: 'success', title: 'License deleted', message: target.name });
      }
      setConfirm(null);
    } catch (err) {
      setConfirmError(errorMessage(err));
    } finally {
      setConfirmPending(false);
    }
  }

  function openEdit(license: License) {
    setEditError(null);
    setEdit({
      id: license.id,
      name: license.name,
      maxAgents: String(license.maxAgents),
      expiresAt: toLocalDateTimeInput(license.expiresAt),
      notes: license.notes ?? '',
      customerId: license.customerId ?? '',
      boundAgents: license.boundAgents,
    });
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit || editPending) return;
    setEditError(null);
    const name = edit.name.trim();
    if (!name) {
      setEditError('Enter a name for the license.');
      return;
    }
    const maxAgents = validateMaxAgents(edit.maxAgents);
    if (maxAgents === null) {
      setEditError('Max agents must be a whole number between 1 and 100000.');
      return;
    }
    let expiresAt: string | null = null;
    if (edit.expiresAt) {
      expiresAt = fromLocalDateTimeInput(edit.expiresAt);
      if (!expiresAt) {
        setEditError('Enter a valid expiry date and time, or leave it blank.');
        return;
      }
    }
    const payload: LicenseUpdateInput = {
      name,
      maxAgents,
      expiresAt,
      notes: edit.notes.trim(),
    };
    if (isGlobalAdmin) payload.customerId = edit.customerId;

    setEditPending(true);
    try {
      const response = await api.updateLicense(edit.id, payload);
      replaceLicense(response.license);
      setEdit(null);
      toast({ kind: 'success', title: 'License updated', message: response.license.name });
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setEditPending(false);
    }
  }

  return (
    <div className="page licenses-page">
      <PageHeader
        title="Licenses"
        description="Enrollment keys, expiry and agent capacity. Administrators can create and manage licenses; operators have read-only access."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            {!loading && <Icon name="refresh" size={15} />}
            Refresh
          </Button>
        }
      />

      {!isAdmin && (
        <Callout tone="info" title="Read-only view">
          License management is restricted to administrators. Keys are never shown to non-admin accounts.
        </Callout>
      )}

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {isAdmin && (
        <section className="card license-form-card">
          <div className="card-header">
            <div>
              <h3>Create license</h3>
              <p className="card-subtitle">New licenses are generated with a unique enrollment key.</p>
            </div>
          </div>
          <form className="form-grid" onSubmit={(event) => void handleCreate(event)}>
            <Field label="Name" htmlFor="license-name">
              <input
                id="license-name"
                className="input"
                type="text"
                value={createName}
                onChange={(event) => {
                  setCreateName(event.target.value);
                  if (createError) setCreateError(null);
                }}
                placeholder="Production Windows fleet"
                maxLength={160}
                disabled={creating}
                required
              />
            </Field>
            <Field label="Max agents" htmlFor="license-max-agents" hint="Between 1 and 100000.">
              <input
                id="license-max-agents"
                className="input"
                type="number"
                min={1}
                max={100000}
                step={1}
                value={createMaxAgents}
                onChange={(event) => {
                  setCreateMaxAgents(event.target.value);
                  if (createError) setCreateError(null);
                }}
                disabled={creating}
                required
              />
            </Field>
            <Field
              label="Expires at (optional)"
              htmlFor="license-expires"
              hint="Leave blank for a license that never expires. Local time."
            >
              <input
                id="license-expires"
                className="input"
                type="datetime-local"
                value={createExpiresAt}
                onChange={(event) => {
                  setCreateExpiresAt(event.target.value);
                  if (createError) setCreateError(null);
                }}
                disabled={creating}
              />
            </Field>
            {isGlobalAdmin && (
              <Field label="Customer" htmlFor="license-customer" hint="Leave unassigned for a global license.">
                <select
                  id="license-customer"
                  className="input select"
                  value={createCustomerId}
                  onChange={(event) => {
                    setCreateCustomerId(event.target.value);
                    if (createError) setCreateError(null);
                  }}
                  disabled={creating}
                >
                  <option value="">Unassigned (global)</option>
                  {customers.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Notes (optional)" htmlFor="license-notes" className="span-2">
              <textarea
                id="license-notes"
                className="input textarea"
                value={createNotes}
                onChange={(event) => {
                  setCreateNotes(event.target.value);
                  if (createError) setCreateError(null);
                }}
                placeholder="Internal notes about this license."
                rows={2}
                disabled={creating}
              />
            </Field>
            {createError && <ErrorBanner message={createError} />}
            <div className="form-actions span-all">
              <Button type="submit" variant="primary" loading={creating}>
                {creating ? 'Creating…' : 'Create license'}
              </Button>
            </div>
          </form>
        </section>
      )}

      <section className="card table-card">
        <div className="card-header">
          <div>
            <h3>Licenses</h3>
            <p className="card-subtitle">
              {licenses.length} {licenses.length === 1 ? 'license' : 'licenses'} in this scope.
            </p>
          </div>
        </div>

        {loading && licenses.length === 0 ? (
          <LoadingPanel label="Loading licenses…" />
        ) : licenses.length === 0 && !loading ? (
          <EmptyState
            title="No licenses yet"
            message={isAdmin ? 'Create a license above to begin enrolling agents.' : 'No licenses exist in your scope.'}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table compact licenses-table">
              <caption className="sr-only">Enrollment licenses</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  {isAdmin && <th scope="col">Key</th>}
                  <th scope="col">Customer</th>
                  <th scope="col">Status</th>
                  <th scope="col">Agents</th>
                  <th scope="col">Expiry</th>
                  {isAdmin && <th scope="col">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {licenses.map((license) => {
                  const status = effectiveLicenseStatus(license);
                  return (
                    <tr key={license.id}>
                      <td>
                        <span className="primary-cell">{license.name}</span>
                        {license.notes && (
                          <span className="secondary-cell license-notes" title={license.notes}>
                            {license.notes}
                          </span>
                        )}
                      </td>
                      {isAdmin && (
                        <td>
                          {license.key ? (
                            <div className="key-cell">
                              <code className="license-key">{license.key}</code>
                              <CopyButton value={license.key} label="Copy" title="Copy license key" />
                            </div>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                      )}
                      <td>{license.customerName || 'Unassigned'}</td>
                      <td>
                        <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
                      </td>
                      <td className="nowrap">
                        <span className="mono">
                          {license.boundAgents} / {license.maxAgents}
                        </span>
                      </td>
                      <td>
                        {!license.expiresAt ? (
                          <span className="muted">Never</span>
                        ) : status === 'expired' ? (
                          <span className="expiry-expired">Expired · {formatDate(license.expiresAt)}</span>
                        ) : (
                          <span>{formatDate(license.expiresAt)}</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td>
                          <div className="row-actions license-actions">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEdit(license)}
                              title={`Edit ${license.name}`}
                            >
                              <Icon name="edit" size={14} />
                              Edit
                            </Button>
                            {license.status === 'revoked' ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={activatingId === license.id}
                                onClick={() => void activateLicense(license)}
                                title={`Activate ${license.name}`}
                              >
                                Activate
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="danger-text"
                                onClick={() => {
                                  setConfirmError(null);
                                  setConfirm({ type: 'revoke', license });
                                }}
                                title={`Revoke ${license.name}`}
                              >
                                Revoke
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="danger-text"
                              onClick={() => {
                                setConfirmError(null);
                                setConfirm({ type: 'delete', license });
                              }}
                              title={`Delete ${license.name}`}
                            >
                              <Icon name="trash" size={14} />
                              Delete
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.type === 'revoke' ? 'Revoke license' : 'Delete license'}
        message={
          confirm?.type === 'revoke' ? (
            <>
              Revoke <strong>{confirm.license.name}</strong>? Connected agents will be disconnected and no new agents can
              enroll until the license is activated again.
            </>
          ) : (
            <>
              Delete <strong>{confirm?.license.name}</strong>? This cannot be undone. A license with bound agents cannot be
              deleted.
            </>
          )
        }
        confirmLabel={confirm?.type === 'revoke' ? 'Revoke license' : 'Delete license'}
        pending={confirmPending}
        error={confirmError}
        onConfirm={() => void confirmAction()}
        onCancel={() => {
          if (!confirmPending) {
            setConfirm(null);
            setConfirmError(null);
          }
        }}
      />

      <Modal
        open={Boolean(edit)}
        title="Edit license"
        onClose={() => {
          if (!editPending) {
            setEdit(null);
            setEditError(null);
          }
        }}
      >
        {edit && (
          <form className="form-stack" onSubmit={(event) => void handleEditSubmit(event)}>
            <div className="form-grid">
              <Field label="Name" htmlFor="edit-license-name">
                <input
                  id="edit-license-name"
                  className="input"
                  type="text"
                  value={edit.name}
                  onChange={(event) => {
                    setEdit({ ...edit, name: event.target.value });
                    if (editError) setEditError(null);
                  }}
                  maxLength={160}
                  disabled={editPending}
                  required
                />
              </Field>
              <Field label="Max agents" htmlFor="edit-license-max-agents" hint="Between 1 and 100000.">
                <input
                  id="edit-license-max-agents"
                  className="input"
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  value={edit.maxAgents}
                  onChange={(event) => {
                    setEdit({ ...edit, maxAgents: event.target.value });
                    if (editError) setEditError(null);
                  }}
                  disabled={editPending}
                  required
                />
              </Field>
              <Field label="Expires at (optional)" htmlFor="edit-license-expires" hint="Leave blank to clear the expiry.">
                <input
                  id="edit-license-expires"
                  className="input"
                  type="datetime-local"
                  value={edit.expiresAt}
                  onChange={(event) => {
                    setEdit({ ...edit, expiresAt: event.target.value });
                    if (editError) setEditError(null);
                  }}
                  disabled={editPending}
                />
              </Field>
              {isGlobalAdmin && (
                <Field
                  label="Customer"
                  htmlFor="edit-license-customer"
                  hint={
                    edit.boundAgents > 0
                      ? 'Unbind or delete all agents before moving this license to another customer.'
                      : 'Leave unassigned for a global license.'
                  }
                >
                  <select
                    id="edit-license-customer"
                    className="input select"
                    value={edit.customerId}
                    onChange={(event) => {
                      setEdit({ ...edit, customerId: event.target.value });
                      if (editError) setEditError(null);
                    }}
                    disabled={editPending || edit.boundAgents > 0}
                  >
                    <option value="">Unassigned (global)</option>
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label="Notes (optional)" htmlFor="edit-license-notes" className="span-2">
                <textarea
                  id="edit-license-notes"
                  className="input textarea"
                  value={edit.notes}
                  onChange={(event) => {
                    setEdit({ ...edit, notes: event.target.value });
                    if (editError) setEditError(null);
                  }}
                  rows={3}
                  disabled={editPending}
                />
              </Field>
            </div>
            {editError && <ErrorBanner message={editError} />}
            <div className="modal-actions">
              <Button
                variant="secondary"
                disabled={editPending}
                onClick={() => {
                  setEdit(null);
                  setEditError(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={editPending}>
                {editPending ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
