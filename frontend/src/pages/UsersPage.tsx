import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Customer, Role, User, UserCreateInput, UserUpdateInput } from '../types';
import type { BadgeTone } from '../components/ui';
import {
  Badge,
  Button,
  Callout,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingPanel,
  Modal,
  PageHeader,
} from '../components/ui';
import { Icon } from '../components/Icon';
import { errorMessage, formatDate, roleLabel, shortId } from '../utils';

const ALL_ROLES: Role[] = ['admin', 'operator', 'viewer'];
const TENANT_ROLES: Role[] = ['operator', 'viewer'];

const ROLE_TONE: Record<Role, BadgeTone> = {
  admin: 'accent',
  operator: 'info',
  viewer: 'neutral',
};

function roleOptions(globalAdmin: boolean): Role[] {
  return globalAdmin ? ALL_ROLES : TENANT_ROLES;
}

interface EditState {
  user: User;
  role: Role;
  customerId: string;
  disabled: boolean;
  password: string;
}

export function UsersPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'admin';
  const isGlobalAdmin = isAdmin && !user?.customerId;
  const currentUserId = user?.id ?? '';

  const [users, setUsers] = useState<User[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createEmail, setCreateEmail] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createRole, setCreateRole] = useState<Role>('operator');
  const [createCustomerId, setCreateCustomerId] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [edit, setEdit] = useState<EditState | null>(null);
  const [editPending, setEditPending] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [userToDelete, setUserToDelete] = useState<User | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [userResult, customerResult] = await Promise.all([api.listUsers(), api.listCustomers()]);
      setUsers(userResult.items);
      setCustomers(customerResult.items);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function replaceUser(updated: User) {
    setUsers((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  }

  function customerName(customerId?: string): string {
    if (!customerId) return 'Global';
    return customers.find((customer) => customer.id === customerId)?.name ?? shortId(customerId);
  }

  function canManageUser(target: User): boolean {
    if (!isAdmin) return false;
    if (isGlobalAdmin) return true;
    return target.role !== 'admin' && target.customerId === user?.customerId;
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || creating) return;
    setCreateError(null);
    const email = createEmail.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      setCreateError('Enter a valid email address.');
      return;
    }
    if (createPassword.length < 8) {
      setCreateError('Password must be at least 8 characters.');
      return;
    }
    if (!roleOptions(isGlobalAdmin).includes(createRole)) {
      setCreateError('That role cannot be assigned from this account.');
      return;
    }
    const payload: UserCreateInput = {
      email,
      password: createPassword,
      role: createRole,
    };
    if (isGlobalAdmin) payload.customerId = createCustomerId;

    setCreating(true);
    try {
      const response = await api.createUser(payload);
      setUsers((current) => [response.user, ...current]);
      setCreateEmail('');
      setCreatePassword('');
      setCreateRole('operator');
      toast({ kind: 'success', title: 'User created', message: response.user.email });
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  function openEdit(target: User) {
    if (!canManageUser(target)) return;
    setEditError(null);
    setEdit({
      user: target,
      role: target.role,
      customerId: target.customerId ?? '',
      disabled: target.disabled,
      password: '',
    });
  }

  const editingSelf = Boolean(edit && edit.user.id === currentUserId);

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit || editPending) return;
    setEditError(null);
    if (!roleOptions(isGlobalAdmin).includes(edit.role)) {
      setEditError('That role cannot be assigned from this account.');
      return;
    }
    if (edit.password && edit.password.length < 8) {
      setEditError('The new password must be at least 8 characters, or leave it blank to keep the current one.');
      return;
    }
    const payload: UserUpdateInput = {
      role: edit.role,
      disabled: edit.disabled,
    };
    if (isGlobalAdmin) payload.customerId = edit.customerId;
    if (edit.password) payload.password = edit.password;

    setEditPending(true);
    try {
      const response = await api.updateUser(edit.user.id, payload);
      replaceUser(response.user);
      setEdit(null);
      toast({ kind: 'success', title: 'User updated', message: response.user.email });
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setEditPending(false);
    }
  }

  async function confirmDelete() {
    if (!userToDelete || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await api.deleteUser(userToDelete.id);
      setUsers((current) => current.filter((item) => item.id !== userToDelete.id));
      toast({ kind: 'success', title: 'User deleted', message: userToDelete.email });
      setUserToDelete(null);
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeletePending(false);
    }
  }

  const availableRoles = roleOptions(isGlobalAdmin);

  return (
    <div className="page users-page">
      <PageHeader
        title="Users"
        description="Accounts, roles and tenant assignments. Tenant administrators manage operators and viewers within their own customer."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            {!loading && <Icon name="refresh" size={15} />}
            Refresh
          </Button>
        }
      />

      {!isGlobalAdmin && (
        <Callout tone="info" title="Tenant administration">
          You can create and manage operators and viewers for{' '}
          <strong>{customerName(user?.customerId)}</strong>. Administrator accounts are managed by a global administrator.
        </Callout>
      )}

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <section className="card user-form-card">
        <div className="card-header">
          <div>
            <h3>Create user</h3>
            <p className="card-subtitle">
              {isGlobalAdmin
                ? 'Assign a role and optionally scope the account to a customer.'
                : 'New accounts are created inside your customer scope.'}
            </p>
          </div>
        </div>
        <form className="form-grid" onSubmit={(event) => void handleCreate(event)}>
          <Field label="Email" htmlFor="new-user-email">
            <input
              id="new-user-email"
              className="input"
              type="email"
              value={createEmail}
              onChange={(event) => {
                setCreateEmail(event.target.value);
                if (createError) setCreateError(null);
              }}
              placeholder="operator@company.example"
              autoComplete="off"
              disabled={creating}
              required
            />
          </Field>
          <Field label="Password" htmlFor="new-user-password" hint="At least 8 characters.">
            <input
              id="new-user-password"
              className="input"
              type="password"
              value={createPassword}
              onChange={(event) => {
                setCreatePassword(event.target.value);
                if (createError) setCreateError(null);
              }}
              autoComplete="new-password"
              minLength={8}
              disabled={creating}
              required
            />
          </Field>
          <Field label="Role" htmlFor="new-user-role">
            <select
              id="new-user-role"
              className="input select"
              value={createRole}
              onChange={(event) => {
                setCreateRole(event.target.value as Role);
                if (createError) setCreateError(null);
              }}
              disabled={creating}
            >
              {availableRoles.map((role) => (
                <option key={role} value={role}>
                  {roleLabel(role)}
                </option>
              ))}
            </select>
          </Field>
          {isGlobalAdmin && (
            <Field label="Customer" htmlFor="new-user-customer" hint="Leave as global for an unrestricted account.">
              <select
                id="new-user-customer"
                className="input select"
                value={createCustomerId}
                onChange={(event) => {
                  setCreateCustomerId(event.target.value);
                  if (createError) setCreateError(null);
                }}
                disabled={creating}
              >
                <option value="">Global (no customer)</option>
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {createError && <ErrorBanner message={createError} />}
          <div className="form-actions span-all">
            <Button type="submit" variant="primary" loading={creating}>
              {creating ? 'Creating…' : 'Create user'}
            </Button>
          </div>
        </form>
      </section>

      <section className="card table-card">
        <div className="card-header">
          <div>
            <h3>Accounts</h3>
            <p className="card-subtitle">
              {users.length} {users.length === 1 ? 'account' : 'accounts'} visible to this administrator.
            </p>
          </div>
        </div>

        {loading && users.length === 0 ? (
          <LoadingPanel label="Loading users…" />
        ) : users.length === 0 && !loading ? (
          <EmptyState title="No users" message="Create an account above to get started." />
        ) : (
          <div className="table-wrap">
            <table className="data-table compact users-table">
              <caption className="sr-only">User accounts</caption>
              <thead>
                <tr>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last login</th>
                  <th scope="col">Created</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((item) => {
                  const manageable = canManageUser(item);
                  const isSelf = item.id === currentUserId;
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="user-email-cell">
                          <span className="primary-cell">{item.email}</span>
                          {isSelf && <Badge tone="neutral">You</Badge>}
                        </div>
                      </td>
                      <td>
                        <Badge tone={ROLE_TONE[item.role]}>{roleLabel(item.role)}</Badge>
                      </td>
                      <td>{customerName(item.customerId)}</td>
                      <td>
                        <Badge tone={item.disabled ? 'danger' : 'success'}>{item.disabled ? 'Disabled' : 'Active'}</Badge>
                      </td>
                      <td className="nowrap">{item.lastLoginAt ? formatDate(item.lastLoginAt) : 'Never'}</td>
                      <td className="nowrap">{formatDate(item.createdAt)}</td>
                      <td>
                        {manageable ? (
                          <div className="row-actions">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEdit(item)}
                              title={`Edit ${item.email}`}
                            >
                              <Icon name="edit" size={14} />
                              Edit
                            </Button>
                            {!isSelf && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="danger-text"
                                onClick={() => {
                                  setDeleteError(null);
                                  setUserToDelete(item);
                                }}
                                title={`Delete ${item.email}`}
                              >
                                <Icon name="trash" size={14} />
                                Delete
                              </Button>
                            )}
                          </div>
                        ) : (
                          <span className="muted" title="This account cannot be managed from your role.">
                            {isSelf ? 'Current user' : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={Boolean(edit)}
        title="Edit user"
        onClose={() => {
          if (!editPending) {
            setEdit(null);
            setEditError(null);
          }
        }}
      >
        {edit && (
          <form className="form-stack" onSubmit={(event) => void handleEditSubmit(event)}>
            <div className="edit-user-banner">
              <span className="detail-label">Account</span>
              <strong>{edit.user.email}</strong>
              <span className="muted small">
                {customerName(edit.user.customerId)} · created {formatDate(edit.user.createdAt)}
              </span>
            </div>
            <div className="form-grid">
              <Field
                label="Role"
                htmlFor="edit-user-role"
                hint={editingSelf ? 'You cannot change your own role here.' : undefined}
              >
                <select
                  id="edit-user-role"
                  className="input select"
                  value={edit.role}
                  onChange={(event) => {
                    setEdit({ ...edit, role: event.target.value as Role });
                    if (editError) setEditError(null);
                  }}
                  disabled={editPending || editingSelf}
                >
                  {availableRoles.map((role) => (
                    <option key={role} value={role}>
                      {roleLabel(role)}
                    </option>
                  ))}
                </select>
              </Field>
              {isGlobalAdmin ? (
                <Field
                  label="Customer"
                  htmlFor="edit-user-customer"
                  hint={
                    editingSelf
                      ? 'You cannot change your own customer scope here.'
                      : 'Leave as global for an unrestricted account.'
                  }
                >
                  <select
                    id="edit-user-customer"
                    className="input select"
                    value={edit.customerId}
                    onChange={(event) => {
                      setEdit({ ...edit, customerId: event.target.value });
                      if (editError) setEditError(null);
                    }}
                    disabled={editPending || editingSelf}
                  >
                    <option value="">Global (no customer)</option>
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <Field label="Customer" htmlFor="edit-user-customer-readonly" hint="Tenant administrators cannot move users between customers.">
                  <input
                    id="edit-user-customer-readonly"
                    className="input"
                    type="text"
                    value={customerName(edit.user.customerId)}
                    readOnly
                    disabled
                  />
                </Field>
              )}
              <Field
                label="New password (optional)"
                htmlFor="edit-user-password"
                hint="Leave blank to keep the current password. Otherwise use at least 8 characters."
                className="span-2"
              >
                <input
                  id="edit-user-password"
                  className="input"
                  type="password"
                  value={edit.password}
                  onChange={(event) => {
                    setEdit({ ...edit, password: event.target.value });
                    if (editError) setEditError(null);
                  }}
                  autoComplete="new-password"
                  disabled={editPending}
                />
              </Field>
            </div>
            <label className="checkbox-field" htmlFor="edit-user-disabled">
              <input
                id="edit-user-disabled"
                type="checkbox"
                checked={edit.disabled}
                onChange={(event) => {
                  setEdit({ ...edit, disabled: event.target.checked });
                  if (editError) setEditError(null);
                }}
                disabled={editPending || edit.user.id === currentUserId}
              />
              <span>
                <strong>Disable account</strong>
                <small>
                  {edit.user.id === currentUserId
                    ? 'You cannot disable your own account.'
                    : 'The user cannot sign in while the account is disabled.'}
                </small>
              </span>
            </label>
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

      <ConfirmDialog
        open={Boolean(userToDelete)}
        title="Delete user"
        message={
          <>
            Permanently delete <strong>{userToDelete?.email}</strong>? The account will lose access immediately. This
            cannot be undone.
          </>
        }
        confirmLabel="Delete user"
        pending={deletePending}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deletePending) {
            setUserToDelete(null);
            setDeleteError(null);
          }
        }}
      />
    </div>
  );
}
