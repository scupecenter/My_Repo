import { screen } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import type { DashCtx } from './dashboardCtx';
import { card_checkpoints } from './dashboardCheckpoints';
import { DEFAULT_OFF_CARDS } from './dashboardLayout';

const nodes = [
  { code: 'MS1', name_en: 'Site release', name_ar: 'إطلاق الموقع', sites_total: 8, completed: 4, in_progress: 2, not_started: 1, blocked: 1, blocked_available: true },
  { code: 'MS2', name_en: 'Survey', name_ar: 'المسح', sites_total: 0, completed: 0, in_progress: 0, not_started: 0, blocked: 0, blocked_available: true },
  { code: 'MS3', name_en: 'Design', name_ar: 'التصميم', sites_total: 3, completed: 1, in_progress: 0, not_started: 2, blocked_available: false },
];

function Host() {
  const { t } = useTranslation();
  const c = { t, ar: false, d: { pipeline: { nodes } }, sites: () => '/sites', basisNote: () => '' } as unknown as DashCtx;
  return <>{card_checkpoints(c)}</>;
}

describe('Dashboard: detailed checkpoints (SC-13)', () => {
  it('shows one row per applicable milestone, Applicable = Done + In work + Waiting + Blocked, and % done', async () => {
    renderApp(<Host />, { route: '/dashboard' });
    const r1 = await screen.findByTestId('dash-checkpoints-row-MS1');
    expect(r1).toHaveTextContent('Site release');
    expect(r1.textContent).toContain('50%');
    expect(screen.queryByTestId('dash-checkpoints-row-MS2')).toBeNull(); // not applicable: no row
    expect(screen.getByTestId('dash-checkpoints-row-MS3')).toHaveTextContent('n/a'); // blocked history unavailable
    expect(screen.getByTestId('dash-checkpoints-row-MS3').textContent).toContain('33%');
  });
  it('is off by default', () => {
    expect(DEFAULT_OFF_CARDS).toContain('checkpoints');
  });
});
