import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import { TaskSourceRules } from './TaskSourceRules';

/** FR-12 slice 2 batch 9: more settings screens on the shared table (rows are role=row inside the -body group). */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings screens on the shared table, batch 9', () => {
  it('lists the export schedules as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/data/export');
    const row = await screen.findByTestId('es-row-00000000-0000-4000-8000-0000000000b1');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('es-body')).toContainElement(row);
  });

  it('lists the task source rules as table rows', async () => {
    await signIn('pm');
    renderApp(<TaskSourceRules />);
    const row = await screen.findByTestId('tsr-row-procurement-B2');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('tsr-body')).toContainElement(row);
  });

  it('shows the custom registers empty state on the shared table', async () => {
    await signIn('pm');
    settings('/admin/settings/registers/custom');
    expect(await screen.findByTestId('custreg-empty')).toBeInTheDocument();
    expect(screen.getByTestId('custreg-toolbar')).toBeInTheDocument();
  });
});
