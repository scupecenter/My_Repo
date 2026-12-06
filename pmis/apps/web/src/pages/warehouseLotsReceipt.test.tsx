import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { Warehouse } from './Warehouse';

/** Warehouse lots (migration 1510) on the receipt dialog of 1497: lot and expiry fields appear only while the option is on. */
describe('Receipt dialog lot fields', () => {
  it('has no lot field while the option is off and gets lot number and expiry once it is on', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const view = renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse?tab=stock' });
    await screen.findByTestId('wh-stock-table');
    await u.click(await screen.findByTestId('wh-rc-open'));
    await screen.findByTestId('wh-rc-line-0');
    expect(screen.queryByTestId('wh-rc-lotno-0')).toBeNull();
    view.unmount();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/warehouse-lots' });
    await u.click(await screen.findByTestId('whlots-enabled'));
    await u.click(screen.getByTestId('whlots-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('whlots-dialog-reason'), 'Lots on for the test');
    await u.click(screen.getByTestId('whlots-dialog-submit'));
    await screen.findByTestId('whlots-in-force');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse?tab=stock' });
    await u.click(await screen.findByTestId('wh-rc-open'));
    expect(await screen.findByTestId('wh-rc-lotno-0')).toBeInTheDocument();
    expect(screen.getByTestId('wh-rc-lotexp-0')).toHaveAttribute('type', 'date');
  });
});
