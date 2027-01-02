import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));
beforeEach(() => localStorage.clear());
const page = () => renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });

describe('Dashboard Layout panel (density, the unified panel of 2026-11-27)', () => {
  it('switches the whole page to compact, remembers it, and resets', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    const root = await screen.findByTestId('page-dashboard');
    expect(root).toHaveAttribute('data-dash-density', 'comfortable');
    await u.click(screen.getByTestId('dash-view'));
    expect(await screen.findByTestId('dash-view-panel')).toBeInTheDocument();
    await u.click(screen.getByTestId('display-density-compact'));
    await waitFor(() => expect(screen.getByTestId('page-dashboard')).toHaveAttribute('data-dash-density', 'compact'));
    expect(JSON.parse(localStorage.getItem('dash.prefs')!).density).toBe('compact');
    expect(screen.getByTestId('dash-view-tvrotate')).not.toBeChecked();
    expect(screen.getByTestId('dash-view-tvsec')).toBeDisabled();
    await u.click(screen.getByTestId('dash-view-tvrotate'));
    await u.selectOptions(screen.getByTestId('dash-view-tvzoom'), 'large');
    expect(JSON.parse(localStorage.getItem('dash.prefs')!)).toMatchObject({ tv_rotate: true, tv_zoom: 'large' });
    expect(screen.getByTestId('dash-view-tvsec')).toBeEnabled();
    expect(screen.getByTestId('page-dashboard')).toHaveAttribute('data-dash-numsize', 'standard');
    await u.selectOptions(screen.getByTestId('dash-view-numsize'), 'large');
    await waitFor(() => expect(screen.getByTestId('page-dashboard')).toHaveAttribute('data-dash-numsize', 'large'));
    await u.click(screen.getByTestId('display-reset'));
    await waitFor(() => expect(screen.getByTestId('page-dashboard')).toHaveAttribute('data-dash-numsize', 'standard'));
    await waitFor(() => expect(screen.getByTestId('page-dashboard')).toHaveAttribute('data-dash-density', 'comfortable'));
  });
});
