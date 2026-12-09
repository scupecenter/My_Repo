import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FR-2 (0.15.922): Settings > Registers > Link types lists the types and saves a renamed type through the reason dialog. */
describe('Settings, link types', () => {
  it('lists the link types and renames one with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/link-types' });
    const row = await screen.findByTestId('lt-row-register_field');
    expect(within(row).getByText('Register link field')).toBeInTheDocument();
    expect(screen.getByTestId('lt-edit-register_field')).toBeInTheDocument();
    await u.click(screen.getByTestId('lt-edit-register_field'));
    const en = await screen.findByTestId('lt-name-en');
    await u.clear(en);
    await u.type(en, 'Linked register field');
    await u.type(await screen.findByTestId('lt-dialog-reason'), 'clearer name for the type');
    await u.click(screen.getByTestId('lt-dialog-submit'));
    expect(await within(await screen.findByTestId('lt-row-register_field')).findByText('Linked register field')).toBeInTheDocument();
  });

  it('shows the three link guards in the edit dialog, self and duplicate on and loop off', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/link-types' });
    await u.click(await screen.findByTestId('lt-edit-register_field'));
    expect(await screen.findByTestId('lt-block-self')).toBeChecked();
    expect(screen.getByTestId('lt-block-dup')).toBeChecked();
    expect(screen.getByTestId('lt-block-loop')).not.toBeChecked();
    await u.click(screen.getByTestId('lt-block-loop'));
    await u.type(await screen.findByTestId('lt-dialog-reason'), 'loops are refused from now');
    await u.click(screen.getByTestId('lt-dialog-submit'));
    await screen.findByTestId('lt-row-register_field');
    await u.click(screen.getByTestId('lt-edit-register_field'));
    expect(await screen.findByTestId('lt-block-loop')).toBeChecked();
  });

  it('has the task-source warning switch on by default and saves it off', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/link-types' });
    await u.click(await screen.findByTestId('lt-edit-register_field'));
    expect(await screen.findByTestId('lt-warn-source')).toBeChecked();
    await u.click(screen.getByTestId('lt-warn-source'));
    await u.type(await screen.findByTestId('lt-dialog-reason'), 'no warning wanted for now');
    await u.click(screen.getByTestId('lt-dialog-submit'));
    await screen.findByTestId('lt-row-register_field');
    await u.click(screen.getByTestId('lt-edit-register_field'));
    expect(await screen.findByTestId('lt-warn-source')).not.toBeChecked();
  });
});
