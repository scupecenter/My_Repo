import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { fmtMoney } from '@/lib/money';
import { getOrgCurrency, setOrgCurrency } from '@/lib/orgCurrency';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings deep review item 19 (contract 0.15.2779): the organisation currency. The default is the former LYD literal. */
const T = 30_000;
const flat = (s: string) => s.replace(/\s+/g, ' ');
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/finance-hub' });

describe('Organisation currency (Settings > Screens > Finance hub)', () => {
  afterEach(() => setOrgCurrency(null, null));

  it('the money formatter follows the organisation currency and falls back to LYD', () => {
    expect(getOrgCurrency()).toEqual({ code: 'LYD', symbol_position: 'locale' });
    expect(flat(fmtMoney(12500, 'en'))).toBe('LYD 12,500');
    setOrgCurrency('USD', 'locale');
    expect(flat(fmtMoney(12500, 'en'))).toBe('$12,500');
    setOrgCurrency('USD', 'after');
    expect(flat(fmtMoney(12500, 'en'))).toBe('12,500 $');
    setOrgCurrency('LYD', 'after');
    expect(flat(fmtMoney(12500, 'en'))).toBe('12,500 LYD');
    setOrgCurrency('LYD', 'before');
    expect(flat(fmtMoney(12500, 'en'))).toBe('LYD 12,500');
    // a column that names its own currency keeps the language's way
    expect(flat(fmtMoney(12500, 'en', 'EUR'))).toBe('€12,500');
    setOrgCurrency('lyd', 'middle');
    expect(getOrgCurrency()).toEqual({ code: 'LYD', symbol_position: 'locale' });
  });

  it('starts at LYD and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const c = await screen.findByTestId('org-cur-code');
    expect(c).toHaveValue('LYD');
    expect(screen.getByTestId('org-cur-save')).toBeDisabled();
    await u.clear(c);
    await u.type(c, 'usd');
    expect(c).toHaveValue('USD');
    await u.selectOptions(screen.getByTestId('org-cur-position'), 'after');
    await u.click(screen.getByTestId('org-cur-save'));
    await u.type(await screen.findByTestId('org-cur-dialog-reason'), 'Reporting in dollars');
    await u.click(screen.getByTestId('org-cur-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('org-cur-code')).toHaveValue('USD'));
    expect(await api.get<{ version: number; code: string; symbol_position: string }>('/settings/org-currency')).toMatchObject({ version: 1, code: 'USD', symbol_position: 'after' });
  }, T);

  it('the server refuses a bad code, a bad position, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/org-currency');
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/org-currency', { version, body: { reason: 'Rules test', code: 'LYD', symbol_position: 'locale', ...b } });
    expect(await errCode(put({ code: 'LY' }))).toBe('422:validation_failed');
    expect(await errCode(put({ symbol_position: 'middle' }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
  }, T);
});
