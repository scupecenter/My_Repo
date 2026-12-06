import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** L4 (contract 0.15.891): the idle days and the due date field per register of the card "Open work in every register", with a reason and an audit row. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('open work card rules', () => {
  it('shows 30 days and the default due date field, saves a change with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const idle = await screen.findByTestId('registers-open-idle');
    expect(idle).toHaveValue(30);
    expect(screen.getByTestId('registers-open-due-deliverables')).toHaveValue('due_date');
    expect(screen.getByTestId('registers-open-due-meetings')).toHaveValue('');
    expect(screen.getByTestId('registers-open-save')).toBeDisabled();
    await u.clear(idle);
    await u.type(idle, '14');
    await u.click(screen.getByTestId('registers-open-save'));
    await u.type(await screen.findByTestId('registers-open-dialog-reason'), 'Two weeks without change is stale for us');
    await u.click(screen.getByTestId('registers-open-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('registers-open-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('registers-open-idle')).toHaveValue(14);
  }, 30_000);

  it('the server refuses a bad idle value, a field that is not a date field of the register, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard/registers-open');
    const put = (body: object, version = cur.version) => errCode(api.put('/settings/dashboard/registers-open', { version, body }));
    expect(await put({ idle_days: 0, due_fields: {}, reason: 'Range test' })).toBe('422:validation_failed');
    expect(await put({ idle_days: 10, due_fields: { meetings: 'nope' }, reason: 'Field test' })).toBe('422:validation_failed');
    expect(await put({ idle_days: 10, due_fields: {}, reason: '' })).toBe('422:validation_failed');
    expect(await put({ idle_days: 10, due_fields: {}, reason: 'Stale test' }, cur.version + 5)).toBe('412:precondition_failed');
  });
});
