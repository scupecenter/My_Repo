import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > System health (N-095): read only, System Admin only. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/health' });

describe('Settings > Data > System health', () => {
  it('shows the overall status, the environment checks (database, version, store, PDF, mail, integrity, jobs), the mail queue and the job table to a System Admin, and offers no write action', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('health-status')).toHaveTextContent(/OK|سليم/);
    for (const c of ['database', 'migrations', 'storage', 'pdf', 'mail', 'integrity', 'jobs']) expect(screen.getByTestId(`health-check-${c}`)).toBeInTheDocument();
    expect(await screen.findByTestId('health-mail')).toBeInTheDocument();
    expect(screen.getByTestId('health-refresh')).toHaveAccessibleName();
    expect(screen.queryByTestId('lp-save')).not.toBeInTheDocument();
  });

  it('shows the PDF engine as not installed without calling it a fault', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('health-check-pdf')).toHaveTextContent(/Not installed|غير مثبَّت/);
    expect(screen.getByTestId('health-status')).toHaveTextContent(/OK|سليم/);
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-health')).toBeInTheDocument();
  });
});
