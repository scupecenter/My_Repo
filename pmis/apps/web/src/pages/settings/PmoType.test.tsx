import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** PMO-13 (decision PMO-D01): the PMO type settings screen. */
const T = 30_000;
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/pmo-type' });

describe('PMO type (Settings > Data)', () => {
  it('shows the four types with the current one marked, and switches it with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('pmo-row-controlling');
    // Governance limits (P5): present, enforcement OFF by default.
    expect(screen.getByTestId('pmo-limits')).toBeInTheDocument();
    expect(screen.getByTestId('pmo-limits-enabled')).not.toBeChecked();
    expect(screen.getByTestId('pmo-delegation-enabled')).not.toBeChecked();
    expect(screen.getByTestId('pmo-tolerances-enabled')).not.toBeChecked();
    expect(screen.getByTestId('pmo-risk-enabled')).not.toBeChecked();
    expect(screen.getByTestId('pmo-current').closest('[role="row"]')).toHaveAttribute('data-testid', 'pmo-row-controlling');
    await u.click(screen.getByTestId('pmo-pick-supportive'));
    await u.click(screen.getByTestId('pmo-save'));
    await u.type(await screen.findByTestId('pmo-dialog-reason'), 'Supportive for this quarter');
    await u.click(screen.getByTestId('pmo-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pmo-current').closest('[role="row"]')).toHaveAttribute('data-testid', 'pmo-row-supportive'));
    await u.click(screen.getByTestId('pmo-pick-controlling'));
    await u.click(screen.getByTestId('pmo-save'));
    await u.type(await screen.findByTestId('pmo-dialog-reason'), 'Back to controlling');
    await u.click(screen.getByTestId('pmo-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pmo-current').closest('[role="row"]')).toHaveAttribute('data-testid', 'pmo-row-controlling'));
  }, T);
});
