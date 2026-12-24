import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { api } from '@/api/client';
import { Pmo, pickPmoFoundation } from '@/pages/Pmo';
import { renderApp, signIn, pickSelect } from '@/test/utils';

function open({ route = '/pmo' }: { route?: string } = {}) {
  return renderApp(
    <Routes>
      <Route path="/pmo" element={<Pmo />} />
    </Routes>,
    { route },
  );
}

async function turnOn() {
  const s = await api.get<{ version: number }>('/settings/dashboard/portfolio');
  await api.put('/settings/dashboard/portfolio', { version: s.version, body: { enabled: true, reason: 'test' } });
  // exceptions are off by default (11614); the admin turns them on with the full document
  const e = await api.get<Record<string, unknown> & { version: number }>('/settings/dashboard/portfolio-exceptions');
  await api.put('/settings/dashboard/portfolio-exceptions', { version: e.version, body: { ...e, enabled: true, reason: 'test' } });
}

test('says the rollup is off until an admin turns it on, and the PMO type starts in Controlling', async () => {
  await signIn('pm');
  open();
  expect(await screen.findByTestId('pmo-off')).toBeInTheDocument();
  expect(await screen.findByTestId('pmo-type')).toHaveTextContent('Controlling');
});

test('shows the executive totals, trend and portfolio cards once on', async () => {
  await signIn('pm');
  await turnOn();
  open();
  expect(await screen.findByTestId('pmo-totals-projects')).toHaveTextContent('2');
  // consumer only: the tiles name metrics-dictionary keys; no widget/KPI is defined here (#1942 registry is the one source)
  expect(screen.getByTestId('pmo-totals-projects')).toHaveAttribute('data-metric-key', 'portfolio_projects');
  expect(screen.getByTestId('pmo-totals-spi')).toHaveAttribute('data-metric-key', 'spi');
  expect(await screen.findByTestId('pmo-totals-sites')).toHaveTextContent('16');
  expect(await screen.findByTestId('pmo-totals-progress')).toHaveTextContent('51.7%');
  expect(await screen.findByTestId('pmo-totals-spi')).toHaveTextContent('0.878');
  expect(await screen.findByTestId('pmo-totals-rag')).toHaveTextContent('0 on plan · 1 watch · 1 behind');
  expect(await screen.findByTestId('pmo-trend-2026-11-19')).toHaveTextContent('76.5%');
  expect(await screen.findByTestId('pmo-portfolio-prog-portfolio-progress')).toHaveTextContent('55.2%');
  expect(await screen.findByTestId('pmo-portfolio-unassigned')).toBeInTheDocument();
  // exception-first: decision exceptions render before the totals, with owner and next date,
  // derived from the same rollup rows (north behind plan, BG105/TR115 late sites)
  const exceptions = await screen.findByTestId('pmo-exceptions');
  expect(exceptions).toHaveTextContent('Decision exceptions first');
  expect(screen.getByTestId('pmo-exception-behind_plan:north')).toHaveTextContent('Owner: Demo Admin');
  expect(screen.getByTestId('pmo-exception-late_site:BG105')).toBeInTheDocument();
  expect(exceptions.compareDocumentPosition(screen.getByTestId('pmo-totals')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByTestId('pmo-perf')).toHaveAttribute('data-totals-details-diff', '0');
});

test('picks a project and drills to its regions and sites', async () => {
  const u = userEvent.setup();
  await signIn('pm');
  await turnOn();
  open({ route: '/pmo?level=pmo' });
  await u.click(await screen.findByTestId('pmo-project-program-0-open'));
  expect(await screen.findByTestId('pmo-project-detail-region-1')).toHaveTextContent('Tripoli');
  expect(await screen.findByTestId('pmo-project-detail-best')).toHaveAttribute('href', '/sites/50000000-0000-4000-8000-000000000001');
  expect(await screen.findByTestId('pmo-project-detail-worst')).toHaveAttribute('href', '/sites/50000000-0000-4000-8000-000000000005');
  await pickSelect(u, screen.getByTestId('pmo-picker'), 'north');
  expect(await screen.findByTestId('pmo-project-detail-region-1')).toHaveTextContent('41.0%');
});

test('a portfolio card opens the PMO level filtered to its projects', async () => {
  const u = userEvent.setup();
  await signIn('pm');
  await turnOn();
  open();
  await u.click(await screen.findByTestId('pmo-portfolio-prog-portfolio-open'));
  expect(await screen.findByTestId('pmo-portfolio-filter')).toHaveTextContent('Programme portfolio');
  expect(await screen.findByTestId('pmo-project-program-0')).toBeInTheDocument();
  expect(screen.queryByTestId('pmo-project-north-1')).not.toBeInTheDocument();
});

test('the delivery level links the chosen project to its sites and back to the site dashboard', async () => {
  await signIn('pm');
  await turnOn();
  open({ route: '/pmo?level=delivery&project=program' });
  expect(await screen.findByTestId('pmo-delivery-region-1')).toHaveTextContent('Tripoli');
  expect(await screen.findByTestId('pmo-delivery-best')).toHaveAttribute('href', '/sites/50000000-0000-4000-8000-000000000001');
  expect(await screen.findByTestId('pmo-delivery-dashboard')).toHaveAttribute('href', '/dashboard?tab=pmo');
});

test('shows the PMO type once switched', async () => {
  await signIn('pm');
  await turnOn();
  await api.put('/settings/pmo-type', { body: { type: 'directive', reason: 'test' } });
  open();
  expect(await screen.findByTestId('pmo-type')).toHaveTextContent('Directive');
});

test('the foundation sections mount guarded inside the entry page: absent carrier, no section, page intact', async () => {
  // the resolver: no foundation module in the build -> nothing mounts
  expect(pickPmoFoundation({})).toBeNull();
  // a present foundation module resolves to a mountable component
  const present = pickPmoFoundation({ './PmoDashboard.tsx': async () => ({ PmoDashboard: () => null }) });
  expect(present).not.toBeNull();
  // and the entry page itself renders under the one pmo route either way
  await signIn('pm');
  await turnOn();
  open();
  expect(await screen.findByTestId('pmo-totals-projects')).toHaveTextContent('2');
});

test('density is comfortable by default and compact only tightens spacing (Carbon presentation)', async () => {
  const u = userEvent.setup();
  await signIn('pm');
  await turnOn();
  open();
  expect(await screen.findByTestId('pmo-totals-projects')).toHaveTextContent('2');
  // comfortable is the default; the exception rows are a table with the same text
  expect(screen.getByTestId('page-pmo')).toHaveAttribute('data-density', 'comfortable');
  expect(screen.getByTestId('pmo-density-comfortable')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('pmo-exception-behind_plan:north').getAttribute('role')).toBe('row');
  await u.click(screen.getByTestId('pmo-density-compact'));
  expect(screen.getByTestId('page-pmo')).toHaveAttribute('data-density', 'compact');
  expect(screen.getByTestId('pmo-density-compact')).toHaveAttribute('aria-pressed', 'true');
  // same data, same totals: only spacing changed
  expect(screen.getByTestId('pmo-totals-projects')).toHaveTextContent('2');
  expect(screen.getByTestId('pmo-totals-sites')).toHaveTextContent('16');
  await u.click(screen.getByTestId('pmo-density-comfortable'));
  expect(screen.getByTestId('page-pmo')).toHaveAttribute('data-density', 'comfortable');
});

test('portfolio insight stays unmounted while off and renders its six areas once enabled (10947)', async () => {
  await signIn('pm');
  await turnOn();
  open();
  expect(await screen.findByTestId('pmo-totals-projects')).toHaveTextContent('2');
  // off by default: no insight section mounts (and its queries never run)
  expect(screen.queryByTestId('pmo-insight')).not.toBeInTheDocument();
  const s = await api.get<{ settings: Record<string, unknown>; version: number }>('/settings/dashboard/portfolio-insight');
  expect(s.settings.enabled).toBe(false);
  await api.put('/settings/dashboard/portfolio-insight', { version: s.version, body: { ...s.settings, enabled: true, reason: 'test' } });
  open();
  expect(await screen.findByTestId('pmo-insight')).toHaveTextContent('Portfolio insight');
  expect(await screen.findByTestId('pmo-insight-stakeholder')).toHaveTextContent('Stakeholder engagement');
  expect(await screen.findByTestId('pmo-insight-benchmarking')).toHaveTextContent('Internal benchmarking');
  expect(await screen.findByTestId('pmo-insight-capability')).toHaveTextContent('Telecom capability map');
  expect(await screen.findByTestId('pmo-insight-contractor360')).toHaveTextContent('Contractor 360');
  expect(await screen.findByTestId('pmo-insight-coverage')).toHaveTextContent('Coverage layer');
  expect(await screen.findByTestId('pmo-insight-lessons')).toHaveTextContent('Lessons for new projects');
});
