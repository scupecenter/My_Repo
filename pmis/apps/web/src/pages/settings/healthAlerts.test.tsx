import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { alertsInvalid } from './HealthAlerts';
import { SettingsRoutes } from './Settings';

/** C5-10 (migration 10541): the health score change alerts, editable in Settings > Dashboard with their own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('health score change alerts', () => {
  it('the rule: whole numbers, threshold 1 to 100, stale days 1 to 30', () => {
    expect(alertsInvalid(10, 7)).toBe(false);
    expect(alertsInvalid(0, 7)).toBe(true);
    expect(alertsInvalid(101, 7)).toBe(true);
    expect(alertsInvalid(10, 0)).toBe(true);
    expect(alertsInvalid(10, 31)).toBe(true);
    expect(alertsInvalid(10.5, 7)).toBe(true);
    expect(alertsInvalid(NaN, 7)).toBe(true);
  });

  it('shows the stored setting (off by default), blocks an invalid threshold, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const threshold = await screen.findByTestId('health-alerts-threshold');
    expect(threshold).toHaveValue(10);
    expect(screen.getByTestId('health-alerts-stale-days')).toHaveValue(7);
    expect(screen.getByTestId('health-alerts-enabled')).not.toBeChecked();
    expect(screen.getByTestId('health-alerts-save')).toBeDisabled();
    await u.clear(threshold); await u.type(threshold, '0');
    expect(screen.getByTestId('health-alerts-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('health-alerts-save')).toBeDisabled();
    await u.clear(threshold); await u.type(threshold, '5');
    await u.click(screen.getByTestId('health-alerts-enabled'));
    expect(screen.queryByTestId('health-alerts-invalid')).toBeNull();
    await u.click(screen.getByTestId('health-alerts-save'));
    await u.type(await screen.findByTestId('health-alerts-dialog-reason'), 'Owner turns the health alerts on');
    await u.click(screen.getByTestId('health-alerts-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('health-alerts-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('health-alerts-threshold')).toHaveValue(5);
    expect(screen.getByTestId('health-alerts-enabled')).toBeChecked();
  }, 30_000);

  it('the server refuses a bad threshold, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard/health-alerts');
    expect(await errCode(api.put('/settings/dashboard/health-alerts', { version: cur.version, body: { enabled: true, threshold: 0, stale_days: 7, reason: 'Range test' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/dashboard/health-alerts', { version: cur.version, body: { enabled: true, threshold: 10, stale_days: 7, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/dashboard/health-alerts', { version: cur.version + 5, body: { enabled: true, threshold: 10, stale_days: 7, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
