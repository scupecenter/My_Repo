import { useTranslation } from 'react-i18next';
import { Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom';
import { PageHeader } from '@/components/PageHeader';
import { IntegrationLinks } from './Links';
import { IntegrationRuns } from './Runs';
import { IntegrationJournal } from './Journal';
import { IntegrationDeadLetter } from './DeadLetter';
import { IntegrationConflicts } from './Conflicts';
import { IntegrationReconciliation } from './Reconciliation';
import { IntegrationHealth } from './Health';
import { IntegrationGraph } from './Graph';

/** The screens of the Integration menu (spec docs/spec/erp-linkage.md): the ops and monitoring home of every ERP link. */
export const INTEGRATION_SCREENS = ['links', 'runs', 'journal', 'dead-letter', 'conflicts', 'reconciliation', 'health', 'graph'] as const;

export function IntegrationLayout() {
  const { t } = useTranslation();
  return (
    <div data-testid="page-integration">
      <PageHeader title={t('integration.title')} subtitle={t('integration.subtitle')} />
      <nav className="mb-3 flex flex-wrap gap-1 border-b border-line pb-2" aria-label={t('integration.title')}>
        {INTEGRATION_SCREENS.map((s) => (
          <NavLink key={s} to={`/integration/${s}`} data-testid={`integration-screen-${s}`} className={({ isActive }) => `btn ${isActive ? 'btn-accent' : ''}`}>{t(`integration.nav_${s.replace(/-/g, '_')}`)}</NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

export function IntegrationRoutes() {
  return (
    <Routes>
      <Route element={<IntegrationLayout />}>
        <Route index element={<Navigate to="links" replace />} />
        <Route path="links" element={<IntegrationLinks />} />
        <Route path="runs" element={<IntegrationRuns />} />
        <Route path="journal" element={<IntegrationJournal />} />
        <Route path="dead-letter" element={<IntegrationDeadLetter />} />
        <Route path="conflicts" element={<IntegrationConflicts />} />
        <Route path="reconciliation" element={<IntegrationReconciliation />} />
        <Route path="health" element={<IntegrationHealth />} />
        <Route path="graph" element={<IntegrationGraph />} />
        <Route path="*" element={<Navigate to="links" replace />} />
      </Route>
    </Routes>
  );
}
