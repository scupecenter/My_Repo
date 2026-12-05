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
    expect(screen.getByTestId('health-refresh')).toHaveAccessibleName();
    expect(screen.queryByTestId('lp-save')).not.toBeInTheDocument();
  });

  it('lists the environment settings grouped, set or not set, with no value and no write action (item 13)', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('health-env')).toBeInTheDocument();
    expect(screen.getByTestId('health-env-group-database')).toBeInTheDocument();
    expect(screen.getByTestId('health-env-DATABASE_URL')).toHaveTextContent('DATABASE_URL');
    expect(screen.getByTestId('health-env-DATABASE_URL-set')).toHaveTextContent(/Set|مضبوط/);
    expect(screen.getByTestId('health-env-PORT-set')).toHaveTextContent(/Not set|غير مضبوط/);
    expect(screen.getByTestId('health-env-DATABASE_URL').textContent).not.toContain('postgres');
    expect(screen.getByTestId('health-env-DATABASE_URL')).toHaveTextContent(/Required|مطلوب/);
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-health')).toBeInTheDocument();
  });
});
