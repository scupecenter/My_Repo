import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn, pickSelect, readSelectOptions } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Contract 0.15.1190: where the progress curve reads its figures, editable in Settings > Dashboard with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('curve source', () => {
  it('shows snapshots by default, offers three sources, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const sel = await screen.findByTestId('curve-source-source');
    expect(sel).toHaveValue('snapshots');
    expect(await readSelectOptions(u, sel)).toHaveLength(3);
    expect(screen.getByTestId('curve-source-save')).toBeDisabled();
    await pickSelect(u, sel, 'tasks');
    await u.click(screen.getByTestId('curve-source-save'));
    await u.type(await screen.findByTestId('curve-source-dialog-reason'), 'Curve reads task data');
    await u.click(screen.getByTestId('curve-source-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('curve-source-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('curve-source-source')).toHaveValue('tasks');
  }, 30_000);

  it('the server refuses a value outside the three sources, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard/curve-source');
    expect(await errCode(api.put('/settings/dashboard/curve-source', { version: cur.version, body: { source: 'typed', reason: 'Value test' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/dashboard/curve-source', { version: cur.version, body: { source: 'tasks', reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/dashboard/curve-source', { version: cur.version + 5, body: { source: 'tasks', reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
