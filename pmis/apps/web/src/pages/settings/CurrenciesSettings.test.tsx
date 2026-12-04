import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import { setOrgCurrency } from '@/lib/orgCurrency';
import { fmtMoney, setCurrencies, CURRENCY_DEFAULTS } from '@/lib/money';

describe('currencies registry (0.15.2775)', () => {
  it('without a list the format is the one used before', () => {
    setCurrencies(null);
    expect(fmtMoney(1234.5, 'en', 'LYD')).toMatch(/LYD/);
  });
  it('a listed currency uses its decimals and its own symbol and side', () => {
    setCurrencies({ base: 'LYD', list: [{ code: 'USD', symbol: '$', decimals: 2, active: true, symbol_after: false }, { code: 'EUR', symbol: '€', decimals: 0, active: true, symbol_after: true }, ...CURRENCY_DEFAULTS.list.slice(0, 1)] });
    expect(fmtMoney(1234.5, 'en', 'USD')).toBe('$ 1,234.5');
    expect(fmtMoney(1234, 'en', 'EUR')).toBe('1,234 €');
  });
  it('the base currency is the default', () => {
    setCurrencies({ base: 'USD', list: [{ code: 'USD', symbol: '', decimals: 2, active: true, symbol_after: false }] });
    setOrgCurrency('USD', 'locale');
    expect(fmtMoney(5, 'en')).toMatch(/\$5/);
    setCurrencies(null);
    setOrgCurrency(null, null);
  });
});

const flat = (s: string) => s.replace(/\s+/g, ' ');
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('one Currencies screen: the list and the base currency with its mark side (0.15.2775 + 0.15.2779)', () => {
  afterEach(() => { setCurrencies(null); setOrgCurrency(null, null); });

  it('the formatter follows the organisation currency and its side, and falls back to LYD', () => {
    expect(flat(fmtMoney(12500, 'en'))).toBe('LYD 12,500');
    setOrgCurrency('USD', 'after');
    expect(flat(fmtMoney(12500, 'en'))).toBe('12,500 $');
    setOrgCurrency('LYD', 'after');
    expect(flat(fmtMoney(12500, 'en'))).toBe('12,500 LYD');
    expect(flat(fmtMoney(12500, 'en', 'EUR'))).toBe('€12,500'); // a column with its own code keeps the language's way
  });

  it('picks the base and the side on the same screen and saves both with one reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/currencies' });
    await screen.findByTestId('page-currencies');
    expect(screen.queryByTestId('org-cur-code')).toBeNull(); // no second card
    expect(screen.getByTestId('cur-save')).toBeDisabled();
    const usd = screen.getAllByTestId(/^cur-code-/).findIndex((el) => (el as HTMLInputElement).value === 'USD');
    await u.click(screen.getByTestId(`cur-base-${usd}`));
    await u.selectOptions(screen.getByTestId('cur-position'), 'after');
    await u.click(screen.getByTestId('cur-save'));
    await u.type(await screen.findByTestId('cur-dialog-reason'), 'Reporting in dollars');
    await u.click(screen.getByTestId('cur-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('cur-save')).toBeDisabled());
    expect(await api.get('/settings/org-currency')).toMatchObject({ code: 'USD', symbol_position: 'after' });
    expect(await api.get('/settings/currencies')).toMatchObject({ base: 'USD' });
  }, 30_000);

  it('the server refuses a bad code, a bad position, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/org-currency');
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/org-currency', { version, body: { reason: 'Rules test', code: 'LYD', symbol_position: 'locale', ...b } });
    expect(await errCode(put({ code: 'LY' }))).toBe('422:validation_failed');
    expect(await errCode(put({ symbol_position: 'middle' }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
  }, 30_000);
});
