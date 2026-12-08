import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Registers, Warehouse lots (migration 1510, contract 0.15.1510): off by default with a hover hint, an admin turns it on with a reason and a step-up, and it turns off again. */
/** Settings, Registers, Warehouse lots (migration 3822, contract 0.15.3822): off by default with a hover hint, an admin turns it on with a reason and a step-up, and it turns off again. */
const lots = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/warehouse-lots' });

describe('Settings, Warehouse lots', () => {
  it('is off by default, shows its hint, turns on with a reason and turns off again', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    lots();
    expect(await screen.findByTestId('page-warehouse-lots')).toBeInTheDocument();
    const box = screen.getByTestId('whlots-enabled');
    expect(box).not.toBeChecked();
    expect(box).toHaveAttribute('title');
    expect(screen.getByTestId('whlots-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('whlots-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('whlots-dialog-reason'), 'Receipts carry lots now');
    await u.click(screen.getByTestId('whlots-dialog-submit'));
    expect(await screen.findByTestId('whlots-in-force')).toBeInTheDocument();
    await u.click(screen.getByTestId('whlots-enabled'));
    await u.click(screen.getByTestId('whlots-save'));
    await u.type(await screen.findByTestId('whlots-dialog-reason'), 'Back to the default');
    await u.click(screen.getByTestId('whlots-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('whlots-in-force')).toBeNull());
  });
});
