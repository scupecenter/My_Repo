import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { resetScheduleHealth } from '@/mocks/handlers.scheduleHealth';
import { SiteRollups } from '@/components/SiteRollups';
import { renderApp, signIn } from '@/test/utils';
import { ScheduleHealth } from './settings/ScheduleHealth';

/** B12 (migration 9534): schedule-health thresholds save with a reason; the site page shows its rollup cards. */
beforeEach(() => resetScheduleHealth());

describe('schedule health thresholds', () => {
  it('saves new thresholds with If-Match and a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/dashboard" element={<ScheduleHealth />} /></Routes>, { route: '/admin/settings/dashboard' });
    const u = userEvent.setup();
    const bei = await screen.findByTestId('sched-health-bei');
    await u.clear(bei);
    await u.type(bei, '0.9');
    await u.click(await screen.findByTestId('sched-health-save'));
    const dlg = await screen.findByTestId('sched-health-dialog');
    expect(dlg).toBeInTheDocument();
    await u.type(await screen.findByTestId('sched-health-dialog-reason'), 'Owner asked for a lower BEI line');
    await u.click(screen.getByTestId('sched-health-dialog-submit'));
    await waitFor(async () => {
      const s = await api.get<{ thresholds: { bei_min: number }; version: number }>('/settings/schedule-health');
      expect(s.thresholds.bei_min).toBe(0.9);
      expect(s.version).toBe(2);
    });
  });
});

describe('site rollup cards', () => {
  it('shows the catalogue cards of the site', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/sites/:id" element={<SiteRollups siteId="s1" />} /></Routes>, { route: '/sites/s1' });
    const card = await screen.findByTestId('site-rollup-snag_count');
    expect(card).toHaveTextContent('Open issues');
    expect(card).toHaveTextContent('3');
  });
});
