import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DashboardAlertsStrip } from './DashboardAlertsStrip';

const data = vi.hoisted(() => ({ v: undefined as unknown }));
vi.mock('@/api/dashboard', () => ({ useAlertsStrip: () => ({ data: data.v }) }));

const show = () => render(<MemoryRouter><DashboardAlertsStrip /></MemoryRouter>);

describe('DashboardAlertsStrip (0.15.1070)', () => {
  it('draws nothing before the answer', () => {
    data.v = undefined;
    show();
    expect(screen.queryByTestId('dash-alerts-strip')).toBeNull();
  });
  it('shows expiry, job and link chips with a link each', () => {
    data.v = { expiries: [{ register_key: 'permits_hse', name_en: 'Permits', name_ar: null, field: 'valid_to', expired: 1, soon: 3, lead_days: 30 }], failed_jobs: { count: 2, names: ['x'] }, link_health: { links: 1, orphan_rows: 4 } };
    show();
    expect(screen.getByTestId('dash-alert-exp-permits_hse')).toHaveAttribute('href', '/registers/permits_hse');
    expect(screen.getByTestId('dash-alert-jobs')).toHaveAttribute('href', '/admin/logs/job-runs');
    expect(screen.getByTestId('dash-alert-links')).toBeTruthy();
  });
  it('says nothing needs attention when empty, and hides admin chips when null', () => {
    data.v = { expiries: [], failed_jobs: null, link_health: null };
    show();
    expect(screen.getByTestId('dash-alerts-none')).toBeTruthy();
    expect(screen.queryByTestId('dash-alert-jobs')).toBeNull();
  });
});
