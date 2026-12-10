import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { edgesInvalid } from './IndexTexts';
import { SettingsRoutes } from './Settings';

/** Contract 0.15.1054: the SPI and CPI band edges and wording, editable in Settings > Dashboard with their own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('SPI and CPI wording', () => {
  it('the rule: both edges above 0 up to 10, lower below upper', () => {
    expect(edgesInvalid(0.95, 1.05)).toBe(false);
    expect(edgesInvalid(1.05, 1.05)).toBe(true);
    expect(edgesInvalid(0, 1)).toBe(true);
    expect(edgesInvalid(0.5, 11)).toBe(true);
    expect(edgesInvalid(NaN, 1)).toBe(true);
  });

  it('shows the stored edges, saves a typed wording with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('index-texts-lower')).toHaveValue(0.95);
    expect(screen.getByTestId('index-texts-upper')).toHaveValue(1.05);
    expect(screen.getByTestId('index-texts-save')).toBeDisabled();
    const field = screen.getByTestId('index-texts-en-spi.ahead');
    await u.type(field, 'Running early');
    await u.click(screen.getByTestId('index-texts-save'));
    await u.type(await screen.findByTestId('index-texts-dialog-reason'), 'Owner wording');
    await u.click(screen.getByTestId('index-texts-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('index-texts-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('index-texts-en-spi.ahead')).toHaveValue('Running early');
  }, 30_000);

  it('the server refuses a bad order, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard/index-texts');
    const base = { lower: 0.9, upper: 1.1, texts_en: {}, texts_ar: {} };
    expect(await errCode(api.put('/settings/dashboard/index-texts', { version: cur.version, body: { ...base, lower: 1.2, reason: 'Order test' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/dashboard/index-texts', { version: cur.version, body: { ...base, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/dashboard/index-texts', { version: cur.version + 5, body: { ...base, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
