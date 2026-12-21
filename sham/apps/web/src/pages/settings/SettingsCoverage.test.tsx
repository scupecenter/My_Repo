import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Coverage (Report2 F5/F6/F7): badges, SQL-only keys and backend doors without UI. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/coverage' });

describe('Settings > Data > Coverage', () => {
  it('shows switch badges, a SQL-only setting and a backend door with no UI', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-settings-coverage')).toBeInTheDocument();
    expect(await screen.findByTestId('coverage-switch-observability.client_errors')).toHaveTextContent(/On|مفعّل/);
    expect(screen.getByTestId('coverage-setting-legacy.sql_only_key')).toHaveTextContent(/SQL only|SQL فقط/);
    expect(screen.getByTestId('coverage-door-delivery_retry')).toHaveTextContent(/No UI|بلا واجهة/);
    expect(screen.getByTestId('coverage-summary-settings')).toHaveTextContent('1');
  });

  it('filters to SQL-only settings and registers a backend door with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('coverage-settings');
    await u.click(screen.getByTestId('coverage-only-sql'));
    expect(screen.queryByTestId('coverage-setting-mail.enabled')).not.toBeInTheDocument();
    await u.type(screen.getByTestId('coverage-form-door'), 'coverage_probe');
    await u.type(screen.getByTestId('coverage-form-label-en'), 'Coverage probe');
    await u.type(screen.getByTestId('coverage-form-label-ar'), 'فحص التغطية');
    await u.type(screen.getByTestId('coverage-form-reason'), 'Report2 F5 test');
    await u.click(screen.getByTestId('coverage-register-save'));
    expect(await screen.findByTestId('coverage-door-coverage_probe')).toBeInTheDocument();
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-coverage')).toBeInTheDocument();
  });
});
