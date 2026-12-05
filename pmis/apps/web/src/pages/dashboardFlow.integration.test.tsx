import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';
vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));
describe('DB-M same-card metrics view', () => {
  it('starts on the normal pipeline, opens Flow within that card and returns without changing style', async () => {
    await signIn('pm');
    const user = userEvent.setup();
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    const tab = await screen.findByTestId('dash-flow-tab');
    expect(screen.queryByTestId('dashboard-flow-metrics')).toBeNull();
    expect(screen.getByTestId('pipeline').getAttribute('data-variant')).toBe('A');
    await user.click(tab);
    const panel = await screen.findByTestId('dashboard-flow-metrics');
    expect(panel.closest('[data-testid="dash-pipeline"]')).not.toBeNull();
    await user.click(screen.getAllByRole('tab', { name: 'Delivery pipeline' })[0]);
    expect(screen.queryByTestId('dashboard-flow-metrics')).toBeNull();
    expect(screen.getByTestId('pipeline').getAttribute('data-variant')).toBe('A');
  });
});
