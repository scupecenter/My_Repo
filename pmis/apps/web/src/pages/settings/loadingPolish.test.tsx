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

  it('the separate switches and the count-up length are saved with a reason, and the length is checked', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-loading');
    expect(screen.getByTestId('ui-loading-count_up')).toBeChecked();
    expect(screen.getByTestId('ui-loading-count-up-ms')).toHaveValue(600);
    await u.click(screen.getByTestId('ui-loading-charts'));
    await u.click(screen.getByTestId('ui-loading-skeleton'));
    await u.clear(screen.getByTestId('ui-loading-count-up-ms'));
    await u.type(screen.getByTestId('ui-loading-count-up-ms'), '900');
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Own switches');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(async () => expect((await api.get<UiFeaturesSetting>('/settings/ui-features')).sections.loading).toMatchObject({ enabled: true, charts: false, skeleton: false, count_up: true, count_up_ms: 900 }));
  });

  it('the master switch greys the separate controls', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-loading');
    await u.click(screen.getByTestId('ui-loading-enabled'));
    for (const k of ['count_up', 'skeleton', 'charts']) expect(screen.getByTestId(`ui-loading-${k}`)).toBeDisabled();
    expect(screen.getByTestId('ui-loading-count-up-ms')).toBeDisabled();
  });
});
