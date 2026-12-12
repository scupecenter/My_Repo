import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FR-4 (0.15.923): Settings > Registers > File sources lists the types and saves a renamed type through the reason dialog. */
describe('Settings, file sources', () => {
  it('lists the file sources and renames one with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/file-sources' });
    const row = await screen.findByTestId('fs-row-document_file');
    expect(within(row).getByText('Document file')).toBeInTheDocument();
    expect(screen.getByTestId('fs-edit-document_file')).toBeInTheDocument();
    await u.click(screen.getByTestId('fs-edit-document_file'));
    const en = await screen.findByTestId('fs-name-en');
    await u.clear(en);
    await u.type(en, 'Stored document file');
    await u.type(await screen.findByTestId('fs-dialog-reason'), 'clearer name for the type');
    await u.click(screen.getByTestId('fs-dialog-submit'));
    expect(await within(await screen.findByTestId('fs-row-document_file')).findByText('Stored document file')).toBeInTheDocument();
  });
});
