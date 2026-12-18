import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { ownPath } from '@/components/GlobalScanButton';
import { SettingsRoutes } from './settings/Settings';

/** Item 3: global Scan everywhere; the switch is off by default. */
const stepUpDone = () => api.post('/__mock/step-up');
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('the global Scan setting (off by default)', () => {
  it('is off until an admin switches it on with step-up, a reason and the version', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/scan-everywhere');
    expect(cur).toMatchObject({ enabled: false });
    expect(await api.get('/scan-settings')).toMatchObject({ enabled: false });
    expect(await errCode(api.put('/settings/scan-everywhere', { version: cur.version, body: { enabled: true, reason: 'Switch on global scan' } }))).toBe('401:step_up_required');
    await stepUpDone();
    expect(await errCode(api.put('/settings/scan-everywhere', { version: cur.version, body: { enabled: true, reason: 'no' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/scan-everywhere', { version: cur.version + 5, body: { enabled: true, reason: 'Switch on global scan' } }))).toBe('412:precondition_failed');
    await api.put('/settings/scan-everywhere', { version: cur.version, body: { enabled: true, reason: 'Switch on global scan' } });
    expect(await api.get('/scan-settings')).toMatchObject({ enabled: true });
  });

  it('shows the Settings screen under Screens', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/scan' });
    expect(await screen.findByTestId('page-scan-everywhere')).toBeInTheDocument();
    expect(screen.getByTestId('scan-everywhere-save')).toBeDisabled();
    const u = userEvent.setup();
    await u.click(screen.getByTestId('scan-everywhere-enabled'));
    expect(screen.getByTestId('scan-everywhere-save')).toBeEnabled();
  });
});

describe('the scanned text', () => {
  it('opens only a link of this application, never another site', () => {
    const own = `${window.location.origin}/warehouse?q=ANT-900`;
    expect(ownPath(own)).toBe('/warehouse?q=ANT-900');
    expect(ownPath('https://evil.example/warehouse?q=ANT-900')).toBeNull();
    expect(ownPath('ANT-900')).toBeNull();
  });
});
