import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** N-140 stage A (contract 0.15.3210): the guarded ask.features in Settings > Screens > Ask, off by default, saved with a reason and If-Match. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/ask' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('Ask settings', () => {
  it('is off by default, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const box = await screen.findByTestId('ask-settings-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('ask-settings-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('ask-settings-save'));
    await u.type(await screen.findByTestId('ask-settings-dialog-reason'), 'Turn Ask on');
    await u.click(screen.getByTestId('ask-settings-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('ask-settings-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('ask-settings-enabled')).toBeChecked();
  }, 30_000);

  it('the server refuses a bad tier, a plain-http endpoint, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/ask-features');
    expect(await errCode(api.put('/settings/ask-features', { version: cur.version, body: { tier: 'cloud', reason: 'Tier test' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/ask-features', { version: cur.version, body: { model_endpoint: 'http://model.local', reason: 'Endpoint test' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/ask-features', { version: cur.version, body: { enabled: true, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/ask-features', { version: cur.version + 5, body: { enabled: true, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
