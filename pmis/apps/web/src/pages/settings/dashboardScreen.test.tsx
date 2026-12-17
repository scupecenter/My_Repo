import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { DashboardScreenSettings } from './DashboardScreenSettings';

describe('Settings > Screens > Dashboard, screen card (DB-P16)', () => {
  it('shows the preview and every option, and the reset is off while all are at their defaults', async () => {
    await signIn('pm');
    renderApp(<DashboardScreenSettings />, { route: '/admin/settings/screens/dashboard', locale: 'en' });
    expect(await screen.findByTestId('dsc-preview-count')).toHaveTextContent('12,345.6');
    expect(screen.getByTestId('dsc-preview-na')).toHaveTextContent('–');
    expect(screen.getByTestId('dsc-dash_keyboard-card_keys')).toHaveTextContent('Off');
    expect(screen.getByTestId('dsc-dash_number_format-grouping')).toHaveTextContent('On');
    expect(screen.getByTestId('dsc-reset')).toBeDisabled();
  });
  it('turns the reset on once an option is changed, and writes the saved wording in the preview', async () => {
    await signIn('pm');
    const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
    await api.post('/__mock/step-up');
    await api.put('/settings/ui-features', { version: cur.version, body: { sections: { dash_empty_state: { na_label: true, empty_actions: false } }, reason: 'test' } });
    renderApp(<DashboardScreenSettings />, { route: '/admin/settings/screens/dashboard', locale: 'en' });
    expect(await screen.findByTestId('dsc-preview-na')).toHaveTextContent('n/a');
    expect(screen.getByTestId('dsc-reset')).toBeEnabled();
  });
});
