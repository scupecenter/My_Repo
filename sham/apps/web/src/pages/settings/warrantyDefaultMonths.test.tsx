import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** GR-4 (contract 0.15.1366): the default warranty months by contractor and scope, in Settings > Registers > Contractors. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('default warranty months', () => {
  it('is empty by default, adds a row, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('wdm-empty')).toBeInTheDocument();
    expect(screen.getByTestId('wdm-save')).toBeDisabled();
    await u.click(screen.getByTestId('wdm-add'));
    // a row with neither contractor nor scope is refused before saving
    expect(screen.getByTestId('wdm-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('wdm-save')).toBeDisabled();
    const sel = screen.getByTestId('wdm-scope-0');
    const first = Array.from(sel.querySelectorAll('option')).find((o) => o.value !== '');
    expect(first).toBeTruthy();
    await u.selectOptions(sel, first!.value);
    await u.clear(screen.getByTestId('wdm-months-0'));
    await u.type(screen.getByTestId('wdm-months-0'), '24');
    await u.click(screen.getByTestId('wdm-save'));
    await u.type(await screen.findByTestId('wdm-dialog-reason'), 'Owner set the default months');
    await u.click(screen.getByTestId('wdm-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('wdm-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('wdm-months-0')).toHaveValue(24);
  }, 30_000);

  it('the server refuses months outside 1 to 240, an empty row, a repeated pair, a missing reason and a stale version; the lookup follows the table', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/warranty-default-months');
    const put = (rows: unknown[], reason = 'Rules test', version = cur.version) => api.put('/settings/warranty-default-months', { version, body: { rows, reason } });
    const c = '00000000-0000-4000-8000-0000000000c1';
    expect(await errCode(put([{ contractor: c, scope: null, months: 0 }]))).toBe('422:validation_failed');
    expect(await errCode(put([{ contractor: null, scope: null, months: 12 }]))).toBe('422:validation_failed');
    expect(await errCode(put([{ contractor: c, scope: null, months: 12 }, { contractor: c, scope: null, months: 18 }]))).toBe('422:validation_failed');
    expect(await errCode(put([{ contractor: c, scope: null, months: 12 }], ''))).toBe('422:validation_failed');
    expect(await errCode(put([{ contractor: c, scope: null, months: 12 }], 'Stale test', cur.version + 5))).toBe('412:precondition_failed');
    await put([{ contractor: c, scope: null, months: 18 }]);
    const hit = await api.get<{ months: number | null; source: string | null }>('/warranty-dlp/default-months', { query: { site_id: '00000000-0000-4000-8000-000000000001', contractor: c } });
    expect(hit).toEqual({ months: 18, source: 'contractor' });
    const miss = await api.get<{ months: number | null }>('/warranty-dlp/default-months', { query: { site_id: '00000000-0000-4000-8000-000000000001' } });
    expect(miss.months).toBeNull();
  }, 30_000);
});
