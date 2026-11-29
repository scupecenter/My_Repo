import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** LH-7 (0.15.1192): Settings > Registers > Roll-ups lists the roll-ups and saves a renamed one through the reason dialog. */
describe('Settings, roll-ups', () => {
  it('lists the roll-ups and renames one with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/rollups' });
    const row = await screen.findByTestId('ru-row-open_procurements');
    expect(within(row).getByText('Procurements')).toBeInTheDocument();
    await u.click(screen.getByTestId('ru-edit-open_procurements'));
    const en = await screen.findByTestId('ru-name-en');
    await u.clear(en);
    await u.type(en, 'Approved procurements');
    await u.type(await screen.findByTestId('ru-dialog-reason'), 'clearer name for the roll-up');
    await u.click(screen.getByTestId('ru-dialog-submit'));
    expect(await within(await screen.findByTestId('ru-row-open_procurements')).findByText('Approved procurements')).toBeInTheDocument();
  });
});
