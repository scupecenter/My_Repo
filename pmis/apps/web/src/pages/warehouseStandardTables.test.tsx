import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { Warehouse } from './Warehouse';

/** FINAL-U1: the lots, gate log and demand tables of the Warehouse screen are standard tables. */
describe('Warehouse standard tables', () => {
  it('shows the gate log as a standard table with its empty message and the demand table with its site count', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    await u.click(await screen.findByTestId('wh-tab-gate'));
    expect(await screen.findByTestId('wh-gate-table')).toBeInTheDocument();
    expect(await screen.findByTestId('wh-gate-table-empty')).toBeInTheDocument();
    expect(screen.getByTestId('wh-gate-table-export')).toBeInTheDocument();
    await u.click(screen.getByTestId('wh-tab-demand'));
    expect(await screen.findByTestId('wh-demand-sites')).toBeInTheDocument();
  });

  it('lists the lots in a standard table, oldest expiry first, with the expiry chip on the near one', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/warehouse-lots' });
    await u.click(await screen.findByTestId('whlots-enabled'));
    await u.click(screen.getByTestId('whlots-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('whlots-dialog-reason'), 'Lots on for the test');
    await u.click(screen.getByTestId('whlots-dialog-submit'));
    await screen.findByTestId('whlots-in-force');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    await u.click(await screen.findByTestId('wh-tab-stock'));
    await screen.findByTestId('wh-lots-table');
    const rows = (await screen.findAllByTestId(/^wh-lot-.*-L-(OLD|NEW|NODATE)$/)).map((r) => r.getAttribute('data-testid'));
    expect(rows.map((r) => r!.split('-').pop())).toEqual(['OLD', 'NEW', 'NODATE']);
    expect(screen.getByTestId(/^wh-lot-.*-L-OLD-expiry$/)).toHaveTextContent(/Within 30 days|خلال/i);
  });
});
