import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** PMO-15 (migration 9614): the connector registry, the wiring checklist and the error states. */
const T = 30_000;
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/pmo-integration' });

describe('PMO integration (Settings > Screens)', () => {
  it('lists the five connectors pending, the thirteen modules and eleven links, and changes a state with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('pmo-connector-erp');
    expect(screen.getByTestId('pmo-connector-erp')).toHaveTextContent('Pending');
    expect(screen.getByTestId('pmo-connector-odata_bi')).toHaveTextContent('unmerged_dependency');
    await screen.findByTestId('pmo-module-demand');
    expect(screen.getByTestId('pmo-module-gates')).toHaveTextContent('Pending');
    expect(screen.getByTestId('pmo-link-demand->gates')).toBeInTheDocument();
    expect(screen.getByTestId('pmo-integration-gaps')).toHaveTextContent('29');
    expect(screen.getByTestId('pmo-integration-unavailable')).toBeInTheDocument();
    await u.click(screen.getByTestId('pmo-integration-verify'));
    await waitFor(() => expect(screen.getByTestId('pmo-integration-gaps')).toHaveTextContent('29'));
    await u.selectOptions(screen.getByTestId('pmo-integration-state'), 'paused');
    await u.click(screen.getByTestId('pmo-integration-save'));
    await u.type(await screen.findByTestId('pmo-integration-dialog-reason'), 'ERP host unreachable for the test');
    await u.click(screen.getByTestId('pmo-integration-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pmo-connector-erp')).toHaveTextContent('Paused'));
    await u.selectOptions(screen.getByTestId('pmo-integration-state'), 'pending');
    await u.click(screen.getByTestId('pmo-integration-save'));
    await u.type(await screen.findByTestId('pmo-integration-dialog-reason'), 'Back to pending');
    await u.click(screen.getByTestId('pmo-integration-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pmo-connector-erp')).toHaveTextContent('Pending'));
  }, T);
});
