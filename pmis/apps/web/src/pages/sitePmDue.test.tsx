import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;

// GAP2-13: due preventive-maintenance schedules bound to the site show on the site page itself (any register), with the register named on the row;
// "Create draft" saves one draft as the caller through the register's own path and the schedule moves to its next due date.
async function seedSchedules(siteId: string) {
  await api.put('/settings/pm-schedules', {
    version: 0,
    body: {
      schedules: [
        { id: 'genset-service', name_en: 'Generator service', name_ar: 'صيانة المولد', register_key: 'maintenance_log', site_id: siteId, record_type: null, data: {}, every: 2, unit: 'week', next_due: '2026-01-01', active: true },
        { id: 'other-site-pm', name_en: 'Other site service', register_key: 'maintenance_log', site_id: '50000000-0000-4000-8000-000000009999', record_type: null, data: {}, every: 1, unit: 'month', next_due: '2026-01-01', active: true },
      ],
    },
  });
}

describe('Site due-maintenance panel (GAP2-13)', () => {
  it('shows only the due schedules bound to this site and creates the draft', async () => {
    await signIn('pm');
    const siteId = siteIdOf(2);
    await seedSchedules(siteId);
    renderApp(<SiteAt />, { route: `/sites/${siteId}` });
    const panel = await screen.findByTestId('pm-due');
    expect(await within(panel).findByText('Generator service')).toBeInTheDocument();
    expect(within(panel).getByText('maintenance_log')).toBeInTheDocument();
    expect(within(panel).queryByText('Other site service')).toBeNull();
    const u = userEvent.setup();
    await u.click(within(panel).getByTestId('pm-create-genset-service'));
    // the draft is saved and the schedule moves on: the panel empties and disappears
    await waitFor(() => expect(screen.queryByTestId('pm-due')).toBeNull());
  });

  it('shows nothing when no site-bound schedule is due', async () => {
    await signIn('pm');
    const siteId = siteIdOf(3);
    renderApp(<SiteAt />, { route: `/sites/${siteId}` });
    await screen.findByTestId('site-title');
    expect(screen.queryByTestId('pm-due')).toBeNull();
  });
});
