import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** U-10 (0.15.3951): the snapshot catalogue and manual snapshots. */
describe('Snapshots page (0.15.3951)', () => {
  it('lists the snapshots, filters by kind, takes a manual snapshot and reads it back', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/snapshots' });
    await screen.findByTestId('snapshots-page');
    expect(await screen.findByTestId('snap-total')).toHaveTextContent('2');
    await u.selectOptions(screen.getByTestId('snap-kind'), 'plan_freeze');
    expect(await screen.findByTestId('snap-total')).toHaveTextContent('1');
    await u.selectOptions(screen.getByTestId('snap-kind'), '');
    expect(screen.getByTestId('snap-take-go')).toBeDisabled();
    await u.type(screen.getByTestId('snap-take-scope'), 'before the import');
    await u.type(screen.getByTestId('snap-take-reason'), 'keep a copy');
    await u.click(screen.getByTestId('snap-take-go'));
    const view = await screen.findByTestId(/^snap-view-/);
    await u.click(view);
    expect(await screen.findByTestId('snap-payload')).toBeInTheDocument();
  }, 30_000);

  it('has English and Arabic wording for every kind', () => {
    for (const k of Object.keys(en.snapshotsPage.kind)) expect((ar.snapshotsPage.kind as Record<string, string>)[k], k).toBeTruthy();
    for (const k of ['title', 'intro', 'empty', 'take', 'picker']) {
      expect((en.snapshotsPage as Record<string, unknown>)[k]).toBeTruthy();
      expect((ar.snapshotsPage as Record<string, unknown>)[k]).toBeTruthy();
    }
  });
});
