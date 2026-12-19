import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

describe('Dashboard: site health card (0.15.9999)', () => {
  it('lists the sites worst first with colour counts and filters by colour', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    const card = await screen.findByTestId('dash-site-health', {}, { timeout: 8000 });
    expect(card).toHaveTextContent('Site health');
    expect(await screen.findByTestId('dash-site-health-row-0')).toHaveTextContent('TRP-014');
    expect(screen.getByTestId('dash-site-health-row-0').querySelector('[data-band="red"]')).not.toBeNull();
    expect(screen.getByTestId('dash-site-health-count-green')).toHaveTextContent('2');
    expect(screen.getByTestId('dash-site-health-unscored')).toHaveTextContent('1 not scored');
    await u.click(screen.getByTestId('dash-site-health-count-amber'));
    await waitFor(() => expect(screen.getByTestId('dash-site-health-total')).toHaveTextContent('Showing 1 of 1'));
    expect(screen.getByTestId('dash-site-health-row-0')).toHaveTextContent('BNG-007');
  }, 30_000);
});
