import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { InterfaceSettings } from './InterfaceSettings';

/** UX-14 (0.15.1940): the loading polish is a section of ui.features, saved with a reason in Settings > Screens > Interface. */
describe('Loading polish settings', () => {
  it('a System Admin turns the polish off with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-loading');
    expect(screen.getByTestId('ui-loading-enabled')).toBeChecked();
    expect(screen.getByTestId('ui-loading-level')).toHaveValue('full');
    await u.click(screen.getByTestId('ui-loading-enabled'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Quiet loading for the demo');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(async () => expect((await api.get<UiFeaturesSetting>('/settings/ui-features')).sections.loading).toMatchObject({ enabled: false, level: 'full' }));
  });

  it('a System Admin picks the subtle level with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-loading');
    await u.selectOptions(screen.getByTestId('ui-loading-level'), 'subtle');
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Calmer loading');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(async () => expect((await api.get<UiFeaturesSetting>('/settings/ui-features')).sections.loading).toMatchObject({ enabled: true, level: 'subtle' }));
  });
});
