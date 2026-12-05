import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { InterfaceSettings } from './settings/InterfaceSettings';

/** V-4 (0.15.942): the site timeline options are a section of ui.features, saved with a reason in Settings > Screens > Interface. */
describe('Site timeline options', () => {
  it('a System Admin turns the baseline ghost bars off with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-gantt');
    expect(screen.getByTestId('ui-gantt-deps')).toBeChecked();
    await u.click(await screen.findByTestId('ui-gantt-ghost'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'No ghost bars for now');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(async () => expect((await api.get<UiFeaturesSetting>('/settings/ui-features')).sections.gantt).toMatchObject({ deps: true, ghost: false }));
  });
});
