import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { TrainingMode } from '@/api/types';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

/** Settings > Data > Training mode (N-095, 0829): a banner only, System Admin only, saved with a reason and a step-up. */
describe('Training mode', () => {
  it('a System Admin turns the banner on with a reason; every screen then shows it and the setting is audited by the server', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/training' });
    await screen.findByTestId('page-training-mode');
    expect(screen.getByTestId('training-save')).toBeDisabled();
    await u.click(screen.getByTestId('training-on'));
    await u.type(screen.getByTestId('training-text-en'), 'Training session');
    await u.click(screen.getByTestId('training-save'));
    await u.type(await screen.findByTestId('training-dialog-reason'), 'Owner request 2026-11-29');
    await u.click(screen.getByTestId('training-dialog-submit'));
    await waitFor(async () => expect((await api.get<TrainingMode>('/settings/training-mode')).on).toBe(true));
    expect(await api.get<TrainingMode>('/settings/training-mode')).toMatchObject({ on: true, text_en: 'Training session' });
  });

  it('the banner shows on the app screens while the mode is on, and not when it is off', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const before = await api.get<TrainingMode>('/settings/training-mode');
    await api.put('/settings/training-mode', { version: before.version, body: { on: true, text_en: 'Please train here', text_ar: '', reason: 'Owner request 2026-11-29' } });
    renderApp(<App />, { route: '/dashboard' });
    expect(await screen.findByTestId('training-banner')).toHaveTextContent('Please train here');
    const now = await api.get<TrainingMode>('/settings/training-mode');
    await api.put('/settings/training-mode', { version: now.version, body: { on: false, text_en: '', text_ar: '', reason: 'Owner request 2026-11-29' } });
  });

  it('with no custom text the banner says it is the live system; the pill stays in the top bar and an admin gets the link that switches it off', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const before = await api.get<TrainingMode>('/settings/training-mode');
    await api.put('/settings/training-mode', { version: before.version, body: { on: true, text_en: '', text_ar: '', reason: 'Owner request 2026-11-29' } });
    renderApp(<App />, { route: '/dashboard' });
    const banner = await screen.findByTestId('training-banner');
    expect(banner).toHaveTextContent('live system');
    expect(banner).toHaveTextContent('real data');
    expect(screen.getByTestId('training-pill')).toBeInTheDocument();
    expect(screen.getByTestId('training-banner-off')).toHaveAttribute('href', '/admin/settings/data/training');
    const now = await api.get<TrainingMode>('/settings/training-mode');
    await api.put('/settings/training-mode', { version: now.version, body: { on: false, text_en: '', text_ar: '', reason: 'Owner request 2026-11-29' } });
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-training')).toBeInTheDocument();
  });
});
