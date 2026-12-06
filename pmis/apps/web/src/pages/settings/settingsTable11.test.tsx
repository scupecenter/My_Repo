import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FR-12 slice 2 batch 11: the columns family on the shared table (the kit grows an accessible table name and per-row classes). */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Shared table, batch 11', () => {
  it('lists the Site Master columns as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/workflow/columns');
    const row = await screen.findByTestId('siteMasterCols-row-AG');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('siteMasterCols-body')).toContainElement(row);
  });

  it('lists the stream columns as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/registers/columns?register=stream:design_acq');
    const row = await screen.findByTestId('stream-col-row-N');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('stream-columns-table-body')).toContainElement(row);
  });
});
