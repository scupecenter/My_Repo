import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { flagNameKey } from './FeatureFlags';
import { SettingsRoutes } from './Settings';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';

/** Settings review item 25: Settings > Data > Feature flags, a read-only list. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/flags' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('feature flags list', () => {
  it('lists the flags with their state, filters by state and text, and links to the owning screen', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('flags-table')).toBeInTheDocument();
    expect(screen.getByTestId('flag-state-comments.threads')).toHaveTextContent('On');
    expect(screen.getByTestId('flag-state-security.passkeys')).toHaveTextContent('Off');
    expect(screen.getByTestId('flag-open-expiry.radar')).toHaveAttribute('href', '/admin/settings/alerts/expiry');
    expect(screen.getByTestId('flag-open-ui.features.new_badge')).toHaveAttribute('href', '/admin/settings/screens/interface');
    await u.click(screen.getByTestId('flags-filter-off'));
    expect(screen.queryByTestId('flag-comments.threads')).toBeNull();
    expect(screen.getByTestId('flag-security.passkeys')).toBeInTheDocument();
    await u.click(screen.getByTestId('flags-filter-all'));
    await u.type(screen.getByTestId('flags-search'), 'passkeys');
    expect(screen.getAllByTestId(/^flag-security\./)).toHaveLength(1);
    await u.clear(screen.getByTestId('flags-search'));
    await u.type(screen.getByTestId('flags-search'), 'no such flag');
    expect(screen.getByTestId('flags-empty')).toBeInTheDocument();
  }, 30_000);

  it('has no edit control and counts add up', async () => {
    await signIn('pm');
    open();
    await screen.findByTestId('flags-table');
    const page = screen.getByTestId('page-feature-flags');
    expect(within(page).queryByRole('checkbox')).toBeNull();
    expect(within(page).queryByRole('switch')).toBeNull();
    const r = await api.get<{ items: { enabled: boolean }[]; total: number; on: number; off: number }>('/settings/feature-flags');
    expect(r.total).toBe(r.items.length);
    expect(r.on + r.off).toBe(r.total);
    expect(screen.getByTestId('flags-counts')).toHaveTextContent(`${r.total} flags`);
  }, 30_000);

  it('is refused to a person who is not an administrator', async () => {
    await signIn('engineer');
    expect(await errCode(api.get('/settings/feature-flags'))).toBe('403:action_forbidden');
  });

  it('every flag the screen names has an English and an Arabic label', () => {
    const keys = Object.keys((en as unknown as { featureFlags: { k: Record<string, string> } }).featureFlags.k);
    const arKeys = Object.keys((ar as unknown as { featureFlags: { k: Record<string, string> } }).featureFlags.k);
    expect(arKeys.sort()).toEqual(keys.sort());
    expect(flagNameKey('ui.features.new_badge')).toBe('featureFlags.k.ui_features_new_badge');
    expect(keys).toContain('ui_features_new_badge');
  });
});
