import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RegisterStatePanel } from './RegisterStatePanel';
import { SettingsRoutes } from './Settings';

/** FR-12 slice 2 batch 6: more settings screens on the shared table (rows are role=row inside the -body group). */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings screens on the shared table, batch 6', () => {
  it('lists the workflow versions as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/workflow/sequence');
    const row = await screen.findByTestId('seq-row-1');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('seq-versions-body')).toContainElement(row);
  });

  it('lists the matrix coverage gaps as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/workflow/coverage');
    const row = await screen.findByTestId('mc-row-MS1-2-L2');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('mc-body')).toContainElement(row);
  });

  it('lists the register states as table rows', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/x" element={<RegisterStatePanel />} /></Routes>, { route: '/x' });
    const row = await screen.findByTestId('regstate-row-gecol');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('regstate-body')).toContainElement(row);
  });

  it('lists the job health as table rows', async () => {
    await signIn('pm');
    settings('/admin/settings/data/health');
    const row = await screen.findByTestId('health-job-sla-recalc');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('health-jobs-body')).toContainElement(row);
  });
});
