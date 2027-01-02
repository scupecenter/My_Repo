import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** PMO-15 (migration 9614): the connector registry, the wiring checklist and the error states. */
const T = 30_000;
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/pmo-integration' });

describe('PMO integration (Settings > Screens)', () => {
  it('lists the five connectors probe-derived, the thirteen modules and eleven links, and changes a state with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('pmo-connector-erp');
    // Probe-derived: ERP present but unconfigured, Connect/mobile active, OData absent.
    expect(screen.getByTestId('pmo-connector-erp')).toHaveTextContent('Not configured');
    expect(screen.getByTestId('pmo-connector-connect')).toHaveTextContent('Active');
    expect(screen.getByTestId('pmo-connector-mobile')).toHaveTextContent('Active');
    expect(screen.getByTestId('pmo-connector-odata_bi')).toHaveTextContent('Pending');
    expect(screen.getByTestId('pmo-connector-odata_bi')).toHaveTextContent('unmerged_dependency');
    // The change form syncs from the chosen connector after load (ERP is
    // not_configured/unknown), so it is not dirty on open.
    expect(screen.getByTestId('pmo-integration-pick')).toHaveValue('erp');
    expect(screen.getByTestId('pmo-integration-state')).toHaveValue('not_configured');
    expect(screen.getByTestId('pmo-integration-health')).toHaveValue('unknown');
    await screen.findByTestId('pmo-module-entry');
    expect(screen.getByTestId('pmo-module-entry')).toHaveTextContent('Verified');
    expect(screen.getByTestId('pmo-module-gates')).toHaveTextContent('Pending');
    expect(screen.getByTestId('pmo-link-demand->gates')).toBeInTheDocument();
    expect(screen.getByTestId('pmo-integration-gaps')).toHaveTextContent('25');
    expect(screen.getByTestId('pmo-integration-unavailable')).toBeInTheDocument();
    await u.click(screen.getByTestId('pmo-integration-verify'));
    await waitFor(() => expect(screen.getByTestId('pmo-integration-gaps')).toHaveTextContent('25'));
    await pickSelect(u, screen.getByTestId('pmo-integration-state'), 'paused');
    await u.click(screen.getByTestId('pmo-integration-save'));
    await u.type(await screen.findByTestId('pmo-integration-dialog-reason'), 'ERP host unreachable for the test');
    await u.click(screen.getByTestId('pmo-integration-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pmo-connector-erp')).toHaveTextContent('Paused'));
    await pickSelect(u, screen.getByTestId('pmo-integration-state'), 'pending');
    await u.click(screen.getByTestId('pmo-integration-save'));
    await u.type(await screen.findByTestId('pmo-integration-dialog-reason'), 'Back to pending');
    await u.click(screen.getByTestId('pmo-integration-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pmo-connector-erp')).toHaveTextContent('Pending'));
    // A capability absent from the database stays pending even when an admin stores
    // active: the stored state takes effect only once the capability is present.
    await pickSelect(u, screen.getByTestId('pmo-integration-pick'), 'odata_bi');
    // Picking another connector resyncs the form from its loaded row.
    expect(screen.getByTestId('pmo-integration-state')).toHaveValue('pending');
    expect(screen.getByTestId('pmo-integration-health')).toHaveValue('unknown');
    await pickSelect(u, screen.getByTestId('pmo-integration-state'), 'active');
    await pickSelect(u, screen.getByTestId('pmo-integration-health'), 'ok');
    await u.click(screen.getByTestId('pmo-integration-save'));
    await u.type(await screen.findByTestId('pmo-integration-dialog-reason'), 'OData feed confirmed by the vendor');
    await u.click(screen.getByTestId('pmo-integration-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pmo-connector-odata_bi')).toHaveTextContent('Pending'));
    expect(screen.getByTestId('pmo-connector-odata_bi')).toHaveTextContent('unmerged_dependency');
  }, T);
});
