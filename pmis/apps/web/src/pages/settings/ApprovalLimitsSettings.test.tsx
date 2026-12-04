import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** GR-7c (contract 0.15.3824): the approval limits switch, off by default. */
const T = 30_000;

describe('Approval limits switch (Settings > Registers)', () => {
  it('is off by default and is switched on with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/approval-limits' });
    const box = await screen.findByTestId('approval-limits-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('approval-limits-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('approval-limits-save'));
    await u.type(await screen.findByTestId('approval-limits-dialog-reason'), 'Limits wait for the rule');
    await u.click(screen.getByTestId('approval-limits-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean; version: number }>('/settings/approval-limits')).enabled).toBe(true));
  }, T);
});
