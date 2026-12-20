import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useOpsStatus } from '../ops';
import type { OpsStatus } from '../ops';
import { cx, initials, roleLabel } from '../utils';
import { BrandMark } from './BrandMark';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { Button } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
}

const OPS_LABEL: Record<OpsStatus, string> = {
  connected: 'Live updates',
  connecting: 'Connecting…',
  disconnected: 'Reconnecting',
};

const OPS_TITLE: Record<OpsStatus, string> = {
  connected: 'Operator event stream connected',
  connecting: 'Connecting to the operator event stream',
  disconnected: 'Operator event stream reconnecting. REST refreshes still work.',
};

function titleForPath(pathname: string): string {
  if (pathname === '/dashboard') return 'Dashboard';
  if (pathname === '/agents') return 'Agents';
  if (pathname.startsWith('/agents/')) return 'Agent detail';
  if (pathname === '/builds') return 'Builds';
  if (pathname === '/licenses') return 'Licenses';
  if (pathname === '/users') return 'Users';
  if (pathname === '/customers') return 'Customers';
  if (pathname === '/audit') return 'Audit log';
  if (pathname === '/account') return 'Account';
  return 'Console';
}

export function AppShell() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const opsStatus = useOpsStatus();
  const [loggingOut, setLoggingOut] = useState(false);

  if (!user) return null;

  const isOperator = user.role !== 'viewer';
  const isAdmin = user.role === 'admin';
  const isGlobalAdmin = isAdmin && !user.customerId;

  const operations: NavItem[] = [
    { to: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { to: '/agents', label: 'Agents', icon: 'agents' },
  ];
  if (isOperator) {
    operations.push(
      { to: '/builds', label: 'Builds', icon: 'builds' },
      { to: '/licenses', label: 'Licenses', icon: 'licenses' },
    );
  }

  const administration: NavItem[] = [];
  if (isAdmin) administration.push({ to: '/users', label: 'Users', icon: 'users' });
  if (isGlobalAdmin) {
    administration.push(
      { to: '/customers', label: 'Customers', icon: 'customers' },
      { to: '/audit', label: 'Audit', icon: 'audit' },
    );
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
    <div className="app-shell">
      <aside className="sidebar">
        <Link to="/dashboard" className="brand" aria-label="Aurora C2 dashboard">
          <span className="brand-mark">
            <BrandMark />
          </span>
          <span className="brand-copy">
            <span className="brand-name">Aurora C2</span>
            <span className="brand-subtitle">Operator console</span>
          </span>
        </Link>

        <nav className="sidebar-nav" aria-label="Primary navigation">
          <div className="nav-group">
            <span className="nav-group-label">Operations</span>
            {operations.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                title={item.label}
                className={({ isActive }) => cx('nav-link', isActive && 'active')}
              >
                <Icon name={item.icon} size={18} />
                <span className="nav-label">{item.label}</span>
              </NavLink>
            ))}
          </div>

          {administration.length > 0 && (
            <div className="nav-group">
              <span className="nav-group-label">Administration</span>
              {administration.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  title={item.label}
                  className={({ isActive }) => cx('nav-link', isActive && 'active')}
                >
                  <Icon name={item.icon} size={18} />
                  <span className="nav-label">{item.label}</span>
                </NavLink>
              ))}
            </div>
          )}

          <div className="nav-group">
            <span className="nav-group-label">Personal</span>
            <NavLink
              to="/account"
              title="Account"
              className={({ isActive }) => cx('nav-link', isActive && 'active')}
            >
              <Icon name="account" size={18} />
              <span className="nav-label">Account</span>
            </NavLink>
          </div>
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-rule" />
          <Button
            variant="ghost"
            size="sm"
            className="sidebar-logout"
            onClick={() => void handleLogout()}
            loading={loggingOut}
            title="Sign out of Aurora C2"
          >
            {!loggingOut && <Icon name="logout" size={16} />}
            <span>Sign out</span>
          </Button>
          <span className="sidebar-version">Control plane v1.0</span>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            <span className="topbar-kicker">Aurora C2</span>
            <span className="topbar-divider" aria-hidden="true">
              /
            </span>
            <span className="topbar-title">{titleForPath(location.pathname)}</span>
          </div>
          <div className="topbar-right">
            <span className={cx('ops-indicator', `ops-${opsStatus}`)} title={OPS_TITLE[opsStatus]} role="status">
              <span className="ops-dot" aria-hidden="true" />
              <span className="ops-label">{OPS_LABEL[opsStatus]}</span>
            </span>
            <span className="topbar-separator" aria-hidden="true" />
            <div className="topbar-user" title={`${user.email} · ${roleLabel(user.role)}`}>
              <span className="avatar" aria-hidden="true">
                {initials(user.email)}
              </span>
              <span className="topbar-user-copy">
                <span className="topbar-email">{user.email}</span>
                <span className="topbar-role">{roleLabel(user.role)}</span>
              </span>
            </div>
          </div>
        </header>

        <main className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
