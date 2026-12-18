import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';

// ECharts draws in the browser; here the chart is a placeholder with its text alternative.
vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

const pinsOf = async (): Promise<string[]> => {
  const me = await api.get<{ user: { ui_prefs?: { sidebar?: { pins?: string[] } } } }>('/me');
  return me.user.ui_prefs?.sidebar?.pins ?? [];
};

/** Pin proposal item 6 of 2026-12-01: a star on every dashboard card pins it (card.<code> in the nav pins); the pinned cards strip on the dashboard home orders and unpins them. */
describe('Pinned dashboard cards (pin proposal item 6)', () => {
  it('pins a card from its star, lists it on the home strip and unpins it there', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    const toggle = await screen.findByTestId('card-pin-site_map');
    await userEvent.click(toggle);
    await waitFor(async () => expect(await pinsOf()).toContain('card.site_map'));
    const strip = await screen.findByTestId('dash-pinned-cards');
    expect(strip).toHaveTextContent('Pinned cards');
    const row = await screen.findByTestId('dash-card-pin-row-site_map');
    expect(row).toHaveTextContent('Site map');
    await userEvent.click(screen.getByTestId('dash-card-pin-unpin-site_map'));
    await waitFor(async () => expect(await pinsOf()).not.toContain('card.site_map'));
    await waitFor(() => expect(screen.queryByTestId('dash-card-pin-row-site_map')).toBeNull());
  }, 30_000);

  it('orders the pinned cards on the home strip', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    await userEvent.click(await screen.findByTestId('card-pin-site_map'));
    await userEvent.click(await screen.findByTestId('card-pin-headline'));
    await waitFor(async () => expect(await pinsOf()).toEqual(expect.arrayContaining(['card.site_map', 'card.headline'])));
    await screen.findByTestId('dash-card-pin-row-headline');
    await userEvent.click(screen.getByTestId('dash-card-pin-down-site_map'));
    await waitFor(async () => {
      const pins = (await pinsOf()).filter((p) => p.startsWith('card.'));
      expect(pins).toEqual(['card.headline', 'card.site_map']);
    });
  }, 30_000);
});
