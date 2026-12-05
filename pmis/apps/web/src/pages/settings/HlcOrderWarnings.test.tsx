import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { HlcOrderWarnings } from '@/api/p4c';
import type { RegisterRecord } from '@/api/types';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('G-C6: the HLC order warnings (Settings)', () => {
  it('is off by default, saves with a reason, and then warns the reviewer of an out-of-order HLC record', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/hlc' });
    const u = userEvent.setup();
    const on = await screen.findByTestId('how-enabled') as HTMLInputElement;
    expect(screen.getByTestId('settings-section-registers-hlc')).toHaveTextContent('HLC order warnings');
    expect(on.checked).toBe(false);
    expect(screen.getByTestId('how-step-0-1')).toHaveTextContent('Link Received');
    expect(screen.queryByTestId('how-billing')).toBeNull();
    const h = await api.post<RegisterRecord>('/registers/hlc/records', { body: { site_id: siteIdOf(3), data: { link_received_date: '2026-10-05', installation_date: '2026-10-01' } } });
    expect((h.warnings ?? []).map((w) => w.code)).not.toContain('hlc_order');
    await u.click(on);
    await u.click(screen.getByTestId('how-save'));
    await u.type(await screen.findByTestId('how-dialog-reason'), 'HLC team draft order');
    await u.click(screen.getByTestId('how-dialog-submit'));
    await waitFor(async () => expect((await api.get<HlcOrderWarnings>('/settings/hlc-order-warnings')).enabled).toBe(true));
    expect((await api.get<RegisterRecord>(`/registers/hlc/records/${h.id}`)).warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'hlc_order', path: '/data/installation_date', related_path: '/data/link_received_date' })]));
    expect(await errCode(api.put('/settings/hlc-order-warnings', { version: 1, body: { reason: 'stale', enabled: false, chains: [] } }))).toBe('412:precondition_failed');
    expect(await errCode(api.put('/settings/hlc-order-warnings', { version: 2, body: { reason: 'bad', enabled: true, chains: [['link_received_date', 'meter_no']] } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/hlc-order-warnings', { version: 2, body: { reason: 'bad', enabled: true, chains: [['link_received_date', 'installation_date']], billing_after: null } }))).toBe('422:validation_failed');
  });
});
