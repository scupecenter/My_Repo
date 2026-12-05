import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** U-11 (0.15.3952): the shared draft, publish and restore panel. */
describe('Config versions (0.15.3952)', () => {
  it('saves a draft, compares it with the published version, publishes it and restores the old one', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/config-versions' });
    await screen.findByTestId('config-versions-page');
    await u.click(await screen.findByTestId('cvp-open-report_layout-weekly'));
    await screen.findByTestId('cv-panel');
    const json = screen.getByTestId('cv-json');
    await u.clear(json);
    await u.click(json);
    await u.paste('{"columns":["site"],"page_size":50}');
    expect(screen.getByTestId('cv-save')).toBeDisabled();
    await u.type(screen.getByTestId('cv-reason'), 'shorter list');
    await u.click(screen.getByTestId('cv-save'));
    await screen.findByTestId('cv-row-2');
    await u.click(screen.getByTestId('cv-view-2'));
    await u.click(await screen.findByTestId('cv-compare'));
    expect(await screen.findByTestId('cv-diff')).toHaveTextContent('/page_size');
    await u.type(screen.getByTestId('cv-reason'), 'go live');
    await u.click(screen.getByTestId('cv-publish'));
    expect(await screen.findByTestId('cv-row-2')).toHaveTextContent(en.configVersions.state.published);
    expect(screen.getByTestId('cv-row-1')).toHaveTextContent(en.configVersions.state.archived);
    await u.type(screen.getByTestId('cv-reason'), 'back to first');
    await u.click(screen.getByTestId('cv-restore-1'));
    expect(await screen.findByTestId('cv-row-3')).toHaveTextContent(en.configVersions.state.draft);
  }, 30_000);

  it('has English and Arabic wording', () => {
    for (const k of ['title', 'intro', 'publish', 'discard', 'restore', 'save_draft', 'stale']) {
      expect((en.configVersions as Record<string, unknown>)[k]).toBeTruthy();
      expect((ar.configVersions as Record<string, unknown>)[k]).toBeTruthy();
    }
    for (const k of ['draft', 'published', 'archived']) expect((ar.configVersions.state as Record<string, string>)[k]).toBeTruthy();
  });
});
