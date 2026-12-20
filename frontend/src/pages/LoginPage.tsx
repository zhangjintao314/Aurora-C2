import { useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { BrandMark } from '../components/BrandMark';
import { Icon } from '../components/Icon';
import { Button, Field, Spinner } from '../components/ui';
import { errorMessage } from '../utils';

const FEATURES = [
  { icon: 'agents' as const, title: 'Live fleet telemetry', text: 'Presence, capabilities and command history across every endpoint.' },
  { icon: 'terminal' as const, title: 'Remote operations', text: 'Shell, files, processes and an interactive desktop in one console.' },
  { icon: 'lock' as const, title: 'Scoped access', text: 'Role and tenant controls for operators, administrators and customers.' },
];

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const locationState = location.state as { from?: unknown } | null;
  const requestedFrom = locationState && typeof locationState.from === 'string' ? locationState.from : '';
  const from = requestedFrom.startsWith('/') && requestedFrom !== '/login' ? requestedFrom : '/dashboard';

  if (user) return <Navigate to={from} replace />;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const normalizedEmail = email.trim();
    if (!normalizedEmail || !password) {
      setError('Enter your email and password.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await login(normalizedEmail, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <div className="login-screen">
      <section className="login-intro" aria-label="About Aurora C2">
        <div className="login-brand">
          <span className="login-brand-mark">
            <BrandMark size={38} />
          </span>
          <span> Aurora C2</span>
        </div>
        <div className="login-intro-body">
          <span className="eyebrow">Control plane</span>
          <h1>
            Command the fleet
            <br />
            from one console.
          </h1>
          <p className="login-lead">
            A focused workspace for endpoint operations, builds, licensing and live desktop sessions.
          </p>
          <ul className="login-features">
            {FEATURES.map((feature) => (
              <li key={feature.title}>
                <span className="login-feature-icon" aria-hidden="true">
                  <Icon name={feature.icon} size={18} />
                </span>
                <span>
                  <strong>{feature.title}</strong>
                  <small>{feature.text}</small>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="login-intro-footer">
          <span className="status-line">
            <span className="pulse-dot" aria-hidden="true" />
            Operator access only
          </span>
          <span>Build 1.0</span>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <div className="login-card-head">
            <span className="eyebrow">Authentication</span>
            <h2>Sign in to your workspace</h2>
            <p>Use your Aurora C2 account to continue.</p>
          </div>

          <form className="login-form" onSubmit={(event) => void handleSubmit(event)}>
            {error && (
              <div className="form-error" role="alert">
                <Icon name="warning" size={16} />
                <span>{error}</span>
              </div>
            )}

            <Field label="Email" htmlFor="login-email">
              <input
                id="login-email"
                name="email"
                type="email"
                className="input"
                placeholder="name@company.example"
                autoComplete="username"
                autoFocus
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (error) setError(null);
                }}
                disabled={submitting}
              />
            </Field>

            <Field label="Password" htmlFor="login-password">
              <div className="password-wrap">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  className="input"
                  placeholder="Your password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (error) setError(null);
                  }}
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((current) => !current)}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  <Icon name={showPassword ? 'eyeOff' : 'eye'} size={17} />
                </button>
              </div>
            </Field>

            <Button type="submit" variant="primary" size="md" loading={submitting} className="login-submit">
              {submitting ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          <p className="login-note">
            <Icon name="lock" size={14} />
            <span>Your session token is stored locally on this device.</span>
          </p>
        </div>

        <footer className="login-footer">
          <span>© {new Date().getFullYear()} Aurora C2</span>
          <span className="login-footer-status">
            {submitting ? (
              <>
                <Spinner size="sm" /> Authenticating
              </>
            ) : (
              'Secure operator console'
            )}
          </span>
        </footer>
      </section>
    </div>
  );
}
