import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FR-5 (0.15.924): Settings > Registers > Entity features lists the types and saves a renamed type through the reason dialog. */
describe('Settings, entity features', () => {
  it('lists the entity features and renames one with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/entity-features' });
    const row = await screen.findByTestId('ef-row-task_comments');
    expect(within(row).getByText('Task comments')).toBeInTheDocument();
    expect(screen.getByTestId('ef-edit-task_comments')).toBeInTheDocument();
    await u.click(screen.getByTestId('ef-edit-task_comments'));
    const en = await screen.findByTestId('ef-name-en');
    await u.clear(en);
    await u.type(en, 'Case comments');
    await u.type(await screen.findByTestId('ef-dialog-reason'), 'clearer name for the type');
    await u.click(screen.getByTestId('ef-dialog-submit'));
    expect(await within(await screen.findByTestId('ef-row-task_comments')).findByText('Case comments')).toBeInTheDocument();
  });
  it('shows that a locks row is a catalogue entry only', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/entity-features' });
    expect(within(await screen.findByTestId('ef-row-site_locks')).getByText('Site locks')).toBeInTheDocument();
    await u.click(screen.getByTestId('ef-edit-site_locks'));
    expect(await screen.findByTestId('ef-locks-note')).toBeInTheDocument();
  });
});
