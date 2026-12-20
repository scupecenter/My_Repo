import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RegisterLinksPanel } from './RegisterLinksPanel';
import { SettingsRoutes } from './Settings';

/** FR-12 slice 2 batch 7: more settings screens on the shared table (rows are role=row inside the -body group). */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings screens on the shared table, batch 7', () => {
  it('lists the DLP versions as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/sla/dlp');
    const row = await screen.findByTestId('dlp-version-2');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('dlp-versions-body')).toContainElement(row);
  });

  it('lists the recycle bin as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/registers/recycle');
    const row = await screen.findByTestId('rb-row-00000000-0000-4000-8000-0000000000a1');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('rb-body')).toContainElement(row);
  });

  it('lists the register links as table rows', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/x" element={<RegisterLinksPanel />} /></Routes>, { route: '/x' });
    const row = await screen.findByTestId('link-row-warehouse-procurement_order_id');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('link-body')).toContainElement(row);
  });
});
