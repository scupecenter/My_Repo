import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DEFAULT_OFF_CARDS } from './dashboardLayout';
import { WaitingCard } from './dashboardWaiting';

vi.mock('@/api/dashboardWaiting', () => ({
  useDashboardWaiting: () => ({
    data: {
      ref_date: '2026-12-04', age_days: 30,
      items: [
        { milestone: 'MS4', milestone_name: 'Site RFI', milestone_name_ar: 'جاهزية الموقع', sites: 6, waiting: 3, in_work: 2, blocked: 1, older_30: 2, behind_baseline: 4, open_issues: 5, gate_name: 'RFI Readiness', gate_name_ar: 'جاهزية RFI' },
        { milestone: 'MS6', milestone_name: 'On-Air', milestone_name_ar: 'التشغيل', sites: 1, waiting: 1, in_work: 0, blocked: 0, older_30: 0, behind_baseline: 0, open_issues: null, gate_name: null, gate_name_ar: null },
      ],
    },
  }),
}));

describe('Dashboard: where sites wait (SC-21)', () => {
  it('shows each next milestone with its counts, the gate as the hint, and n/a for issues without the permission', async () => {
    renderApp(<WaitingCard q={{}} />, { route: '/dashboard' });
    const r = await screen.findByTestId('dash-waiting-row-MS4');
    expect(r).toHaveTextContent('Site RFI');
    expect(r.querySelector('td')?.getAttribute('title')).toBe('Gate: RFI Readiness');
    expect(r.textContent).toContain('5');
    expect(screen.getByTestId('dash-waiting-row-MS6')).toHaveTextContent('n/a');
  });
  it('is off by default', () => {
    expect(DEFAULT_OFF_CARDS).toContain('waiting');
  });
});
