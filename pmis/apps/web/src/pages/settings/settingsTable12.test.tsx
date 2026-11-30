import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FR-12 slice 2 batch 12: GECOL/HLC counts, Kanban WIP limits and form templates on the shared table. */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Shared table, batch 12', () => {
  it('shows the GECOL/HLC procurement counts as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/data/counts');
    const body = await screen.findByTestId('ghc-procurement-body');
    expect(body.querySelectorAll('[role="row"]').length).toBeGreaterThan(0);
    expect(screen.getByTestId('ghc-procurement-toolbar')).toBeInTheDocument();
  });

  it('shows the Kanban WIP limits as table rows keeping the inputs', async () => {
    await signIn('pm');
    settings('/admin/settings/workflow/board');
    expect(await screen.findByTestId('wip-pre_cw')).toBeInTheDocument();
    expect(screen.getByTestId('wip-body')).toBeInTheDocument();
  });

  it('lists the form templates as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/documents/forms');
    const row = await screen.findByTestId('ft-row-SSR-v1');
    expect(row).toHaveAttribute('role', 'row');
    expect(row).toHaveAttribute('data-status', 'approved');
    expect(screen.getByTestId('ft-body')).toContainElement(row);
  });
});
