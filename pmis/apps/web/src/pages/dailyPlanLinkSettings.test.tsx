import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { InterfaceSettings } from './settings/InterfaceSettings';

describe('Gap 16: daily plan record link in Settings > Interface', () => {
  it('is off by default and saves with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-daily-plan-link');
    expect(screen.getByTestId('ui-dpl-record_link')).not.toBeChecked();
    await u.click(screen.getByTestId('ui-dpl-record_link'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Let a plan row link to a register record');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ui-dialog')).not.toBeInTheDocument());
  });
});
