import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DEFAULT_OFF_CARDS } from './dashboardLayout';
import { PartnerBarsCard, PartnersCard } from './dashboardPartners';

vi.mock('@/api/dashboardPartners', () => ({
  useDashboardPartners: () => ({
    data: {
      ref_date: '2026-12-04',
      items: [
        { party_id: 'p1', name: 'Contractor One', stream: 'CW', sites: 8, prime_done: 3, prime_applicable: 8, done: 14, applicable: 24, progress_pct: 58.3, on_time_pct: 75, open_work: 4, behind_baseline: 2, open_issues: 5,
          milestones: [{ code: 'MS4', name: 'Site RFI', name_ar: 'جاهزية الموقع', done: 3, applicable: 8, planned: 4 }] },
        { party_id: 'p2', name: 'Vendor Two', stream: 'TE', sites: 2, prime_done: 0, prime_applicable: 2, done: 0, applicable: 8, progress_pct: 0, on_time_pct: null, open_work: 0, behind_baseline: 0, open_issues: null, milestones: [] },
      ],
    },
  }),
}));

describe('Dashboard: partners (SC-26, SC-27)', () => {
  it('shows the scorecard row with n/a for missing on time and issues', async () => {
    renderApp(<PartnersCard q={{}} />, { route: '/dashboard' });
    const r = await screen.findByTestId('dash-partners-row-p1');
    expect(r).toHaveTextContent('Contractor One');
    expect(r).toHaveTextContent('3/8');
    expect(r).toHaveTextContent('58.3%');
    expect(screen.getByTestId('dash-partners-row-p2')).toHaveTextContent('n/a');
  });
  it('draws the mini bar at the done share', async () => {
    renderApp(<PartnerBarsCard q={{}} />, { route: '/dashboard' });
    const f = await screen.findByTestId('dash-partnerbars-fill-p1-MS4');
    expect(f.getAttribute('style')).toContain('38%');
  });
  it('are off by default', () => {
    expect(DEFAULT_OFF_CARDS).toContain('partners');
    expect(DEFAULT_OFF_CARDS).toContain('partnerbars');
  });
});
