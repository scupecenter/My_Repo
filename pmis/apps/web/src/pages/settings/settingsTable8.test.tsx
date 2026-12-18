import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './RegisterColumns';
import { SettingsRoutes } from './Settings';

/** FR-12 slice 2 batch 8: more settings screens on the shared table (rows are role=row inside the -body group). */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings screens on the shared table, batch 8', () => {
  it('lists the issue task map as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/registers/issue-map');
    const row = (await screen.findAllByTestId(/^issue-map-(?!rows$|loading$|banner$|dialog$|edit$).+/))[0]!;
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('itm-body')).toContainElement(row);
  });

  it('lists the SLA tasks as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/sla/rules');
    const row = await screen.findByTestId('sla-task-A1');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('sat-body')).toContainElement(row);
  });

  it('lists the warehouse item columns as table rows', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=wh:items' });
    await u.type(await screen.findByTestId('item-col-f-code'), 'colour_b8');
    await u.type(screen.getByTestId('item-col-f-en'), 'Colour');
    await u.click(screen.getByTestId('item-col-add-go'));
    await u.type(await screen.findByTestId('studio-reason-dialog-reason'), 'Need the colour');
    await u.click(within(screen.getByTestId('studio-reason-dialog')).getByRole('button', { name: /save|confirm|ok/i }));
    const row = await screen.findByTestId('item-col-colour_b8');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('itemc-body')).toContainElement(row);
  });
});
