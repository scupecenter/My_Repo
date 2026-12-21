import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('shows the task approval policy editor once the quorum is on and refuses an empty policy', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
      { route: '/admin/settings/workflow/advanced-ops' });
    await screen.findByTestId('page-advanced-ops');
    expect(screen.queryByTestId('quorum-policies')).not.toBeInTheDocument();
    await userEvent.type(screen.getByTestId('advanced-ops-reason'), 'turn on the quorum');
    await userEvent.click(screen.getByTestId('advanced-ops-toggle-approval_quorum'));
    expect(await screen.findByTestId('quorum-none')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('quorum-new'));
    await userEvent.click(screen.getByTestId('quorum-save'));
    expect(await screen.findByTestId('quorum-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('quorum-form')).toBeInTheDocument();
  });
});
