import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { OpsIssueCausesCard } from './dashboardIssueCauses';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

describe('Dashboard card: Issues by cause', () => {
  it('counts every site by category, shows the manual issues beside it and links to the sites', async () => {
    server.use(http.get(`${API_BASE}/issues/stage-causes`, () => HttpResponse.json({
      items: [],
      by_category: [{ code: 'Civil', label_en: 'Civil works', label_ar: null, computed: 5, blocked: 1, late: 2, on_track: 2, manual: 3, site_codes: ['S1', 'S2'] }],
      by_reason: [{ code: null, label_en: null, label_ar: null, count: 5 }],
      counts: { total: 5, blocked: 1, late: 2, on_track: 2, manual_open: 3 },
    })));
    await signIn('pm');
    renderApp(<OpsIssueCausesCard />);
    expect(await screen.findByTestId('dash-causes-n-Civil')).toHaveTextContent('5');
    expect(screen.getByTestId('dash-causes-manual-Civil')).toHaveTextContent('3');
    expect(screen.getByTestId('dash-causes-total')).toHaveTextContent('5');
    expect(screen.getByTestId('dash-causes-link-Civil')).toHaveAttribute('href', '/sites?site_codes=S1%2CS2');
  });
});
