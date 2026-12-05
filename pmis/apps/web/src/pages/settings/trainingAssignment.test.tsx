import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** G-8 (contract 0.15.2001): the training check on hand-over, editable in Settings > Workflow > Training check with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/training-check' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('training assignment check settings', () => {
  it('shows warn on, block off and Induction required by default, and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('training-assignment-warn')).toBeChecked();
    expect(screen.getByTestId('training-assignment-block')).not.toBeChecked();
    expect(screen.getByTestId('training-assignment-type-Induction')).toBeChecked();
    expect(screen.getByTestId('training-assignment-save')).toBeDisabled();
    await u.click(screen.getByTestId('training-assignment-block'));
    await u.click(screen.getByTestId('training-assignment-type-Height'));
    await u.click(screen.getByTestId('training-assignment-save'));
    await u.type(await screen.findByTestId('training-assignment-dialog-reason'), 'Owner switched the block on');
    await u.click(screen.getByTestId('training-assignment-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('training-assignment-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('training-assignment-block')).toBeChecked();
    expect(screen.getByTestId('training-assignment-type-Height')).toBeChecked();
  }, 30_000);

  it('the server refuses an unknown type, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/training-assignment');
    const body = { warn: true, block: false, required_types: ['Induction'], reason: 'Range test' };
    expect(await errCode(api.put('/settings/training-assignment', { version: cur.version, body: { ...body, required_types: ['Nope'] } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/training-assignment', { version: cur.version, body: { ...body, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/training-assignment', { version: cur.version + 5, body }))).toBe('412:precondition_failed');
  }, 30_000);
});
