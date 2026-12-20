import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Badge, Button, Callout, CopyButton, ErrorBanner, Field, PageHeader } from '../components/ui';
import { Icon } from '../components/Icon';
import { errorMessage, formatDate, initials, roleLabel } from '../utils';

export function AccountPage() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  if (!user) return null;

  async function handlePasswordChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    setSuccess(null);
    if (!currentPassword) {
      setError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setError('The new password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('The new password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('Choose a new password that differs from the current one.');
      return;
    }
    setSaving(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Your password has been changed. Use the new password the next time you sign in.');
      toast({ kind: 'success', title: 'Password updated', message: 'Your password was changed successfully.' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
      toast({ kind: 'info', title: 'Signed out', message: 'Your session has ended.' });
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="page account-page">
      <PageHeader
        title="Account"
        description="Your profile, role and password for this Aurora C2 deployment."
        actions={
          <Button variant="secondary" onClick={() => void handleLogout()} loading={loggingOut}>
            {!loggingOut && <Icon name="logout" size={15} />}
            Sign out
          </Button>
        }
      />

      <div className="split-panels account-layout">
        <section className="card account-profile-card">
          <div className="profile-head">
            <span className="avatar avatar-lg" aria-hidden="true">
              {initials(user.email)}
            </span>
            <div>
              <h3>{user.email}</h3>
              <div className="profile-badges">
                <Badge tone={user.role === 'admin' ? 'accent' : user.role === 'operator' ? 'info' : 'neutral'}>
                  {roleLabel(user.role)}
                </Badge>
                {user.disabled && <Badge tone="danger">Disabled</Badge>}
              </div>
            </div>
          </div>

          <dl className="kv">
            <dt>User ID</dt>
            <dd className="account-id-row">
              <span className="mono wrap-anywhere">{user.id}</span>
              <CopyButton value={user.id} label="Copy" title="Copy user ID" />
            </dd>
            <dt>Scope</dt>
            <dd>{user.customerId ? `Customer ${user.customerId}` : 'Global (no customer)'}</dd>
            <dt>Member since</dt>
            <dd>{formatDate(user.createdAt)}</dd>
            <dt>Last sign-in</dt>
            <dd>{user.lastLoginAt ? formatDate(user.lastLoginAt) : '—'}</dd>
          </dl>

          <Callout tone="info" title="Session">
            Signing out clears the stored token on this device immediately.
          </Callout>
        </section>

        <section className="card account-password-card">
          <div className="card-header">
            <div>
              <h3>Change password</h3>
              <p className="card-subtitle">Choose a new password of at least 8 characters.</p>
            </div>
          </div>
          <form className="form-stack" onSubmit={(event) => void handlePasswordChange(event)}>
            <Field label="Current password" htmlFor="account-current-password">
              <input
                id="account-current-password"
                className="input"
                type="password"
                value={currentPassword}
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  if (error) setError(null);
                  if (success) setSuccess(null);
                }}
                autoComplete="current-password"
                disabled={saving}
                required
              />
            </Field>
            <Field label="New password" htmlFor="account-new-password" hint="At least 8 characters.">
              <input
                id="account-new-password"
                className="input"
                type="password"
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  if (error) setError(null);
                  if (success) setSuccess(null);
                }}
                autoComplete="new-password"
                minLength={8}
                disabled={saving}
                required
              />
            </Field>
            <Field label="Confirm new password" htmlFor="account-confirm-password">
              <input
                id="account-confirm-password"
                className="input"
                type="password"
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  if (error) setError(null);
                  if (success) setSuccess(null);
                }}
                autoComplete="new-password"
                minLength={8}
                disabled={saving}
                required
              />
            </Field>

            {error && <ErrorBanner message={error} />}
            {success && <Callout tone="success">{success}</Callout>}

            <div className="form-actions">
              <Button type="submit" variant="primary" loading={saving}>
                {saving ? 'Updating…' : 'Update password'}
              </Button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
