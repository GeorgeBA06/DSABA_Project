import { lazy, Suspense, useEffect } from 'react';
import { AuthProvider, BUSINESS_ROLES, useAuth } from './core/auth';
import { usePathname } from './core/navigation';
import { findResource } from './core/resources';
import { AppLayout } from './ui/Layout';
import { ErrorBanner, Loading, PageHeading, SecondaryButton } from './ui/Shared';
import { AuthPage } from './pages/AuthPage';
import { Dashboard } from './pages/Dashboard';
import { Registry } from './pages/Registry';
import { Details } from './pages/Details';
import { CreateForm } from './pages/Forms';
import { Reports } from './pages/Reports';
import { ReceivingWorkflow } from './pages/Workflows';
import { OperationPage } from './pages/Operations';
import { RatingResult } from './pages/analytics/RatingResult';
import { StatusRequestDetail, WorkList } from './pages/analytics/Operations';
import { SupplierTabs } from './pages/analytics/shared';

const Portfolio = lazy(() =>
  import('./pages/analytics/Portfolio').then((page) => ({ default: page.Portfolio })),
);
const Comparison = lazy(() =>
  import('./pages/analytics/Comparison').then((page) => ({ default: page.Comparison })),
);
const SupplierProfile = lazy(() =>
  import('./pages/analytics/SupplierProfile').then((page) => ({ default: page.SupplierProfile })),
);

function Routes() {
  const { path, location, search, go } = usePathname();
  const { status, can } = useAuth();
  useEffect(() => {
    if (status === 'signedIn' && (path === '/' || path === '/login')) go('/dashboard');
  }, [status, path]);
  if (status === 'loading')
    return (
      <div className="screen-loader">
        <Loading />
      </div>
    );
  if (status === 'guest') return <AuthPage />;
  const segments = path.split('/').filter(Boolean);
  const analyticsAllowed = can(...BUSINESS_ROLES);
  const denied = <ErrorBanner error="Недостаточно прав для просмотра раздела." />;
  const resource = findResource(segments[0] || '');
  let content;
  if (path === '/dashboard' || path === '/') content = <Dashboard go={go} />;
  else if (path === '/analytics')
    content = analyticsAllowed ? <Portfolio key={location} go={go} /> : denied;
  else if (path === '/analytics/compare')
    content = analyticsAllowed ? <Comparison key={location} go={go} /> : denied;
  else if (path === '/operations/work')
    content = analyticsAllowed ? <WorkList key={location} go={go} /> : denied;
  else if (
    segments[0] === 'operations' &&
    segments[1] === 'status-requests' &&
    segments.length === 3
  )
    content = analyticsAllowed ? (
      <StatusRequestDetail key={location} id={segments[2]} go={go} />
    ) : (
      denied
    );
  else if (segments[0] === 'operation' && segments[1])
    content = <OperationPage key={location} kind={segments[1]} id={segments[2]} go={go} />;
  else if (path === '/reports' && can('PROCUREMENT_SPECIALIST', 'PROCUREMENT_MANAGER'))
    content = <Reports />;
  else if (resource) {
    if (!can(...resource.access))
      content = <ErrorBanner error="Недостаточно прав для просмотра раздела." />;
    else if (segments.length === 2 && segments[1] === 'new')
      content = <CreateForm key={resource.id} id={resource.id} go={go} />;
    else if (segments.length === 3 && segments[2] === 'receive' && resource.id === 'orders')
      content = <ReceivingWorkflow type="delivery" id={segments[1]} go={go} />;
    else if (segments.length === 3 && segments[2] === 'inspect' && resource.id === 'deliveries')
      content = <ReceivingWorkflow type="inspection" id={segments[1]} go={go} />;
    else if (segments.length === 3 && segments[2] === 'edit')
      content = (
        <CreateForm
          key={`${resource.id}-${segments[1]}`}
          id={resource.id}
          editId={segments[1]}
          go={go}
        />
      );
    else if (segments.length === 2 && resource.id === 'ratings')
      content = <RatingResult key={location} id={segments[1]} go={go} />;
    else if (segments.length === 2 && resource.id === 'suppliers')
      content =
        new URLSearchParams(search).get('tab') === 'analytics' ? (
          <SupplierProfile key={location} id={segments[1]} go={go} />
        ) : (
          <>
            <SupplierTabs id={segments[1]} analytics={false} go={go} />
            <Details key={location} resourceId={resource.id} id={segments[1]} go={go} />
          </>
        );
    else if (segments.length === 2)
      content = (
        <Details
          key={`${resource.id}-${segments[1]}`}
          resourceId={resource.id}
          id={segments[1]}
          go={go}
        />
      );
    else content = <Registry key={resource.id} id={resource.id} go={go} />;
  } else
    content = (
      <>
        <PageHeading title="Страница не найдена" />
        <section className="card">
          <p>Указанный раздел отсутствует.</p>
          <SecondaryButton onClick={() => go('/dashboard')}>На главную</SecondaryButton>
        </section>
      </>
    );
  return (
    <AppLayout path={path} go={go}>
      <Suspense fallback={<Loading />}>{content}</Suspense>
    </AppLayout>
  );
}
export default function App() {
  return (
    <AuthProvider>
      <Routes />
    </AuthProvider>
  );
}
