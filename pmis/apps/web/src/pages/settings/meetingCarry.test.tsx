import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Item 29 (contract 0.15.1487): carrying open meeting actions is a Settings option under Registers, off by default, with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/columns' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('meeting carry-over option', () => {
  it('is off by default, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const box = await screen.findByTestId('meeting-carry-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('meeting-carry-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('meeting-carry-save'));
    await u.type(await screen.findByTestId('meeting-carry-dialog-reason'), 'Meeting owners asked for it');
    await u.click(screen.getByTestId('meeting-carry-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('meeting-carry-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('meeting-carry-enabled')).toBeChecked();
  }, 30_000);

  it('the server refuses a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/meeting-carry-over');
    expect(await errCode(api.put('/meeting-carry-over', { version: cur.version, body: { enabled: false, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/meeting-carry-over', { version: cur.version + 5, body: { enabled: false, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
