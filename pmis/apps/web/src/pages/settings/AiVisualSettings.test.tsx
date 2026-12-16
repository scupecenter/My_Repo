import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { aiConfig, aiVisual } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** ISDP-09 (migration 12232): Settings > AI visual block - hidden while the switch is off; scope,
 *  limits, cost and emergency stop save with a reason and the step-up. */
const renderSettings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/ai/config' });

describe('Settings > AI, the visual inspection block (0.15.12232)', () => {
  it('feature off: no visual block', async () => {
    await signIn('pm');
    aiConfig().access = 'read';
    (aiConfig().features as Record<string, boolean>).visual_inspection = false;
    renderSettings();
    expect(await screen.findByTestId('aiset-save')).toBeInTheDocument();
    expect(screen.queryByTestId('aiset-visual')).not.toBeInTheDocument();
  });

  it('the admin sets the emergency stop and saves with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await api.post('/__mock/step-up');
    aiConfig().access = 'read';
    (aiConfig().features as Record<string, boolean>).visual_inspection = true;
    renderSettings();
    const block = await screen.findByTestId('aiset-visual');
    expect(within(block).getByTestId('aiset-vis-scope-quality_photo')).toBeChecked();
    await u.click(within(block).getByTestId('aiset-vis-emergency_stop'));
    await u.click(within(block).getByTestId('aiset-vis-save'));
    const dialog = await screen.findByTestId('aiset-vis-dialog');
    await u.type(within(dialog).getByTestId('aiset-vis-dialog-reason'), 'Stop visual inspection now');
    await u.click(within(dialog).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(aiVisual().settings.emergency_stop).toBe(true));
  });
});
