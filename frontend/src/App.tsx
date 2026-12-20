import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { OpsProvider } from './ops';
import { AppShell } from './components/AppShell';
import { BrandMark } from './components/BrandMark';
import { Spinner } from './components/ui';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { AgentsPage } from './pages/AgentsPage';
import { AgentDetailPage } from './pages/AgentDetailPage';
import { BuildsPage } from './pages/BuildsPage';
import { LicensesPage } from './pages/LicensesPage';
import { UsersPage } from './pages/UsersPage';
import { CustomersPage } from './pages/CustomersPage';
import { AuditPage } from './pages/AuditPage';
import { AccountPage } from './pages/AccountPage';
import { AccessDeniedPage, NotFoundPage } from './pages/Errors';

function BootScreen() {
  return (
    <div className="boot-screen" role="status" aria-live="polite">
      <span className="boot-mark">
        <BrandMark size={42} />
      </span>
      <span className="boot-name">Aurora C2</span>
      <span className="boot-status">
        <Spinner size="sm" /> Restoring your session…
      </span>
    </div>
  );
}

function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <BootScreen />;
  if (!user) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <Outlet />;
}

function RequireOperator() {
  const { user } = useAuth();
  if (!user) return null;
  if (user.role === 'viewer') return <AccessDeniedPage requiredLabel="Operator access" />;
  return <Outlet />;
}

function RequireAdmin() {
  const { user } = useAuth();
  if (!user) return null;
  if (user.role !== 'admin') return <AccessDeniedPage requiredLabel="Administrator access" />;
  return <Outlet />;
}

function RequireGlobalAdmin() {
  const { user } = useAuth();
  if (!user) return null;
  if (user.role !== 'admin' || user.customerId) {
    return <AccessDeniedPage requiredLabel="Global administrator access" />;
  }
  return <Outlet />;
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <OpsProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<RequireAuth />}>
                <Route element={<AppShell />}>
                  <Route index element={<Navigate to="/dashboard" replace />} />
                  <Route path="dashboard" element={<DashboardPage />} />
                  <Route path="agents" element={<AgentsPage />} />
                  <Route path="agents/:agentId" element={<AgentDetailPage />} />
                  <Route element={<RequireOperator />}>
                    <Route path="builds" element={<BuildsPage />} />
                    <Route path="licenses" element={<LicensesPage />} />
                  </Route>
                  <Route element={<RequireAdmin />}>
                    <Route path="users" element={<UsersPage />} />
                  </Route>
                  <Route element={<RequireGlobalAdmin />}>
                    <Route path="customers" element={<CustomersPage />} />
                    <Route path="audit" element={<AuditPage />} />
                  </Route>
                  <Route path="account" element={<AccountPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Route>
            </Routes>
          </OpsProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
