import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Advanced operations (GAP2-06..09, migration 9120): four areas, off by default. */
describe('Advanced operations', () => {
  it('shows the four areas with their switches off', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
      { route: '/admin/settings/workflow/advanced-ops' });
    expect(await screen.findByTestId('page-advanced-ops')).toBeInTheDocument();
    for (const area of ['approval_quorum', 'vendor_sla', 'document_review', 'incident_investigation']) {
      expect(screen.getByTestId(`advanced-ops-${area}`)).toBeInTheDocument();
      expect(screen.getByTestId(`advanced-ops-toggle-${area}`)).not.toBeChecked();
    }
  });
});
