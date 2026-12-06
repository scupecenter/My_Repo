import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > System health (N-095): read only, System Admin only. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/health' });

describe('Settings > Data > System health', () => {
  it('shows the overall status, the four checks, the mail queue and the job table to a System Admin, and offers no write action', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('health-status')).toHaveTextContent(/OK|سليم/);
    for (const c of ['database', 'mail', 'integrity', 'jobs']) expect(screen.getByTestId(`health-check-${c}`)).toBeInTheDocument();
    expect(await screen.findByTestId('health-mail')).toBeInTheDocument();
    expect(await screen.findByTestId('health-errors')).toBeInTheDocument();
    expect(screen.getByTestId('health-failed-jobs')).toBeInTheDocument();
    expect(await screen.findByTestId('health-db-total')).toHaveTextContent(/700/);
    expect(screen.getByTestId('health-db-table-audit_log')).toBeInTheDocument();
    expect(screen.getByTestId('health-refresh')).toHaveAccessibleName();
    expect(screen.queryByTestId('lp-save')).not.toBeInTheDocument();
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-health')).toBeInTheDocument();
  });
});
