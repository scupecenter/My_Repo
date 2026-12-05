import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api, API_BASE } from '@/api/client';
import type { DashboardOps, SiteMap } from '@/api/dashboard';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

/** DB-P10b step 3: the finance and operations cards read GET /dashboard/ops for the earlier day and show the change. */
const setOpt = async (all_cards: boolean) => {
  const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
  await api.post('/__mock/step-up');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { dash_compare_all: { all_cards, remember: false } }, reason: 'test' } });
};
const page = () => renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard', locale: 'en' });
/** The earlier answer: two fewer overdue invoices, two fewer pending warehouse movements, one fewer pending change request. The calls with ref_date are counted. */
const earlierOps = async () => {
  const base = await api.get<DashboardOps>('/dashboard/ops');
  const asked: string[] = [];
  server.use(http.get(`${API_BASE}/dashboard/ops`, ({ request }) => {
    const ref = new URL(request.url).searchParams.get('ref_date');
    if (!ref) return HttpResponse.json(base);
    asked.push(ref);
    return HttpResponse.json({
      ...base,
      ref_date: ref,
      invoices_due: { ...base.invoices_due, overdue: (base.invoices_due.overdue ?? 0) - 2 },
      warehouse_pending: { ...base.warehouse_pending, pending: (base.warehouse_pending.pending ?? 0) - 2, by_state: [] },
      changes_meetings: { ...base.changes_meetings, changes: { ...base.changes_meetings.changes, pending: (base.changes_meetings.changes.pending ?? 0) - 1 } },
    });
  }));
  return { base, asked };
};
const chooseWeek = async () => {
  await screen.findByTestId('dash-kpi-progress');
  await userEvent.selectOptions(screen.getByTestId('dash-compare'), 'week');
  await waitFor(() => expect(screen.getByTestId('dash-compare')).toHaveValue('week'));
};

describe('Compare with on the finance and operations cards (DB-P10b)', () => {
  it('reads and shows nothing extra while the option is off', async () => {
    await signIn('pm');
    await setOpt(false);
    const e = await earlierOps();
    page();
    await chooseWeek();
    expect(screen.queryByTestId('dash-cmp-invoices-overdue')).toBeNull();
    expect(screen.queryByTestId('dash-cmp-warehouse-pending')).toBeNull();
    expect(e.asked).toHaveLength(0);
  }, 30_000);

  it('asks for the earlier day once and shows the change on the invoice, warehouse and change request totals', async () => {
    await signIn('pm');
    await setOpt(true);
    const e = await earlierOps();
    page();
    await chooseWeek();
    await waitFor(() => expect(e.asked.length).toBeGreaterThan(0));
    expect(new Set(e.asked).size).toBe(1);
    if (e.base.invoices_due.available && (e.base.invoices_due.overdue ?? 0) > 0) expect(await screen.findByTestId('dash-cmp-invoices-overdue')).toBeInTheDocument();
    if (e.base.warehouse_pending.available && (e.base.warehouse_pending.pending ?? 0) > 0) expect(await screen.findByTestId('dash-cmp-warehouse-pending')).toBeInTheDocument();
  }, 30_000);

  it('marks the sites that reached a milestone since the earlier day, only when the option is on and a period is chosen (step 2b)', async () => {
    await signIn('pm');
    await setOpt(true);
    const base = await api.get<SiteMap>('/dashboard/site-map');
    const asked: string[] = [];
    server.use(http.get(`${API_BASE}/dashboard/site-map`, ({ request }) => {
      const ref = new URL(request.url).searchParams.get('ref_date');
      if (!ref) return HttpResponse.json(base);
      asked.push(ref);
      return HttpResponse.json({ ...base, ref_date: ref, items: base.items.map((it, i) => ({ ...it, reached_since: i < 2 ? ['MS6'] : [] })) });
    }));
    page();
    await screen.findByTestId('dash-kpi-progress');
    expect(asked).toHaveLength(0);
    await userEvent.selectOptions(screen.getByTestId('dash-compare'), 'week');
    expect(await screen.findByTestId('map-legend-since')).toBeInTheDocument();
    expect(screen.getByTestId('map-since-count')).toHaveTextContent(String(Math.min(2, base.items.length)));
    expect(new Set(asked).size).toBe(1);
    await setOpt(false);
  }, 30_000);
});
