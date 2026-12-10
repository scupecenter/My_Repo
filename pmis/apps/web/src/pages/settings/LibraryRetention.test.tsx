import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** WH-18 (contract 0.15.1515): Settings > Documents > Retention edits the retention years per document type with a
 * reason, If-Match and a server audit; empty means kept forever. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/retention' });

describe('Settings > Documents > Retention', () => {
  it('lists every document type, saves the years with a reason and keeps the saved value', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const input = await screen.findByTestId('lret-years-A2');
    expect(input).toHaveValue(null);
    expect(screen.getByTestId('lret-save')).toBeDisabled();
    await u.type(input, '7');
    expect(screen.getByTestId('lret-save')).toBeEnabled();
    await u.click(screen.getByTestId('lret-save'));
    await u.type(await screen.findByTestId('lret-save-dialog-reason'), 'Owner set the retention of the TSSR to seven years');
    await u.click(screen.getByTestId('lret-save-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('lret-save')).toBeDisabled());
    expect(screen.getByTestId('lret-years-A2')).toHaveValue(7);
  }, 30_000);

  it('refuses a number outside 1 to 100 before saving', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const input = await screen.findByTestId('lret-years-A3');
    await u.type(input, '0');
    expect(await screen.findByTestId('lret-bad-A3')).toBeInTheDocument();
    expect(screen.getByTestId('lret-save')).toBeDisabled();
  }, 30_000);

  it('clearing a set value means kept forever', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const input = await screen.findByTestId('lret-years-A4');
    await u.type(input, '5');
    await u.clear(input);
    expect(screen.getByTestId('lret-save')).toBeDisabled();
    expect(screen.queryByTestId('lret-bad-A4')).toBeNull();
  }, 30_000);
});
