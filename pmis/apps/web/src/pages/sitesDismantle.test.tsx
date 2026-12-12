import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { sitePhases } from '@/lib/sitePhases';
import { Sites } from './Sites';

/** Q41: the Dismantle sub-section once the API carries the stream (migration 4150, PR #2751): the qualifying sites with the
 * register's parts, and the read-only badge in the other sub-sections. */
const STREAMS = [
  { code: 'DESIGN_ACQ', name_en: 'Design & Acquisition', name_ar: null, sort_order: 1 },
  { code: 'CW', name_en: 'Civil Works', name_ar: null, sort_order: 2 },
  { code: 'TE', name_en: 'Installation (TE)', name_ar: null, sort_order: 3 },
  { code: 'CLOSURE', name_en: 'Handover & Closure', name_ar: null, sort_order: 4 },
  { code: 'DISMANTLE', name_en: 'Dismantle', name_ar: 'الفك', sort_order: 99 },
];
const st = (code: string, state: string) => ({ code, name_en: STREAMS.find((s) => s.code === code)?.name_en ?? code, name_ar: null, sort_order: STREAMS.find((s) => s.code === code)?.sort_order ?? 0, state, current_stage: null, done_tasks: state === 'in_progress' ? 1 : 0, total_tasks: 2, late_count: 0, milestone_date: null });
const TR101 = {
  id: '11111111-1111-4111-8111-111111111111', site_code: 'TR101', name: 'Tower 101', region_id: 1, overall_status: 'in_progress',
  rail: [], views: [], streams: STREAMS.map((s) => st(s.code, s.code === 'DISMANTLE' ? 'in_progress' : 'na')),
  dismantle: { state: 'open', parts: { cw: 'closed', te: 'open' } },
};
const TR102 = {
  id: '22222222-2222-4222-8222-222222222222', site_code: 'TR102', name: 'Tower 102', region_id: 1, overall_status: 'in_progress',
  rail: [], views: [], streams: STREAMS.map((s) => st(s.code, 'na')),
};
const page = (items: unknown[]) => HttpResponse.json({ items, page: { limit: 50, next_cursor: null, total: items.length }, counts: { total: items.length, filtered: items.length } });

function mockSites() {
  server.use(http.get(`${API_BASE}/sites`, ({ request }) => {
    const u = new URL(request.url).searchParams;
    const stream = u.get('stream');
    if (u.get('limit') === '1') return page([TR101]);
    return page(stream === 'DISMANTLE' ? [TR101] : [TR101, TR102]);
  }));
}

describe('Site Register > Dismantle sub-section (Q41)', () => {
  it('a real DISMANTLE stream lists the qualifying sites with the register parts, not a redirect', async () => {
    await signIn('pm');
    mockSites();
    renderApp(<Sites />, { route: '/sites?stream=DISMANTLE' });
    // the unfiltered list shows until the streams answer makes the stream real; the Dismantle columns only exist after that
    expect(await screen.findByTestId('dismantle-cw-TR101')).toHaveTextContent('Closed');
    await waitFor(() => expect(screen.queryByTestId('site-row-TR102')).not.toBeInTheDocument());
    expect(screen.getByTestId('stream-state-TR101')).toHaveTextContent('In progress');
    expect(screen.getByTestId('dismantle-te-TR101')).toHaveTextContent('Open');
    expect(screen.getByTestId('dismantle-open-TR101')).toHaveAttribute('href', `/sites/${TR101.id}?stream=DISMANTLE`);
    expect(screen.queryByTestId('dismantle-badge-TR101')).not.toBeInTheDocument(); // no badge inside the Dismantle sub-section itself
  }, 20_000);

  it('the CW sub-section shows the read-only Dismantle badge only on a site with a Dismantle record', async () => {
    await signIn('pm');
    mockSites();
    renderApp(<Sites />, { route: '/sites?stream=CW' });
    expect(await screen.findByTestId('dismantle-badge-TR101')).toHaveTextContent('Dismantle');
    expect(screen.queryByTestId('dismantle-badge-TR102')).not.toBeInTheDocument();
  }, 20_000);

  it('the site page Dismantle phase stays the register section even when the API carries the stream', () => {
    const phases = sitePhases(STREAMS, []);
    const d = phases.find((p) => p.code === 'DISMANTLE')!;
    expect(d.placeholder).toBe(true);
    expect(d.stream).toBeNull();
    expect(phases.find((p) => p.code === 'CW')).toMatchObject({ placeholder: false });
  });
});
