import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FR-12 slice 2 batch 13: outbound log, document library and dashboard thresholds on the shared table. */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Shared table, batch 13', () => {
  it('lists the document library as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/documents/types');
    const row = await screen.findByTestId('lib-row-A2');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('lib-table-body')).toContainElement(row);
  });

  it('shows the dashboard thresholds as table rows keeping the inputs', async () => {
    await signIn('pm');
    settings('/admin/settings/screens/dashboard');
    const body = await screen.findByTestId('dsettings-body');
    expect(body.querySelectorAll('[role="row"]').length).toBeGreaterThan(0);
  });

  it('shows the outbound log on the shared table', async () => {
    await signIn('pm');
    settings('/admin/settings/alerts/outbound');
    expect(await screen.findByTestId('outbound-log-body')).toBeInTheDocument();
    expect(screen.getByTestId('outbound-log-toolbar')).toBeInTheDocument();
  });
});
