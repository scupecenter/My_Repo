import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { HseIncidents } from '@/pages/HseIncidents';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** N-125 (contract 0.15.2300): the HSE incident module. Off by default; the switch is in Settings > Registers > HSE incidents; the page shows the rates. */
const openSettings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/hse' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('HSE incident module', () => {
  it('is off by default: the page says so and the rate and exposure calls answer 404', async () => {
    await signIn('pm');
    expect((await api.get<{ enabled: boolean }>('/hse/incidents/config')).enabled).toBe(false);
    expect(await errCode(api.get('/hse/incidents/rates', { query: { from: '2026-01-01', to: '2026-12-31', group_by: 'month' } }))).toBe('404:not_found');
    renderApp(<Routes><Route path="/hse/incidents" element={<HseIncidents />} /></Routes>, { route: '/hse/incidents' });
    expect(await screen.findByTestId('hse-off')).toBeInTheDocument();
  }, 30_000);

  it('the switch saves with a reason, then the page shows the incidents and the rate follows the hours entered', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    openSettings();
    const sw = await screen.findByTestId('hse-enabled');
    expect(sw).not.toBeChecked();
    expect(screen.getByTestId('hse-save')).toBeDisabled();
    await u.click(sw);
    await u.click(screen.getByTestId('hse-save'));
    await u.type(await screen.findByTestId('hse-dialog-reason'), 'Switch the module on');
    await u.click(screen.getByTestId('hse-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean }>('/hse/incidents/config')).enabled).toBe(true));
    const r = await api.get<{ items: { recordable: number; rate: number | null }[] }>('/hse/incidents/rates', { query: { from: '2026-01-01', to: '2026-12-31', group_by: 'month' } });
    expect(r.items.length).toBe(2);
    expect(r.items.every((x) => x.rate === null)).toBe(true);
    await api.put('/hse/incidents/exposure', { body: { site_id: 'site-1', month: '2026-03-15', hours: 100000 } });
    const r2 = await api.get<{ items: { group_key: string; rate: number | null }[] }>('/hse/incidents/rates', { query: { from: '2026-01-01', to: '2026-12-31', group_by: 'month' } });
    expect(r2.items.find((x) => x.group_key === '2026-03')?.rate).toBe(2);
  }, 30_000);

  it('the server refuses a missing reason, a stale version and a negative base', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/hse/incidents/settings');
    const put = (body: object, version = cur.version) => api.put('/hse/incidents/settings', { version, body });
    expect(await errCode(put({ enabled: true }))).toBe('422:validation_failed');
    expect(await errCode(put({ enabled: true, reason: 'Rules test' }, cur.version + 5))).toBe('412:precondition_failed');
    expect(await errCode(put({ rate_base_hours: 0, reason: 'Rules test' }))).toBe('422:validation_failed');
  }, 30_000);
});
