import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Screens, O&M team (0.15.9613): the switch reads off, and the toggle goes through the reason dialog. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/om-team' });

describe('Settings, O&M team switch', () => {
  it('shows the switch off and turns it on through the reason dialog', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    expect(await screen.findByTestId('omset-state')).toHaveTextContent('not assigned');
    await u.click(screen.getByTestId('omset-toggle'));
    await u.type(await screen.findByTestId('omset-dialog-reason'), 'O&M team starts Monday');
    await u.click(screen.getByTestId('omset-dialog-submit'));
    expect(await screen.findByTestId('omset-state')).toHaveTextContent('is assigned');
  });

  it('round trip: on, then off again', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('omset-toggle'));
    await u.type(await screen.findByTestId('omset-dialog-reason'), 'O&M team starts Monday');
    await u.click(screen.getByTestId('omset-dialog-submit'));
    expect(await screen.findByTestId('omset-state')).toHaveTextContent('is assigned');
    await u.click(screen.getByTestId('omset-toggle'));
    await u.type(await screen.findByTestId('omset-dialog-reason'), 'Assignment postponed');
    await u.click(screen.getByTestId('omset-dialog-submit'));
    expect(await screen.findByTestId('omset-state')).toHaveTextContent('not assigned');
  });

});
