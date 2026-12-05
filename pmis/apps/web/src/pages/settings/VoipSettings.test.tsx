import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { VoipCdrSettings, VoipModuleSettings } from './VoipSettings';

/** M6 (migration 2210): Settings → Calls: the admin flips the module with a reason; the CDR token regenerates and shows once. */
describe('VoIP settings', () => {
  it('turns the module off with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    // the module switch is shared mock state: re-enable it first when an earlier test turned it off
    const m = await api.get<{ enabled: boolean; version: number }>('/voip/module');
    if (!m.enabled) await api.put('/voip/module', { body: { enabled: true, reason: 'Re-enable for the toggle test' }, version: m.version });
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/v" element={<VoipModuleSettings />} /></Routes>, { route: '/v' });
    expect((await screen.findByTestId('voip-module-state')).textContent).toContain('on');
    await u.type(screen.getByTestId('voip-module-reason'), 'Pause calls for the migration');
    await u.click(screen.getByTestId('voip-module-toggle'));
    await waitFor(() => expect(screen.getByTestId('voip-module-state').textContent).toContain('off'));
  });

  it('regenerates the CDR token and shows it once', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/c" element={<VoipCdrSettings />} /></Routes>, { route: '/c' });
    await screen.findByTestId('voip-cdr-state');
    await u.type(screen.getByTestId('voip-cdr-reason'), 'Connect the PBX');
    await u.click(screen.getByTestId('voip-cdr-regen'));
    await waitFor(() => expect(screen.getByTestId('voip-cdr-token').textContent).toContain('cdr_synthetic_'));
    expect((await screen.findByTestId('voip-cdr-state')).textContent).toContain('token is set');
  });
});
