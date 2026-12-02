import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { InterfaceSettings } from './settings/InterfaceSettings';

describe('Gap 15: absence warnings in Settings > Interface', () => {
  it('lists three switches, all off by default, and saves one with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-absence-warnings');
    for (const k of ['assignments', 'daily_plan', 'capacity']) expect(screen.getByTestId(`ui-aw-${k}`)).not.toBeChecked();
    await u.click(screen.getByTestId('ui-aw-capacity'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Show who is away on the workload view');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ui-dialog')).not.toBeInTheDocument());
  });
});
