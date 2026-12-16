import { lazy, Suspense } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AppProviders } from './providers';
import { Shell } from './shell';

import { PwaStatus } from './pwa';
import { useCompany, useSession } from './session';
import { AuthLayout } from './auth-ui';
import { Button, ErrorState, LoadingState } from './kit';

// Account screens load on demand: a signed-in crew member opening the app never needs them.
const Login = lazy(() => import('./auth').then((m) => ({ default: m.Login })));
const Signup = lazy(() => import('./auth').then((m) => ({ default: m.Signup })));
const VerifyEmail = lazy(() => import('./auth').then((m) => ({ default: m.VerifyEmail })));
const Recovery = lazy(() => import('./auth').then((m) => ({ default: m.Recovery })));
const ResetPassword = lazy(() => import('./auth').then((m) => ({ default: m.ResetPassword })));
const Invitation = lazy(() => import('./auth').then((m) => ({ default: m.Invitation })));
const CompanySetup = lazy(() => import('./auth').then((m) => ({ default: m.CompanySetup })));
const ToolSurface = lazy(() => import('./field').then((m) => ({ default: m.ToolSurface })));
const ToolSheet = lazy(() => import('./field').then((m) => ({ default: m.ToolSheet })));
const WarehousesPage = lazy(() => import('./workspace-pages').then((m) => ({ default: m.WarehousesPage })));
const AccessPage = lazy(() => import('./workspace-pages').then((m) => ({ default: m.AccessPage })));
const RegisterTool = lazy(() => import('./registration').then((m) => ({ default: m.RegisterTool })));
const OperationsPage = lazy(() => import('./operations').then((m) => ({ default: m.OperationsPage })));
const ReconciliationsPage = lazy(() => import('./operations').then((m) => ({ default: m.ReconciliationsPage })));
const PeoplePage = lazy(() => import('./people').then((m) => ({ default: m.PeoplePage })));
const JobsPage = lazy(() => import('./jobs').then((m) => ({ default: m.JobsPage })));
const CatalogPage = lazy(() => import('./catalog').then((m) => ({ default: m.CatalogPage })));
const SettingsPage = lazy(() => import('./settings').then((m) => ({ default: m.SettingsPage })));
const TrainingPage = lazy(() => import('./training'));
const ActivityPage = lazy(() => import('./activity').then((m) => ({ default: m.ActivityPage })));
const LabelsPage = lazy(() => import('./unit-code-pages').then((m) => ({ default: m.LabelsPage })));
const CodeLookup = lazy(() => import('./unit-code-pages').then((m) => ({ default: m.CodeLookup })));
const DirectoryPage = lazy(() => import('./directory').then((m) => ({ default: m.DirectoryPage })));

function RequireAccount() {
  const { session, member, loading, error, refresh } = useSession();
  const location = useLocation();
  if (loading) return <LoadingState label="Opening your workspace…" />;
  // A saved session keeps the workspace open while the connection is down.
  if (error && !session)
    return (
      <AuthLayout
        title="Can’t reach your workspace"
        description="Check your connection and try again. Your account has not been signed out."
      >
        <Button fullWidth onClick={() => void refresh()}>
          Try again
        </Button>
      </AuthLayout>
    );
  if (!session)
    return (
      <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`} replace />
    );
  if (!session.memberships.length || !member) return <Navigate to="/company-setup" replace />;
  return <Outlet />;
}
function Permit({ capabilities }: { capabilities: string[] }) {
  const c = useCompany();
  return capabilities.every(c.can) ? (
    <Outlet />
  ) : (
    <ErrorState message="Your company permissions do not allow access to this page." />
  );
}
function Home() {
  const c = useCompany();
  return (
    <Navigate
      to={
        c.can('tools.manage') || c.managed_warehouse_ids.length
          ? '/app/operations'
          : c.can('tools.read')
            ? '/app/mine'
            : '/app/jobs'
      }
      replace
    />
  );
}
export function App() {
  return (
    <AppProviders>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <PwaStatus />
      <Suspense fallback={<LoadingState />}>
        <Routes>
          <Route path="/" element={<Navigate to="/app" replace />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/forgot-password" element={<Recovery />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/invite/:token" element={<Invitation />} />
          <Route path="/company-setup" element={<CompanySetup />} />
          <Route element={<RequireAccount />}>
            <Route path="/app" element={<Shell />}>
              <Route index element={<Home />} />
              <Route element={<Permit capabilities={['tools.read']} />}>
                <Route path="tools" element={<ToolSurface />}>
                  <Route path="new" element={<RegisterTool />} />
                  <Route path=":assetId" element={<ToolSheet />} />
                </Route>
                <Route path="flagged" element={<ToolSurface field="flagged" />}>
                  <Route path=":assetId" element={<ToolSheet />} />
                </Route>
                <Route path="mine" element={<ToolSurface field="mine" />}>
                  <Route path="new" element={<RegisterTool />} />
                  <Route path=":assetId" element={<ToolSheet />} />
                </Route>
                <Route path="checkout" element={<ToolSurface field="checkout" />}>
                  <Route path=":assetId" element={<ToolSheet />} />
                </Route>
                <Route path="operations" element={<OperationsPage />} />
                <Route path="code/:code" element={<CodeLookup />} />
              </Route>
              <Route element={<Permit capabilities={['tools.manage']} />}>
                <Route path="labels" element={<LabelsPage />} />
              </Route>
              <Route element={<Permit capabilities={['jobs.read']} />}>
                <Route path="jobs" element={<JobsPage />} />
              </Route>
              <Route element={<Permit capabilities={['tools.read', 'jobs.read']} />}>
                <Route path="directory" element={<DirectoryPage />} />
              </Route>
              <Route element={<Permit capabilities={['people.manage']} />}>
                <Route path="people" element={<PeoplePage />} />
                <Route path="access" element={<AccessPage />} />
              </Route>
              <Route element={<Permit capabilities={['catalog.manage']} />}>
                <Route path="catalog" element={<CatalogPage />} />
                <Route path="warehouses" element={<WarehousesPage />} />
              </Route>
              <Route element={<Permit capabilities={['reconciliation.manage']} />}>
                <Route path="reconciliations" element={<ReconciliationsPage />} />
              </Route>
              <Route path="settings" element={<SettingsPage />} />
              <Route path="training" element={<TrainingPage />} />
              <Route path="activity" element={<ActivityPage />} />
            </Route>
          </Route>
          <Route
            path="*"
            element={
              <AuthLayout title="Page not found" description="This address does not match a page in Tool Tracker.">
                <Link className="button button--primary button--full" to="/app">
                  Return to your workspace
                </Link>
              </AuthLayout>
            }
          />
        </Routes>
      </Suspense>
    </AppProviders>
  );
}
