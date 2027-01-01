import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FR-1 (0.15.921): Settings > Registers > Entity kinds lists the catalogue and saves a renamed kind through the reason dialog. */
describe('Settings, entity kinds', () => {
  it('lists the kinds and renames one with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/entity-kinds' });
    const row = await screen.findByTestId('ek-row-site');
    expect(within(row).getByText('Site')).toBeInTheDocument();
    expect(screen.getByTestId('ek-row-register_record')).toBeInTheDocument();
    await u.click(screen.getByTestId('ek-edit-site'));
    const en = await screen.findByTestId('ek-name-en');
    await u.clear(en);
    await u.type(en, 'Telecom site');
    const closed = screen.getByTestId('ek-closed') as HTMLInputElement;
    expect(closed.value).toBe('approved, closed');
    await u.clear(closed);
    await u.type(closed, 'approved, closed, na');
    await u.type(await screen.findByTestId('ek-dialog-reason'), 'clearer name');
    await u.click(screen.getByTestId('ek-dialog-submit'));
    expect(await within(await screen.findByTestId('ek-row-site')).findByText('Telecom site')).toBeInTheDocument();
    await u.click(screen.getByTestId('ek-edit-site'));
    expect((screen.getByTestId('ek-closed') as HTMLInputElement).value).toBe('approved, closed, na');
  });
});
