import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api, API_BASE } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { buildDashboard } from '@/mocks/dashboardData';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

const setOpt = async (v: { all_cards: boolean; remember: boolean }) => {
  const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
  await api.post('/__mock/step-up');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { dash_compare_all: v }, reason: 'test' } });
};
const page = () => renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard', locale: 'en' });
const earlier = () => {
  const base = buildDashboard(new URLSearchParams());
  server.use(http.get(`${API_BASE}/dashboard`, ({ request }) => {
    const prev = !!new URL(request.url).searchParams.get('ref_date');
    return HttpResponse.json({ ...base, headline: { ...base.headline, sites_total: base.headline.sites_total - (prev ? 3 : 0) } });
  }));
};

describe('Compare with on every headline card (DB-P10)', () => {
  it('stays as before while the option is off: only the two original cards show the change', async () => {
    await signIn('pm');
    earlier();
    page();
    await screen.findByTestId('dash-kpi-progress');
    await userEvent.click(screen.getByTestId('dash-compare'));
    await userEvent.click(await screen.findByTestId(`dash-compare-opt-week`));
    await waitFor(() => expect(screen.queryByTestId('dash-sites-total-change')).toBeNull());
  }, 30_000);

  it('shows the change of the sites total with the one chosen period when all_cards is on', async () => {
    await signIn('pm');
    await setOpt({ all_cards: true, remember: false });
    earlier();
    page();
    await screen.findByTestId('dash-kpi-progress');
    await userEvent.click(screen.getByTestId('dash-compare'));
    await userEvent.click(await screen.findByTestId(`dash-compare-opt-week`));
    expect(await screen.findByTestId('dash-sites-total-change')).toHaveTextContent('+3 vs last week');
  }, 30_000);
});
