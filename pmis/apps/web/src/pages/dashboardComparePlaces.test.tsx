import { screen, waitFor, within } from '@testing-library/react';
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

/** DB-P10b: the one Compare with period on the tables and the totals of the lists (regions, streams, SLA, issues, delay). */
const setOpt = async (all_cards: boolean) => {
  const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
  await api.post('/__mock/step-up');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { dash_compare_all: { all_cards, remember: false } }, reason: 'test' } });
};
const page = () => renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard', locale: 'en' });
/** The earlier response: fewer sites in the first region, one stream with fewer done, fewer late SLA tasks, fewer open issues, fewer delay days; the last region is missing. */
const earlier = () => {
  const base = buildDashboard(new URLSearchParams());
  const first = base.regions.items[0]!;
  server.use(http.get(`${API_BASE}/dashboard`, ({ request }) => {
    if (!new URL(request.url).searchParams.get('ref_date')) return HttpResponse.json(base);
    const regions = base.regions.items.slice(0, -1).map((r, i) => (i === 0 ? { ...r, sites_total: r.sites_total - 4, late: (r.late ?? 0) + 2 } : r));
    const streams = base.streams.items.map((s, i) => (i === 0 ? { ...s, counts: { ...s.counts, done: (s.counts.done ?? 0) - 5 } } : s));
    return HttpResponse.json({
      ...base,
      regions: { ...base.regions, items: regions },
      streams: { ...base.streams, items: streams },
      sla: { ...base.sla, totals: { ...base.sla.totals, open_late: base.sla.totals.open_late + 6 } },
      issues: base.issues ? { ...base.issues, open_total: base.issues.open_total - 2 } : base.issues,
      delay: { ...base.delay, total_late_working_days: base.delay.total_late_working_days - 10 },
    });
  }));
  return { first, last: base.regions.items[base.regions.items.length - 1]!, stream: base.streams.items[0]! };
};

describe('Compare with on tables and lists (DB-P10b)', () => {
  it('shows nothing extra while the option is off', async () => {
    await signIn('pm');
    await setOpt(false);
    const e = earlier();
    page();
    await screen.findByTestId('dash-kpi-progress');
    await userEvent.click(screen.getByTestId('dash-compare'));
    await userEvent.click(await screen.findByTestId(`dash-compare-opt-week`));
    await waitFor(() => expect(screen.getByTestId('dash-compare')).toHaveValue('Last week'));
    expect(screen.queryByTestId(`dash-region-${e.first.region_id}-sites-change`)).toBeNull();
    expect(screen.queryByTestId('dash-sla-late-change')).toBeNull();
    expect(screen.queryByTestId('dash-delay-total-change')).toBeNull();
  }, 30_000);

  it('shows the change on the region, stream, SLA, issues and delay figures, and none for a row missing in the earlier response', async () => {
    await signIn('pm');
    await setOpt(true);
    const e = earlier();
    page();
    await screen.findByTestId('dash-kpi-progress');
    await userEvent.click(screen.getByTestId('dash-compare'));
    await userEvent.click(await screen.findByTestId(`dash-compare-opt-week`));
    expect(await screen.findByTestId(`dash-region-${e.first.region_id}-sites-change`)).toHaveTextContent('+4 vs last week');
    expect(screen.getByTestId(`dash-region-${e.first.region_id}-late-change`)).toHaveTextContent('-2 vs last week');
    expect(screen.getByTestId(`dash-stream-${e.stream.code}-done-change`)).toHaveTextContent('+5 vs last week');
    expect(screen.getByTestId('dash-sla-late-change')).toHaveTextContent('-6 vs last week');
    expect(screen.getByTestId('dash-issues-open-change')).toHaveTextContent('+2 vs last week');
    expect(screen.getByTestId('dash-delay-total-change')).toHaveTextContent('+10 vs last week');
    // the last region is not in the earlier response: its row shows no chip, never a zero
    const row = screen.getByTestId(`dash-region-${e.last.region_id}`);
    expect(within(row).queryByTestId(`dash-region-${e.last.region_id}-sites-change`)).toBeNull();
  }, 30_000);

  it('shows the change of the on-hold sites beside the map legend, only when the option is on', async () => {
    const base = buildDashboard(new URLSearchParams());
    server.use(http.get(`${API_BASE}/dashboard`, ({ request }) => {
      if (!new URL(request.url).searchParams.get('ref_date')) return HttpResponse.json(base);
      return HttpResponse.json({ ...base, headline: { ...base.headline, by_overall_status: { ...base.headline.by_overall_status, on_hold: base.headline.by_overall_status.on_hold - 3 } } });
    }));
    await signIn('pm');
    await setOpt(true);
    page();
    await screen.findByTestId('dash-kpi-progress');
    await userEvent.click(screen.getByTestId('dash-compare'));
    await userEvent.click(await screen.findByTestId(`dash-compare-opt-week`));
    expect(await screen.findByTestId('dash-map-hold-change')).toHaveTextContent('+3 vs last week');
    await setOpt(false);
  }, 30_000);
});
