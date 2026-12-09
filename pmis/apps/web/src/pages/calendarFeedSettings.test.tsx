import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { InterfaceSettings } from './settings/InterfaceSettings';

describe('ENG-8: calendar feed kinds in Settings > Interface', () => {
  it('lists six kinds, all off by default, and saves one with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-calendar-feed');
    for (const k of ['dlp_end', 'tool_calibration', 'meeting', 'field_trip', 'vehicle_due', 'pm_due', 'contract_end', 'lease_end', 'absence', 'acceptance_test', 'deliverable_due']) expect(screen.getByTestId(`ui-cf-${k}`)).not.toBeChecked();
    await u.click(screen.getByTestId('ui-cf-meeting'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Meetings in my calendar');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ui-dialog')).not.toBeInTheDocument());
  });
});
