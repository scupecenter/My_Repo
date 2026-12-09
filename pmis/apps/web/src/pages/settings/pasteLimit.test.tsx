import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** R3-4 (contract 0.15.1721): the most cells one table paste may write, editable in Settings > Screens > Interface with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/interface' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('paste limit', () => {
  it('shows 500 by default, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const sel = await screen.findByTestId('paste-limit-max');
    expect(sel).toHaveValue(500);
    expect(screen.getByTestId('paste-limit-save')).toBeDisabled();
    await u.clear(sel);
    await u.type(sel, '800');
    await u.click(screen.getByTestId('paste-limit-save'));
    await u.type(await screen.findByTestId('paste-limit-dialog-reason'), 'Owner widened the forecast window');
    await u.click(screen.getByTestId('paste-limit-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('paste-limit-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('paste-limit-max')).toHaveValue(800);
  }, 30_000);

  it('the server refuses a limit outside 50 to 5000, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/paste-limit');
    expect(await errCode(api.put('/settings/paste-limit', { version: cur.version, body: { max_cells: 5001, reason: 'Range test' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/paste-limit', { version: cur.version, body: { max_cells: 600, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/paste-limit', { version: cur.version + 5, body: { max_cells: 600, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
